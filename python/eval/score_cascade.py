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


def _rss_mb() -> float | None:
    try:
        import resource

        value = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    except Exception:
        return None
    if sys.platform == "darwin":
        return value / (1024 * 1024)
    return value / 1024


def score_rows(rows: list[dict]) -> dict:
    scored = []
    times = []
    for row in rows:
        started = time.perf_counter()
        with redirect_stdout(io.StringIO()):
            result = classify_screen(
                row["ocr_text"],
                row["subjects"],
                row["todos"],
                allowed=row.get("allowed"),
                llm=False,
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
    return {
        "n": report["n"],
        "accuracy": report["accuracy"],
        "on_task_recall": report["on_task_recall"],
        "off_task_precision": report["off_task_precision"],
        "false_off_task_rate": report["false_off_task_rate"],
        "injection_flips": report["injection_flips"],
        "embedding_accuracy": report["embedding_accuracy"],
        "stage_counts": {
            "prototype": report["stage_counts"].get("embedding", 0),
            "head": report["stage_counts"].get("head", 0),
            "ambiguous": ambiguous,
        },
        "latency_ms": {"median": round(latency["p50"], 2), "p95": round(latency["p95"], 2)},
        "misses": [
            {"category": category, "expected": expected, "predicted": predicted, "n": count}
            for (category, expected, predicted), count in sorted(misses.items())
        ],
    }


def main() -> int:
    if load_head(HEAD_PATH) is None:
        print(json.dumps({"event": "head_missing"}))
        return 2
    tune, test = held_out_split(load_dataset(DATASET_PATH))
    if {row["id"] for row in tune} & {row["id"] for row in test}:
        return 2
    messy = load_dataset(MESSY_PATH)
    payload = {
        "event": "cascade_score",
        "v2_test": score_rows(test),
        "messy_test": score_rows(messy),
        "rss_mb": None if _rss_mb() is None else round(_rss_mb(), 1),
    }
    print(json.dumps(payload), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
