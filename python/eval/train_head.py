"""Train one cascade head on the v2 tune split and the realistic train templates.

Realistic test templates, the v2 test split, the unseen-subject split, and
dataset_messy.json are not used to fit weights or to pick a threshold. The
head commits only when that tune operating point is at least 95% accurate.
An ambiguous screen is never called off task, and a studying screen on the
v2 tune split is never called off task. A combined fit may give up four
points of v2 tune accuracy when that buys realistic accuracy. Off-task
commits use a separate, higher probability bar. Weights go to a gitignored file.
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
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
    return train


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


def _fit_matrix(items: list[dict], indexes: list[int], influence: float, l2: float):
    chosen = [items[index] for index in indexes]
    raw = np.vstack([item["features"] for item in chosen])
    scaled, mean, std = _standardize(raw)
    y = np.asarray([LABELS.index(item["expected"]) for item in chosen], dtype=np.int64)
    sample = balanced_weights(chosen, influence)
    weights, bias = fit_logistic(scaled, y, l2=l2, steps=STEPS, lr=LR, class_weight=False, sample_weight=sample)
    full = np.vstack([item["features"] for item in items])
    full_scaled = (full - mean) / std
    return probabilities_for(full_scaled, weights, bias), weights, bias, mean, std


def _prefer(candidate: dict, incumbent: dict) -> bool:
    """Higher realistic tune accuracy, then closer to the clean v2 fit."""
    if abs(candidate.get("realistic_accuracy", 0.0) - incumbent.get("realistic_accuracy", 0.0)) > 1e-12:
        return candidate.get("realistic_accuracy", 0.0) > incumbent.get("realistic_accuracy", 0.0)
    if abs(candidate["v2_accuracy"] - incumbent["v2_accuracy"]) > 1e-12:
        return candidate["v2_accuracy"] > incumbent["v2_accuracy"]
    if abs(candidate["accuracy"] - incumbent["accuracy"]) > 1e-12:
        return candidate["accuracy"] > incumbent["accuracy"]
    if candidate["l2"] != incumbent["l2"]:
        return candidate["l2"] > incumbent["l2"]
    return candidate.get("influence", 0.0) > incumbent.get("influence", 0.0)


def _best_legal(items: list[dict], influence: float, l2: float, *, floor: float | None, paired: bool = False) -> dict | None:
    indexes = list(range(len(items)))
    if influence == 0.0:
        indexes = [index for index in indexes if items[index]["group"] == "v2"]
    matrix, weights, bias, mean, std = _fit_matrix(items, indexes, influence or 1.0, l2)
    best = None
    pairs = [(threshold, None) for threshold in THRESHOLDS]
    if paired:
        pairs = [
            (threshold, off_threshold)
            for threshold in THRESHOLDS
            for off_threshold in OFF_THRESHOLDS
            if off_threshold + 1e-12 >= threshold
        ]
    allowance = V2_ACCURACY_ALLOWANCE if paired else 0.0
    for threshold, off_threshold in pairs:
        candidate = _candidate(
            items,
            matrix,
            threshold,
            influence=influence,
            l2=l2,
            weights=weights,
            bias=bias,
            mean=mean,
            std=std,
            off_threshold=off_threshold,
        )
        if not candidate["legal"]:
            continue
        if floor is not None and candidate["v2_accuracy"] + 1e-12 < floor - allowance:
            continue
        if best is None or _prefer(candidate, best):
            best = candidate
    return best


def _select(items: list[dict]) -> dict:
    """Choose on the tune rows only. A combined fit may give up four points of v2 accuracy."""
    realistic = any(item["group"] == "realistic" for item in items)
    v2_items = [item for item in items if item["group"] == "v2"] if realistic else items
    floor_point = None
    for l2 in L2_GRID:
        point = _best_legal(v2_items, 0.0 if realistic else 1.0, l2, floor=None, paired=False)
        if point is not None and (floor_point is None or point["v2_accuracy"] > floor_point["v2_accuracy"]):
            floor_point = point
    if floor_point is None:
        raise RuntimeError("no_fit")
    if not realistic:
        return floor_point
    best = None
    for influence in INFLUENCES:
        for l2 in L2_GRID:
            point = _best_legal(items, influence, l2, floor=floor_point["v2_accuracy"], paired=True)
            if point is not None and (best is None or _prefer(point, best)):
                best = point
    return best if best is not None else floor_point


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
