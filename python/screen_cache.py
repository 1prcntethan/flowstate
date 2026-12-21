"""In-memory fingerprints for unchanged screens.

Each monitor is a 16x16 grayscale downsample held only on this object.
The bytes are never logged, written, or returned to the client.
"""

from __future__ import annotations

FINGERPRINT_SIZE = (16, 16)
MAX_CONSECUTIVE_REUSES = 3
_RESULT_KEYS = (
    "label",
    "confidence",
    "reason",
    "source",
    "fallbackStage",
    "stage",
    "ocrBlocks",
    "ocrWords",
    "captureBlank",
)


def screen_fingerprints(images) -> list[bytes] | None:
    """One fingerprint per monitor, or None when the capture cannot be sampled."""
    if images is None:
        return None
    items = images if isinstance(images, list) else [images]
    if not items:
        return None
    prints = []
    for image in items:
        sampled = _downsample(image)
        if sampled is None:
            return None
        prints.append(sampled)
    return prints


def _downsample(image) -> bytes | None:
    convert = getattr(image, "convert", None)
    resize = getattr(image, "resize", None)
    tobytes = getattr(image, "tobytes", None)
    if not callable(convert) or not callable(resize) or not callable(tobytes):
        return None
    try:
        from PIL import Image

        resample = Image.Resampling.BOX
        gray = convert("L")
        small = gray.resize(FINGERPRINT_SIZE, resample)
        data = small.tobytes()
        for extra in (small, gray):
            closer = getattr(extra, "close", None)
            if callable(closer) and extra is not image:
                closer()
    except Exception:
        return None
    if not isinstance(data, (bytes, bytearray)) or len(data) != FINGERPRINT_SIZE[0] * FINGERPRINT_SIZE[1]:
        return None
    return bytes(data)


def _context(subjects, todos, allowed=None, foreground_allowed: bool = False) -> tuple:
    subject_key = tuple(item if isinstance(item, str) else "" for item in subjects or [])
    todo_key = []
    for item in todos or []:
        if isinstance(item, dict) and isinstance(item.get("text"), str):
            todo_key.append(item["text"])
        else:
            todo_key.append("")
    allowed_key = tuple(item if isinstance(item, str) else "" for item in allowed or [])
    # The focused app name is not kept. Only whether it matched the allowed list.
    return (subject_key, tuple(todo_key), allowed_key, bool(foreground_allowed))


def _public_result(result: dict) -> dict:
    return {key: result.get(key) for key in _RESULT_KEYS}


class ScreenCache:
    """Reuse the last label for an unchanged screen, at most three times in a row."""

    def __init__(self) -> None:
        self._prints: list[bytes] | None = None
        self._context: tuple | None = None
        self._result: dict | None = None
        self._reuses = 0

    def reuse(
        self,
        prints: list[bytes] | None,
        subjects,
        todos,
        away: bool,
        allowed=None,
        foreground_allowed: bool = False,
    ) -> dict | None:
        """Return a copy of the last result, or None when a full check is required."""
        if away or prints is None or self._result is None:
            return None
        if self._reuses >= MAX_CONSECUTIVE_REUSES:
            return None
        if self._context != _context(subjects, todos, allowed, foreground_allowed):
            return None
        if self._prints != prints:
            return None
        self._reuses += 1
        copied = dict(self._result)
        copied["stage"] = "cache"
        return copied

    def remember(
        self,
        prints: list[bytes] | None,
        subjects,
        todos,
        result: dict,
        allowed=None,
        foreground_allowed: bool = False,
    ) -> None:
        """Keep the latest full-check result. A failed sample clears the shortcut."""
        if prints is None or not isinstance(result, dict):
            self._prints = None
            self._result = None
            self._reuses = 0
            self._context = None
            return
        self._prints = list(prints)
        self._context = _context(subjects, todos, allowed, foreground_allowed)
        self._result = _public_result(result)
        self._reuses = 0

    def clear(self) -> None:
        """Drop the reused label. Called when a session starts or ends."""
        self._prints = None
        self._context = None
        self._result = None
        self._reuses = 0
