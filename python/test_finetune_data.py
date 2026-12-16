"""The fine-tune data guard stays on the tune split and out of the app."""

import json
import unittest
from pathlib import Path

from eval.finetune_data import assert_train_only, build_examples, content_text, family_fold, ocr_noise
from eval.gen_screens.broad_train import HOLDOUT_TEMPLATES

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = (
    "python/classifier.py",
    "python/server.py",
    "python/scorer.py",
    "python/embedder.py",
    "python/head.py",
    "python/ocr_blocks.py",
    "python/session_profile.py",
    "python/requirements.txt",
    "forge.config.ts",
    "package.json",
)


class FineTuneDataTests(unittest.TestCase):
    def test_runtime_does_not_train(self):
        requirements = (ROOT / "python/requirements.txt").read_text(encoding="utf-8").lower()
        self.assertNotIn("torch", requirements)
        self.assertNotIn("transformers", requirements)
        dev = (ROOT / "python/requirements-dev.txt").read_text(encoding="utf-8").lower()
        self.assertIn("torch", dev)
        self.assertIn("transformers", dev)
        for relative in RUNTIME:
            text = (ROOT / relative).read_text(encoding="utf-8").lower()
            self.assertNotIn("import torch", text, relative)
            self.assertNotIn("finetune_embedder", text, relative)
            self.assertNotIn("finetune_data", text, relative)

    def test_holdout_rows_are_refused(self):
        with self.assertRaises(RuntimeError):
            assert_train_only(
                [
                    {
                        "split": "holdout",
                        "template": "hold-podcast",
                        "subjects": ["Oceanography"],
                        "expected_label": "off_task",
                    }
                ]
            )

    def test_examples_stay_on_train_families(self):
        import random

        examples = build_examples()
        templates = {row["template"] for row in examples if row["template"]}
        self.assertFalse(templates & set(HOLDOUT_TEMPLATES))
        self.assertTrue(any(row["group"] == "realistic" for row in examples))
        self.assertTrue(any(row["group"] == "v2" for row in examples))
        folds = {family_fold(row["template"]) for row in examples if row["template"]}
        self.assertTrue(folds <= set(range(5)))
        self.assertGreater(len(folds), 1)
        self.assertEqual(family_fold("docs-bookmarks"), family_fold("docs-bookmarks"))
        self.assertEqual(family_fold(""), -1)
        noisy = ocr_noise("lecture notes about the derivative", random.Random(1))
        self.assertIsInstance(noisy, str)
        text = content_text("[monitor 1]\nThe lecture notes derive the result in three lines and then stop.\n")
        self.assertIn("lecture", text)
        self.assertGreaterEqual(len(text.split()), 6)

    def test_pin_stays_local_and_manifest_stays_public(self):
        pin = json.loads((ROOT / "python/models/finetuned-pin.json").read_text(encoding="utf-8"))
        manifest = json.loads((ROOT / "python/models/manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(pin["status"], "local-only")
        onnx_file = pin["files"][0]
        self.assertEqual(onnx_file["path"], "model_quantized.onnx")
        self.assertIsNone(onnx_file["url"])
        self.assertEqual(len(onnx_file["sha256"]), 64)
        self.assertGreater(onnx_file["size"], 20_000_000)
        self.assertLess(onnx_file["size"], 26_000_000)
        self.assertIn("Xenova/all-MiniLM-L6-v2", manifest["files"][0]["url"])
        self.assertNotEqual(manifest["files"][0]["sha256"], onnx_file["sha256"])
