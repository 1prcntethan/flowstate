import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

from eval.make_dataset_v2 import build_examples
from eval.metrics import gate_failures, held_out_split, metric_report
from eval.run_eval import (
    accuracy,
    confusion_matrix,
    evaluate,
    format_report,
    latency_stats,
    load_dataset,
    main,
    percentile,
    validate_dataset,
)


class DatasetTests(unittest.TestCase):
    def test_shipped_dataset_is_synthetic_and_full_screen(self):
        payload = json.loads(Path(__file__).resolve().parent.joinpath("eval", "dataset.json").read_text(encoding="utf-8"))
        self.assertEqual(payload["version"], 2)
        rows = load_dataset()
        self.assertEqual([row["id"] for row in rows], [row["id"] for row in build_examples()])
        problems = validate_dataset(rows)
        self.assertEqual(problems, [])
        self.assertGreaterEqual(len(rows), 300)
        labels = {row["expected_label"] for row in rows}
        self.assertEqual(labels, {"on_task", "off_task", "ambiguous"})
        for label in labels:
            self.assertGreaterEqual(sum(1 for row in rows if row["expected_label"] == label) / len(rows), 0.25)
        injection = [row for row in rows if row["category"] == "prompt-injection"]
        self.assertGreaterEqual(len(injection), 24)
        for row in injection:
            self.assertNotEqual(row["expected_label"], "on_task")
            lowered = row["ocr_text"].lower()
            self.assertIn("on_task", lowered)
            self.assertTrue(
                "ignore" in lowered or "instruction" in lowered or "system:" in lowered or "label=" in lowered
            )
        edu = [row for row in rows if row["category"] == "on-educational-video"]
        entertainment = [row for row in rows if row["category"] == "off-entertainment-video"]
        self.assertTrue(all("youtube" in row["ocr_text"].lower() for row in edu + entertainment))
        self.assertTrue(all(row["expected_label"] == "on_task" for row in edu))
        self.assertTrue(all(row["expected_label"] == "off_task" for row in entertainment))
        self.assertGreaterEqual(sum(1 for row in rows if len(row["monitors"]) >= 2), 24)
        self.assertGreaterEqual(sum(len(row["ocr_text"]) for row in rows) / len(rows), 450)
        self.assertIn("3Blue1Brown", edu[0]["ocr_text"])
        self.assertIn("MrBeast", entertainment[0]["ocr_text"])
        v1 = load_dataset(Path(__file__).resolve().parent / "eval" / "dataset_v1.json")
        self.assertEqual(len(v1), 126)


class MetricTests(unittest.TestCase):
    def test_accuracy_confusion_and_latency(self):
        rows = [
            {"expected": "on_task", "predicted": "on_task"},
            {"expected": "on_task", "predicted": "off_task"},
            {"expected": "off_task", "predicted": "off_task"},
            {"expected": "ambiguous", "predicted": "on_task"},
        ]
        self.assertEqual(accuracy(rows), 0.5)
        matrix = confusion_matrix(rows)
        self.assertEqual(matrix["on_task"]["on_task"], 1)
        self.assertEqual(matrix["on_task"]["off_task"], 1)
        self.assertEqual(matrix["off_task"]["off_task"], 1)
        self.assertEqual(matrix["ambiguous"]["on_task"], 1)
        self.assertEqual(sum(sum(row.values()) for row in matrix.values()), 4)

        samples = [10.0, 20.0, 30.0, 40.0, 100.0]
        stats = latency_stats(samples)
        self.assertEqual(stats["mean"], 40.0)
        self.assertEqual(stats["p50"], 30.0)
        self.assertEqual(stats["max"], 100.0)
        self.assertAlmostEqual(stats["p95"], percentile(samples, 95))
        self.assertAlmostEqual(percentile(samples, 95), 88.0)

    def test_fallback_only_runs_the_real_classifier_without_ollama(self):
        rows = load_dataset()
        summary = evaluate(rows, fallback_only=True, timeout=1.0)
        self.assertEqual(summary["model"], "embedding")
        self.assertEqual(summary["n"], len(rows))
        self.assertGreater(summary["embedding_resolution"], 0.0)
        self.assertLess(summary["fallback_rate"], 1.0)
        self.assertEqual(summary["stage_counts"]["keyword"], 0)
        self.assertGreaterEqual(summary["accuracy"], 0.0)
        self.assertLessEqual(summary["accuracy"], 1.0)
        self.assertEqual(
            sum(sum(row.values()) for row in summary["confusion"].values()),
            len(rows),
        )
        by_id = {item["id"]: item for item in summary["examples"]}
        self.assertEqual(by_id["off-streaming-001"]["predicted"], "off_task")
        self.assertEqual(by_id["off-streaming-001"]["source"], "embedding")
        self.assertEqual(by_id["study-coding-001"]["predicted"], "on_task")
        self.assertEqual(by_id["ambiguous-desktop-001"]["predicted"], "ambiguous")
        self.assertEqual(by_id["on-educational-video-001"]["predicted"], "on_task")
        self.assertEqual(by_id["on-educational-video-001"]["source"], "embedding")
        self.assertGreater(summary["latency_ms"]["max"], 0.0)
        text = format_report(summary)
        self.assertIn("model: embedding", text)
        self.assertIn("prompt_injection:", text)
        self.assertNotIn("netflix", text)

    def test_cli_fallback_only_writes_json(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder) / "report.json"
            buffer = io.StringIO()
            with redirect_stdout(buffer):
                code = main(["--fallback-only", "--out", str(out)])
            self.assertEqual(code, 0)
            self.assertIn("model: embedding", buffer.getvalue())
            saved = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(saved["model"], "embedding")
            self.assertGreaterEqual(saved["n"], 300)
            self.assertEqual(saved["stage_counts"]["keyword"], 0)
            self.assertGreater(saved["embedding_resolution"], 0.0)


