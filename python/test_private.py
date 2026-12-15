import json
import os
import tempfile
import unittest
from pathlib import Path

from eval.capture_private import append_record, build_record, capture_ocr, redact


class RedactionTests(unittest.TestCase):
    def test_redacts_email_query_and_long_digits(self):
        raw = "Mail ada@example.com open https://notes.example/watch?v=secret and code 1234567890"
        cleaned = redact(raw)
        self.assertNotIn("ada@example.com", cleaned)
        self.assertIn("[redacted-email]", cleaned)
        self.assertNotIn("v=secret", cleaned)
        self.assertIn("https://notes.example/watch", cleaned)
        self.assertNotIn("1234567890", cleaned)
        self.assertIn("[redacted-number]", cleaned)
        self.assertIn("10:41", redact("clock 10:41 stays"))

    def test_record_drops_the_raw_text_and_limits_fields(self):
        record = build_record(
            "see ada@example.com",
            "off_task",
            ["  Math  "] + [f"s{i}" for i in range(12)],
            [" todo "] + ["x" * 150],
        )
        self.assertNotIn("ada@example.com", json.dumps(record))
        self.assertEqual(len(record["subjects"]), 10)
        self.assertEqual(len(record["todos"]), 2)
        self.assertLessEqual(len(record["todos"][1]["text"]), 100)
        with self.assertRaises(ValueError):
            build_record("text", "sleepy", [], [])

    def test_append_refuses_a_path_outside_private_and_closes_the_image(self):
        record = build_record("plain notes", "ambiguous", ["Math"], ["worksheet"])
        with tempfile.TemporaryDirectory() as folder:
            outside = Path(folder) / "dataset.jsonl"
            with self.assertRaises(ValueError):
                append_record(record, outside)
            self.assertFalse(outside.exists())
            inside = Path(folder) / "private" / "dataset.jsonl"
            append_record(record, inside)
            saved = json.loads(inside.read_text(encoding="utf-8"))
            self.assertEqual(saved["expected_label"], "ambiguous")

        class Img:
            def __init__(self):
                self.closed = False

            def close(self):
                self.closed = True

        image = Img()
        text = capture_ocr(lambda: image, lambda img: "ocr " + str(img.closed))
        self.assertTrue(image.closed)
        self.assertIn("ocr", text)

    def test_app_modules_do_not_import_the_cli(self):
        root = Path(__file__).resolve().parent
        combined = ""
        for name in ("classifier.py", "server.py", "safe_log.py"):
            combined += (root / name).read_text(encoding="utf-8")
        self.assertNotIn("capture_private", combined)
        self.assertNotIn("eval.private", combined)

    def test_private_directory_is_gitignored(self):
        root = Path(__file__).resolve().parent.parent
        ignore = (root / ".gitignore").read_text(encoding="utf-8")
        self.assertIn("python/eval/private/", ignore)
        self.assertIn("*.private.jsonl", ignore)
        self.assertFalse(os.path.exists(root / "python" / "eval" / "private" / "dataset.jsonl"))


if __name__ == "__main__":
    unittest.main()
