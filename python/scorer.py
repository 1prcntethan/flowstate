"""Score OCR blocks against a session profile. Thresholds come from the tune split.

Each monitor is scored on its own. A monitor whose header names an allowed
app, and whose score is below the on threshold, is set aside. If every
monitor is set aside, weak distraction evidence stays ambiguous and stronger
evidence is off task ("allowed only"). If one remaining monitor is clearly
on task and another is clearly off task, a small gap stays ambiguous
("mixed screen") and a wide gap commits off task. Otherwise the remaining
blocks are pooled. The domain nudge is applied only while the decision is
still ambiguous, so it cannot flip a committed label.

Returned reasons are a closed list. Block text and numeric scores are not
logged and are not included in the result.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from domains import contains_term, domain_signal
from ocr_blocks import alpha_count

THRESHOLDS_PATH = Path(__file__).resolve().parent / "thresholds.json"
_REQUIRED = (
    "top_k",
    "lambda",
    "delta",
    "on_threshold",
    "off_threshold",
    "d_min",
    "d_on_max",
    "close_gap",
    "low_text_words",
    "allowed_header_lines",
)


class ThresholdError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def load_thresholds(path: Path = THRESHOLDS_PATH) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("calibrated"), bool):
        raise ThresholdError("bad_thresholds")
    for key in _REQUIRED:
        if key not in data:
            raise ThresholdError("bad_thresholds")
    if int(data["top_k"]) < 1 or int(data["low_text_words"]) < 1:
        raise ThresholdError("bad_thresholds")
    if float(data["on_threshold"]) <= float(data["off_threshold"]):
        raise ThresholdError("bad_thresholds")
    return data


def _apply_block_weights(monitor: dict, topic_values: np.ndarray, distraction_values: np.ndarray):
    """Shrink chrome blocks so a bookmark strip cannot outvote the page."""
    weights = monitor.get("block_weights")
    if weights is None or topic_values.size == 0:
        return topic_values, distraction_values
    vector = np.asarray(weights, dtype=np.float32).reshape(-1)
    if vector.shape[0] != topic_values.shape[0] or vector.shape[0] != distraction_values.shape[0]:
        return topic_values, distraction_values
    return topic_values * vector, distraction_values * vector


def top_mean(values: np.ndarray, k: int) -> float:
    if values.size == 0:
        return 0.0
    ordered = np.sort(values)[::-1]
    chosen = ordered[: max(1, k)]
    return float(chosen.mean())


def combine(topic: float, distraction: float, lambda_: float) -> float:
    return float(topic) - float(lambda_) * float(distraction)


def block_scores(vectors, topic_vectors, topic_weights, prototype_vectors) -> tuple[np.ndarray, np.ndarray]:
    vectors = np.asarray(vectors, dtype=np.float32)
    if vectors.size == 0:
        empty = np.zeros((0,), dtype=np.float32)
        return empty, empty
    if vectors.ndim == 1:
        vectors = vectors.reshape(1, -1)
    topic_vectors = np.asarray(topic_vectors, dtype=np.float32)
    if topic_vectors.size == 0:
        topic = np.zeros((vectors.shape[0],), dtype=np.float32)
    else:
        if topic_vectors.ndim == 1:
            topic_vectors = topic_vectors.reshape(1, -1)
        weights = np.asarray(topic_weights, dtype=np.float32).reshape(-1)
        topic = (vectors @ topic_vectors.T * weights).max(axis=1)
    prototype_vectors = np.asarray(prototype_vectors, dtype=np.float32)
    if prototype_vectors.size == 0:
        distraction = np.zeros((vectors.shape[0],), dtype=np.float32)
    else:
        if prototype_vectors.ndim == 1:
            prototype_vectors = prototype_vectors.reshape(1, -1)
        distraction = (vectors @ prototype_vectors.T).max(axis=1)
    return topic, distraction


def _band(score: float, distraction: float, thresholds: dict) -> str | None:
    if score >= float(thresholds["on_threshold"]) and distraction < float(thresholds["d_on_max"]):
        return "on_task"
    if score <= float(thresholds["off_threshold"]) and distraction >= float(thresholds["d_min"]):
        return "off_task"
    return None


def decide(topic: float, distraction: float, words: int, domain: int, thresholds: dict) -> dict:
    """One pooled score. Domain is ignored once the band has committed."""
    if words < int(thresholds["low_text_words"]):
        return _result("ambiguous", "low text", False)
    score = combine(topic, distraction, float(thresholds["lambda"]))
    label = _band(score, distraction, thresholds)
    if label is None:
        nudged = score + float(thresholds["delta"]) * int(domain)
        label = _band(nudged, distraction, thresholds)
    if label is None:
        return _result("ambiguous", "embedding match", False)
    return _result(label, "embedding match", True)


def prepare_monitors(
    monitors: list[dict],
    profile,
    prototypes,
    allowed: object = None,
    thresholds: dict | None = None,
    foreground_app: object = None,
) -> list[dict]:
    """Per-monitor cosines and counts. Screen text is not copied into the result."""
    settings = thresholds if thresholds is not None else load_thresholds()
    terms = _allowed_terms(allowed)
    focused = _foreground_allowed(foreground_app, allowed)
    return [_prepare(item, profile, prototypes, settings, terms, focused) for item in monitors]


def score_check(
    monitors: list[dict],
    profile,
    prototypes,
    allowed: object = None,
    thresholds: dict | None = None,
    foreground_app: object = None,
) -> dict:
    settings = thresholds if thresholds is not None else load_thresholds()
    allowed_terms = _allowed_terms(allowed)
    focused = _foreground_allowed(foreground_app, allowed)
    prepared = [_prepare(item, profile, prototypes, settings, allowed_terms, focused) for item in monitors]
    return _decide_prepared(prepared, settings, focused)


def score_frozen(monitors: list[dict], thresholds: dict) -> dict:
    """Score monitors that already hold block cosines. No screen text."""
    prepared = []
    for item in monitors:
        topic = top_mean(item["topic_values"], int(thresholds["top_k"]))
        distraction = top_mean(item["distraction_values"], int(thresholds["top_k"]))
        prepared.append(
            {
                "words": int(item["words"]),
                "domain": int(item["domain"]),
                "header_allowed": bool(item["header_allowed"]),
                "topic_values": item["topic_values"],
                "distraction_values": item["distraction_values"],
                "topic": topic,
                "distraction": distraction,
                "score": combine(topic, distraction, float(thresholds["lambda"])),
            }
        )
    return _decide_prepared(prepared, thresholds)


def _decide_prepared(prepared: list[dict], settings: dict, foreground_allowed: bool = False) -> dict:
    words = sum(item["words"] for item in prepared)
    # Sparse OCR cannot name the app. A focused allowed app with nothing clearly
    # about the session uses the allowed-only rule instead of staying low text.
    sparse_allowed = foreground_allowed and not any(_clear_study(item, settings) for item in prepared)
    if words < int(settings["low_text_words"]) and not sparse_allowed:
        return _result("ambiguous", "low text", False)
    remaining = [item for item in prepared if not _allowed_only(item, settings)]
    if not remaining:
        distraction = max((item["distraction"] for item in prepared), default=0.0)
        if distraction < float(settings["d_min"]):
            return _result("ambiguous", "allowed only", False)
        return _result("off_task", "allowed only", True)
    study = [item for item in remaining if _clear_study(item, settings)]
    distraction_monitors = [item for item in remaining if _clear_distraction(item, settings)]
    if study and distraction_monitors:
        gap = max(item["score"] for item in study) - min(item["score"] for item in distraction_monitors)
        if gap < float(settings["close_gap"]):
            return _result("ambiguous", "mixed screen", False)
        return _result("off_task", "embedding match", True)
    topic_values = np.concatenate([item["topic_values"] for item in remaining]) if remaining else np.zeros((0,))
    distraction_values = np.concatenate([item["distraction_values"] for item in remaining]) if remaining else np.zeros((0,))
    topic = top_mean(topic_values, int(settings["top_k"]))
    distraction = top_mean(distraction_values, int(settings["top_k"]))
    domain = _pooled_domain(remaining)
    return decide(topic, distraction, words, domain, settings)


def monitor_features(monitor: dict, profile, prototypes, allowed: object, header_lines: int) -> dict:
    """Block cosines and counts for one monitor. The text is not kept."""
    settings = {"top_k": 1, "lambda": 1.0, "allowed_header_lines": header_lines}
    prepared = _prepare(monitor, profile, prototypes, settings, _allowed_terms(allowed))
    return {
        "topic_values": prepared["topic_values"],
        "distraction_values": prepared["distraction_values"],
        "words": prepared["words"],
        "domain": prepared["domain"],
        "header_allowed": prepared["header_allowed"],
    }


def _allowed_terms(allowed: object) -> list[str]:
    if not isinstance(allowed, list):
        return []
    return [item.strip() for item in allowed if isinstance(item, str) and item.strip()]


def _foreground_allowed(foreground_app: object, allowed: object) -> bool:
    from allowed_apps import foreground_matches_allowed

    return foreground_matches_allowed(foreground_app, allowed)


def _prepare(
    monitor: dict,
    profile,
    prototypes,
    thresholds: dict,
    allowed_terms: list[str],
    foreground_allowed: bool = False,
) -> dict:
    text = monitor.get("text") if isinstance(monitor.get("text"), str) else ""
    vectors = monitor.get("vectors")
    if vectors is None:
        vectors = np.zeros((0, 1), dtype=np.float32)
    topic_values, distraction_values = block_scores(
        vectors,
        getattr(profile, "vectors", np.zeros((0, 1), dtype=np.float32)),
        getattr(profile, "weights", np.zeros((0,), dtype=np.float32)),
        getattr(prototypes, "vectors", np.zeros((0, 1), dtype=np.float32)),
    )
    topic_values, distraction_values = _apply_block_weights(monitor, topic_values, distraction_values)
    topic = top_mean(topic_values, int(thresholds["top_k"]))
    distraction = top_mean(distraction_values, int(thresholds["top_k"]))
    lines = int(thresholds["allowed_header_lines"])
    header = "\n".join(text.splitlines()[:lines])
    header_allowed = bool(allowed_terms) and (
        foreground_allowed or any(contains_term(header, term) for term in allowed_terms)
    )
    return {
        "words": alpha_count(text),
        "header_allowed": header_allowed,
        "topic": topic,
        "distraction": distraction,
        "score": combine(topic, distraction, float(thresholds["lambda"])),
        "domain": domain_signal(text),
        "topic_values": topic_values,
        "distraction_values": distraction_values,
    }


def _allowed_only(monitor: dict, thresholds: dict) -> bool:
    if monitor["score"] >= float(thresholds["on_threshold"]):
        return False
    return bool(monitor.get("header_allowed"))


def _clear_study(monitor: dict, thresholds: dict) -> bool:
    return monitor["score"] >= float(thresholds["on_threshold"]) and monitor["distraction"] < float(thresholds["d_on_max"])


def _clear_distraction(monitor: dict, thresholds: dict) -> bool:
    return monitor["score"] <= float(thresholds["off_threshold"]) and monitor["distraction"] >= float(thresholds["d_min"])


def _pooled_domain(monitors: list[dict]) -> int:
    signals = {item["domain"] for item in monitors if item["domain"] != 0}
    if signals == {-1}:
        return -1
    if signals == {1}:
        return 1
    return 0


def _result(label: str, reason: str, committed: bool) -> dict:
    return {
        "label": label,
        "reason": reason,
        "committed": committed,
        "stage": "embedding" if committed else "abstain",
    }
