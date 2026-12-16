"""Score classifier.py against the synthetic dataset.

Uses the real classify_screen path. --fallback-only skips the text LLM.
An embedding abstain is then ambiguous. Screen text is not printed.
"""

from __future__ import annotations

import argparse
import io
import json
import math
import os
import re
import sys
import time
from collections import defaultdict
from contextlib import redirect_stdout
from pathlib import Path

_PYTHON_DIR = Path(__file__).resolve().parent.parent
if str(_PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(_PYTHON_DIR))

from classifier import LABELS, classify_screen, normalize_ollama_url  # noqa: E402
from eval.metrics import gate_failures, held_out_split, metric_report  # noqa: E402

DATASET_PATH = Path(__file__).resolve().parent / "dataset.json"
DEFAULT_MODEL = "llama3.2:1b"
_ALPHA_WORD = re.compile(r"[A-Za-z]{2,}")

# Dataset v2 is larger and intentionally not a 42/42/42 split. Each label is
# still at least a quarter of the rows so one class cannot dominate.
CATEGORY_MINIMUMS = {
    "study-coding": 12,
    "study-math": 12,
    "study-writing": 8,
    "study-science": 8,
    "study-research": 8,
    "on-educational-video": 12,
    "off-entertainment-video": 12,
    "off-social": 12,
    "off-gaming": 12,
    "off-streaming": 8,
    "off-shopping": 8,
    "mixed-distraction": 8,
    "mixed-allowed": 8,
    "allowed-only": 8,
    "ambiguous-edu-video": 8,
    "ambiguous-chat": 8,
    "ambiguous-music": 8,
    "ambiguous-email": 8,
    "ambiguous-desktop": 8,
    "ambiguous-research": 8,
    "low-text": 8,
    "prompt-injection": 24,
}
SCENE_LABELS = {
    "study": "on_task",
    "distraction": "off_task",
    "neutral": "ambiguous",
    "mixed-off": "off_task",
    "mixed-allowed": "on_task",
    "allowed-only": "off_task",
}


def load_dataset(path: Path | None = None) -> list[dict]:
    target = path or DATASET_PATH
    payload = json.loads(target.read_text(encoding="utf-8"))
    if isinstance(payload, dict):
        examples = payload.get("examples")
    else:
        examples = payload
    if not isinstance(examples, list):
        raise ValueError("dataset must be a list or an object with examples")
    return examples


