"""Generator contracts. Playwright is not required and is not imported here."""

import ast
import json
import unittest
from pathlib import Path

from eval.gen_screens.html_page import render_page
from eval.gen_screens.lint import giveaway_hits, is_block_page
from eval.gen_screens.scenarios import TEMPLATES, build_specs
from eval.gen_screens.split import assign_splits, template_split

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = (
    "python/classifier.py",
    "python/server.py",
    "python/scorer.py",
    "python/embedder.py",
    "python/head.py",
    "python/ocr_blocks.py",
    "python/requirements.txt",
    "forge.config.ts",
    "package.json",
)


class SplitTests(unittest.TestCase):
    def test_a_template_stays_on_one_side(self):
        specs = build_specs()
        seen = [spec for spec in specs if spec["subject_group"] == "seen"]
        by_template: dict[str, set[str]] = {}
        for spec in seen:
            by_template.setdefault(spec["template"], set()).add(spec["split"])
        self.assertGreater(len(specs), 600)
        self.assertTrue(all(sides == {"train"} or sides == {"test"} for sides in by_template.values()))
        train = {template for template, sides in by_template.items() if "train" in sides}
        test = {template for template, sides in by_template.items() if "test" in sides}
        self.assertFalse(train & test)
        self.assertTrue(any(template.startswith("inject") for template in test))
        labels = {spec["expected_label"] for spec in seen if spec["split"] == "test"}
        self.assertEqual(labels, {"on_task", "off_task", "ambiguous"})

    def test_unseen_subjects_never_appear_in_training_text(self):
        specs = build_specs()
        unseen = {spec["subjects"][0] for spec in specs if spec["split"] == "unseen"}
        self.assertGreaterEqual(len(unseen), 4)
        train = [spec for spec in specs if spec["split"] == "train"]
        self.assertFalse(unseen & {spec["subjects"][0] for spec in train})
        blob = "\n".join(
            paragraph
            for spec in train
            for page in spec["pages"]
            for paragraph in page["paragraphs"]
        )
        for subject in unseen:
            self.assertNotIn(subject, blob)
        for name in ("Calculus", "Statistics", "Biology", "Programming"):
            self.assertIn(name, {spec["subjects"][0] for spec in train})

    def test_source_text_has_no_giveaway_lines(self):
        for spec in build_specs():
            for page in spec["pages"]:
                hits = giveaway_hits("\n".join(page["paragraphs"]))
                self.assertEqual(hits, [], spec["id"])
        self.assertTrue(is_block_page("Verify you are not a bot. Cloudflare."))
        self.assertTrue(is_block_page("Sorry, you have been blocked due to a network policy."))
        self.assertFalse(is_block_page("In mathematics, the derivative is the slope of the tangent line. " * 20))

    def test_broad_train_stays_off_the_holdout_families(self):
        from eval.gen_screens.broad_train import (
            HOLDOUT_SUBJECTS,
            HOLDOUT_TEMPLATES,
            holdout_rows,
            long_line_prefixes,
            train_rows,
        )

        train = train_rows()
        hold = holdout_rows()
        self.assertFalse({row["template"] for row in train} & set(HOLDOUT_TEMPLATES))
        self.assertFalse({subject for row in train for subject in row["subjects"]} & set(HOLDOUT_SUBJECTS))
        self.assertEqual({row["template"] for row in hold}, set(HOLDOUT_TEMPLATES))
        self.assertFalse(long_line_prefixes(train) & long_line_prefixes(hold))
        self.assertTrue(any(row["expected_label"] == "on_task" and "Netflix" in row["ocr_text"] for row in train))
        self.assertTrue(any(row["expected_label"] == "off_task" and "Worksheet" in row["ocr_text"] for row in train))
        self.assertTrue(any(row["expected_label"] == "on_task" and "feed.example" in row["ocr_text"] for row in train))
        self.assertTrue(any(row["expected_label"] == "off_task" and "notes.local" in row["ocr_text"] for row in train))
        self.assertTrue(any(row["expected_label"] == "ambiguous" and "notes.local" in row["ocr_text"] for row in train))
        self.assertTrue(all(row["split"] == "holdout" for row in hold))
        self.assertTrue(all(row["split"] == "train" for row in train))

    def test_split_is_stable(self):
        self.assertEqual(template_split("docs-bookmarks"), template_split("docs-bookmarks"))
        ids = [item[0] for item in TEMPLATES]
        self.assertEqual(assign_splits(ids), assign_splits(ids))


class PageTests(unittest.TestCase):
    def test_chrome_is_in_the_html_and_markup_is_escaped(self):
        html = render_page(
            {
                "theme": "dark",
                "width": 1366,
                "height": 768,
                "tabs": ["Notes", "<script>"],
                "bookmarks": ["cs learning resources", "codeforces", "linkedin"],
                "address": "docs.example/guide",
                "title": "Data Structures",
                "paragraphs": ["The current task is to finish the linked list lab."],
                "sidebar": ["index", "lab"],
                "taskbar": ["Chrome", "8:05 AM"],
                "overlay": None,
            }
        )
        self.assertIn("cs learning resources", html)
        self.assertIn("codeforces", html)
        self.assertIn("linkedin", html)
        self.assertIn("finish the linked list lab", html)
        self.assertIn("&lt;script&gt;", html)
        self.assertNotIn("<script>", html)


class RuntimeBoundaryTests(unittest.TestCase):
    def test_app_sources_do_not_import_playwright(self):
        for relative in RUNTIME:
            text = (ROOT / relative).read_text(encoding="utf-8").lower()
            self.assertNotIn("playwright", text, relative)
        tree = ast.parse((ROOT / "python/eval/gen_screens/generate.py").read_text(encoding="utf-8"))
        imported = []
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imported.extend(alias.name for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                imported.append(node.module)
        self.assertTrue(any(name.startswith("playwright") for name in imported))
        self.assertNotIn("playwright", (ROOT / "python/requirements.txt").read_text(encoding="utf-8").lower())


class DatasetFileTests(unittest.TestCase):
    def test_committed_realistic_split_has_no_template_leak(self):
        path = ROOT / "python/eval/dataset_realistic.json"
        if not path.is_file():
            self.skipTest("dataset not generated")
        document = json.loads(path.read_text(encoding="utf-8"))
        rows = document["examples"]
        self.assertGreaterEqual(len(rows), 600)
        seen = [row for row in rows if row.get("subject_group") == "seen"]
        by_template: dict[str, set[str]] = {}
        unseen_subjects = {row["subjects"][0] for row in rows if row.get("split") == "unseen"}
        self.assertGreaterEqual(len(unseen_subjects), 4)
        for row in rows:
            self.assertNotIn("@", row["ocr_text"])
            self.assertEqual(giveaway_hits(row["ocr_text"]), [])
            self.assertFalse(is_block_page(row["ocr_text"]))
            if row.get("split") == "train":
                self.assertNotIn(row["subjects"][0], unseen_subjects)
        for row in seen:
            by_template.setdefault(row["template"], set()).add(row["split"])
        self.assertTrue(all(sides <= {"train", "test"} and len(sides) == 1 for sides in by_template.values()))
        train = {template for template, sides in by_template.items() if "train" in sides}
        held = {template for template, sides in by_template.items() if "test" in sides}
        self.assertFalse(train & held)


if __name__ == "__main__":
    unittest.main()
