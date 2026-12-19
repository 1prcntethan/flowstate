"""Classify one check. A confident on-task prototype commit is kept.

An off-task prototype commit is kept only when the head's off-task
probability clears its bar. Otherwise the trained head decides when its
probability clears the threshold. Anything left over is ambiguous with
confidence 0.5. Reasons are a closed list and never quote screen text.
"""

import re

from safe_log import log_event

LABELS = ("on_task", "off_task", "ambiguous")
TEXT_MAX = 100
TODO_MAX_COUNT = 10
SUBJECT_MAX_COUNT = 10
ALLOWED_MAX_COUNT = 20
UNTRUSTED_OPEN = "<untrusted_screen_text>"
UNTRUSTED_CLOSE = "</untrusted_screen_text>"

CLOSED_REASONS = (
    "embedding match",
    "allowed only",
    "low text",
    "mixed screen",
    "undecided",
    "head",
)
EMBED_CONFIDENCE = 0.95

_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


def clean_context(value: object, limit: int = TEXT_MAX) -> str:
    if not isinstance(value, str):
        return ""
    text = _CONTROL.sub(" ", value).replace(UNTRUSTED_OPEN, " ").replace(UNTRUSTED_CLOSE, " ")
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit]


def sanitize_subjects(subjects: object) -> list[str]:
    if not isinstance(subjects, list):
        return []
    cleaned: list[str] = []
    for item in subjects[:SUBJECT_MAX_COUNT]:
        text = clean_context(item)
        if text:
            cleaned.append(text)
    return cleaned


def sanitize_allowed(allowed: object) -> list[str]:
    if not isinstance(allowed, list):
        return []
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in allowed[:ALLOWED_MAX_COUNT]:
        text = clean_context(item, 60)
        if len(text) < 2:
            continue
        key = text.casefold()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(text)
    return cleaned


def sanitize_todos(todos: object) -> list[str]:
    if not isinstance(todos, list):
        return []
    cleaned: list[str] = []
    for item in todos[:TODO_MAX_COUNT]:
        raw = item.get("text") if isinstance(item, dict) else ""
        text = clean_context(raw)
        if text:
            cleaned.append(text)
    return cleaned


def _result(
    label: str,
    confidence: float,
    reason: str,
    source: str,
    fallback_stage: str | None,
    stage: str,
) -> dict:
    if reason not in CLOSED_REASONS:
        reason = "embedding match" if source == "embedding" else "undecided"
    if label == "ambiguous":
        confidence = 0.5
    return {
        "label": label,
        "confidence": confidence,
        "reason": reason,
        "source": source,
        "fallbackStage": fallback_stage,
        "stage": stage,
    }


def _undecided() -> dict:
    return _result("ambiguous", 0.5, "undecided", "fallback", "none", "degraded")


_STORE = None


def _session_store():
    global _STORE
    if _STORE is None:
        from session_profile import SessionProfiles

        _STORE = SessionProfiles()
    return _STORE


def _embed_monitors(
    ocr_text: object,
    subjects: object,
    todos: object,
    allowed: object = None,
    foreground_app: object = None,
):
    """One embed of the screen blocks. The text is not logged."""
    from allowed_apps import blocks_for_scoring
    from ocr_blocks import split_monitors

    store = _session_store()
    prototypes = store.prototypes()
    profile = store.profile(subjects, todos)
    text = ocr_text if isinstance(ocr_text, str) else ""
    monitors = []
    for monitor, body in split_monitors(text):
        blocks = blocks_for_scoring(f"[monitor {monitor}]\n{body}", allowed, foreground_app)
        texts = [block["text"] for block in blocks]
        weights = [float(block.get("weight", 1.0)) for block in blocks]
        vectors = store._embedder.embed(texts) if texts else store._embedder.embed([])
        monitors.append({"monitor": monitor, "text": body, "vectors": vectors, "block_weights": weights})
    return monitors, profile, prototypes, text


def score_screen(
    ocr_text: object,
    subjects: object,
    todos: object,
    allowed: object = None,
    foreground_app: object = None,
) -> dict:
    """Embed and score. Raises EmbedderUnavailable when the model cannot load."""
    from scorer import score_check

    allowed = sanitize_allowed(allowed)
    monitors, profile, prototypes, _text = _embed_monitors(ocr_text, subjects, todos, allowed, foreground_app)
    return score_check(monitors, profile, prototypes, allowed, foreground_app=foreground_app)


def analyze_screen(
    ocr_text: object,
    subjects: object,
    todos: object,
    allowed: object = None,
    foreground_app: object = None,
):
    """Score plus the head's feature row. Features are not returned to the client."""
    from head import featurize
    from scorer import score_check

    allowed = sanitize_allowed(allowed)
    monitors, profile, prototypes, text = _embed_monitors(ocr_text, subjects, todos, allowed, foreground_app)
    scored = score_check(monitors, profile, prototypes, allowed, foreground_app=foreground_app)
    features = featurize(monitors, profile, prototypes, allowed, foreground_app=foreground_app)
    scored = dict(scored)
    scored["best_margin"] = _best_block_margin(monitors, profile, prototypes)
    return scored, features, text


