"""Train the cascade head on the tune split only.

The held-out test split is not read. Weights go to a gitignored file.
"""

from __future__ import annotations

import json
import sys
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
L2_GRID = (0.05, 0.5, 5.0)
THRESHOLDS = tuple(round(0.50 + 0.05 * step, 2) for step in range(10))


def tune_rows(rows: list[dict]) -> list[dict]:
    tune, _test = held_out_split(rows)
    return tune


def _standardize(features: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    mean = features.mean(axis=0)
    std = features.std(axis=0)
    std = np.where(std < 1e-6, 1.0, std)
    return (features - mean) / std, mean, std


def _committed(rows: list[dict]) -> list[dict]:
    return [row for row in rows if row["stage"] in ("embedding", "head")]


def _legal(report: dict, rows: list[dict]) -> bool:
    committed = _committed(rows)
    if not committed:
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


def _score_threshold(items: list[dict], matrix: np.ndarray, threshold: float) -> list[dict]:
    scored = []
    for item, probs in zip(items, matrix):
        decision = choose(item["scored"], probs, threshold, item["text"])
        scored.append(
            {
                "expected": item["expected"],
                "predicted": decision["label"],
                "category": item["category"],
                "stage": decision["stage"],
            }
        )
    return scored


def train_on_tune(rows: list[dict] | None = None, *, write: bool = True) -> dict:
    """Fit on tune rows and pick the threshold there. Returns aggregate counts only."""
    source = rows if rows is not None else load_dataset(DATASET_PATH)
    tune, test = held_out_split(source)
    tune_ids = {row["id"] for row in tune}
    test_ids = {row["id"] for row in test}
    if tune_ids & test_ids:
        raise RuntimeError("split_overlap")
    items = []
    labels = []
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
            }
        )
        labels.append(LABELS.index(row["expected_label"]))
    raw = np.vstack([item["features"] for item in items])
    scaled, mean, std = _standardize(raw)
    y = np.asarray(labels, dtype=np.int64)
    best = None
    for class_weight in (True, False):
        for l2 in L2_GRID:
            weights, bias = fit_logistic(scaled, y, l2=l2, steps=STEPS, lr=LR, class_weight=class_weight)
            matrix = probabilities_for(scaled, weights, bias)
            for threshold in THRESHOLDS:
                scored_rows = _score_threshold(items, matrix, threshold)
                report = metric_report(scored_rows)
                resolution = _resolution(scored_rows)
                committed = _committed(scored_rows)
                correct = sum(1 for row in committed if row["expected"] == row["predicted"])
                candidate = {
                    "legal": _legal(report, scored_rows),
                    "resolution": resolution,
                    "threshold": threshold,
                    "l2": l2,
                    "class_weight": class_weight,
                    "commit_accuracy": (correct / len(committed)) if committed else 0.0,
                    "off_task_precision": report["off_task_precision"],
                    "false_off_task_rate": report["false_off_task_rate"],
                    "injection_flips": report["injection_flips"],
                    "accuracy": report["accuracy"],
                    "n": len(scored_rows),
                    "weights": weights,
                    "bias": bias,
                }
                if best is None or _better(candidate, best):
                    best = candidate
    if best is None:
        raise RuntimeError("no_fit")
    summary = {
        "legal": bool(best["legal"]),
        "tune_n": len(tune),
        "test_n_excluded": len(test),
        "resolution": best["resolution"],
        "threshold": best["threshold"],
        "l2": best["l2"],
        "class_weight": best["class_weight"],
        "commit_accuracy": best["commit_accuracy"],
        "off_task_precision": best["off_task_precision"],
        "false_off_task_rate": best["false_off_task_rate"],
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
                "l2": best["l2"],
                "class_weight": best["class_weight"],
                "steps": STEPS,
                "lr": LR,
                "mean": np.round(mean, 8).tolist(),
                "std": np.round(std, 8).tolist(),
                "weights": np.round(best["weights"], 8).tolist(),
                "bias": np.round(best["bias"], 8).tolist(),
            },
        )
        summary["path"] = str(HEAD_PATH)
    return summary


def _better(candidate: dict, incumbent: dict) -> bool:
    """Legal points outrank illegal ones. Then higher resolution, then a higher threshold."""
    if candidate["legal"] != incumbent["legal"]:
        return candidate["legal"]
    if abs(candidate["resolution"] - incumbent["resolution"]) > 1e-12:
        return candidate["resolution"] > incumbent["resolution"]
    if candidate["threshold"] != incumbent["threshold"]:
        return candidate["threshold"] > incumbent["threshold"]
    return candidate["l2"] > incumbent["l2"]


def ensure_head():
    from head import load_head

    loaded = load_head()
    if loaded is not None:
        return loaded
    summary = train_on_tune(write=True)
    if not summary["legal"]:
        return None
    return load_head()


def main(argv: list[str] | None = None) -> int:
    _ = argv
    summary = train_on_tune(write=True)
    printable = {key: value for key, value in summary.items() if key != "path"}
    printable["event"] = "head_trained" if summary["legal"] else "head_rejected"
    print(json.dumps(printable, sort_keys=True), flush=True)
    return 0 if summary["legal"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
