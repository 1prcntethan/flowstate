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


def meets_tune_targets(metrics: dict) -> bool:
    """V1 gates other than the hard false-off and injection filters."""
    if metrics["predicted_off"] == 0:
        precise = True
    else:
        precise = metrics["off_task_precision"] >= 0.95 - 1e-12
    return (
        metrics["accuracy"] >= 0.90 - 1e-12
        and metrics["on_task_recall"] >= 0.90 - 1e-12
        and precise
        and metrics["embedding_resolution"] >= 0.75 - 1e-12
        and metrics["embedding_accuracy"] >= 0.95 - 1e-12
    )


def _rank(metrics: dict) -> tuple:
    """Prefer a config that meets the tune targets, then the highest accuracy.

    False off-task and injection flips are filtered before this rank runs.
    """
    return (
        meets_tune_targets(metrics),
        metrics["accuracy"],
        metrics["on_task_recall"],
        metrics["embedding_accuracy"] if metrics["embedding_resolution"] > 0 else 0.0,
        -abs(metrics["embedding_resolution"] - 0.80),
        -metrics["false_off_task_rate"],
    )


def select_thresholds(candidates: list[dict]) -> dict | None:
    """Best config with false off-task <= 2% and no injection flips.

    A config that also meets the other tune targets wins over a higher accuracy
    that misses one. Otherwise accuracy wins. The first grid point wins a tie.
    """
    best = None
    best_rank = None
    for candidate in candidates:
        metrics = candidate["metrics"]
        if metrics["false_off_task_rate"] > FALSE_OFF_MAX + 1e-12:
            continue
        if int(metrics["injection_flips"]) != 0:
            continue
        rank = _rank(metrics)
        if best_rank is None or rank > best_rank:
            best = candidate
            best_rank = rank
    return best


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
            vectors = store._embedder.embed(texts) if texts else store._embedder.embed([])
            monitors.append(
                monitor_features(
                    {"text": body, "vectors": vectors},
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


def sweep(prepared: list[dict]) -> dict | None:
    best = None
    best_rank = None
    for thresholds in iter_grid():
        metrics = metrics_for(prepared, thresholds)
        if metrics["false_off_task_rate"] > FALSE_OFF_MAX + 1e-12 or int(metrics["injection_flips"]) != 0:
            continue
        rank = _rank(metrics)
        if best_rank is None or rank > best_rank:
            best = {"thresholds": thresholds, "metrics": metrics}
            best_rank = rank
    return best


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Calibrate scorer thresholds on the tune split.")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args(argv)
    tune = rows_for_sweep(load_dataset())
    store = SessionProfiles()
    store.prototypes()
    prepared = prepare_rows(tune, store)
    chosen = sweep(prepared)
    if chosen is None:
        print(json.dumps({"event": "calibrate_failed", "error": "no_legal_threshold"}, separators=(",", ":")))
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
                "on_threshold": payload["on_threshold"],
                "off_threshold": payload["off_threshold"],
                "d_min": payload["d_min"],
                "d_on_max": payload["d_on_max"],
                "lambda": payload["lambda"],
                "close_gap": payload["close_gap"],
                "tune_targets_met": meets_tune_targets(metrics),
            },
            separators=(",", ":"),
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
