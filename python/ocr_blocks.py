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
_SIDEBAR_RUN = 4

_ALPHA = re.compile(r"[A-Za-z]{2,}")
_MONITOR = re.compile(r"^\[monitor (\d+)\]\s*$", re.IGNORECASE)
_STRIP_GAP = re.compile(r" {2,}")
_FUNCTION_WORDS = frozenset(
    {"the", "and", "to", "of", "for", "is", "in", "that", "a", "an", "with", "on", "this", "are", "be"}
)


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
        blocks.append({"monitor": monitor, "text": text})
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


def _paragraph_weight(lines: list[str]) -> float:
    """Down-weight a bookmark line or a short sidebar. Mixed paragraphs stay whole."""
    if len(lines) == 1 and chrome_kind(lines[0]) == "strip":
        return CHROME_WEIGHT
    if len(lines) >= _SIDEBAR_RUN and all(chrome_kind(line) == "title" for line in lines):
        return CHROME_WEIGHT
    return 1.0


def _weighted_chunks(monitor: int, body: str) -> list[dict]:
    raw: list[dict] = []
    for paragraph in re.split(r"\n\s*\n", body):
        lines = [part.strip() for part in paragraph.splitlines() if part.strip()]
        if not lines:
            continue
        text = " ".join(lines)
        if alpha_count(text) < MIN_ALPHA_WORDS and _paragraph_weight(lines) == CHROME_WEIGHT:
            continue
        raw.append({"monitor": monitor, "text": text, "weight": _paragraph_weight(lines)})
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
