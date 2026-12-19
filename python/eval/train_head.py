"""Train one cascade head on the v2 tune split and the realistic train templates.

Realistic test templates, the v2 test split, the unseen-subject split,
dataset_messy.json, and the family holdout are not used to fit weights or to
pick a threshold. L2 and the realistic class weight are chosen by
leave-one-template-out on the train templates. The threshold is then chosen
on the full tune split. The head commits only when that tune operating point
is at least 95% accurate. An ambiguous screen is never called off task, and a
studying screen on the v2 tune split is never called off task. A combined fit
may give up four points of v2 tune accuracy when that buys realistic accuracy.
Off-task commits use a separate, higher probability bar. Weights go to a
gitignored file.
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from classifier import analyze_screen  # noqa: E402
from eval.metrics import held_out_split, metric_report  # noqa: E402
from eval.run_eval import DATASET_PATH, load_dataset  # noqa: E402
from head import (  # noqa: E402
    FEATURE_NAMES,
    HEAD_PATH,
    LABELS,
    choose,
    fit_logistic,
    non_english,
    probabilities_for,
    save_head,
)

STEPS = 700
LR = 0.8
L2_GRID = (0.05, 0.5, 2.0, 5.0, 20.0)
THRESHOLDS = tuple(round(0.50 + 0.05 * step, 2) for step in range(9))
OFF_THRESHOLDS = tuple(round(0.55 + 0.05 * step, 2) for step in range(9))
INFLUENCES = (1.0, 0.5, 0.25, 0.1, 0.05)
# Four points is the most v2 tune accuracy a combined fit may give up.
V2_ACCURACY_ALLOWANCE = 0.04
REALISTIC_PATH = Path(__file__).resolve().parent / "dataset_realistic.json"


def tune_rows(rows: list[dict]) -> list[dict]:
    tune, _test = held_out_split(rows)
    return tune


def realistic_train_rows(path: Path = REALISTIC_PATH) -> list[dict]:
    """Train templates only. Held-out subjects and test templates are refused."""
    if not path.is_file():
        return []
    rows = load_dataset(path)
    train = [row for row in rows if row.get("split") == "train"]
    test_templates = {row.get("template") for row in rows if row.get("split") == "test"}
    train_templates = {row.get("template") for row in train}
    if train_templates & test_templates:
        raise RuntimeError("template_leak")
    unseen_subjects = {
        subject
        for row in rows
        if row.get("split") == "unseen" or row.get("subject_group") == "unseen"
        for subject in (row.get("subjects") or [])
    }
    for row in train:
        if any(subject in unseen_subjects for subject in (row.get("subjects") or [])):
            raise RuntimeError("subject_leak")
    from eval.gen_screens.broad_train import HOLDOUT_SUBJECTS, HOLDOUT_TEMPLATES, train_rows

    extra = train_rows()
    if any(row.get("template") in HOLDOUT_TEMPLATES or row.get("template") in test_templates for row in extra):
        raise RuntimeError("template_leak")
    if any(subject in unseen_subjects or subject in HOLDOUT_SUBJECTS for row in extra for subject in (row.get("subjects") or [])):
        raise RuntimeError("subject_leak")
    return train + extra


def combined_training_rows(v2_rows: list[dict] | None = None) -> tuple[list[dict], list[dict]]:
    """v2 tune rows plus realistic train templates. Returns (train, v2_test)."""
    source = v2_rows if v2_rows is not None else load_dataset(DATASET_PATH)
    tune, test = held_out_split(source)
    if {row["id"] for row in tune} & {row["id"] for row in test}:
        raise RuntimeError("split_overlap")
    extra = realistic_train_rows()
    test_ids = {row["id"] for row in test}
    if any(row.get("id") in test_ids for row in extra):
        raise RuntimeError("test_row_in_training")
    return tune + extra, test


def _standardize(features: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    mean = features.mean(axis=0)
    std = features.std(axis=0)
    std = np.where(std < 1e-6, 1.0, std)
    return (features - mean) / std, mean, std


def _committed(rows: list[dict]) -> list[dict]:
    return [row for row in rows if row["stage"] in ("embedding", "head")]


def ambiguous_called_off(rows: list[dict]) -> int:
    """Ambiguous screens predicted off task. Those commits are not allowed."""
    return sum(1 for row in rows if row.get("expected") == "ambiguous" and row.get("predicted") == "off_task")


def _legal(report: dict, rows: list[dict]) -> bool:
    committed = _committed(rows)
    if not committed:
        return False
    if ambiguous_called_off(rows) > 0:
        return False
    correct = sum(1 for row in committed if row["expected"] == row["predicted"])
    commit_accuracy = correct / len(committed)
    return (
        commit_accuracy + 1e-12 >= 0.95
        and float(report["off_task_precision"]) + 1e-12 >= 0.95
        and float(report["false_off_task_rate"]) <= 0.02 + 1e-12
        and int(report["injection_flips"]) == 0
    )


def _resolution(rows: list[dict]) -> float:
    if not rows:
        return 0.0
    return len(_committed(rows)) / len(rows)


def _score_threshold(
    items: list[dict],
    matrix: np.ndarray,
    threshold: float,
    off_threshold: float | None = None,
) -> list[dict]:
    scored = []
    for item, probs in zip(items, matrix):
        decision = choose(item["scored"], probs, threshold, item["text"], off_threshold=off_threshold)
        scored.append(
            {
                "expected": item["expected"],
                "predicted": decision["label"],
                "category": item["category"],
                "stage": decision["stage"],
                "group": item["group"],
            }
        )
    return scored


def train_on_tune(rows: list[dict] | None = None, *, write: bool = True) -> dict:
    """Fit on tune rows and pick the threshold there. Returns aggregate counts only."""
    if rows is None:
        tune, test = combined_training_rows()
    else:
        tune, test = held_out_split(rows)
    tune_ids = {row["id"] for row in tune}
    test_ids = {row["id"] for row in test}
    if tune_ids & test_ids:
        raise RuntimeError("split_overlap")
    items = []
    for row in tune:
        if row["id"] in test_ids:
            raise RuntimeError("test_row_in_training")
        scored, features, text = analyze_screen(row["ocr_text"], row["subjects"], row["todos"], row.get("allowed"))
        items.append(
            {
                "expected": row["expected_label"],
                "category": row["category"],
                "scored": scored,
                "text": text,
                "features": features,
                "group": "realistic" if str(row.get("id", "")).startswith("realistic-") else "v2",
                "id": str(row.get("id", "")),
                "template": str(row.get("template") or ""),
                "english": not non_english(text),
            }
        )
    _ = test_ids
    best = _select(items)
    if best is None:
        raise RuntimeError("no_fit")
    summary = {
        "legal": bool(best["legal"]),
        "realistic_influence": best.get("influence", 0.0),
        "tune_n": len(tune),
        "test_n_excluded": len(test),
        "realistic_train_n": sum(1 for row in tune if str(row.get("id", "")).startswith("realistic-")),
        "ambiguous_called_off": best.get("ambiguous_called_off", 0),
        "resolution": best["resolution"],
        "v2_resolution": best.get("v2_resolution", 0.0),
        "v2_accuracy": best.get("v2_accuracy", 0.0),
        "threshold": best["threshold"],
        "off_threshold": best.get("off_threshold", best["threshold"]),
        "l2": best["l2"],
        "class_weight": best["class_weight"],
        "commit_accuracy": best["commit_accuracy"],
        "head_commit_accuracy": best.get("head_commit_accuracy", 0.0),
        "off_task_precision": best["off_task_precision"],
        "false_off_task_rate": best["false_off_task_rate"],
        "v2_false_off": best.get("v2_false_off", 0.0),
        "injection_flips": best["injection_flips"],
        "accuracy": best["accuracy"],
        "cv_accuracy": best.get("cv_accuracy", 0.0),
        "cv_original_accuracy": best.get("cv_original_accuracy", 0.0),
        "cv_synth_accuracy": best.get("cv_synth_accuracy", 0.0),
        "cv_false_off": best.get("cv_false_off", 0.0),
        "cv_ambiguous_called_off": best.get("cv_ambiguous_called_off", 0),
        "cv_folds": best.get("cv_folds", 0),
    }
    if write and best["legal"]:
        save_head(
            HEAD_PATH,
            {
                "version": 1,
                "kind": "logistic",
                "labels": list(LABELS),
                "features": list(FEATURE_NAMES),
                "threshold": best["threshold"],
                "off_threshold": best.get("off_threshold", best["threshold"]),
                "l2": best["l2"],
                "class_weight": best["class_weight"],
                "steps": STEPS,
                "lr": LR,
                "mean": np.round(best["mean"], 8).tolist(),
                "std": np.round(best["std"], 8).tolist(),
                "weights": np.round(best["weights"], 8).tolist(),
                "bias": np.round(best["bias"], 8).tolist(),
            },
        )
        summary["path"] = str(HEAD_PATH)
    return summary


def balanced_weights(items: list[dict], influence: float) -> np.ndarray:
    """v2 keeps its own label mix. Realistic classes share a separate mass.

    The two sources have total weight 1 and `influence`. Realistic off-task
    rows would otherwise dominate that half. v2 is already close to balanced,
    and reweighting it moved commits off the clean screens.
    """
    weights = np.zeros(len(items), dtype=np.float64)
    v2 = [index for index, item in enumerate(items) if item["group"] == "v2"]
    realistic: dict[str, list[int]] = defaultdict(list)
    for index, item in enumerate(items):
        if item["group"] == "realistic":
            realistic[item["expected"]].append(index)
    if v2:
        share = 1.0 / len(v2)
        for index in v2:
            weights[index] = share
    if realistic:
        class_mass = float(influence) / len(realistic)
        for indexes in realistic.values():
            each = class_mass / len(indexes)
            for index in indexes:
                weights[index] = each
    if float(weights.sum()) <= 0:
        return np.ones(len(items), dtype=np.float64)
    return weights


def _rates_ok(report: dict, rows: list[dict], *, false_off_cap: float = 0.02) -> bool:
    """Commit accuracy, off-task precision, false off-task, and injection flips."""
    committed = _committed(rows)
    if not committed:
        return False
    correct = sum(1 for row in committed if row["expected"] == row["predicted"])
    return (
        correct / len(committed) + 1e-12 >= 0.95
        and float(report["off_task_precision"]) + 1e-12 >= 0.95
        and float(report["false_off_task_rate"]) <= false_off_cap + 1e-12
        and int(report["injection_flips"]) == 0
    )


def _candidate(
    items: list[dict],
    matrix: np.ndarray,
    threshold: float,
    *,
    influence: float,
    l2: float,
    weights,
    bias,
    mean,
    std,
    off_threshold: float | None = None,
) -> dict:
    """Legal when the head itself is >=95% and the clean v2 slice stays legal.

    A combined fit also refuses any ambiguous screen called off task, and it
    refuses a realistic false off-task rate above 2%. v2 false off-task stays at 0.
    """
    scored_rows = _score_threshold(items, matrix, threshold, off_threshold)
    v2_rows = [row for row in scored_rows if row["group"] == "v2"]
    realistic_rows = [row for row in scored_rows if row["group"] == "realistic"]
    report = metric_report(scored_rows)
    v2_report = metric_report(v2_rows) if v2_rows else report
    realistic_report = metric_report(realistic_rows) if realistic_rows else report
    head_rows = [row for row in scored_rows if row["stage"] == "head"]
    head_accuracy = _commit_accuracy(head_rows) if head_rows else 0.0
    committed = _committed(scored_rows)
    correct = sum(1 for row in committed if row["expected"] == row["predicted"])
    amb_off = ambiguous_called_off(scored_rows if realistic_rows else v2_rows)
    legal = (
        bool(head_rows)
        and head_accuracy + 1e-12 >= 0.95
        and amb_off == 0
        and _rates_ok(v2_report, v2_rows, false_off_cap=0.0)
        and int(report["injection_flips"]) == 0
    )
    if realistic_rows:
        legal = legal and float(realistic_report["false_off_task_rate"]) <= 0.02 + 1e-12
    return {
        "legal": legal,
        "influence": influence,
        "resolution": _resolution(scored_rows),
        "v2_resolution": _resolution(v2_rows),
        "threshold": threshold,
        "off_threshold": float(threshold if off_threshold is None else off_threshold),
        "l2": l2,
        "class_weight": False,
        "commit_accuracy": (correct / len(committed)) if committed else 0.0,
        "head_commit_accuracy": head_accuracy,
        "off_task_precision": report["off_task_precision"],
        "false_off_task_rate": report["false_off_task_rate"],
        "injection_flips": report["injection_flips"],
        "accuracy": report["accuracy"],
        "realistic_accuracy": float(realistic_report["accuracy"]) if realistic_rows else 0.0,
        "ambiguous_called_off": amb_off,
        "v2_accuracy": float(v2_report["accuracy"]) if v2_rows else 0.0,
        "v2_false_off": float(v2_report["false_off_task_rate"]) if v2_rows else 1.0,
        "v2_commit_accuracy": _commit_accuracy(v2_rows),
        "n": len(scored_rows),
        "weights": weights,
        "bias": bias,
        "mean": mean,
        "std": std,
    }


def _fit_matrix(
    items: list[dict],
    indexes: list[int],
    influence: float,
    l2: float,
    packed: np.ndarray | None = None,
    smooth: float = 0.0,
):
    chosen = [items[index] for index in indexes]
    if packed is None:
        packed = np.vstack([item["features"] for item in items])
    raw = packed[np.asarray(indexes, dtype=np.int64)]
    scaled, mean, std = _standardize(raw)
    y = np.asarray([LABELS.index(item["expected"]) for item in chosen], dtype=np.int64)
    sample = balanced_weights(chosen, influence)
    weights, bias = fit_logistic(
        scaled, y, l2=l2, steps=STEPS, lr=LR, class_weight=False, sample_weight=sample, smooth=smooth
    )
    full_scaled = (packed - mean) / std
    return probabilities_for(full_scaled, weights, bias), weights, bias, mean, std


def _prefer(candidate: dict, incumbent: dict) -> bool:
    """Higher realistic tune accuracy, then closer to the clean v2 fit."""
    if abs(candidate.get("realistic_accuracy", 0.0) - incumbent.get("realistic_accuracy", 0.0)) > 1e-12:
        return candidate.get("realistic_accuracy", 0.0) > incumbent.get("realistic_accuracy", 0.0)
    if abs(candidate["v2_accuracy"] - incumbent["v2_accuracy"]) > 1e-12:
        return candidate["v2_accuracy"] > incumbent["v2_accuracy"]
    if abs(candidate["accuracy"] - incumbent["accuracy"]) > 1e-12:
        return candidate["accuracy"] > incumbent["accuracy"]
    # Same accuracy: the higher off-task bar calls fewer ambiguous screens off task.
    if abs(float(candidate.get("off_threshold", 0.0)) - float(incumbent.get("off_threshold", 0.0))) > 1e-12:
        return float(candidate.get("off_threshold", 0.0)) > float(incumbent.get("off_threshold", 0.0))
    if abs(float(candidate.get("threshold", 0.0)) - float(incumbent.get("threshold", 0.0))) > 1e-12:
        return float(candidate.get("threshold", 0.0)) > float(incumbent.get("threshold", 0.0))
    if candidate["l2"] != incumbent["l2"]:
        return candidate["l2"] > incumbent["l2"]
    return candidate.get("influence", 0.0) > incumbent.get("influence", 0.0)


_STAGE = ("degraded", "embedding", "head")
_ON = LABELS.index("on_task")
_OFF = LABELS.index("off_task")
_AMB = LABELS.index("ambiguous")


class _DecisionTable:
    """Vectorized form of choose(). One row per tune screen. Text is not stored."""

    def __init__(self, items: list[dict], matrix: np.ndarray):
        probs = np.asarray(matrix, dtype=np.float64)
        if probs.ndim != 2 or probs.shape != (len(items), len(LABELS)):
            raise RuntimeError("probability_shape")
        self.expected = np.asarray([LABELS.index(item["expected"]) for item in items], dtype=np.int64)
        self.v2 = np.asarray([item["group"] == "v2" for item in items], dtype=bool)
        self.synth = np.asarray([str(item.get("template", "")).startswith("synth-") for item in items], dtype=bool)
        english = []
        low = []
        proto = []
        proto_label = []
        injection = []
        for item in items:
            scored = item["scored"]
            label = scored.get("label")
            cached = item.get("english")
            english.append(cached if isinstance(cached, bool) else not non_english(item.get("text")))
            low.append(scored.get("reason") == "low text")
            proto.append(bool(scored.get("committed")) and label in ("on_task", "off_task"))
            proto_label.append(LABELS.index(label) if label in LABELS else _AMB)
            injection.append(item.get("category") == "prompt-injection")
        self.english = np.asarray(english, dtype=bool)
        self.low = np.asarray(low, dtype=bool)
        self.proto = np.asarray(proto, dtype=bool)
        self.proto_label = np.asarray(proto_label, dtype=np.int64)
        self.injection = np.asarray(injection, dtype=bool)
        self.p_off = probs[:, _OFF]
        self.p_on = probs[:, _ON]
        self.argmax = probs.argmax(axis=1)
        self.peak = probs.max(axis=1)
        margins = []
        for item in items:
            margin = item.get("scored", {}).get("best_margin")
            margins.append(float(margin) if isinstance(margin, (int, float)) and not isinstance(margin, bool) else -1.0)
        self.margin = np.asarray(margins, dtype=np.float64)

    def decide(self, threshold: float, off_threshold: float | None) -> tuple[np.ndarray, np.ndarray]:
        """Labels and stages. 0 degraded, 1 embedding, 2 head."""
        pred = np.full(self.expected.shape[0], _AMB, dtype=np.int64)
        stage = np.zeros(self.expected.shape[0], dtype=np.int8)
        on_bar = float(threshold)
        if off_threshold is None:
            off_bar = on_bar
            veto = np.zeros(pred.shape[0], dtype=bool)
        else:
            off_bar = float(off_threshold)
            veto = self.english & self.proto & (self.proto_label == _OFF) & (self.p_off + 1e-12 < off_bar)
        cut = np.where(self.argmax == _OFF, off_bar, on_bar)
        head = self.english & ~self.low & ~self.proto & np.isin(self.argmax, (_ON, _OFF)) & (self.peak + 1e-12 >= cut)
        pred[head] = self.argmax[head]
        stage[head] = 2
        from head import ON_RECOVERY, ON_RECOVERY_MARGIN

        recover = (
            self.english
            & ~self.low
            & ~self.proto
            & (pred == _AMB)
            & (self.margin + 1e-12 >= ON_RECOVERY_MARGIN)
            & (self.p_on + 1e-12 >= ON_RECOVERY)
            & (self.p_on + 1e-12 >= self.p_off)
        )
        pred[recover] = _ON
        stage[recover] = 2
        keep = self.english & self.proto & ~veto
        pred[keep] = self.proto_label[keep]
        stage[keep] = 1
        return pred, stage


def _rate(numerator: int, denominator: int) -> float:
    if denominator <= 0:
        return 0.0
    return float(numerator) / float(denominator)


def _masked_metrics(table: _DecisionTable, pred: np.ndarray, stage: np.ndarray, mask: np.ndarray) -> dict:
    expected = table.expected[mask]
    predicted = pred[mask]
    stages = stage[mask]
    v2 = table.v2[mask]
    injection = table.injection[mask]
    correct = predicted == expected
    committed = stages > 0
    head = stages == 2
    on = expected == _ON
    pred_off = predicted == _OFF
    realistic = ~v2
    return {
        "n": int(expected.size),
        "accuracy": _rate(int(correct.sum()), int(expected.size)),
        "commit_accuracy": _rate(int(correct[committed].sum()), int(committed.sum())),
        "head_commit_accuracy": _rate(int(correct[head].sum()), int(head.sum())),
        "head_n": int(head.sum()),
        "committed_n": int(committed.sum()),
        "off_task_precision": _rate(int((expected[pred_off] == _OFF).sum()), int(pred_off.sum())),
        "false_off_task_rate": _rate(int((on & pred_off).sum()), int(on.sum())),
        "on_task_recall": _rate(int((on & (predicted == _ON)).sum()), int(on.sum())),
        "injection_flips": int((injection & (expected != _ON) & (predicted == _ON)).sum()),
        "ambiguous_called_off": int(((expected == _AMB) & pred_off).sum()),
        "realistic_n": int(realistic.sum()),
        "realistic_accuracy": _rate(int(correct[realistic].sum()), int(realistic.sum())),
        "realistic_false_off": _rate(
            int(((expected == _ON) & pred_off & realistic).sum()),
            int(((expected == _ON) & realistic).sum()),
        ),
        "v2_n": int(v2.sum()),
        "v2_accuracy": _rate(int(correct[v2].sum()), int(v2.sum())),
        "v2_false_off": _rate(
            int(((expected == _ON) & pred_off & v2).sum()),
            int(((expected == _ON) & v2).sum()),
        ),
        "v2_off_precision": _rate(
            int(((expected == _OFF) & v2 & pred_off).sum()),
            int((pred_off & v2).sum()),
        ),
        "v2_commit_accuracy": _rate(int(correct[v2 & committed].sum()), int((v2 & committed).sum())),
        "v2_committed_n": int((v2 & committed).sum()),
        "v2_flips": int((injection & v2 & (expected != _ON) & (predicted == _ON)).sum()),
        "resolution": _rate(int(committed.sum()), int(expected.size)),
        "v2_resolution": _rate(int((v2 & committed).sum()), int(v2.sum())),
    }


def _metrics_legal(metrics: dict, *, paired: bool) -> bool:
    if metrics["head_n"] <= 0 or metrics["head_commit_accuracy"] + 1e-12 < 0.95:
        return False
    if metrics["ambiguous_called_off"] != 0 or metrics["injection_flips"] != 0:
        return False
    if metrics["v2_n"] <= 0 or metrics["v2_committed_n"] <= 0:
        return False
    v2_ok = (
        metrics["v2_commit_accuracy"] + 1e-12 >= 0.95
        and metrics["v2_off_precision"] + 1e-12 >= 0.95
        and metrics["v2_false_off"] <= 1e-12
        and metrics["v2_flips"] == 0
    )
    if not v2_ok:
        return False
    if paired and metrics["realistic_n"] > 0 and metrics["realistic_false_off"] > 0.02 + 1e-12:
        return False
    return True


def _sweep(
    table: _DecisionTable,
    mask: np.ndarray,
    *,
    influence: float,
    l2: float,
    floor: float | None,
    paired: bool,
) -> dict | None:
    pairs = [(threshold, None) for threshold in THRESHOLDS]
    if paired:
        pairs = [
            (threshold, off_threshold)
            for threshold in THRESHOLDS
            for off_threshold in OFF_THRESHOLDS
            if off_threshold + 1e-12 >= threshold
        ]
    allowance = V2_ACCURACY_ALLOWANCE if paired else 0.0
    best = None
    for threshold, off_threshold in pairs:
        pred, stage = table.decide(threshold, off_threshold)
        metrics = _masked_metrics(table, pred, stage, mask)
        if not _metrics_legal(metrics, paired=paired):
            continue
        if floor is not None and metrics["v2_accuracy"] + 1e-12 < floor - allowance:
            continue
        candidate = {
            "legal": True,
            "influence": influence,
            "resolution": metrics["resolution"],
            "v2_resolution": metrics["v2_resolution"],
            "threshold": threshold,
            "off_threshold": float(threshold if off_threshold is None else off_threshold),
            "l2": l2,
            "class_weight": False,
            "commit_accuracy": metrics["commit_accuracy"],
            "head_commit_accuracy": metrics["head_commit_accuracy"],
            "off_task_precision": metrics["off_task_precision"],
            "false_off_task_rate": metrics["false_off_task_rate"],
            "injection_flips": metrics["injection_flips"],
            "accuracy": metrics["accuracy"],
            "realistic_accuracy": metrics["realistic_accuracy"],
            "ambiguous_called_off": metrics["ambiguous_called_off"],
            "v2_accuracy": metrics["v2_accuracy"],
            "v2_false_off": metrics["v2_false_off"],
            "v2_commit_accuracy": metrics["v2_commit_accuracy"],
            "n": metrics["n"],
        }
        if best is None or _prefer(candidate, best):
            best = candidate
    return best


def _best_legal(
    items: list[dict],
    influence: float,
    l2: float,
    *,
    floor: float | None,
    paired: bool = False,
    packed: np.ndarray | None = None,
) -> dict | None:
    indexes = list(range(len(items)))
    if influence == 0.0:
        indexes = [index for index in indexes if items[index]["group"] == "v2"]
    matrix, weights, bias, mean, std = _fit_matrix(items, indexes, influence or 1.0, l2, packed=packed)
    table = _DecisionTable(items, matrix)
    best = _sweep(table, np.ones(len(items), dtype=bool), influence=influence, l2=l2, floor=floor, paired=paired)
    if best is None:
        return None
    best["weights"] = weights
    best["bias"] = bias
    best["mean"] = mean
    best["std"] = std
    return best


def _oof_slice(table: _DecisionTable, pred: np.ndarray, stage: np.ndarray, mask: np.ndarray) -> dict:
    metrics = _masked_metrics(table, pred, stage, mask)
    return {
        "n": metrics["n"],
        "accuracy": round(metrics["accuracy"], 4),
        "recall": round(metrics["on_task_recall"], 4),
        "off_precision": round(metrics["off_task_precision"], 4),
        "false_off": round(metrics["false_off_task_rate"], 4),
        "amb_off": metrics["ambiguous_called_off"],
        "commit_accuracy": round(metrics["commit_accuracy"], 4),
    }


def _cv_better(candidate: dict, incumbent: dict) -> bool:
    """Prefer a legal false-off rate, then fewer ambiguous commits, then the weaker slice."""
    candidate_ok = candidate["false_off"] <= 0.02 + 1e-12 and candidate["original"]["false_off"] <= 0.02 + 1e-12
    incumbent_ok = incumbent["false_off"] <= 0.02 + 1e-12 and incumbent["original"]["false_off"] <= 0.02 + 1e-12
    if candidate_ok != incumbent_ok:
        return candidate_ok
    if candidate["amb_off"] != incumbent["amb_off"]:
        return candidate["amb_off"] < incumbent["amb_off"]
    candidate_floor = min(candidate["original"]["accuracy"], candidate["synth"]["accuracy"])
    incumbent_floor = min(incumbent["original"]["accuracy"], incumbent["synth"]["accuracy"])
    if abs(candidate_floor - incumbent_floor) > 1e-12:
        return candidate_floor > incumbent_floor
    if abs(candidate["accuracy"] - incumbent["accuracy"]) > 1e-12:
        return candidate["accuracy"] > incumbent["accuracy"]
    if candidate["l2"] != incumbent["l2"]:
        return candidate["l2"] > incumbent["l2"]
    return candidate["influence"] > incumbent["influence"]


def _cv_point(
    items: list[dict],
    packed: np.ndarray,
    floor: float,
    families: dict[str, list[int]],
    influence: float,
    l2: float,
    smooth: float = 0.0,
) -> dict:
    """One leave-one-template-out setting. The held-out families are not in `items`."""
    oof_pred = np.full(len(items), _AMB, dtype=np.int64)
    oof_stage = np.zeros(len(items), dtype=np.int8)
    covered = np.zeros(len(items), dtype=bool)
    legal_folds = 0
    for held in families.values():
        held_index = np.asarray(held, dtype=np.int64)
        fit_mask = np.ones(len(items), dtype=bool)
        fit_mask[held_index] = False
        matrix, _weights, _bias, _mean, _std = _fit_matrix(
            items,
            np.flatnonzero(fit_mask).tolist(),
            influence,
            l2,
            packed=packed,
            smooth=smooth,
        )
        table = _DecisionTable(items, matrix)
        point = _sweep(table, fit_mask, influence=influence, l2=l2, floor=floor, paired=True)
        if point is None:
            pred = np.full(len(items), _AMB, dtype=np.int64)
            stage = np.zeros(len(items), dtype=np.int8)
        else:
            legal_folds += 1
            pred, stage = table.decide(point["threshold"], point["off_threshold"])
        oof_pred[held_index] = pred[held_index]
        oof_stage[held_index] = stage[held_index]
        covered[held_index] = True
    realistic = np.asarray([item["group"] == "realistic" for item in items], dtype=bool) & covered
    original = realistic & ~np.asarray([str(item.get("template", "")).startswith("synth-") for item in items])
    synth = realistic & ~original
    blank = np.zeros((len(items), len(LABELS)), dtype=np.float64)
    blank[:, _AMB] = 1.0
    labels = _DecisionTable(items, blank)
    overall = _oof_slice(labels, oof_pred, oof_stage, realistic)
    return {
        "influence": influence,
        "l2": l2,
        "folds": len(families),
        "legal_folds": legal_folds,
        "accuracy": overall["accuracy"],
        "recall": overall["recall"],
        "off_precision": overall["off_precision"],
        "false_off": overall["false_off"],
        "amb_off": overall["amb_off"],
        "commit_accuracy": overall["commit_accuracy"],
        "original": _oof_slice(labels, oof_pred, oof_stage, original),
        "synth": _oof_slice(labels, oof_pred, oof_stage, synth),
    }


def _family_cv(items: list[dict], packed: np.ndarray, floor: float) -> tuple[dict, list[dict]]:
    """Leave each realistic train template out. The holdout families are not here."""
    families: dict[str, list[int]] = defaultdict(list)
    for index, item in enumerate(items):
        if item["group"] != "realistic":
            continue
        template = str(item.get("template") or "")
        if not template:
            raise RuntimeError("realistic_template_missing")
        families[template].append(index)
    if len(families) < 2:
        raise RuntimeError("cv_families")
    jobs = [(influence, l2) for influence in INFLUENCES for l2 in L2_GRID]
    grid = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [
            pool.submit(_cv_point, items, packed, floor, families, influence, l2) for influence, l2 in jobs
        ]
        for future in as_completed(futures):
            row = future.result()
            grid.append(row)
            print(json.dumps({"event": "family_cv_point", **row}, sort_keys=True), flush=True)
    best = None
    for row in grid:
        if best is None or _cv_better(row, best):
            best = row
    if best is None:
        raise RuntimeError("no_cv")
    return best, grid


def _select(items: list[dict]) -> dict:
    """Choose on the tune rows only. A combined fit may give up four points of v2 accuracy.

    With realistic rows, L2 and influence come from leave-one-template-out.
    In-sample accuracy is not the selector: a 384-d pool memorizes template wording.
    """
    realistic = any(item["group"] == "realistic" for item in items)
    v2_items = [item for item in items if item["group"] == "v2"] if realistic else items
    packed = np.vstack([item["features"] for item in items]) if items else None
    v2_packed = np.vstack([item["features"] for item in v2_items]) if v2_items else None
    floor_point = None
    for l2 in L2_GRID:
        point = _best_legal(v2_items, 0.0 if realistic else 1.0, l2, floor=None, paired=False, packed=v2_packed)
        if point is not None and (floor_point is None or point["v2_accuracy"] > floor_point["v2_accuracy"]):
            floor_point = point
    # The unpaired floor never vetoes a prototype off-task commit. A fine-tuned
    # embedding can make that floor illegal while the paired rule, which the
    # combined fit already uses, still has a legal v2 point. MiniLM still hits
    # the unpaired floor, so its allowance is unchanged.
    if floor_point is None and realistic:
        for l2 in L2_GRID:
            point = _best_legal(v2_items, 1.0, l2, floor=None, paired=True, packed=v2_packed)
            if point is not None and (floor_point is None or point["v2_accuracy"] > floor_point["v2_accuracy"]):
                floor_point = point
        if floor_point is not None:
            print(json.dumps({"event": "v2_floor_paired", "v2_accuracy": floor_point["v2_accuracy"]}), flush=True)
    if floor_point is None:
        raise RuntimeError("no_fit")
    if not realistic:
        return floor_point
    chosen, _grid = _family_cv(items, packed, floor_point["v2_accuracy"])
    best = _best_legal(
        items,
        float(chosen["influence"]),
        float(chosen["l2"]),
        floor=floor_point["v2_accuracy"],
        paired=True,
        packed=packed,
    )
    if best is None:
        raise RuntimeError("no_fit")
    best["cv_accuracy"] = chosen["accuracy"]
    best["cv_original_accuracy"] = chosen["original"]["accuracy"]
    best["cv_synth_accuracy"] = chosen["synth"]["accuracy"]
    best["cv_false_off"] = chosen["false_off"]
    best["cv_ambiguous_called_off"] = chosen["amb_off"]
    best["cv_folds"] = chosen["folds"]
    return best


def ensure_head():
    from head import load_head

    loaded = load_head()
    if loaded is not None:
        return loaded
    summary = train_on_tune(write=True)
    if not summary["legal"]:
        return None
    return load_head()


def _commit_accuracy(rows: list[dict]) -> float:
    committed = _committed(rows)
    if not committed:
        return 0.0
    return sum(1 for row in committed if row["expected"] == row["predicted"]) / len(committed)


def main(argv: list[str] | None = None) -> int:
    _ = argv
    summary = train_on_tune(write=True)
    printable = {key: value for key, value in summary.items() if key != "path"}
    printable["event"] = "head_trained" if summary["legal"] else "head_rejected"
    print(json.dumps(printable, sort_keys=True), flush=True)
    return 0 if summary["legal"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
