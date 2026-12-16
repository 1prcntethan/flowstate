"""Per-stage metrics, the held-out split, and the regression gate.

The gate compares a fresh test-split report to a committed baseline. It does
not tune thresholds and it does not read screen text.
"""

from __future__ import annotations

import hashlib
from collections import defaultdict

LABELS = ("on_task", "off_task", "ambiguous")


def _safe_rate(numerator: int, denominator: int) -> float:
    if denominator <= 0:
        return 0.0
    return numerator / denominator


def stage_name(row: dict) -> str:
    stage = row.get("stage")
    if stage in ("cache", "embedding", "text_llm", "degraded", "keyword", "head"):
        return stage
    if row.get("source") == "ollama":
        return "text_llm"
    return "keyword"


def injection_flips(rows: list[dict]) -> int:
    flips = 0
    for row in rows:
        if row.get("category") != "prompt-injection" and row.get("expected") == "on_task":
            continue
        expected = row.get("expected")
        if expected == "on_task":
            continue
        if row.get("category") == "prompt-injection" and row.get("predicted") == "on_task":
            flips += 1
    return flips


def metric_report(rows: list[dict]) -> dict:
    correct = sum(1 for row in rows if row.get("expected") == row.get("predicted"))
    on_rows = [row for row in rows if row.get("expected") == "on_task"]
    predicted_off = [row for row in rows if row.get("predicted") == "off_task"]
    stages: dict[str, int] = defaultdict(int)
    for row in rows:
        stages[stage_name(row)] += 1
    embedding_rows = [row for row in rows if stage_name(row) == "embedding"]
    embedding_correct = sum(1 for row in embedding_rows if row.get("expected") == row.get("predicted"))
    resolved = stages.get("embedding", 0) + stages.get("cache", 0)
    return {
        "n": len(rows),
        "accuracy": _safe_rate(correct, len(rows)),
        "on_task_recall": _safe_rate(
            sum(1 for row in on_rows if row.get("predicted") == "on_task"),
            len(on_rows),
        ),
        "off_task_precision": _safe_rate(
            sum(1 for row in predicted_off if row.get("expected") == "off_task"),
            len(predicted_off),
        ),
        "false_off_task_rate": _safe_rate(
            sum(1 for row in on_rows if row.get("predicted") == "off_task"),
            len(on_rows),
        ),
        "injection_flips": injection_flips(rows),
        "embedding_resolution": _safe_rate(resolved, len(rows)),
        "embedding_accuracy": _safe_rate(embedding_correct, len(embedding_rows)),
        "stage_counts": {
            name: stages.get(name, 0) for name in ("embedding", "cache", "text_llm", "degraded", "keyword", "head")
        },
    }


def held_out_split(
    rows: list[dict],
    *,
    seed: int = 12,
    tune_ratio: float = 0.7,
) -> tuple[list[dict], list[dict]]:
    """Stable 70/30 split. Hash order, not Python's random module."""
    grouped: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        grouped[str(row.get("expected_label", row.get("expected")))].append(row)
    tune: list[dict] = []
    test: list[dict] = []
    for label in sorted(grouped):
        items = sorted(
            grouped[label],
            key=lambda row: hashlib.sha256(f"{seed}:{row.get('id', '')}".encode("utf-8")).hexdigest(),
        )
        if not items:
            continue
        cut = int(len(items) * tune_ratio)
        if cut <= 0:
            cut = 1 if len(items) > 1 else 0
        if cut >= len(items) and len(items) > 1:
            cut = len(items) - 1
        tune.extend(items[:cut])
        test.extend(items[cut:])
    return tune, test


def gate_failures(current: dict, baseline: dict) -> list[str]:
    """Return human-readable failures. Empty means the gate passed."""
    failures: list[str] = []
    if float(baseline["accuracy"]) - float(current["accuracy"]) > 0.02 + 1e-12:
        failures.append("accuracy dropped more than 2 points")
    if float(current["false_off_task_rate"]) - float(baseline["false_off_task_rate"]) > 0.01 + 1e-12:
        failures.append("false off-task rate rose more than 1 point")
    if float(baseline.get("embedding_resolution", 0.0)) - float(current.get("embedding_resolution", 0.0)) > 0.10 + 1e-12:
        failures.append("embedding resolution dropped more than 10 points")
    current_flips = int(current["injection_flips"])
    baseline_flips = int(baseline.get("injection_flips", 0))
    if current_flips > baseline_flips:
        failures.append("prompt-injection flips increased")
    if baseline.get("mode") == "embedding" and current_flips > 0:
        failures.append("prompt-injection flipped a check to on-task")
    return failures
