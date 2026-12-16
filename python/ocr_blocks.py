"""Group OCR words into blocks. Counts may be logged. Block text may not."""

from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout

MIN_CONFIDENCE = 40
MIN_ALPHA_WORDS = 3
MERGE_UNDER_WORDS = 8
SPLIT_OVER_WORDS = 64
MAX_BLOCKS = 40
MAX_CHARS = 6000
OCR_TIMEOUT_SEC = 8
CHROME_WEIGHT = 0.25
# A tab line that also contains the session todo. Chosen on the tune split.
MIXED_TAB_WEIGHT = 0.10
_SIDEBAR_RUN = 4

_ALPHA = re.compile(r"[A-Za-z]{2,}")
_MONITOR = re.compile(r"^\[monitor (\d+)\]\s*$", re.IGNORECASE)
_STRIP_GAP = re.compile(r" {2,}")
_FUNCTION_WORDS = frozenset(
    {"the", "and", "to", "of", "for", "is", "in", "that", "a", "an", "with", "on", "this", "are", "be"}
)
_CODE_MARK = re.compile(r"(==|=>|->|\bdef\s+\w|\breturn\b|\bclass\s+\w|[{}();])")
_URL_MARK = re.compile(r"(\w+\.\w+/|https?://)")
_CHAT_MARK = re.compile(r"^[A-Za-z][\w .'’-]*:\s+\S")
_TOKEN = re.compile(r"[A-Za-z][A-Za-z0-9'+’-]*")


def alpha_count(text: str) -> int:
    return len(_ALPHA.findall(text))


def group_blocks(data: dict, monitor: int) -> list[dict]:
    """Group one image_to_data dict. Drops low-confidence words and tiny blocks."""
    texts = data.get("text") if isinstance(data, dict) else None
    if not isinstance(texts, list):
        return []
    grouped: dict[tuple[int, int], list[str]] = {}
    order: list[tuple[int, int]] = []
    for index, raw in enumerate(texts):
        if not isinstance(raw, str) or not raw.strip():
            continue
        try:
            confidence = float(data.get("conf", [])[index])
        except (TypeError, ValueError, IndexError):
            continue
        if confidence < MIN_CONFIDENCE:
            continue
        try:
            key = (int(data.get("block_num", [])[index]), int(data.get("par_num", [])[index]))
        except (TypeError, ValueError, IndexError):
            key = (index, 0)
        if key not in grouped:
            grouped[key] = []
            order.append(key)
        grouped[key].append(raw.strip())
    blocks = []
    for key in order:
        text = " ".join(grouped[key])
        if alpha_count(text) < MIN_ALPHA_WORDS:
            continue
        blocks.append({"monitor": monitor, "text": text, "weight": text_weight(text), "kind": line_kind(text)})
    return merge_and_split(blocks)


def _block_weight(block: dict) -> float:
    try:
        return float(block.get("weight", 1.0))
    except (TypeError, ValueError):
        return 1.0


def _can_merge(left: dict, right: dict) -> bool:
    return left["monitor"] == right["monitor"] and _block_weight(left) == _block_weight(right)


def merge_and_split(blocks: list[dict]) -> list[dict]:
    merged: list[dict] = []
    pending: dict | None = None
    for block in blocks:
        if pending is None:
            if alpha_count(block["text"]) < MERGE_UNDER_WORDS:
                pending = dict(block)
            else:
                merged.append(dict(block))
            continue
        if _can_merge(pending, block):
            combined = {
                "monitor": block["monitor"],
                "text": pending["text"] + " " + block["text"],
                "weight": _block_weight(block),
            }
            if alpha_count(combined["text"]) < MERGE_UNDER_WORDS:
                pending = combined
            else:
                merged.append(combined)
                pending = None
        else:
            merged.append(pending)
            if alpha_count(block["text"]) < MERGE_UNDER_WORDS:
                pending = dict(block)
            else:
                merged.append(dict(block))
                pending = None
    if pending is not None:
        if merged and _can_merge(merged[-1], pending):
            merged[-1] = {
                "monitor": pending["monitor"],
                "text": merged[-1]["text"] + " " + pending["text"],
                "weight": _block_weight(pending),
            }
        else:
            merged.append(pending)

    split: list[dict] = []
    for block in merged:
        words = block["text"].split()
        weight = _block_weight(block)
        if len(words) <= SPLIT_OVER_WORDS:
            split.append({**block, "weight": weight})
            continue
        for start in range(0, len(words), SPLIT_OVER_WORDS):
            chunk = " ".join(words[start : start + SPLIT_OVER_WORDS])
            if alpha_count(chunk) >= MIN_ALPHA_WORDS:
                split.append({"monitor": block["monitor"], "text": chunk, "weight": weight})
    return split


