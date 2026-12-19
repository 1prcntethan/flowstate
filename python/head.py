"""Logistic head on embedding features. Numpy only.

The weights file is produced by python/eval/train_head.py and is gitignored.
Screen text, embeddings, and per-check scores are not logged.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np

from embedder import DIM
from ocr_blocks import alpha_count
from session_profile import CATEGORIES

HEAD_PATH = Path(__file__).resolve().parent / "eval" / "out" / "cascade_head.json"
LABELS = ("on_task", "off_task", "ambiguous")
_BASE_FEATURES = (
    "log_words",
    "short_line_fraction",
    "monitors",
    "max_topic",
    "max_distraction",
    "max_score",
    "min_score",
    "mean_topic",
    "mean_distraction",
    "screen_topic",
    "screen_distraction",
    "domain",
    "allowed_fraction",
    "clear_study",
    "clear_distraction",
    "gap",
    "low_text",
)
_SCALAR_FEATURES = _BASE_FEATURES + tuple(f"proto_{name}" for name in CATEGORIES)
# A pool of the page blocks. Chrome is left out when the screen also has page text,
# so a bookmark strip cannot rewrite the screen embedding. Names stay stable.
_POOL_FEATURES = tuple(f"pool_{index:03d}" for index in range(DIM))
FEATURE_NAMES = _SCALAR_FEATURES + _POOL_FEATURES
_ENGLISH_HINTS = (" the ", " and ", " to ", " of ", " for ", " is ", " in ", " that ")


def non_english(text: object) -> bool:
    """True when the screen is mostly not English. Empty screens are not this case."""
    if not isinstance(text, str) or not text.strip():
        return False
    letters = [char for char in text if char.isalpha()]
    if len(letters) >= 8:
        latin = sum(1 for char in letters if "a" <= char.lower() <= "z")
        if latin / len(letters) < 0.5:
            return True
    if alpha_count(text) < 20:
        return False
    lowered = f" {text.lower()} "
    return not any(hint in lowered for hint in _ENGLISH_HINTS)


def short_line_fraction(text: object) -> float:
    """Share of lines with a few words. The lines themselves are not returned."""
    if not isinstance(text, str) or not text.strip():
        return 0.0
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines:
        return 0.0
    short = sum(1 for line in lines if len(line.split()) <= 4)
    return short / len(lines)


def pooled_embedding(monitors: list[dict]) -> np.ndarray:
    """One embedding of the page blocks. Chrome counts only when the screen has no page block."""
    chunks = []
    weights = []
    for monitor in monitors:
        raw = monitor.get("vectors")
        if raw is None:
            continue
        array = np.asarray(raw, dtype=np.float32)
        if array.size == 0:
            continue
        if array.ndim == 1:
            array = array.reshape(1, -1)
        vector = monitor.get("block_weights")
        if vector is None:
            weight = np.ones((array.shape[0],), dtype=np.float32)
        else:
            weight = np.asarray(vector, dtype=np.float32).reshape(-1)
            if weight.shape[0] != array.shape[0]:
                weight = np.ones((array.shape[0],), dtype=np.float32)
        chunks.append(array)
        weights.append(weight)
    if chunks:
        block = np.concatenate(chunks, axis=0)
        weight = np.concatenate(weights, axis=0)
        page = weight >= 0.99
        if bool(page.any()) and not bool(page.all()):
            chunks = [block[page]]
            weights = [weight[page]]
    if not chunks:
        return np.zeros((DIM,), dtype=np.float64)
    block = np.concatenate(chunks, axis=0)
    weight = np.concatenate(weights, axis=0)
    if block.shape[1] != DIM:
        fitted = np.zeros((block.shape[0], DIM), dtype=np.float32)
        width = min(DIM, block.shape[1])
        fitted[:, :width] = block[:, :width]
        block = fitted
    total = float(weight.sum())
    if total < 1e-6:
        mean = block.mean(axis=0)
    else:
        mean = (block * weight[:, None]).sum(axis=0) / total
    norm = float(np.linalg.norm(mean))
    if norm < 1e-12:
        return mean.astype(np.float64)
    return (mean / norm).astype(np.float64)


def screen_cosines(monitors: list[dict], profile, prototypes) -> tuple[float, float]:
    """One mean embedding of the screen against the session and the prototypes."""
    rows = []
    for monitor in monitors:
        raw = monitor.get("vectors")
        if raw is None:
            continue
        array = np.asarray(raw, dtype=np.float32)
        if array.size == 0:
            continue
        if array.ndim == 1:
            array = array.reshape(1, -1)
        rows.append(array.mean(axis=0))
    if not rows:
        return 0.0, 0.0
    screen = np.mean(np.stack(rows, axis=0), axis=0)
    norm = float(np.linalg.norm(screen))
    if norm < 1e-12:
        return 0.0, 0.0
    screen = screen / norm
    topic_vectors = np.asarray(getattr(profile, "vectors", np.zeros((0, 1), dtype=np.float32)), dtype=np.float32)
    if topic_vectors.size == 0:
        topic = 0.0
    else:
        if topic_vectors.ndim == 1:
            topic_vectors = topic_vectors.reshape(1, -1)
        weights = np.asarray(getattr(profile, "weights", np.ones(topic_vectors.shape[0])), dtype=np.float32).reshape(-1)
        topic = float((screen @ topic_vectors.T * weights).max())
    proto = np.asarray(getattr(prototypes, "vectors", np.zeros((0, 1), dtype=np.float32)), dtype=np.float32)
    if proto.size == 0:
        distraction = 0.0
    else:
        if proto.ndim == 1:
            proto = proto.reshape(1, -1)
        distraction = float((screen @ proto.T).max())
    return topic, distraction


def featurize(
    monitors: list[dict],
    profile,
    prototypes,
    allowed: object = None,
    thresholds: dict | None = None,
    foreground_app: object = None,
) -> np.ndarray:
    """One feature row. The monitor text is not copied into the vector."""
    from scorer import load_thresholds, prepare_monitors

    settings = thresholds if thresholds is not None else load_thresholds()
    prepared = prepare_monitors(monitors, profile, prototypes, allowed, settings, foreground_app)
    peaks = _category_peaks(monitors, prototypes)
    if not prepared:
        values = {name: 0.0 for name in _SCALAR_FEATURES}
        values["low_text"] = 1.0
        return _pack(values, np.zeros((DIM,), dtype=np.float64))
    words = sum(int(item["words"]) for item in prepared)
    line_text = "\n".join(item.get("text") if isinstance(item.get("text"), str) else "" for item in monitors)
    screen_topic, screen_distraction = screen_cosines(monitors, profile, prototypes)
    topics = [float(item["topic"]) for item in prepared]
    distractions = [float(item["distraction"]) for item in prepared]
    scores = [float(item["score"]) for item in prepared]
    allowed_n = sum(1 for item in prepared if item["header_allowed"])
    signals = {int(item["domain"]) for item in prepared if int(item["domain"]) != 0}
    if signals == {-1}:
        domain = -1.0
    elif signals == {1}:
        domain = 1.0
    else:
        domain = 0.0
    on_threshold = float(settings["on_threshold"])
    off_threshold = float(settings["off_threshold"])
    d_on_max = float(settings["d_on_max"])
    d_min = float(settings["d_min"])
    study_scores = []
    off_scores = []
    for item in prepared:
        if item["score"] >= on_threshold and item["distraction"] < d_on_max:
            study_scores.append(float(item["score"]))
        if item["score"] <= off_threshold and item["distraction"] >= d_min:
            off_scores.append(float(item["score"]))
    if study_scores and off_scores:
        gap = max(study_scores) - min(off_scores)
    else:
        gap = max(scores) - min(scores)
    values = {
        "log_words": math.log1p(words),
        "short_line_fraction": short_line_fraction(line_text),
        "monitors": float(len(prepared)),
        "max_topic": max(topics),
        "max_distraction": max(distractions),
        "max_score": max(scores),
        "min_score": min(scores),
        "mean_topic": sum(topics) / len(topics),
        "mean_distraction": sum(distractions) / len(distractions),
        "screen_topic": screen_topic,
        "screen_distraction": screen_distraction,
        "domain": domain,
        "allowed_fraction": allowed_n / len(prepared),
        "clear_study": 1.0 if study_scores else 0.0,
        "clear_distraction": 1.0 if off_scores else 0.0,
        "gap": gap,
        "low_text": 1.0 if words < int(settings["low_text_words"]) else 0.0,
    }
    for name in CATEGORIES:
        values[f"proto_{name}"] = peaks.get(name, 0.0)
    return _pack(values, pooled_embedding(monitors))


def _off_probability(probabilities) -> float | None:
    probs = np.asarray(probabilities, dtype=np.float64).reshape(-1)
    if probs.shape != (len(LABELS),):
        return None
    return float(probs[LABELS.index("off_task")])


# Held-out train templates: an abstaining screen whose best block is closer to the
# session than to a distraction, and whose on-task probability is at least this,
# is committed on task. The bar was chosen on that template CV, not on a test split.
ON_RECOVERY = 0.45
ON_RECOVERY_MARGIN = 0.05


def choose(scored: dict, probabilities, threshold: float, text: object, off_threshold: float | None = None) -> dict:
    """Prototype commit, else the head, else ambiguous. Low text and non-English stay ambiguous.

    When off_threshold is set, an off-task commit also needs P(off) at that bar.
    A prototype off-task commit below the bar becomes ambiguous instead.
    An abstaining screen can still commit on task when one block matches the session.
    """
    if non_english(text):
        return {"label": "ambiguous", "confidence": 0.5, "stage": "degraded", "reason": "undecided"}
    label = scored.get("label")
    if scored.get("committed") and label in ("on_task", "off_task"):
        if label == "off_task" and off_threshold is not None:
            p_off = _off_probability(probabilities)
            if p_off is not None and p_off + 1e-12 < float(off_threshold):
                return {"label": "ambiguous", "confidence": 0.5, "stage": "degraded", "reason": "undecided"}
        reason = scored.get("reason") if isinstance(scored.get("reason"), str) else "embedding match"
        return {"label": label, "confidence": 0.95, "stage": "embedding", "reason": reason}
    if scored.get("reason") == "low text":
        return {"label": "ambiguous", "confidence": 0.5, "stage": "degraded", "reason": "low text"}
    probs = np.asarray(probabilities, dtype=np.float64).reshape(-1)
    if probs.shape != (len(LABELS),):
        return {"label": "ambiguous", "confidence": 0.5, "stage": "degraded", "reason": "undecided"}
    index = int(probs.argmax())
    peak = float(probs[index])
    predicted = LABELS[index]
    cut = float(off_threshold) if predicted == "off_task" and off_threshold is not None else float(threshold)
    if predicted in ("on_task", "off_task") and peak + 1e-12 >= cut:
        return {"label": predicted, "confidence": peak, "stage": "head", "reason": "head"}
    margin = scored.get("best_margin")
    p_on = float(probs[LABELS.index("on_task")])
    p_off = float(probs[LABELS.index("off_task")])
    if (
        isinstance(margin, (int, float))
        and not isinstance(margin, bool)
        and float(margin) + 1e-12 >= ON_RECOVERY_MARGIN
        and p_on + 1e-12 >= ON_RECOVERY
        and p_on + 1e-12 >= p_off
    ):
        return {"label": "on_task", "confidence": p_on, "stage": "head", "reason": "head"}
    return {"label": "ambiguous", "confidence": 0.5, "stage": "degraded", "reason": "undecided"}


def fit_logistic(
    features,
    labels,
    *,
    l2: float,
    steps: int,
    lr: float,
    class_weight: bool,
    sample_weight=None,
    smooth: float = 0.0,
) -> tuple[np.ndarray, np.ndarray]:
    """Full-batch multinomial logistic regression. Deterministic given the same matrix.

    `smooth` is label smoothing in [0, 1). Zero leaves the targets as hard labels.
    """
    x = np.asarray(features, dtype=np.float64)
    y = np.asarray(labels, dtype=np.int64)
    count, width = x.shape
    classes = len(LABELS)
    weights = np.zeros((width, classes), dtype=np.float64)
    bias = np.zeros((classes,), dtype=np.float64)
    if sample_weight is None:
        sample = np.ones(count, dtype=np.float64)
    else:
        sample = np.asarray(sample_weight, dtype=np.float64).reshape(-1)
        if sample.shape[0] != count:
            raise ValueError("sample_weight")
    if class_weight:
        seen = np.bincount(y, minlength=classes).astype(np.float64)
        per_class = seen.sum() / np.maximum(seen, 1.0)
        per_class /= per_class.mean()
        sample = sample * per_class[y]
    sample = sample / sample.mean()
    for _ in range(steps):
        logits = x @ weights + bias
        logits -= logits.max(axis=1, keepdims=True)
        exp = np.exp(logits)
        prob = exp / exp.sum(axis=1, keepdims=True)
        eps = float(smooth)
        if eps < 0.0 or eps >= 1.0:
            raise ValueError("smooth")
        one_hot = np.full_like(prob, eps / classes)
        one_hot[np.arange(count), y] += 1.0 - eps
        grad = (prob - one_hot) * sample[:, None] / count
        weights -= lr * (x.T @ grad + (l2 / count) * weights)
        bias -= lr * grad.sum(axis=0)
    return weights, bias


def probabilities_for(features, weights, bias) -> np.ndarray:
    x = np.asarray(features, dtype=np.float64)
    logits = x @ weights + bias
    logits -= logits.max(axis=1, keepdims=True)
    exp = np.exp(logits)
    return exp / exp.sum(axis=1, keepdims=True)


class Head:
    def __init__(self, weights, bias, mean, std, threshold: float, off_threshold: float | None = None):
        self.weights = np.asarray(weights, dtype=np.float64)
        self.bias = np.asarray(bias, dtype=np.float64)
        self.mean = np.asarray(mean, dtype=np.float64)
        self.std = np.asarray(std, dtype=np.float64)
        self.threshold = float(threshold)
        self.off_threshold = None if off_threshold is None else float(off_threshold)

    def probabilities(self, features) -> np.ndarray:
        row = np.asarray(features, dtype=np.float64).reshape(-1)
        scaled = (row - self.mean) / self.std
        return probabilities_for(scaled.reshape(1, -1), self.weights, self.bias)[0]

    def decide(self, scored: dict, features, text: object) -> dict:
        return choose(scored, self.probabilities(features), self.threshold, text, off_threshold=self.off_threshold)


def save_head(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def load_head(path: Path = HEAD_PATH) -> Head | None:
    if not path.is_file():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("kind") != "logistic" or data.get("features") != list(FEATURE_NAMES):
        return None
    if data.get("labels") != list(LABELS):
        return None
    off_threshold = data.get("off_threshold")
    if isinstance(off_threshold, bool) or not isinstance(off_threshold, (int, float)):
        off_threshold = None
    return Head(data["weights"], data["bias"], data["mean"], data["std"], data["threshold"], off_threshold)


def _category_peaks(monitors: list[dict], prototypes) -> dict[str, float]:
    peaks = {name: 0.0 for name in CATEGORIES}
    vectors = getattr(prototypes, "vectors", None)
    categories = getattr(prototypes, "categories", None)
    if vectors is None or not categories:
        return peaks
    proto = np.asarray(vectors, dtype=np.float32)
    if proto.size == 0:
        return peaks
    blocks = []
    for monitor in monitors:
        raw = monitor.get("vectors")
        if raw is None:
            continue
        array = np.asarray(raw, dtype=np.float32)
        if array.size == 0:
            continue
        if array.ndim == 1:
            array = array.reshape(1, -1)
        weights = monitor.get("block_weights")
        if weights is not None:
            vector = np.asarray(weights, dtype=np.float32).reshape(-1)
            if vector.shape[0] == array.shape[0]:
                array = array * vector[:, None]
        blocks.append(array)
    if not blocks:
        return peaks
    stacked = np.concatenate(blocks, axis=0)
    sims = stacked @ proto.T
    best = sims.max(axis=0)
    for score, category in zip(best.tolist(), categories):
        if category in peaks:
            peaks[category] = max(peaks[category], float(score))
    return peaks


def _pack(values: dict[str, float], pool: np.ndarray) -> np.ndarray:
    scalars = np.asarray([float(values[name]) for name in _SCALAR_FEATURES], dtype=np.float64)
    vector = np.asarray(pool, dtype=np.float64).reshape(-1)
    if vector.shape[0] != DIM:
        fitted = np.zeros((DIM,), dtype=np.float64)
        width = min(DIM, vector.shape[0])
        fitted[:width] = vector[:width]
        vector = fitted
    return np.concatenate([scalars, vector])
