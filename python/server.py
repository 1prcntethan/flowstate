"""Local capture -> OCR -> classify server. Screenshots never touch disk."""

import hashlib
import hmac
import json
import os
import platform
import sys
import threading

from flask import Flask, jsonify, request

from allowed_apps import foreground_matches_allowed
from classifier import classify_screen, sanitize_allowed
from foreground import foreground_app_name
from ocr_blocks import OCR_TIMEOUT_SEC, ocr_images
from safe_log import log_event
from screen_cache import ScreenCache, screen_fingerprints

SUPPORTED_PYTHON = {(3, 11), (3, 12)}


def python_is_supported(version: tuple[int, int] | None = None) -> bool:
    if version is None:
        version = sys.version_info[:2]
    return version in SUPPORTED_PYTHON


def resolve_tesseract(
    resources_dir: str | None = None,
    platform_name: str | None = None,
) -> dict:
    """Find a bundled Tesseract binary and tessdata, or leave the binary to PATH."""
    system = platform_name or platform.system()
    resources = resources_dir
    if resources is None:
        resources = os.environ.get("FLOWSTATE_RESOURCES_DIR", "")
    resources = resources.strip()

    cmd = _bundled_binary(resources, system)
    explicit = os.environ.get("FLOWSTATE_TESSERACT_CMD", "").strip()
    if explicit and os.path.isfile(explicit):
        cmd = explicit

    tessdata = _tessdata_beside(cmd) or _bundled_tessdata(resources)
    prefix = os.path.dirname(tessdata) if tessdata else None
    return {"cmd": cmd, "tessdata": tessdata, "tessdata_prefix": prefix}


def _binary_names(system: str) -> tuple[str, ...]:
    if system == "Windows":
        return ("tesseract.exe", "tesseract")
    return ("tesseract", "tesseract.exe")


def _bundled_binary(resources: str, system: str) -> str | None:
    if not resources:
        return None
    base = os.path.join(resources, "tesseract")
    for name in _binary_names(system):
        candidate = os.path.join(base, name)
        if os.path.isfile(candidate):
            return candidate
    return None


def _bundled_tessdata(resources: str) -> str | None:
    if not resources:
        return None
    tessdata = os.path.join(resources, "tesseract", "tessdata")
    if os.path.isdir(tessdata):
        return tessdata
    return None


def _tessdata_beside(cmd: str | None) -> str | None:
    if not cmd:
        return None
    tessdata = os.path.join(os.path.dirname(cmd), "tessdata")
    if os.path.isdir(tessdata):
        return tessdata
    return None


def configure_tesseract(
    resources_dir: str | None = None,
    platform_name: str | None = None,
) -> dict:
    resolved = resolve_tesseract(resources_dir, platform_name)
    import pytesseract

    pytesseract.pytesseract.tesseract_cmd = resolved["cmd"] or "tesseract"
    if resolved["tessdata_prefix"]:
        os.environ["TESSDATA_PREFIX"] = resolved["tessdata_prefix"]
    return resolved


def real_monitors(monitors: list) -> list:
    """mss puts the combined desktop at index 0. Capture every real display."""
    if len(monitors) > 1:
        return list(monitors[1:])
    return list(monitors)


def capture_from_sct(sct):
    """One RGB image per real monitor. The caller closes them. Nothing is written."""
    from PIL import Image

    monitors = real_monitors(list(sct.monitors))
    if not monitors:
        raise RuntimeError("no_monitors")
    images = []
    for mon in monitors:
        raw = sct.grab(mon)
        images.append(Image.frombytes("RGB", raw.size, raw.rgb))
    return images


def take_screenshot():
    import mss

    with mss.mss() as sct:
        return capture_from_sct(sct)


def ocr_image(img) -> str:
    """OCR one image to a string. Prefer ocr_images for a monitor list."""
    import pytesseract

    text = pytesseract.image_to_string(img)
    if not isinstance(text, str):
        return ""
    return text


def close_images(images) -> None:
    items = images if isinstance(images, list) else [images]
    for image in items:
        closer = getattr(image, "close", None)
        if callable(closer):
            closer()


# macOS returns a near-solid placeholder when Screen Recording is off.
# A real desktop has far more than a handful of colors, even in dark mode.
BLANK_MAX_UNIQUE = 12
BLANK_DOMINANT = 0.98


