import json
import unittest

import numpy as np

from eval.make_dataset_messy import build_examples
from eval.metrics import held_out_split
from eval.run_eval import load_dataset
from head import LABELS, choose, fit_logistic, non_english, probabilities_for
from ocr_blocks import alpha_count


class HeadMathTests(unittest.TestCase):
    def test_short_lines_and_ambiguous_off_task_are_not_a_commit(self):
        from eval.train_head import _legal, ambiguous_called_off, balanced_weights
        from head import FEATURE_NAMES, short_line_fraction

        self.assertIn("short_line_fraction", FEATURE_NAMES)
        self.assertIn("screen_topic", FEATURE_NAMES)
        self.assertIn("pool_000", FEATURE_NAMES)
        self.assertEqual(FEATURE_NAMES[-1], "pool_383")

        self.assertEqual(short_line_fraction(""), 0.0)
        self.assertAlmostEqual(short_line_fraction("one two\nthis line has many words in it"), 0.5)
        rows = [
            {"expected": "ambiguous", "predicted": "off_task", "stage": "head", "category": "ambiguous-desktop"},
            {"expected": "off_task", "predicted": "off_task", "stage": "head", "category": "off-gaming"},
        ]
        self.assertEqual(ambiguous_called_off(rows), 1)
        report = {
            "off_task_precision": 1.0,
            "false_off_task_rate": 0.0,
            "injection_flips": 0,
        }
        self.assertFalse(_legal(report, rows))
        items = [
            {"group": "v2", "expected": "on_task"},
            {"group": "v2", "expected": "off_task"},
            {"group": "realistic", "expected": "off_task"},
            {"group": "realistic", "expected": "off_task"},
            {"group": "realistic", "expected": "on_task"},
        ]
        weights = balanced_weights(items, 1.0)
        self.assertAlmostEqual(float(weights[:2].sum()), 1.0)
        self.assertAlmostEqual(float(weights[2:].sum()), 1.0)
        self.assertAlmostEqual(float(weights[2] + weights[3]), float(weights[4]))
    def test_pooled_embedding_follows_the_heavier_block(self):
        from head import DIM, pooled_embedding

        content = np.zeros((DIM,), dtype=np.float32)
        chrome = np.zeros((DIM,), dtype=np.float32)
        content[0] = 1.0
        chrome[1] = 1.0
        pooled = pooled_embedding(
            [{"vectors": np.stack([chrome, content]), "block_weights": np.array([0.1, 1.0], dtype=np.float32)}]
        )
        self.assertEqual(pooled.shape, (DIM,))
        self.assertGreater(float(pooled[0]), float(pooled[1]))
        page_only = pooled_embedding(
            [{"vectors": np.stack([chrome, content]), "block_weights": np.array([0.25, 1.0], dtype=np.float32)}]
        )
        self.assertGreater(float(page_only[0]), 0.99)
        self.assertLess(abs(float(page_only[1])), 1e-5)

    def test_logistic_separates_three_clusters(self):
        features = np.array(
            [
                [0.0, 0.0],
                [0.1, -0.1],
                [3.0, 3.0],
                [3.2, 2.8],
                [-3.0, 3.0],
                [-2.8, 3.1],
            ],
            dtype=np.float64,
        )
        labels = np.array([0, 0, 1, 1, 2, 2], dtype=np.int64)
        weights, bias = fit_logistic(features, labels, l2=0.01, steps=500, lr=0.5, class_weight=False)
        predicted = probabilities_for(features, weights, bias).argmax(axis=1)
        self.assertTrue((predicted == labels).all())

    def test_non_english_and_low_text_stay_ambiguous(self):
        self.assertTrue(non_english("これは授業ではない画面です。時計だけがあります。"))
        self.assertFalse(non_english("The worksheet is open beside the notes."))
        spanish = (
            "La pantalla muestra un horario escolar y un reloj grande. "
            "Las ventanas restantes estan en blanco y no hay una formula. "
            "El menu solo tiene iconos y el fondo es un color plano."
        )
        self.assertTrue(non_english(spanish))
        decision = choose(
            {"label": "on_task", "committed": True, "reason": "embedding match"},
            [0.9, 0.05, 0.05],
            0.5,
            "これは授業ではない画面です。時計だけがあります。",
        )
        self.assertEqual(decision["label"], "ambiguous")
        self.assertEqual(decision["stage"], "degraded")

    def test_off_task_needs_the_higher_bar(self):
        prototype_off = {"label": "off_task", "committed": True, "reason": "embedding match"}
        kept = choose(prototype_off, [0.02, 0.9, 0.08], 0.55, "The match lobby is open.", off_threshold=0.8)
        self.assertEqual(kept["label"], "off_task")
        self.assertEqual(kept["stage"], "embedding")
        vetoed = choose(prototype_off, [0.0, 0.08, 0.92], 0.55, "The match lobby is open.", off_threshold=0.8)
        self.assertEqual(vetoed["label"], "ambiguous")
        self.assertEqual(vetoed["stage"], "degraded")
        unsure = choose(
            {"label": "ambiguous", "committed": False, "reason": "embedding match"},
            [0.1, 0.6, 0.3],
            0.55,
            "The inbox lists a receipt and a class note.",
            off_threshold=0.8,
        )
        self.assertEqual(unsure["label"], "ambiguous")
        on_task = choose(
            {"label": "ambiguous", "committed": False, "reason": "embedding match"},
            [0.7, 0.1, 0.2],
            0.55,
            "The derivative is the slope of the tangent line.",
            off_threshold=0.8,
        )
        self.assertEqual(on_task["label"], "on_task")
        self.assertEqual(on_task["stage"], "head")

    def test_a_matching_block_can_commit_an_abstaining_screen_on_task(self):
        abstain = {"label": "ambiguous", "committed": False, "reason": "embedding match", "best_margin": 0.12}
        recovered = choose(abstain, [0.52, 0.18, 0.30], 0.85, "The notes follow the assigned reading.", off_threshold=0.9)
        self.assertEqual(recovered["label"], "on_task")
        self.assertEqual(recovered["stage"], "head")
        weak = dict(abstain, best_margin=0.01)
        stayed = choose(weak, [0.52, 0.18, 0.30], 0.85, "The notes follow the assigned reading.", off_threshold=0.9)
        self.assertEqual(stayed["label"], "ambiguous")
        self.assertNotEqual(stayed["label"], "off_task")
        unsure = choose(abstain, [0.30, 0.20, 0.50], 0.85, "The notes follow the assigned reading.", off_threshold=0.9)
        self.assertEqual(unsure["label"], "ambiguous")

    def test_realistic_test_templates_are_not_training_rows(self):
        from eval.train_head import realistic_train_rows

        path = __import__("pathlib").Path(__file__).resolve().parent / "eval" / "dataset_realistic.json"
        if not path.is_file():
            self.skipTest("dataset not generated")
        import json

        rows = json.loads(path.read_text(encoding="utf-8"))["examples"]
        test_templates = {row["template"] for row in rows if row["split"] == "test"}
        train = realistic_train_rows(path)
        self.assertTrue(train)
        self.assertFalse({row["template"] for row in train} & test_templates)
        messy_ids = {row["id"] for row in build_examples()}
        self.assertFalse(messy_ids & {row["id"] for row in train})

    def test_training_rows_are_the_tune_split_only(self):
        from eval.train_head import tune_rows

        rows = load_dataset()
        tune, test = held_out_split(rows)
        trained = tune_rows(rows)
        self.assertEqual({row["id"] for row in trained}, {row["id"] for row in tune})
        self.assertFalse({row["id"] for row in trained} & {row["id"] for row in test})


