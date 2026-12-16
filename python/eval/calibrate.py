"""Pick scorer thresholds from the tune split only.

The test split is never embedded and never scored here. Screen text is
dropped after the block cosines are computed, and the printed line is
counts and thresholds only.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

_PYTHON_DIR = Path(__file__).resolve().parents[1]
if str(_PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(_PYTHON_DIR))

from eval.metrics import held_out_split, metric_report
from eval.run_eval import load_dataset
from ocr_blocks import blocks_from_text, split_monitors
from scorer import THRESHOLDS_PATH, monitor_features, score_frozen
from session_profile import SessionProfiles

FALSE_OFF_MAX = 0.02
COMMIT_ACCURACY_MIN = 0.95
PRECISION_MIN = 0.95
# Tune Pareto point Ethan chose: 93 of 230 rows commit, 92 of those correct.
CHOSEN_COMMITS = 93
CHOSEN_COMMIT_CORRECT = 92
TUNE_N = 230
FIXED = {
    "embedder": "all-MiniLM-L6-v2",
    "calibrated": True,
    "top_k": 3,
    "delta": 0.05,
    "low_text_words": 12,
    "allowed_header_lines": 4,
}
ON_GRID = (0.05, 0.10, 0.15, 0.20, 0.25, 0.30, 0.40)
OFF_GRID = (-0.30, -0.20, -0.10, -0.05, 0.0, 0.05)
D_MIN_GRID = (0.25, 0.35, 0.45, 0.55, 0.65)
D_ON_MAX_GRID = (0.45, 0.55, 0.65, 0.75, 0.85)
LAMBDA_GRID = (0.75, 1.0, 1.25)
CLOSE_GRID = (0.25, 0.50, 0.75, 1.00)


def rows_for_sweep(rows: list[dict]) -> list[dict]:
    """Tune rows only. Raises if a row would also be in the test split."""
    tune, test = held_out_split(rows)
    tune_ids = {row.get("id") for row in tune}
    test_ids = {row.get("id") for row in test}
    if tune_ids & test_ids:
        raise RuntimeError("split_overlap")
    return tune


def meets_hard(metrics: dict) -> bool:
    """Commit only when the tune split says that commit is very confident.

    Resolution is not a constraint. A config that never predicts off-task has
    precision 0 and does not pass.
    """
    if metrics["false_off_task_rate"] > FALSE_OFF_MAX + 1e-12:
        return False
    if int(metrics["injection_flips"]) != 0:
        return False
    if metrics["embedding_accuracy"] < COMMIT_ACCURACY_MIN - 1e-12:
        return False
    if metrics["off_task_precision"] < PRECISION_MIN - 1e-12:
        return False
    return True


def pareto_resolution_accuracy(points: list[dict]) -> list[dict]:
    """Non-dominated (resolution, commit accuracy) points, high resolution first.

    Both axes are maximized. A lower resolution at the same accuracy is dropped.
    """
    collapsed: dict[tuple[float, float], dict] = {}
    for point in points:
        key = (point["embedding_resolution"], point["embedding_accuracy"])
        current = collapsed.get(key)
        if current is None:
            collapsed[key] = {
                "embedding_resolution": point["embedding_resolution"],
                "embedding_accuracy": point["embedding_accuracy"],
                "hard": bool(point["hard"]),
            }
        elif point["hard"]:
            current["hard"] = True
    ordered = sorted(
        collapsed.values(),
        key=lambda point: (-point["embedding_resolution"], -point["embedding_accuracy"]),
    )
    frontier = []
    best_accuracy = -1.0
    for point in ordered:
        if point["embedding_accuracy"] > best_accuracy + 1e-12:
            frontier.append(point)
            best_accuracy = point["embedding_accuracy"]
    return frontier


def matches_chosen_point(metrics: dict) -> bool:
    """The legal Pareto point at 93/230 resolution and 92/93 commit accuracy."""
    resolution = CHOSEN_COMMITS / TUNE_N
    accuracy = CHOSEN_COMMIT_CORRECT / CHOSEN_COMMITS
    return (
        abs(metrics["embedding_resolution"] - resolution) <= 1e-12
        and abs(metrics["embedding_accuracy"] - accuracy) <= 1e-12
    )


def select_thresholds(candidates: list[dict]) -> dict | None:
    """The chosen Pareto point, and only if it meets every hard constraint.

    Hard constraints are commit accuracy >= 95%, off-task precision >= 95%,
    false off-task <= 2%, and no injection flip. The first grid point wins a tie.
    A higher-resolution legal point is not a substitute.
    """
    for candidate in candidates:
        metrics = candidate["metrics"]
        if not meets_hard(metrics) or not matches_chosen_point(metrics):
            continue
        return candidate
    return None


def iter_grid():
    for on_threshold in ON_GRID:
        for off_threshold in OFF_GRID:
            if on_threshold <= off_threshold:
                continue
            for d_min in D_MIN_GRID:
                for d_on_max in D_ON_MAX_GRID:
                    for lambda_ in LAMBDA_GRID:
                        for close_gap in CLOSE_GRID:
                            yield {
                                **FIXED,
                                "on_threshold": on_threshold,
                                "off_threshold": off_threshold,
                                "d_min": d_min,
                                "d_on_max": d_on_max,
                                "lambda": lambda_,
                                "close_gap": close_gap,
                            }


def prepare_rows(rows: list[dict], store: SessionProfiles) -> list[dict]:
    prototypes = store.prototypes()
    prepared = []
    for row in rows:
        profile = store.profile(row.get("subjects"), row.get("todos"))
        monitors = []
        for monitor, body in split_monitors(row.get("ocr_text") or ""):
            blocks = blocks_from_text(f"[monitor {monitor}]\n{body}")
            texts = [block["text"] for block in blocks]
            weights = [float(block.get("weight", 1.0)) for block in blocks]
            vectors = store._embedder.embed(texts) if texts else store._embedder.embed([])
            monitors.append(
                monitor_features(
                    {"text": body, "vectors": vectors, "block_weights": weights},
                    profile,
                    prototypes,
                    row.get("allowed"),
                    FIXED["allowed_header_lines"],
                )
            )
        prepared.append(
            {
                "expected": row.get("expected_label"),
                "category": row.get("category"),
                "monitors": monitors,
            }
        )
    return prepared


def metrics_for(prepared: list[dict], thresholds: dict) -> dict:
    scored = []
    predicted_off = 0
    for row in prepared:
        result = score_frozen(row["monitors"], thresholds)
        if result["label"] == "off_task":
            predicted_off += 1
        scored.append(
            {
                "expected": row["expected"],
                "predicted": result["label"],
                "category": row["category"],
                "stage": result["stage"],
            }
        )
    report = metric_report(scored)
    report["predicted_off"] = predicted_off
    return report


def sweep(prepared: list[dict]) -> dict:
    """Tune sweep. Returns the chosen point, the Pareto frontier, and the best commit accuracy."""
    candidates = []
    observations = []
    best_commit = None
    for thresholds in iter_grid():
        metrics = metrics_for(prepared, thresholds)
        hard = meets_hard(metrics)
        observations.append(
            {
                "embedding_resolution": metrics["embedding_resolution"],
                "embedding_accuracy": metrics["embedding_accuracy"],
                "hard": hard,
            }
        )
        if best_commit is None or _better_commit(metrics, best_commit):
            best_commit = metrics
        candidates.append({"thresholds": thresholds, "metrics": metrics})
    return {
        "chosen": select_thresholds(candidates),
        "pareto": pareto_resolution_accuracy(observations),
        "best_commit": best_commit,
    }


def _better_commit(metrics: dict, current: dict) -> bool:
    """Higher commit accuracy, then higher resolution, for the failure report only."""
    accuracy = metrics["embedding_accuracy"]
    current_accuracy = current["embedding_accuracy"]
    if accuracy > current_accuracy + 1e-12:
        return True
    if abs(accuracy - current_accuracy) <= 1e-12 and metrics["embedding_resolution"] > current["embedding_resolution"]:
        return True
    return False


def _pareto_payload(points: list[dict]) -> list[dict]:
    payload = []
    for point in points:
        payload.append(
            {
                "resolution": round(point["embedding_resolution"], 6),
                "embedding_accuracy": round(point["embedding_accuracy"], 6),
                "hard_ok": bool(point["hard"]),
            }
        )
    return payload


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Calibrate scorer thresholds on the tune split.")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args(argv)
    tune = rows_for_sweep(load_dataset())
    store = SessionProfiles()
    store.prototypes()
    prepared = prepare_rows(tune, store)
    result = sweep(prepared)
    chosen = result["chosen"]
    pareto = _pareto_payload(result["pareto"])
    if chosen is None:
        best = result["best_commit"] or {}
        print(
            json.dumps(
                {
                    "event": "calibrate_failed",
                    "error": "no_grid_point",
                    "split": "tune",
                    "best_embedding_accuracy": best.get("embedding_accuracy", 0.0),
                    "resolution_at_best_embedding_accuracy": best.get("embedding_resolution", 0.0),
                    "pareto": pareto,
                },
                separators=(",", ":"),
            )
        )
        return 1
    payload = dict(chosen["thresholds"])
    if args.write:
        THRESHOLDS_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    metrics = chosen["metrics"]
    print(
        json.dumps(
            {
                "event": "calibrate",
                "split": "tune",
                "n": metrics["n"],
                "accuracy": metrics["accuracy"],
                "on_task_recall": metrics["on_task_recall"],
                "off_task_precision": metrics["off_task_precision"],
                "false_off_task_rate": metrics["false_off_task_rate"],
                "injection_flips": metrics["injection_flips"],
                "embedding_resolution": metrics["embedding_resolution"],
                "embedding_accuracy": metrics["embedding_accuracy"],
                "llm_share": 1.0 - metrics["embedding_resolution"],
                "on_threshold": payload["on_threshold"],
                "off_threshold": payload["off_threshold"],
                "d_min": payload["d_min"],
                "d_on_max": payload["d_on_max"],
                "lambda": payload["lambda"],
                "close_gap": payload["close_gap"],
                "hard_constraints_met": True,
                "pareto": pareto,
            },
            separators=(",", ":"),
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