def _best_block_margin(monitors, profile, prototypes) -> float:
    """Best block topic-minus-distraction. The block text is not returned."""
    from scorer import block_scores

    best = None
    for monitor in monitors:
        vectors = monitor.get("vectors")
        if vectors is None:
            continue
        topic, distraction = block_scores(
            vectors,
            getattr(profile, "vectors", []),
            getattr(profile, "weights", []),
            getattr(prototypes, "vectors", []),
        )
        if topic.size == 0:
            continue
        margin = float((topic - distraction).max())
        best = margin if best is None else max(best, margin)
    return 0.0 if best is None else best


def _apply_decision(decision: dict) -> dict:
    stage = decision.get("stage")
    label = decision.get("label")
    if stage == "embedding" and label in ("on_task", "off_task"):
        return _result(label, EMBED_CONFIDENCE, str(decision.get("reason") or ""), "embedding", None, "embedding")
    if stage == "head" and label in ("on_task", "off_task"):
        confidence = decision.get("confidence")
        if isinstance(confidence, bool) or not isinstance(confidence, (int, float)):
            confidence = 0.9
        return _result(label, float(confidence), "head", "head", None, "head")
    reason = decision.get("reason") if decision.get("reason") in CLOSED_REASONS else "undecided"
    return _result("ambiguous", 0.5, str(reason), "fallback", "none", "degraded")


_HEAD_READY = False
_HEAD_MODEL = None


def _cached_head():
    global _HEAD_READY, _HEAD_MODEL
    if _HEAD_READY:
        return _HEAD_MODEL
    _HEAD_READY = True
    from head import load_head

    model = load_head()
    if model is None:
        try:
            from eval.train_head import ensure_head

            model = ensure_head()
        except Exception as exc:
            log_event("head_unavailable", error=type(exc).__name__)
            model = None
    _HEAD_MODEL = model
    return model


def _head_decision(head, scored: dict, features, text: object, ocr_text, subjects, todos, allowed) -> dict | None:
    if callable(head):
        raw = head(ocr_text, subjects, todos, allowed)
        if isinstance(raw, dict) and raw.get("committed") and raw.get("label") in ("on_task", "off_task"):
            return {
                "label": raw["label"],
                "confidence": raw.get("confidence", 0.9),
                "stage": "head",
                "reason": "head",
            }
        return {"label": "ambiguous", "confidence": 0.5, "stage": "degraded", "reason": "undecided"}
    from head import choose

    model = head if head is not None else _cached_head()
    if model is None or features is None:
        return choose(scored, [0.0, 0.0, 1.0], 2.0, text)
    return model.decide(scored, features, text)


def _finish(result: dict) -> dict:
    log_event("classified", label=result["label"], source=result["source"], stage=result["stage"])
    return result


def classify_screen(
    ocr_text: object,
    subjects: object = None,
    todos: object = None,
    *,
    allowed: object = None,
    foreground_app: object = None,
    score=None,
    head=None,
) -> dict:
    """Prototype commit, else the trained head. An uncommitted head stays ambiguous."""
    subjects = subjects or []
    todos = todos or []
    allowed = sanitize_allowed(allowed)
    if not isinstance(foreground_app, str):
        foreground_app = None
    features = None
    text = ocr_text if isinstance(ocr_text, str) else ""
    if score is not None:
        scored = score(ocr_text, subjects, todos, allowed)
    else:
        from embedder import EmbedderUnavailable

        try:
            scored, features, text = analyze_screen(ocr_text, subjects, todos, allowed, foreground_app)
        except EmbedderUnavailable as exc:
            log_event("embedder_unavailable", error=getattr(exc, "code", "model_load_failed"))
            scored = None
    if score is None and isinstance(text, str):
        from head import non_english

        if non_english(text):
            return _finish(_result("ambiguous", 0.5, "undecided", "fallback", "none", "degraded"))
    committed = isinstance(scored, dict) and scored.get("committed") and scored.get("label") in ("on_task", "off_task")
    # An injected scorer has no feature row, so its commit stands. A live
    # off-task commit still has to clear the head's off-task bar.
    live_off = committed and score is None and head is not False and scored.get("label") == "off_task"
    if committed and not live_off:
        result = _result(
            scored["label"],
            EMBED_CONFIDENCE,
            str(scored.get("reason") or ""),
            "embedding",
            None,
            "embedding",
        )
        return _finish(result)
    if head is not False and (head is not None or score is None):
        decision = _head_decision(head, scored if isinstance(scored, dict) else {}, features, text, ocr_text, subjects, todos, allowed)
        if decision is not None:
            return _finish(_apply_decision(decision))
    if committed:
        result = _result(
            scored["label"],
            EMBED_CONFIDENCE,
            str(scored.get("reason") or ""),
            "embedding",
            None,
            "embedding",
        )
        return _finish(result)
    return _finish(_undecided())
