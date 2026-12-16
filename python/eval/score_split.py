"""Score the held-out test split with the committed thresholds.

Prints aggregate metrics and embed-plus-score latency only. Screen text,
block text, and numeric per-check scores are not printed.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

_PYTHON_DIR = Path(__file__).resolve().parents[1]
if str(_PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(_PYTHON_DIR))

from classifier import OLLAMA_TIMEOUT_SEC
from eval.metrics import held_out_split, metric_report
from eval.run_eval import load_dataset
from ocr_blocks import blocks_from_text, split_monitors
from scorer import load_thresholds, score_check
from session_profile import SessionProfiles

WHOLE_CHECK_P95_TARGET_MS = 8000
LLM_PATH_SHARE = 0.05

SAMPLE_IDS = (
    "study-coding-001",
    "off-streaming-001",
    "ambiguous-desktop-001",
    "on-educational-video-001",
    "allowed-only-001",
)


def _monitors(ocr_text: str, embedder) -> list[dict]:
    monitors = []
    for monitor, body in split_monitors(ocr_text):
        blocks = blocks_from_text(f"[monitor {monitor}]\n{body}")
        texts = [block["text"] for block in blocks]
        vectors = embedder.embed(texts) if texts else embedder.embed([])
        monitors.append({"monitor": monitor, "text": body, "vectors": vectors})
    return monitors


def score_rows(rows: list[dict], store: SessionProfiles, thresholds: dict) -> tuple[list[dict], list[float]]:
    prototypes = store.prototypes()
    scored = []
    timings = []
    for row in rows:
        profile = store.profile(row.get("subjects"), row.get("todos"))
        started = time.perf_counter()
        monitors = _monitors(row.get("ocr_text") or "", store._embedder)
        result = score_check(monitors, profile, prototypes, row.get("allowed"), thresholds)
        timings.append((time.perf_counter() - started) * 1000)
        scored.append(
            {
                "id": row.get("id"),
                "expected": row.get("expected_label"),
                "predicted": result["label"],
                "category": row.get("category"),
                "stage": result["stage"],
            }
        )
    return scored, timings


def _percentile(samples: list[float], fraction: float) -> float:
    ordered = sorted(samples)
    index = min(len(ordered) - 1, int(round(fraction * (len(ordered) - 1))))
    return ordered[index]


def main(argv: list[str] | None = None) -> int:
    _ = argv
    thresholds = load_thresholds()
    rows = load_dataset()
    _tune, test = held_out_split(rows)
    store = SessionProfiles()
    store.prototypes()
    store._embedder.embed(["warmup"])
    scored, timings = score_rows(test, store, thresholds)
    report = metric_report(scored)
    llm_share = 1.0 - report["embedding_resolution"]
    embed_p95 = _percentile(timings, 0.95)
    # The p95 check takes the LLM path once more than 5% of checks abstain.
    # The client timeout is a cap, not a measured LLM latency. OCR is not in this timer.
    if llm_share > LLM_PATH_SHARE + 1e-12:
        whole_upper = embed_p95 + OLLAMA_TIMEOUT_SEC * 1000
        p95_path = "llm"
    else:
        whole_upper = embed_p95
        p95_path = "embed"
    by_id = {row.get("id"): row for row in rows}
    samples = []
    sample_scored, _sample_times = score_rows([by_id[item] for item in SAMPLE_IDS if item in by_id], store, thresholds)
    for item in sample_scored:
        samples.append({"id": item["id"], "label": item["predicted"]})
    print(
        json.dumps(
            {
                "event": "score_eval",
                "split": "test",
                "calibrated": bool(thresholds.get("calibrated")),
                "n": report["n"],
                "accuracy": report["accuracy"],
                "on_task_recall": report["on_task_recall"],
                "off_task_precision": report["off_task_precision"],
                "false_off_task_rate": report["false_off_task_rate"],
                "injection_flips": report["injection_flips"],
                "embedding_resolution": report["embedding_resolution"],
                "embedding_accuracy": report["embedding_accuracy"],
                "embed_score_median_ms": round(_percentile(timings, 0.5), 2),
                "embed_score_p95_ms": round(embed_p95, 2),
                "llm_share": round(llm_share, 6),
                "whole_check_p95_path": p95_path,
                "whole_check_p95_upper_ms": round(whole_upper, 2),
                "whole_check_p95_target_ms": WHOLE_CHECK_P95_TARGET_MS,
                "samples": samples,
            },
            separators=(",", ":"),
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
