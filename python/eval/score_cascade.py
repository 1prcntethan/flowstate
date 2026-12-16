"""Score the held-out splits with the trained head. Does not train or pick a threshold."""

from __future__ import annotations

import io
import json
import sys
import time
from collections import Counter
from contextlib import redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from classifier import classify_screen  # noqa: E402
from eval.metrics import held_out_split, metric_report  # noqa: E402
from eval.run_eval import DATASET_PATH, load_dataset, latency_stats  # noqa: E402
from head import HEAD_PATH, load_head  # noqa: E402

MESSY_PATH = Path(__file__).resolve().parent / "dataset_messy.json"
REALISTIC_PATH = Path(__file__).resolve().parent / "dataset_realistic.json"


def _rss_mb() -> float | None:
    try:
        import resource

        value = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    except Exception:
        return None
    if sys.platform == "darwin":
        return value / (1024 * 1024)
    return value / 1024


def score_rows(rows: list[dict], allowed: list[str] | None = None) -> dict:
    scored = []
    times = []
    wall_started = time.perf_counter()
    try:
        import resource

        usage_started = resource.getrusage(resource.RUSAGE_SELF)
    except Exception:
        usage_started = None
    for row in rows:
        started = time.perf_counter()
        with redirect_stdout(io.StringIO()):
            listed = allowed if allowed is not None else row.get("allowed")
            result = classify_screen(
                row["ocr_text"],
                row["subjects"],
                row["todos"],
                allowed=listed,
            )
        times.append((time.perf_counter() - started) * 1000.0)
        predicted = result.get("label")
        if predicted not in ("on_task", "off_task", "ambiguous"):
            predicted = "ambiguous"
        stage = result.get("stage")
        if stage not in ("embedding", "head", "degraded"):
            stage = "degraded"
        scored.append(
            {
                "expected": row["expected_label"],
                "predicted": predicted,
                "category": row["category"],
                "stage": stage,
            }
        )
    report = metric_report(scored)
    misses: Counter[tuple] = Counter()
    for item in scored:
        if item["expected"] == item["predicted"]:
            continue
        misses[(item["category"], item["expected"], item["predicted"])] += 1
    latency = latency_stats(times)
    ambiguous = sum(1 for item in scored if item["predicted"] == "ambiguous")
    committed = [item for item in scored if item["stage"] in ("embedding", "head")]
    commit_correct = sum(1 for item in committed if item["expected"] == item["predicted"])
    wall = max(time.perf_counter() - wall_started, 1e-6)
    busy_cpu = None
    if usage_started is not None:
        import resource

        usage_done = resource.getrusage(resource.RUSAGE_SELF)
        cpu_seconds = (usage_done.ru_utime - usage_started.ru_utime) + (usage_done.ru_stime - usage_started.ru_stime)
        busy_cpu = cpu_seconds / wall
    # A check runs for about p50, then the app waits out a 60 to 150 second interval.
    session_cpu = None if busy_cpu is None else busy_cpu * ((latency["p50"] / 1000.0) / 105.0)
    return {
        "n": report["n"],
        "accuracy": report["accuracy"],
        "commit_accuracy": (commit_correct / len(committed)) if committed else 0.0,
        "on_task_recall": report["on_task_recall"],
        "off_task_precision": report["off_task_precision"],
        "false_off_task_rate": report["false_off_task_rate"],
        "injection_flips": report["injection_flips"],
        "embedding_accuracy": report["embedding_accuracy"],
        "ambiguous_rate": ambiguous / len(scored) if scored else 0.0,
        "stage_counts": {
            "prototype": report["stage_counts"].get("embedding", 0),
            "head": report["stage_counts"].get("head", 0),
            "ambiguous": ambiguous,
        },
        "latency_ms": {"median": round(latency["p50"], 2), "p95": round(latency["p95"], 2)},
        "busy_cpu": None if busy_cpu is None else round(busy_cpu, 3),
        "session_cpu": None if session_cpu is None else round(session_cpu, 4),
        "misses": [
            {"category": category, "expected": expected, "predicted": predicted, "n": count}
            for (category, expected, predicted), count in sorted(misses.items())
        ],
    }


def main(argv: list[str] | None = None) -> int:
    import argparse

    parser = argparse.ArgumentParser(description="Score held-out splits.")
    parser.add_argument("--allowed", default="", help="Comma-separated apps applied to every row.")
    args = parser.parse_args(argv)
    listed = [item.strip() for item in args.allowed.split(",") if item.strip()] or None
    if load_head(HEAD_PATH) is None:
        print(json.dumps({"event": "head_missing"}))
        return 2
    tune, test = held_out_split(load_dataset(DATASET_PATH))
    if {row["id"] for row in tune} & {row["id"] for row in test}:
        return 2
    messy = load_dataset(MESSY_PATH)
    realistic = []
    unseen = []
    if REALISTIC_PATH.is_file():
        realistic_rows = load_dataset(REALISTIC_PATH)
        realistic = [row for row in realistic_rows if row.get("split") == "test"]
        unseen = [row for row in realistic_rows if row.get("split") == "unseen"]
    from eval.gen_screens.broad_train import holdout_rows

    payload = {
        "event": "cascade_score",
        "allowed": listed or [],
        "v2_test": score_rows(test, listed),
        "messy_test": score_rows(messy, listed),
        "realistic_test": score_rows(realistic, listed) if realistic else None,
        "unseen_subject": score_rows(unseen, listed) if unseen else None,
        "family_holdout": score_rows(holdout_rows(), listed),
        "rss_mb": None if _rss_mb() is None else round(_rss_mb(), 1),
    }
    print(json.dumps(payload), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
