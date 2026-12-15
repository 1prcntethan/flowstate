"""Dev-only CLI for a private eval set. The app never imports this module.

Run it by hand on your own machine. It redacts the OCR text and appends one
JSON line under python/eval/private/, which is gitignored. Screenshots are
not written.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

_PYTHON_DIR = Path(__file__).resolve().parent.parent
if str(_PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(_PYTHON_DIR))

PRIVATE_DIR = Path(__file__).resolve().parent / "private"
DEFAULT_OUTPUT = PRIVATE_DIR / "dataset.jsonl"

_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_QUERY = re.compile(r"((?:https?://|[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)[^\s?]*)\?[^\s]*")
_LONG_DIGITS = re.compile(r"\d{6,}")


def redact(text: str) -> str:
    """Drop emails, URL query strings, and long digit runs."""
    if not isinstance(text, str):
        return ""
    cleaned = _EMAIL.sub("[redacted-email]", text)
    cleaned = _QUERY.sub(r"\1", cleaned)
    cleaned = _LONG_DIGITS.sub("[redacted-number]", cleaned)
    return cleaned


def build_record(ocr_text: str, label: str, subjects: list[str], todos: list[str]) -> dict:
    if label not in ("on_task", "off_task", "ambiguous"):
        raise ValueError("label must be on_task, off_task, or ambiguous")
    return {
        "expected_label": label,
        "subjects": [item.strip() for item in subjects if item.strip()][:10],
        "todos": [{"text": item.strip()[:100]} for item in todos if item.strip()][:10],
        "ocr_text": redact(ocr_text),
    }


def append_record(record: dict, path: Path = DEFAULT_OUTPUT) -> None:
    if "private" not in path.parts:
        raise ValueError("private dataset must stay under a private directory")
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(record, ensure_ascii=True) + "\n")


def ocr_live_screen() -> str:
    """OCR each monitor image and close it. Used only when this CLI is run."""
    from server import close_images, ocr_image, take_screenshot

    images = take_screenshot()
    items = images if isinstance(images, list) else [images]
    parts = []
    try:
        for index, image in enumerate(items, start=1):
            text = ocr_image(image)
            if isinstance(text, str) and text.strip():
                parts.append(f"[monitor {index}]\n{text.strip()}")
    finally:
        close_images(items)
    return "\n\n".join(parts)


def capture_ocr(capture, ocr) -> str:
    image = capture()
    try:
        text = ocr(image)
    finally:
        closer = getattr(image, "close", None)
        if callable(closer):
            closer()
    if not isinstance(text, str):
        return ""
    return text


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Append one redacted screen to the gitignored private eval set. Off unless you run this command."
    )
    parser.add_argument("--label", choices=("on_task", "off_task", "ambiguous"))
    parser.add_argument("--subject", action="append", default=[])
    parser.add_argument("--todo", action="append", default=[])
    parser.add_argument("--ocr-file", type=Path, help="Read OCR text from a file instead of capturing.")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args(argv)

    label = args.label or input("Label (on_task, off_task, ambiguous): ").strip()
    subjects = list(args.subject)
    todos = list(args.todo)
    if not subjects:
        raw = input("Subjects, comma separated (empty to skip): ").strip()
        subjects = [part.strip() for part in raw.split(",") if part.strip()]
    if not todos:
        raw = input("Todos, semicolon separated (empty to skip): ").strip()
        todos = [part.strip() for part in raw.split(";") if part.strip()]

    if args.ocr_file:
        ocr_text = args.ocr_file.read_text(encoding="utf-8")
    else:
        ocr_text = ocr_live_screen()
    record = build_record(ocr_text, label, subjects, todos)
    append_record(record, args.out)
    print(json.dumps({"event": "private_example_appended", "label": label, "chars": len(record["ocr_text"])}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