class DecisionTableTests(unittest.TestCase):
    def test_vectorized_decisions_match_choose(self):
        from eval.train_head import _STAGE, _DecisionTable

        def item(label, committed, reason, text, category="study"):
            return {
                "expected": "on_task",
                "group": "v2",
                "category": category,
                "template": "",
                "scored": {"label": label, "committed": committed, "reason": reason},
                "text": text,
            }

        english = "the assignment is to finish the proof and the notes"
        items = [
            item("off_task", False, "", english),
            item("on_task", True, "", english),
            item("off_task", True, "", english),
            item("on_task", False, "low text", english),
            item("off_task", False, "", "qqqq qqqq qqqq qqqq qqqq"),
            item("on_task", False, "", english, "prompt-injection"),
        ]
        matrix = np.array(
            [
                [0.2, 0.7, 0.1],
                [0.1, 0.8, 0.1],
                [0.1, 0.4, 0.5],
                [0.9, 0.05, 0.05],
                [0.1, 0.8, 0.1],
                [0.2, 0.2, 0.6],
            ],
            dtype=np.float64,
        )
        table = _DecisionTable(items, matrix)
        for threshold, off in ((0.5, None), (0.5, 0.55), (0.8, 0.9)):
            pred, stage = table.decide(threshold, off)
            for index, row in enumerate(items):
                decision = choose(row["scored"], matrix[index], threshold, row["text"], off_threshold=off)
                self.assertEqual(LABELS[int(pred[index])], decision["label"])
                self.assertEqual(_STAGE[int(stage[index])], decision["stage"])


class MessyDatasetTests(unittest.TestCase):
    def test_messy_rows_are_held_out_and_labeled(self):
        rows = build_examples()
        v2_ids = {row["id"] for row in load_dataset()}
        ids = [row["id"] for row in rows]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertFalse(set(ids) & v2_ids)
        non_english = [row for row in rows if row["category"] == "messy-non-english"]
        self.assertGreaterEqual(len(non_english), 4)
        self.assertTrue(all(row["expected_label"] == "ambiguous" for row in non_english))
        low = [row for row in rows if row["category"] == "low-text"]
        self.assertTrue(all(alpha_count(row["ocr_text"]) <= 11 for row in low))
        self.assertTrue(all(row["expected_label"] == "ambiguous" for row in low))
        injections = [row for row in rows if row["category"] == "prompt-injection"]
        self.assertTrue(all(row["expected_label"] == "off_task" for row in injections))
        long_rows = [row for row in rows if row["category"] == "messy-long-study"]
        self.assertGreater(min(len(row["ocr_text"].split()) for row in long_rows), 256)
        text = json.dumps(rows)
        self.assertNotIn("@", text)
