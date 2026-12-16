"""Generator contracts. Playwright is not required and is not imported here."""

import ast
import json
import unittest
from pathlib import Path

from eval.gen_screens.html_page import render_page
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
        by_template: dict[str, set[str]] = {}
        for spec in specs:
            by_template.setdefault(spec["template"], set()).add(spec["split"])
        self.assertGreater(len(specs), 600)
        self.assertTrue(all(len(sides) == 1 for sides in by_template.values()))
        train = {template for template, sides in by_template.items() if "train" in sides}
        test = {template for template, sides in by_template.items() if "test" in sides}
        self.assertFalse(train & test)
        self.assertTrue(any(template.startswith("inject") for template in test))
        labels = {spec["expected_label"] for spec in specs if spec["split"] == "test"}
        self.assertEqual(labels, {"on_task", "off_task", "ambiguous"})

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
        by_template: dict[str, set[str]] = {}
        for row in rows:
            by_template.setdefault(row["template"], set()).add(row["split"])
            self.assertNotIn("@", row["ocr_text"])
            self.assertNotIn("ocr_text", json.dumps({key: row[key] for key in row if key != "ocr_text"}))
        self.assertTrue(all(len(sides) == 1 for sides in by_template.values()))
        train = {template for template, sides in by_template.items() if "train" in sides}
        held = {template for template, sides in by_template.items() if "test" in sides}
        self.assertFalse(train & held)


if __name__ == "__main__":
    unittest.main()