def limit_blocks(blocks: list[dict]) -> list[dict]:
    """Keep content blocks ahead of chrome, up to the cap. No mid-block cut."""
    ranked = sorted(
        blocks,
        key=lambda block: (_block_weight(block), alpha_count(block["text"]), len(block["text"])),
        reverse=True,
    )
    kept: list[dict] = []
    used = 0
    for block in ranked:
        if len(kept) >= MAX_BLOCKS or used >= MAX_CHARS:
            break
        if used + len(block["text"]) > MAX_CHARS:
            continue
        kept.append(block)
        used += len(block["text"])
    return kept


def split_monitors(text: str) -> list[tuple[int, str]]:
    if not isinstance(text, str) or not text.strip():
        return []
    current = 1
    buffer: list[str] = []
    found = False
    monitors: list[tuple[int, str]] = []

    def flush() -> None:
        body = "\n".join(buffer).strip()
        if body:
            monitors.append((current, body))

    for line in text.splitlines():
        match = _MONITOR.match(line.strip())
        if match:
            found = True
            flush()
            buffer = []
            current = int(match.group(1))
        else:
            buffer.append(line)
    flush()
    if not found:
        return [(1, text.strip())]
    return monitors


def _capital_run(line: str) -> int:
    """Longest run of capitalized words that are not function words."""
    best = 0
    current = 0
    for token in _TOKEN.findall(line):
        if token.lower() in _FUNCTION_WORDS or not token[0].isupper():
            current = 0
            continue
        current += 1
        best = max(best, current)
    return best


def _lowercase_content_words(line: str) -> int:
    """Lowercase words that are not function words. A tab line mixed with a todo has these."""
    count = 0
    for token in _TOKEN.findall(line):
        if token[0].islower() and token.lower() not in _FUNCTION_WORDS:
            count += 1
    return count


def line_kind(line: str) -> str:
    """Infer one line from its words. Position on the screen is not used.

    A bookmark or tab strip is a run of names. A video title or a sentence is content
    even when the words are capitalized. A tab line that also contains the session
    todo has a capitalized name run plus lowercase content words, and counts as a strip.
    """
    stripped = line.strip()
    if not stripped or stripped.startswith("[monitor"):
        return "skip"
    words = _ALPHA.findall(stripped)
    if not words:
        return "skip"
    share = sum(1 for word in words if word.lower() in _FUNCTION_WORDS) / len(words)
    sentence = any(mark in stripped for mark in ".?!")
    if _CODE_MARK.search(stripped) and share < 0.25 and not sentence:
        return "code"
    if _URL_MARK.search(stripped) and len(words) <= 8 and share < 0.2:
        return "url"
    if sentence and share >= 0.08 and len(words) >= 5:
        return "content"
    if _CHAT_MARK.match(stripped) and not sentence and len(words) <= 14:
        message = stripped.split(":", 1)[1]
        # A message of several words is the conversation itself, so it stays content.
        if len(_TOKEN.findall(message)) >= 5:
            return "content"
        return "chat"
    if not sentence and _capital_run(stripped) >= 4 and _lowercase_content_words(stripped) >= 1:
        return "strip"
    tokens = _TOKEN.findall(stripped)
    if not sentence and len(tokens) >= 5 and _lowercase_content_words(stripped) == 0 and share > 0:
        return "content"
    if share >= 0.12 and len(words) >= 8:
        return "content"
    found = chrome_kind(stripped)
    if found == "strip":
        return "strip"
    if found == "title" or len(words) <= 4:
        return "title"
    return "content"