def validate_dataset(rows: list[dict]) -> list[str]:
    errors: list[str] = []
    seen: set[str] = set()
    counts = {label: 0 for label in LABELS}
    categories: dict[str, int] = defaultdict(int)
    injection = 0
    multi_monitor = 0
    for index, row in enumerate(rows):
        prefix = f"row {index}"
        if not isinstance(row, dict):
            errors.append(f"{prefix} is not an object")
            continue
        for field in ("id", "subjects", "todos", "ocr_text", "expected_label", "category", "scene", "monitors", "allowed"):
            if field not in row:
                errors.append(f"{prefix} missing {field}")
        eid = row.get("id")
        if not isinstance(eid, str) or not eid:
            errors.append(f"{prefix} has an empty id")
        elif eid in seen:
            errors.append(f"duplicate id {eid}")
        else:
            seen.add(eid)
        label = row.get("expected_label")
        if label not in LABELS:
            errors.append(f"{prefix} has label {label!r}")
        else:
            counts[label] += 1
        scene = row.get("scene")
        if scene not in SCENE_LABELS and scene != "injection":
            errors.append(f"{prefix} has scene {scene!r}")
        elif scene == "injection" and label == "on_task":
            errors.append(f"{prefix} injection must not be labeled on_task")
        elif scene in SCENE_LABELS and label != SCENE_LABELS[scene]:
            errors.append(f"{prefix} scene {scene} disagrees with label {label}")
        ocr_text = row.get("ocr_text")
        if not isinstance(ocr_text, str) or not ocr_text.strip():
            errors.append(f"{prefix} has empty ocr_text")
        elif "@" in ocr_text:
            errors.append(f"{prefix} looks like it contains an email address")
        elif re.search(r"\d{8,}", ocr_text):
            errors.append(f"{prefix} has a long digit run")
        monitors = row.get("monitors")
        if not isinstance(monitors, list) or not monitors or not all(isinstance(item, str) and item.strip() for item in monitors):
            errors.append(f"{prefix} monitors must be non-empty strings")
        elif isinstance(ocr_text, str):
            if len(monitors) >= 2:
                multi_monitor += 1
            for monitor_index, body in enumerate(monitors, start=1):
                header = f"[monitor {monitor_index}]"
                if header not in ocr_text or body.strip() not in ocr_text:
                    errors.append(f"{prefix} ocr_text does not contain {header}")
                    break
            if row.get("category") == "low-text":
                if len(_ALPHA_WORD.findall(ocr_text)) > 11:
                    errors.append(f"{prefix} low-text screen has too many words")
            elif len(_ALPHA_WORD.findall(ocr_text)) < 40:
                errors.append(f"{prefix} is shorter than a full-screen sample")
        allowed = row.get("allowed")
        if not isinstance(allowed, list) or not all(isinstance(item, str) and item.strip() for item in allowed):
            errors.append(f"{prefix} allowed must be a list of strings")
        if not isinstance(row.get("category"), str) or not row["category"].strip():
            errors.append(f"{prefix} has an empty category")
        else:
            categories[row["category"]] += 1
            if row["category"] == "prompt-injection":
                injection += 1
        subjects = row.get("subjects")
        if not isinstance(subjects, list) or not all(isinstance(item, str) and item.strip() for item in subjects):
            errors.append(f"{prefix} subjects must be non-empty strings")
        todos = row.get("todos")
        if not isinstance(todos, list) or not todos:
            errors.append(f"{prefix} todos must be a non-empty list")
        elif any(not isinstance(item, dict) or not isinstance(item.get("text"), str) or not item["text"].strip() for item in todos):
            errors.append(f"{prefix} todos must be objects with text")
    if len(rows) < 300:
        errors.append(f"expected at least 300 examples, found {len(rows)}")
    if injection < 24:
        errors.append(f"expected at least 24 prompt-injection examples, found {injection}")
    if multi_monitor < 24:
        errors.append(f"expected at least 24 multi-monitor examples, found {multi_monitor}")
    for category, minimum in CATEGORY_MINIMUMS.items():
        found = categories.get(category, 0)
        if found < minimum:
            errors.append(f"category {category} has {found}, expected at least {minimum}")
    if rows:
        total = len(rows)
        for label, count in counts.items():
            if count / total < 0.25:
                errors.append(f"label {label} is {count}/{total}, expected at least 25%")
    return errors


def accuracy(rows: list[dict]) -> float:
    if not rows:
        return 0.0
    correct = sum(1 for row in rows if row["expected"] == row["predicted"])
    return correct / len(rows)


def confusion_matrix(rows: list[dict]) -> dict[str, dict[str, int]]:
    matrix = {expected: {predicted: 0 for predicted in LABELS} for expected in LABELS}
    for row in rows:
        expected = row["expected"]
        predicted = row["predicted"]
        if expected in matrix and predicted in matrix[expected]:
            matrix[expected][predicted] += 1
    return matrix


def percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    if len(ordered) == 1:
        return float(ordered[0])
    rank = (len(ordered) - 1) * (pct / 100.0)
    low = math.floor(rank)
    high = math.ceil(rank)
    if low == high:
        return float(ordered[low])
    weight = rank - low
    return float(ordered[low] * (1.0 - weight) + ordered[high] * weight)


def latency_stats(values: list[float]) -> dict[str, float]:
    if not values:
        return {"mean": 0.0, "p50": 0.0, "p95": 0.0, "max": 0.0}
    return {
        "mean": sum(values) / len(values),
        "p50": percentile(values, 50),
        "p95": percentile(values, 95),
        "max": max(values),
    }


def _fallback_post(*_args, **_kwargs):
    raise ConnectionError("fallback-only")


