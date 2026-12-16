"""CPU time of a full check versus a reused unchanged screen.

Uses a synthetic image, real OCR, and the real cascade. Prints counts only.
"""

from __future__ import annotations

import io
import json
import resource
import statistics
import sys
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402


def _cpu() -> float:
    """Process CPU plus exited child CPU. Tesseract runs as a child."""
    own = resource.getrusage(resource.RUSAGE_SELF)
    children = resource.getrusage(resource.RUSAGE_CHILDREN)
    return own.ru_utime + own.ru_stime + children.ru_utime + children.ru_stime


def _image():
    image = Image.new("RGB", (960, 540), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((40, 40, 920, 500), outline="black", width=2)
    draw.text((60, 70), "Linear algebra notes", fill="black")
    draw.text((60, 110), "eigenvalues and eigenvectors", fill="black")
    draw.text((60, 150), "problem set 4", fill="black")
    return image


def _pair(image) -> tuple[float, float, str | None]:
    def capture():
        return [image.copy()]

    app = server.create_app(token="bench", capture=capture)
    client = app.test_client()
    payload = {"subjects": ["Linear Algebra"], "todos": [{"text": "problem set"}]}
    headers = {"Authorization": "Bearer bench"}

    def post():
        sink = io.StringIO()
        with redirect_stdout(sink), redirect_stderr(sink):
            response = client.post("/classify", headers=headers, json=payload)
        body = response.get_json()
        if not isinstance(body, dict):
            return None, None
        label = body.get("label") if body.get("label") in ("on_task", "off_task", "ambiguous") else None
        return body.get("stage"), label

    started = _cpu()
    full_stage, full_label = post()
    full_cpu = _cpu() - started
    started = _cpu()
    reuse_stage, _reuse_label = post()
    reuse_cpu = _cpu() - started
    if full_stage == "cache" or reuse_stage != "cache":
        raise RuntimeError("shortcut_not_measured")
    return full_cpu, reuse_cpu, full_label


def main() -> int:
    image = _image()
    sink = io.StringIO()
    with redirect_stdout(sink), redirect_stderr(sink):
        _pair(image)
    samples = [_pair(image) for _ in range(3)]
    full = [item[0] for item in samples]
    reuse = [item[1] for item in samples]
    saved = [item[0] - item[1] for item in samples]
    payload = {
        "event": "shortcut_cpu",
        "samples": len(samples),
        "full_label": samples[-1][2],
        "full_cpu_ms": round(statistics.median(full) * 1000.0, 1),
        "reuse_cpu_ms": round(statistics.median(reuse) * 1000.0, 1),
        "saved_cpu_ms": round(statistics.median(saved) * 1000.0, 1),
    }
    print(json.dumps(payload), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
