"""Train the cascade head on tune rows only.

Dataset v2 uses the hash split. The realistic set uses its template split.
Realistic test templates and dataset_messy.json are not read. The v2 test
split is not used to pick a threshold. It is only the existing regression
gate: a fit that fails that gate is not saved. Weights go to a gitignored file.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from classifier import analyze_screen  # noqa: E402
from eval.metrics import gate_failures, held_out_split, metric_report  # noqa: E402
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
REALISTIC_PATH = Path(__file__).resolve().parent / "dataset_realistic.json"


def tune_rows(rows: list[dict]) -> list[dict]:
    tune, _test = held_out_split(rows)
    return tune


def realistic_train_rows(path: Path = REALISTIC_PATH) -> list[dict]:
    """Train templates only. A template that also appears in test is refused."""
    if not path.is_file():
        return []
    rows = load_dataset(path)
    train = [row for row in rows if row.get("split") == "train"]
    test_templates = {row.get("template") for row in rows if row.get("split") == "test"}
    train_templates = {row.get("template") for row in train}
    if train_templates & test_templates:
        raise RuntimeError("template_leak")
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
    if rows is None:
        tune, test = combined_training_rows()
    else:
        tune, test = held_out_split(rows)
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
                "group": "realistic" if str(row.get("id", "")).startswith("realistic-") else "v2",
            }
        )
        labels.append(LABELS.index(row["expected_label"]))
    # 1.0 gives the two sources equal total weight. Smaller values are tried
    # only so a legal v2 tune point can still learn from the messy rows.
    influences = (1.0, 0.5, 0.25) if any(item["group"] == "realistic" for item in items) else (1.0,)
    best = None
    best_scale = None
    for influence in influences:
        found, scale = _search(items, influence)
        if best is None or _better(found, best):
            best = found
            best_scale = scale
    rejected = False
    if best is None:
        raise RuntimeError("no_fit")
    if best["legal"] and best.get("influence", 0.0) > 0 and not _v2_gate(test, best, best_scale):
        rejected = True
        best = None
    if (best is None or not best["legal"]) and any(item["group"] == "realistic" for item in items):
        rejected = True
        v2_items = [item for item in items if item["group"] == "v2"]
        best, best_scale = _search(v2_items, 1.0)
    if best is None or best_scale is None:
        raise RuntimeError("no_fit")
    mean, std = best_scale
    summary = {
        "legal": bool(best["legal"]),
        "combined_rejected": rejected,
        "realistic_influence": best.get("influence", 0.0),
        "tune_n": len(tune),
        "test_n_excluded": len(test),
        "realistic_train_n": 0 if rejected else sum(1 for row in tune if str(row.get("id", "")).startswith("realistic-")),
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
    """Legal points outrank illegal ones. Then more of the messy set, then resolution."""
    if candidate["legal"] != incumbent["legal"]:
        return candidate["legal"]
    if candidate.get("influence", 1.0) != incumbent.get("influence", 1.0):
        return candidate.get("influence", 1.0) > incumbent.get("influence", 1.0)
    if abs(candidate["resolution"] - incumbent["resolution"]) > 1e-12:
        return candidate["resolution"] > incumbent["resolution"]
    if candidate["threshold"] != incumbent["threshold"]:
        return candidate["threshold"] > incumbent["threshold"]
    return candidate["l2"] > incumbent["l2"]


def _v2_gate(test_rows: list[dict], candidate: dict, scale: tuple[np.ndarray, np.ndarray] | None) -> bool:
    """True when the candidate still passes baseline.json on the v2 test split."""
    if scale is None or not test_rows:
        return False
    from head import Head

    mean, std = scale
    model = Head(candidate["weights"], candidate["bias"], mean, std, candidate["threshold"])
    scored = []
    for row in test_rows:
        screen, features, text = analyze_screen(row["ocr_text"], row["subjects"], row["todos"], row.get("allowed"))
        decision = model.decide(screen, features, text)
        label = decision.get("label")
        stage = decision.get("stage")
        scored.append(
            {
                "expected": row["expected_label"],
                "predicted": label if label in LABELS else "ambiguous",
                "category": row.get("category"),
                "stage": stage if stage in ("embedding", "head", "degraded") else "degraded",
            }
        )
    baseline = json.loads((Path(__file__).resolve().parent / "baseline.json").read_text(encoding="utf-8"))
    return not gate_failures(metric_report(scored), baseline)


def _search(items: list[dict], influence: float) -> tuple[dict, tuple[np.ndarray, np.ndarray]]:
    raw = np.vstack([item["features"] for item in items])
    scaled, mean, std = _standardize(raw)
    y = np.asarray([LABELS.index(item["expected"]) for item in items], dtype=np.int64)
    source_weight = np.ones(len(items), dtype=np.float64)
    realistic_index = [index for index, item in enumerate(items) if item["group"] == "realistic"]
    v2_count = len(items) - len(realistic_index)
    if realistic_index and v2_count:
        source_weight[realistic_index] = influence * v2_count / len(realistic_index)
    best = None
    for class_weight in (True, False):
        for l2 in L2_GRID:
            weights, bias = fit_logistic(
                scaled,
                y,
                l2=l2,
                steps=STEPS,
                lr=LR,
                class_weight=class_weight,
                sample_weight=source_weight,
            )
            matrix = probabilities_for(scaled, weights, bias)
            for threshold in THRESHOLDS:
                scored_rows = _score_threshold(items, matrix, threshold)
                judged = [row for row, item in zip(scored_rows, items) if item["group"] == "v2"] or scored_rows
                report = metric_report(judged)
                committed = _committed(judged)
                correct = sum(1 for row in committed if row["expected"] == row["predicted"])
                candidate = {
                    "legal": _legal(report, judged),
                    "influence": influence if realistic_index else 0.0,
                    "resolution": _resolution(judged),
                    "threshold": threshold,
                    "l2": l2,
                    "class_weight": class_weight,
                    "commit_accuracy": (correct / len(committed)) if committed else 0.0,
                    "off_task_precision": report["off_task_precision"],
                    "false_off_task_rate": report["false_off_task_rate"],
                    "injection_flips": report["injection_flips"],
                    "accuracy": report["accuracy"],
                    "n": len(judged),
                    "weights": weights,
                    "bias": bias,
                }
                if best is None or _better(candidate, best):
                    best = candidate
    if best is None:
        raise RuntimeError("no_fit")
    return best, (mean, std)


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
    if summary["legal"] and summary.get("combined_rejected"):
        printable["event"] = "head_trained_without_realistic"
    elif summary["legal"]:
        printable["event"] = "head_trained"
    else:
        printable["event"] = "head_rejected"
    print(json.dumps(printable, sort_keys=True), flush=True)
    return 0 if summary["legal"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