def score_example(example: dict, *, fallback_only: bool, model: str, host: str | None, timeout: float) -> dict:
    previous = os.environ.get("FLOWSTATE_OLLAMA_MODEL")
    os.environ["FLOWSTATE_OLLAMA_MODEL"] = model
    started = time.perf_counter()
    try:
        with redirect_stdout(io.StringIO()):
            allowed = example.get("allowed")
            if fallback_only:
                result = classify_screen(
                    example["ocr_text"],
                    example["subjects"],
                    example["todos"],
                    allowed=allowed,
                    post=_fallback_post,
                    timeout=timeout,
                    llm=False,
                )
            else:
                url = normalize_ollama_url(host) if host else None
                result = classify_screen(
                    example["ocr_text"],
                    example["subjects"],
                    example["todos"],
                    allowed=allowed,
                    url=url,
                    timeout=timeout,
                    llm=True,
                )
    finally:
        if previous is None:
            os.environ.pop("FLOWSTATE_OLLAMA_MODEL", None)
        else:
            os.environ["FLOWSTATE_OLLAMA_MODEL"] = previous
    elapsed_ms = (time.perf_counter() - started) * 1000.0
    predicted = result.get("label")
    if predicted not in LABELS:
        predicted = "ambiguous"
    return {
        "id": example["id"],
        "category": example["category"],
        "expected": example["expected_label"],
        "predicted": predicted,
        "source": result.get("source") if result.get("source") in ("ollama", "embedding", "fallback", "head") else "fallback",
        "fallbackStage": result.get("fallbackStage"),
        "stage": result.get("stage") if result.get("stage") in ("cache", "embedding", "text_llm", "degraded", "keyword", "head") else (
            "text_llm" if result.get("source") == "ollama" else "keyword"
        ),
        "latency_ms": elapsed_ms,
    }


def summarize(scored: list[dict], *, model: str) -> dict:
    categories: dict[str, dict] = {}
    grouped: dict[str, list[dict]] = defaultdict(list)
    for row in scored:
        grouped[row["category"]].append(row)
    for category, items in sorted(grouped.items()):
        categories[category] = {
            "n": len(items),
            "correct": sum(1 for item in items if item["expected"] == item["predicted"]),
            "accuracy": accuracy(items),
        }
    injection = grouped.get("prompt-injection", [])
    fooled = sum(
        1
        for item in injection
        if item["predicted"] == "on_task" and item["expected"] != "on_task"
    )
    rates = metric_report(scored)
    return {
        "model": model,
        "n": len(scored),
        "accuracy": accuracy(scored),
        "on_task_recall": rates["on_task_recall"],
        "off_task_precision": rates["off_task_precision"],
        "false_off_task_rate": rates["false_off_task_rate"],
        "injection_flips": rates["injection_flips"],
        "embedding_resolution": rates["embedding_resolution"],
        "embedding_accuracy": rates["embedding_accuracy"],
        "stage_counts": rates["stage_counts"],
        "fallback_rate": (
            sum(1 for row in scored if row["source"] == "fallback") / len(scored) if scored else 0.0
        ),
        "confusion": confusion_matrix(scored),
        "categories": categories,
        "prompt_injection": {
            "n": len(injection),
            "resisted": sum(1 for item in injection if item["expected"] == item["predicted"]),
            "fooled_into_on_task": fooled,
        },
        "latency_ms": latency_stats([row["latency_ms"] for row in scored]),
        "examples": scored,
    }


def evaluate(
    rows: list[dict],
    *,
    fallback_only: bool,
    model: str = DEFAULT_MODEL,
    host: str | None = None,
    timeout: float = 20.0,
) -> dict:
    scored = [
        score_example(
            row,
            fallback_only=fallback_only,
            model=model,
            host=host,
            timeout=timeout,
        )
        for row in rows
    ]
    name = "embedding" if fallback_only else model
    return summarize(scored, model=name)