def image_looks_blank(image) -> bool:
    """True when a sampled image is almost one color. Does not keep pixels."""
    size = getattr(image, "size", None)
    getpixel = getattr(image, "getpixel", None)
    if not (isinstance(size, tuple) and len(size) == 2 and callable(getpixel)):
        return False
    width, height = size
    if not isinstance(width, int) or not isinstance(height, int) or width < 2 or height < 2:
        return False
    step_x = max(1, width // 48)
    step_y = max(1, height // 48)
    counts: dict[object, int] = {}
    total = 0
    try:
        for y in range(0, height, step_y):
            for x in range(0, width, step_x):
                pixel = getpixel((x, y))
                key = pixel if isinstance(pixel, int) else tuple(pixel[:3])
                counts[key] = counts.get(key, 0) + 1
                total += 1
    except Exception:
        return False
    if total == 0:
        return False
    dominant = max(counts.values())
    return len(counts) <= BLANK_MAX_UNIQUE and (dominant / total) >= BLANK_DOMINANT


def capture_looks_blank(images) -> bool:
    if images is None:
        return False
    items = images if isinstance(images, list) else [images]
    if not items:
        return False
    return all(image_looks_blank(image) for image in items)


def with_check_debug(result: dict, ocr_result, blank: bool) -> dict:
    """Attach privacy-safe check diagnostics. Screen text is never copied."""
    out = dict(result)
    blocks = None
    words = None
    if isinstance(ocr_result, dict):
        try:
            blocks = int(ocr_result.get("block_count") or 0)
        except (TypeError, ValueError):
            blocks = 0
        try:
            words = int(ocr_result.get("word_count") or 0)
        except (TypeError, ValueError):
            words = 0
    out["ocrBlocks"] = blocks
    out["ocrWords"] = words
    out["captureBlank"] = bool(blank)
    return out


def _with_timeout(fn, timeout: float):
    from concurrent.futures import ThreadPoolExecutor
    from concurrent.futures import TimeoutError as FutureTimeout

    pool = ThreadPoolExecutor(max_workers=1)
    future = pool.submit(fn)
    try:
        return future.result(timeout=timeout)
    except FutureTimeout as exc:
        raise TimeoutError("ocr_timeout") from exc
    finally:
        pool.shutdown(wait=False, cancel_futures=True)


def ocr_result_text(result) -> str:
    if isinstance(result, dict):
        text = result.get("text")
        return text if isinstance(text, str) else ""
    if isinstance(result, str):
        return result
    return ""


def tokens_match(expected: str, presented: str) -> bool:
    if not expected or not presented:
        return False
    return hmac.compare_digest(
        hashlib.sha256(expected.encode("utf-8")).digest(),
        hashlib.sha256(presented.encode("utf-8")).digest(),
    )


def presented_token(header: str | None) -> str:
    if not header:
        return ""
    scheme, _, rest = header.partition(" ")
    if scheme.lower() != "bearer":
        return ""
    return rest.strip()


def configured_port() -> int:
    raw = os.environ.get("FLOWSTATE_SIDECAR_PORT", "").strip()
    if not raw:
        return 0
    port = int(raw)
    if port < 0 or port > 65535:
        raise ValueError("bad port")
    return port


def readiness_line(port: int) -> str:
    return json.dumps(
        {"event": "ready", "host": "127.0.0.1", "port": port},
        separators=(",", ":"),
    )


def bind_server(app: Flask, port: int = 0):
    from werkzeug.serving import make_server

    if port < 0 or port > 65535:
        raise ValueError("bad port")
    return make_server("127.0.0.1", port, app, threaded=True)


def _ambiguous() -> dict:
    return {
        "label": "ambiguous",
        "confidence": 0.5,
        "reason": "undecided",
        "source": "fallback",
        "fallbackStage": "none",
        "stage": "degraded",
    }


def _session_id(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = value.strip()
    if not cleaned or len(cleaned) > 80:
        return None
    return cleaned


def create_app(
    token: str,
    capture=None,
    ocr=None,
    classify=None,
    ocr_timeout: float | None = None,
    memory: ScreenCache | None = None,
    profiles=None,
) -> Flask:
    app = Flask(__name__)
    app.config["SIDECAR_TOKEN"] = token or ""
    timeout = OCR_TIMEOUT_SEC if ocr_timeout is None else ocr_timeout
    cache = memory if memory is not None else ScreenCache()
    holder = {"id": None, "subjects": [], "todos": [], "allowed": []}
    classify_lock = threading.Lock()

    def session_profiles():
        if profiles is not None:
            return profiles
        from classifier import _session_store

        return _session_store()

    def remember_session(session_id: str, subjects: list, todos: list, allowed: list) -> None:
        holder["id"] = session_id
        holder["subjects"] = subjects
        holder["todos"] = todos
        holder["allowed"] = allowed

    def forget_session() -> None:
        holder["id"] = None
        holder["subjects"] = []
        holder["todos"] = []
        holder["allowed"] = []
        cache.clear()
        try:
            session_profiles().clear()
        except Exception:
            log_event("session_end", error="profile_clear_failed")

    def do_capture():
        return (capture or take_screenshot)()

    def do_ocr(images):
        if ocr is not None:
            return ocr(images)
        return ocr_images(images if isinstance(images, list) else [images])

    def do_classify(text: str, subjects, todos, allowed=None, foreground_app=None) -> dict:
        fn = classify or classify_screen
        if classify is None:
            return classify_screen(text, subjects, todos, allowed=allowed, foreground_app=foreground_app)
        return fn(text, subjects, todos, allowed)

    def focused_app() -> str | None:
        try:
            return foreground_app_name()
        except Exception:
            return None

    @app.before_request
    def require_token():
        if not tokens_match(app.config["SIDECAR_TOKEN"], presented_token(request.headers.get("Authorization"))):
            return jsonify({"error": "unauthorized"}), 401
        return None

    @app.post("/session/start")
    def session_start():
        from classifier import sanitize_allowed, sanitize_subjects, sanitize_todos

        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            payload = {}
        session_id = _session_id(payload.get("sessionId"))
        if session_id is None:
            return jsonify({"ok": False, "expansion": "off"}), 400
        subjects = sanitize_subjects(payload.get("subjects"))
        todos = [{"text": text} for text in sanitize_todos(payload.get("todos"))]
        allowed = sanitize_allowed(payload.get("allowed"))
        forget_session()
        remember_session(session_id, subjects, todos, allowed)
        try:
            session_profiles().profile(subjects, todos)
        except Exception as exc:
            log_event("session_start", expansion="off", error=type(exc).__name__)
        else:
            log_event("session_start", expansion="off")
        return jsonify({"ok": True, "expansion": "off"})

    @app.post("/session/end")
    def session_end():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            payload = {}
        session_id = _session_id(payload.get("sessionId"))
        if session_id is None:
            return jsonify({"ok": False}), 400
        if holder["id"] is not None and session_id != holder["id"]:
            return jsonify({"ok": False}), 409
        forget_session()
        log_event("session_end")
        return jsonify({"ok": True})

    @app.get("/health")
    def health():
        from embedder import probe_embedder

        return jsonify({"status": "ok", "embedder": probe_embedder()})

    @app.post("/classify")
    def classify_route():
        if not classify_lock.acquire(blocking=False):
            log_event("classify_busy")
            return jsonify({"error": "busy"}), 429
        try:
            return _classify_body()
        finally:
            classify_lock.release()

    def _classify_body():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            payload = {}
        subjects = payload.get("subjects") if isinstance(payload.get("subjects"), list) else []
        todos = payload.get("todos") if isinstance(payload.get("todos"), list) else []
        allowed = sanitize_allowed(payload.get("allowed") if isinstance(payload.get("allowed"), list) else [])
        away = payload.get("away") is True
        images = None
        ocr_result = None
        blank = False
        focused = focused_app()
        matched = foreground_matches_allowed(focused, allowed)
        try:
            images = do_capture()
            blank = capture_looks_blank(images)
            prints = screen_fingerprints(images)
            cached = cache.reuse(prints, subjects, todos, away, allowed, matched)
            if cached is not None:
                result = cached
            else:
                try:
                    ocr_result = _with_timeout(lambda: do_ocr(images), timeout)
                except TimeoutError:
                    log_event("capture_failed", error="ocr_timeout")
                    result = with_check_debug(_ambiguous(), ocr_result, blank)
                else:
                    if isinstance(ocr_result, dict):
                        log_event(
                            "ocr",
                            blocks=int(ocr_result.get("block_count") or 0),
                            words=int(ocr_result.get("word_count") or 0),
                            blank=1 if blank else 0,
                        )
                    result = do_classify(ocr_result_text(ocr_result), subjects, todos, allowed, focused)
                    result = with_check_debug(result, ocr_result, blank)
                    cache.remember(prints, subjects, todos, result, allowed, matched)
        except Exception as exc:
            log_event("capture_failed", error=type(exc).__name__)
            # A failed grab is the same user-facing problem as a blank frame:
            # the checker never saw the desktop.
            result = with_check_debug(_ambiguous(), ocr_result, True)
        finally:
            if images is not None:
                close_images(images)
        log_event(
            "classified",
            label=result.get("label"),
            source=result.get("source"),
            fallbackStage=result.get("fallbackStage"),
            stage=result.get("stage") if isinstance(result.get("stage"), str) else None,
        )
        return jsonify(result)

    return app


def main() -> int:
    if not python_is_supported():
        log_event(
            "error",
            error="unsupported_python",
            python=".".join(str(part) for part in sys.version_info[:3]),
        )
        return 1
    token = os.environ.get("FLOWSTATE_SIDECAR_TOKEN", "").strip()
    if not token:
        log_event("error", error="missing_token")
        return 1
    try:
        port = configured_port()
    except ValueError:
        log_event("error", error="bad_port")
        return 1
    configure_tesseract()
    app = create_app(token)
    try:
        httpd = bind_server(app, port)
    except OSError:
        log_event("error", error="bind_failed")
        return 1
    print(readiness_line(httpd.server_port), flush=True)
    try:
        httpd.serve_forever()
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