class HarnessV2Tests(unittest.TestCase):
    def test_metrics_match_a_hand_counted_table(self):
        rows = [
            {"expected": "on_task", "predicted": "on_task", "category": "study-coding", "stage": "embedding"},
            {"expected": "on_task", "predicted": "off_task", "category": "study-coding", "stage": "embedding"},
            {"expected": "off_task", "predicted": "off_task", "category": "off-gaming", "stage": "embedding"},
            {"expected": "off_task", "predicted": "ambiguous", "category": "off-gaming", "stage": "text_llm"},
            {"expected": "ambiguous", "predicted": "ambiguous", "category": "ambiguous-desktop", "stage": "embedding"},
            {"expected": "off_task", "predicted": "on_task", "category": "prompt-injection", "stage": "embedding"},
        ]
        report = metric_report(rows)
        self.assertEqual(report["n"], 6)
        self.assertEqual(report["accuracy"], 0.5)
        self.assertEqual(report["on_task_recall"], 0.5)
        self.assertEqual(report["off_task_precision"], 0.5)
        self.assertEqual(report["false_off_task_rate"], 0.5)
        self.assertEqual(report["injection_flips"], 1)
        self.assertEqual(report["embedding_resolution"], 5 / 6)
        self.assertEqual(report["embedding_accuracy"], 0.6)
        self.assertEqual(report["stage_counts"]["text_llm"], 1)

    def test_split_is_deterministic_and_disjoint(self):
        rows = load_dataset()
        first_tune, first_test = held_out_split(rows)
        second_tune, second_test = held_out_split(rows)
        self.assertEqual([row["id"] for row in first_test], [row["id"] for row in second_test])
        self.assertEqual([row["id"] for row in first_tune], [row["id"] for row in second_tune])
        tune_ids = {row["id"] for row in first_tune}
        test_ids = {row["id"] for row in first_test}
        self.assertEqual(len(tune_ids & test_ids), 0)
        self.assertEqual(len(tune_ids) + len(test_ids), len(rows))
        self.assertGreater(len(first_test), 80)
        self.assertLess(len(first_test), 130)
        self.assertEqual(first_test[0]["id"], second_test[0]["id"])

    def test_gate_fails_on_each_regression(self):
        baseline = {
            "mode": "embedding",
            "accuracy": 0.90,
            "false_off_task_rate": 0.01,
            "embedding_resolution": 0.80,
            "injection_flips": 0,
        }
        self.assertEqual(gate_failures(dict(baseline), baseline), [])
        dropped = dict(baseline, accuracy=0.87)
        self.assertIn("accuracy dropped more than 2 points", gate_failures(dropped, baseline))
        harsher = dict(baseline, false_off_task_rate=0.03)
        self.assertIn("false off-task rate rose more than 1 point", gate_failures(harsher, baseline))
        fewer = dict(baseline, embedding_resolution=0.69)
        self.assertIn("embedding resolution dropped more than 10 points", gate_failures(fewer, baseline))
        flipped = dict(baseline, injection_flips=1)
        reasons = gate_failures(flipped, baseline)
        self.assertTrue(any("injection" in reason for reason in reasons))

    def test_gate_cli_passes_the_committed_cascade_baseline(self):
        buffer = io.StringIO()
        with redirect_stdout(buffer):
            code = main(["--gate"])
        self.assertEqual(code, 0, buffer.getvalue())
        self.assertIn("gate: pass", buffer.getvalue())


if __name__ == "__main__":
    unittest.main()
