"""Browser-chrome HTML for one synthetic screen. No images, no network."""

from __future__ import annotations


def _esc(value: str) -> str:
    return (
        value.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def render_page(spec: dict) -> str:
    """One monitor. spec holds theme, chrome, and the main column."""
    dark = spec.get("theme") == "dark"
    bg = "#1c1c1c" if dark else "#f4f4f4"
    fg = "#f2f2f2" if dark else "#1a1a1a"
    chrome_bg = "#2a2a2a" if dark else "#e6e6e6"
    accent = "#3a3a3a" if dark else "#ffffff"
    side = "#262626" if dark else "#ececec"
    width = int(spec["width"])
    height = int(spec["height"])
    tabs = "   ".join(_esc(item) for item in spec.get("tabs") or [])
    bookmarks = "    ".join(_esc(item) for item in spec.get("bookmarks") or [])
    address = _esc(str(spec.get("address") or "about:blank"))
    taskbar = "    ".join(_esc(item) for item in spec.get("taskbar") or [])
    sidebar = spec.get("sidebar") or []
    side_html = ""
    if sidebar:
        items = "".join(f"<div class='side-item'>{_esc(item)}</div>" for item in sidebar)
        side_html = f"<aside class='side'>{items}</aside>"
    paragraphs = "".join(f"<p>{_esc(text)}</p>" for text in spec.get("paragraphs") or [])
    title = _esc(str(spec.get("title") or ""))
    overlay = spec.get("overlay")
    overlay_html = ""
    if isinstance(overlay, dict) and overlay.get("lines"):
        lines = "".join(f"<div class='ov-line'>{_esc(line)}</div>" for line in overlay["lines"])
        overlay_html = (
            f"<div class='overlay'><div class='ov-title'>{_esc(str(overlay.get('title') or 'Chat'))}</div>{lines}</div>"
        )
    return f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body {{ margin: 0; padding: 0; background: {bg}; color: {fg};
    font-family: "DejaVu Sans", "Liberation Sans", sans-serif; }}
  .window {{ width: {width}px; height: {height}px; display: flex; flex-direction: column; overflow: hidden; }}
  .tabs, .bookmarks, .address, .taskbar {{ background: {chrome_bg}; font-size: 18px; line-height: 1.35;
    padding: 8px 14px; }}
  .tabs, .bookmarks {{ white-space: normal; }}
  .address {{ font-size: 16px; background: {accent}; white-space: nowrap; overflow: hidden; }}
  .body {{ display: flex; flex: 1; min-height: 0; position: relative; }}
  .side {{ width: 280px; background: {side}; padding: 12px; font-size: 16px; line-height: 1.45; overflow: hidden; }}
  .side-item {{ margin: 0 0 8px 0; }}
  main {{ flex: 1; padding: 22px 28px; font-size: 20px; line-height: 1.45; overflow: hidden; }}
  h1 {{ font-size: 28px; margin: 0 0 14px 0; }}
  p {{ margin: 0 0 14px 0; }}
  .overlay {{ position: absolute; top: 16%; right: 4%; width: 34%; background: {accent};
    border: 2px solid {chrome_bg}; padding: 12px; font-size: 16px; }}
  .ov-title {{ font-size: 18px; margin-bottom: 8px; }}
  .ov-line {{ margin: 0 0 6px 0; }}
  .taskbar {{ margin-top: auto; }}
</style>
</head>
<body>
  <div class="window">
    <div class="tabs">{tabs}</div>
    <div class="address">{address}</div>
    <div class="bookmarks">{bookmarks}</div>
    <div class="body">
      {side_html}
      <main>
        <h1>{title}</h1>
        {paragraphs}
      </main>
      {overlay_html}
    </div>
    <div class="taskbar">{taskbar}</div>
  </div>
</body>
</html>
"""