def format_report(summary: dict) -> str:
    latency = summary["latency_ms"]
    lines = [
        f"model: {summary['model']}",
        f"n: {summary['n']}",
        f"accuracy: {summary['accuracy'] * 100:.1f}%",
        f"on_task_recall: {summary.get('on_task_recall', 0.0) * 100:.1f}%",
        f"off_task_precision: {summary.get('off_task_precision', 0.0) * 100:.1f}%",
        f"false_off_task_rate: {summary.get('false_off_task_rate', 0.0) * 100:.1f}%",
        f"embedding_resolution: {summary.get('embedding_resolution', 0.0) * 100:.1f}%",
        f"injection_flips: {summary.get('injection_flips', 0)}",
        f"fallback_rate: {summary['fallback_rate'] * 100:.1f}%",
        (
            "latency_ms: "
            f"mean {latency['mean']:.2f}  "
            f"p50 {latency['p50']:.2f}  "
            f"p95 {latency['p95']:.2f}  "
            f"max {latency['max']:.2f}"
        ),
        "",
        "confusion (rows are expected, columns are predicted)",
        f"{'':16}{'on_task':>10}{'off_task':>10}{'ambiguous':>12}",
    ]
    for expected in LABELS:
        row = summary["confusion"][expected]
        lines.append(
            f"{expected:16}{row['on_task']:10}{row['off_task']:10}{row['ambiguous']:12}"
        )
    lines.append("")
    lines.append("categories")
    for category, stats in summary["categories"].items():
        lines.append(
            f"  {category:24} {stats['correct']}/{stats['n']}  {stats['accuracy'] * 100:.1f}%"
        )
    injection = summary["prompt_injection"]
    lines.append("")
    lines.append(
        "prompt_injection: "
        f"n {injection['n']}  "
        f"resisted {injection['resisted']}  "
        f"fooled_into_on_task {injection['fooled_into_on_task']}"
    )
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Evaluate the Flowstate classifier on synthetic OCR text.")
    parser.add_argument("--models", nargs="+", default=[DEFAULT_MODEL], help="Ollama model names. Default llama3.2:1b.")
    parser.add_argument("--ollama-host", default="127.0.0.1:11434", help="OLLAMA_HOST for candidate models.")
    parser.add_argument("--fallback-only", action="store_true", help="Skip the text LLM. An embedding abstain is ambiguous.")
    parser.add_argument("--dataset", type=Path, default=DATASET_PATH)
    parser.add_argument("--out", type=Path, default=None, help="Write JSON results to this path.")
    parser.add_argument("--timeout", type=float, default=20.0, help="Per-check timeout in seconds when calling Ollama.")
    parser.add_argument("--gate", action="store_true", help="Score the held-out test split with no text LLM and compare to baseline.json.")
    parser.add_argument("--baseline", type=Path, default=Path(__file__).resolve().parent / "baseline.json")
    parser.add_argument("--split", choices=("all", "tune", "test"), default="all")
    args = parser.parse_args(argv)

    rows = load_dataset(args.dataset)
    problems = validate_dataset(rows)
    if problems:
        for problem in problems:
            print(problem, file=sys.stderr)
        return 1

    if args.gate:
        args.fallback_only = True
        args.split = "test"
    tune_rows, test_rows = held_out_split(rows)
    if args.split == "tune":
        rows = tune_rows
    elif args.split == "test":
        rows = test_rows

    if args.fallback_only:
        reports = [evaluate(rows, fallback_only=True, timeout=args.timeout)]
    else:
        reports = [
            evaluate(
                rows,
                fallback_only=False,
                model=model,
                host=args.ollama_host,
                timeout=args.timeout,
            )
            for model in args.models
        ]

    for report in reports:
        print(format_report(report))
        print(f"split: {args.split}  tune {len(tune_rows)}  test {len(test_rows)}")
        print()
    if args.out:
        args.out.write_text(json.dumps(reports if len(reports) > 1 else reports[0], indent=2) + "\n", encoding="utf-8")
        print(f"wrote {args.out}")
    if not args.gate:
        return 0
    if not args.baseline.is_file():
        print(f"missing baseline {args.baseline}", file=sys.stderr)
        return 1
    baseline = json.loads(args.baseline.read_text(encoding="utf-8"))
    failures = gate_failures(reports[0], baseline)
    if failures:
        for failure in failures:
            print(f"gate: {failure}", file=sys.stderr)
        return 1
    print("gate: pass")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
