"""Down-weight chrome that names an allowed app. It is not an on-task signal.

A title, URL, or tab strip that matches the list counts less when the screen
also has other text, the same way browser chrome counts less than the page.
The page body does not count, so the word appearing in an article cannot
shrink that page's off-task score. When the allowed app is the only text,
its weight stays put and the screen can still be off task.
"""

from __future__ import annotations

from domains import contains_term
from ocr_blocks import line_kind

# Same size class as a bookmark strip. It shrinks the block; it does not add topic.
ALLOWED_CHROME_WEIGHT = 0.25
_CHROME = frozenset({"title", "url", "strip"})


def foreground_matches_allowed(app: object, allowed: object) -> bool:
    """True when the focused app name matches an allowed entry. Not an on-task signal."""
    if not isinstance(app, str):
        return False
    name = " ".join(app.split()).strip()
    if not name:
        return False
    terms = allowed_terms(allowed)
    if not terms:
        return False
    folded = name.casefold()
    for term in terms:
        if folded == term.casefold() or contains_term(name, term) or contains_term(term, name):
            return True
    return False


def allowed_terms(allowed: object) -> list[str]:
    if not isinstance(allowed, list):
        return []
    terms: list[str] = []
    seen: set[str] = set()
    for item in allowed:
        if not isinstance(item, str):
            continue
        cleaned = " ".join(item.split()).strip()
        if len(cleaned) < 2:
            continue
        key = cleaned.casefold()
        if key in seen:
            continue
        seen.add(key)
        terms.append(cleaned)
    return terms


def _needles(term: str) -> list[str]:
    needles = [term]
    host = term.split("/")[0]
    if "." in host:
        label = host.split(".")[0]
        if len(label) >= 4 and label.casefold() != term.casefold():
            needles.append(label)
    return needles


def _matches(line: str, terms: list[str]) -> bool:
    return any(contains_term(line, needle) for term in terms for needle in _needles(term))


def is_allowed_chrome(text: object, terms: list[str]) -> bool:
    """True for a title, URL, or tab strip that names an allowed app.

    A sentence or a chat message is the page, even when it contains the name.
    """
    if not terms or not isinstance(text, str) or not text.strip():
        return False
    lines = [line.strip() for line in text.splitlines() if line.strip()] or [text.strip()]
    kinds = [line_kind(line) for line in lines]
    kinds = [kind for kind in kinds if kind != "skip"]
    if not kinds or any(kind not in _CHROME for kind in kinds):
        return False
    return any(_matches(line, terms) for line in lines)


def _page_line(line: str) -> bool:
    return line_kind(line) in ("content", "code", "chat")


def apply_allowed_weights(blocks: list[dict], allowed: object) -> list[float]:
    """Return block weights. An empty list, or a screen with no page text, is unchanged."""
    base = []
    for block in blocks:
        try:
            base.append(float(block.get("weight", 1.0)))
        except (TypeError, ValueError):
            base.append(1.0)
    terms = allowed_terms(allowed)
    if not terms:
        return base
    flags = [is_allowed_chrome(block.get("text"), terms) for block in blocks]
    has_page = any(not flag and _page_line(str(block.get("text") or "")) for block, flag in zip(blocks, flags))
    if not any(flags) or not has_page:
        return base
    return [min(weight, ALLOWED_CHROME_WEIGHT) if flag else weight for weight, flag in zip(base, flags)]


def blocks_for_scoring(text: str, allowed: object, foreground_app: object = None) -> list[dict]:
    """Same blocks as the OCR splitter. Allowed chrome beside a page is peeled off and down-weighted.

    An empty list leaves the blocks untouched. A screen that is only the allowed app
    keeps its weights, so it can still be called off task. A focused app that matches
    the list is treated as that allowed name, and still adds no on-task evidence.
    """
    import re

    from ocr_blocks import _chunk_from_lines, _weighted_chunks, blocks_from_text, limit_blocks, merge_and_split, split_monitors

    terms = allowed_terms(allowed)
    if foreground_matches_allowed(foreground_app, terms):
        focused = " ".join(str(foreground_app).split()).strip()
        if focused and focused.casefold() not in {term.casefold() for term in terms}:
            terms = [*terms, focused]
    if not terms or not isinstance(text, str):
        return blocks_from_text(text if isinstance(text, str) else "")
    blocks: list[dict] = []
    for monitor, body in split_monitors(text):
        pieces: list[tuple[list[str], float | None]] = []
        saw_page = False
        for paragraph in re.split(r"\n\s*\n", body):
            lines = [part.strip() for part in paragraph.splitlines() if part.strip()]
            bucket: list[str] = []

            def flush() -> None:
                if bucket:
                    pieces.append((list(bucket), None))
                    bucket.clear()

            for line in lines:
                if is_allowed_chrome(line, terms):
                    flush()
                    pieces.append(([line], ALLOWED_CHROME_WEIGHT))
                else:
                    bucket.append(line)
                    if _page_line(line):
                        saw_page = True
            flush()
        if not saw_page:
            blocks.extend(merge_and_split(_weighted_chunks(monitor, body)))
            continue
        chunks = []
        for lines, forced in pieces:
            if forced is None:
                chunk = _chunk_from_lines(monitor, lines)
            else:
                chunk = {"monitor": monitor, "text": " ".join(lines), "weight": forced}
            if chunk is not None:
                chunks.append(chunk)
        blocks.extend(merge_and_split(chunks))
    return limit_blocks(blocks)
