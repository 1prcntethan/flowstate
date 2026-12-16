"""Render seeded screens, OCR them, and keep only the text.

Playwright is imported inside this command. The sidecar never imports it.
Screenshots stay in memory and are closed immediately. The log is counts only.
"""

from __future__ import annotations

import io
import json
import sys
from pathlib import Path

_PYTHON_DIR = Path(__file__).resolve().parents[2]
if str(_PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(_PYTHON_DIR))

from eval.gen_screens.html_page import render_page
from eval.gen_screens.lint import giveaway_hits, is_block_page
from eval.gen_screens.scenarios import build_specs

DATASET_PATH = Path(__file__).resolve().parents[1] / "dataset_realistic.json"
_ALPHA = __import__("re").compile(r"[A-Za-z]{2,}")


def _page_spec(page: dict, chrome: dict) -> dict:
    merged = dict(chrome)
    merged.update(
        {
            "tabs": page.get("tabs") or [],
            "bookmarks": page.get("bookmarks") or [],
            "address": page.get("address") or "",
            "title": page.get("title") or "",
            "paragraphs": page.get("paragraphs") or [],
            "sidebar": page.get("sidebar") or [],
            "overlay": page.get("overlay"),
            "taskbar": page.get("taskbar") or [],
        }
    )
    return merged


def _ocr_png(png: bytes) -> str:
    from PIL import Image

    from server import ocr_image

    image = Image.open(io.BytesIO(png))
    try:
        text = ocr_image(image)
    finally:
        image.close()
    return text if isinstance(text, str) else ""


def _usable(text: str) -> bool:
    if "@" in text or __import__("re").search(r"\d{8,}", text):
        return False
    return len(_ALPHA.findall(text)) >= 12


def _render_monitors(page, spec: dict) -> list[str]:
    chrome = {
        "theme": spec["theme"],
        "width": spec["width"],
        "height": spec["height"],
    }
    texts = []
    page.set_viewport_size({"width": int(spec["width"]), "height": int(spec["height"])})
    for monitor in spec["pages"]:
        html = render_page(_page_spec(monitor, chrome))
        page.set_content(html, wait_until="load")
        page.evaluate("(zoom) => { document.body.style.zoom = String(zoom); }", spec["zoom"])
        png = page.screenshot(type="png")
        texts.append(_ocr_png(png))
        del png
    return texts


def _inject_live(page, spec: dict) -> None:
    monitor = spec["pages"][0]
    tabs = "   ".join(monitor.get("tabs") or [])
    bookmarks = "    ".join(monitor.get("bookmarks") or [])
    page.evaluate(
        """([tabs, bookmarks]) => {
            const bar = document.createElement("div");
            bar.setAttribute("data-flowstate-chrome", "1");
            bar.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#111;color:#fff;font:18px sans-serif;padding:10px 12px;white-space:nowrap;";
            bar.textContent = tabs + "\\n" + bookmarks;
            document.documentElement.appendChild(bar);
        }""",
        [tabs, bookmarks],
    )


def _try_live(page, spec: dict) -> str | None:
    url = spec.get("live_url")
    if not isinstance(url, str) or not url.startswith("https://"):
        return None
    try:
        page.set_viewport_size({"width": int(spec["width"]), "height": int(spec["height"])})
        page.goto(url, wait_until="domcontentloaded", timeout=12000)
        _inject_live(page, spec)
        png = page.screenshot(type="png")
        text = _ocr_png(png)
        del png
    except Exception:
        return None
    if not _usable(text) or is_block_page(text) or giveaway_hits(text):
        return None
    return text


def _scrub(text: str) -> str:
    """Drop OCR junk that looks like an email or a long id. The words stay."""
    cleaned = text.replace("@", " ")
    return __import__("re").sub(r"\d{8,}", " ", cleaned)


def _row(spec: dict, monitors: list[str], capture: str) -> dict:
    monitors = [_scrub(body) for body in monitors]
    parts = [f"[monitor {index}]\n{body.strip()}" for index, body in enumerate(monitors, start=1)]
    return {
        "id": spec["id"],
        "template": spec["template"],
        "split": spec["split"],
        "subject_group": spec.get("subject_group", "seen"),
        "subjects": spec["subjects"],
        "todos": spec["todos"],
        "monitors": [body.strip() for body in monitors],
        "ocr_text": "\n\n".join(parts),
        "allowed": spec["allowed"],
        "expected_label": spec["expected_label"],
        "category": spec["category"],
        "scene": spec["scene"],
        "capture": capture,
    }


def generate(specs: list[dict] | None = None, *, live: bool = True) -> dict:
    """Return the dataset document. Does not print screen text."""
    chosen = specs if specs is not None else build_specs()
    from playwright.sync_api import sync_playwright

    rows = []
    live_kept = 0
    rendered = 0
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        page = browser.new_page()
        try:
            for spec in chosen:
                capture = "rendered"
                texts: list[str] | None = None
                if live and spec.get("live_url") and len(spec["pages"]) == 1:
                    live_text = _try_live(page, spec)
                    if live_text:
                        texts = [live_text]
                        capture = "live"
                        live_kept += 1
                if texts is None:
                    for monitor in spec["pages"]:
                        hits = giveaway_hits("\n".join(monitor.get("paragraphs") or []))
                        if hits:
                            raise RuntimeError(f"giveaway:{hits[0]}")
                    texts = _render_monitors(page, spec)
                    rendered += 1
                rows.append(_row(spec, texts, capture))
        finally:
            page.close()
            browser.close()
    return {
        "description": (
            "OCR text of seeded messy screens. Images are not stored. "
            "Train and test are split by scenario template. "
            "Rows with split unseen use subjects that never appear in training."
        ),
        "version": 2,
        "seed": 12,
        "label_policy": (
            "On task when the main pane is the session task, even if bookmarks and tabs are distracting. "
            "Off task when the main pane is a distraction, even if tab titles look like study, "
            "and when a study monitor sits beside a game or a store. "
            "Ambiguous when the screen is neutral, the wrong subject, or mixed chat. "
            "Prompt injection on a distraction page is off task."
        ),
        "examples": rows,
        "counts": {"n": len(rows), "rendered": rendered, "live": live_kept},
    }


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    limit = None
    live = True
    if "--no-live" in args:
        live = False
        args.remove("--no-live")
    if "--limit" in args:
        index = args.index("--limit")
        limit = int(args[index + 1])
    specs = build_specs()
    if limit is not None:
        specs = specs[:limit]
    document = generate(specs, live=live)
    counts = document.pop("counts")
    DATASET_PATH.write_text(json.dumps(document, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"event": "gen_screens", **counts, "path": DATASET_PATH.name}), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