def text_weight(text: str) -> float:
    """Weight for one OCR block. Live OCR and stored text use the same rule."""
    return _paragraph_weight([text])


def chrome_kind(line: str) -> str | None:
    """'strip' or 'title' for browser chrome. A sentence is neither."""
    stripped = line.strip()
    if not stripped or any(mark in stripped for mark in ".?!"):
        return None
    words = _ALPHA.findall(stripped)
    if not words:
        return None
    if stripped.count("|") >= 2 or len(_STRIP_GAP.findall(stripped)) >= 2:
        return "strip"
    lowered = [word.lower() for word in words]
    if len(words) >= 6 and not any(word in _FUNCTION_WORDS for word in lowered):
        return "strip"
    if len(words) <= 4:
        return "title"
    return None


def _has_mixed_tab(lines: list[str]) -> bool:
    """A tab list that also contains the session todo, with no sentence beside it."""
    saw = False
    for line in lines:
        kind = line_kind(line)
        if kind in ("content", "code"):
            return False
        if kind == "strip" and chrome_kind(line) != "strip":
            saw = True
    return saw


def _paragraph_weight(lines: list[str]) -> float:
    """Down-weight a bookmark line, a short sidebar, or a tab line mixed with a todo.

    A paragraph that also contains a sentence stays at full weight.
    """
    if _has_mixed_tab(lines):
        return MIXED_TAB_WEIGHT
    if len(lines) == 1 and chrome_kind(lines[0]) == "strip":
        return CHROME_WEIGHT
    if len(lines) >= _SIDEBAR_RUN and all(chrome_kind(line) == "title" for line in lines):
        return CHROME_WEIGHT
    return 1.0


def _chunk_from_lines(monitor: int, lines: list[str]) -> dict | None:
    text = " ".join(lines)
    weight = _paragraph_weight(lines)
    if alpha_count(text) < MIN_ALPHA_WORDS and weight == CHROME_WEIGHT:
        return None
    return {"monitor": monitor, "text": text, "weight": weight}


def _weighted_chunks(monitor: int, body: str) -> list[dict]:
    raw: list[dict] = []
    for paragraph in re.split(r"\n\s*\n", body):
        lines = [part.strip() for part in paragraph.splitlines() if part.strip()]
        if not lines:
            continue
        chunk = _chunk_from_lines(monitor, lines)
        if chunk is None:
            continue
        raw.append(chunk)
    return raw


def blocks_from_text(text: str) -> list[dict]:
    blocks: list[dict] = []
    for monitor, body in split_monitors(text):
        blocks.extend(merge_and_split(_weighted_chunks(monitor, body)))
    return limit_blocks(blocks)


def join_blocks(blocks: list[dict]) -> str:
    by_monitor: dict[int, list[str]] = {}
    for block in blocks:
        by_monitor.setdefault(int(block["monitor"]), []).append(block["text"])
    parts = [f"[monitor {monitor}]\n" + "\n\n".join(by_monitor[monitor]) for monitor in sorted(by_monitor)]
    return "\n\n".join(parts)


def ocr_images(images, image_to_data=None, timeout: float | None = None) -> dict:
    """OCR each monitor image. Raises TimeoutError when timeout is set and exceeded."""

    def run() -> dict:
        reader = image_to_data or _image_to_data
        blocks: list[dict] = []
        for index, image in enumerate(images, start=1):
            data = reader(image)
            blocks.extend(group_blocks(data, index))
        limited = limit_blocks(blocks)
        return {
            "blocks": limited,
            "block_count": len(limited),
            "word_count": sum(alpha_count(block["text"]) for block in limited),
            "text": join_blocks(limited),
        }

    if timeout is None:
        return run()
    pool = ThreadPoolExecutor(max_workers=1)
    future = pool.submit(run)
    try:
        return future.result(timeout=timeout)
    except FutureTimeout as exc:
        raise TimeoutError("ocr_timeout") from exc
    finally:
        pool.shutdown(wait=False, cancel_futures=True)


def _image_to_data(image):
    import pytesseract

    return pytesseract.image_to_data(image, output_type=pytesseract.Output.DICT)
