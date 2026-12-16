import io
import json
import os
import unittest
from contextlib import redirect_stderr, redirect_stdout

import classifier
from safe_log import log_event

SECRET_OCR = "UNIQUE_OCR_SENTINEL"
SECRET_MODEL = "SECRET_MODEL_REPLY"


def _run(fn):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        result = fn()
    return result, out.getvalue(), err.getvalue()


def _abstain(ocr_text, subjects, todos, allowed):
    return {"label": "ambiguous", "reason": "low text", "committed": False, "stage": "abstain"}


def _commit(label):
    def score(ocr_text, subjects, todos, allowed):
        return {"label": label, "reason": "embedding match", "committed": True, "stage": "embedding"}

    return score


class CascadeTests(unittest.TestCase):
    def test_context_is_truncated_and_controls_are_stripped(self):
        raw = "  read\nchapter\x00 " + ("b" * 200)
        cleaned = classifier.clean_context(raw)
        self.assertNotIn("\n", cleaned)
        self.assertNotIn("\x00", cleaned)
        self.assertLessEqual(len(cleaned), classifier.TEXT_MAX)
        todos = [{"text": f"task{i}"} for i in range(11)]
        self.assertEqual(len(classifier.sanitize_todos(todos)), 10)
        self.assertNotIn("task10", classifier.sanitize_todos(todos))

    def test_an_injected_head_commits_without_a_model_call(self):
        def head(_ocr, _subjects, _todos, _allowed):
            return {"label": "off_task", "committed": True, "confidence": 0.88}

        result, out, err = _run(
            lambda: classifier.classify_screen("youtube", score=_abstain, head=head)
        )
        self.assertEqual(result["label"], "off_task")
        self.assertEqual(result["source"], "head")
        self.assertEqual(result["stage"], "head")
        self.assertEqual(result["reason"], "head")
        self.assertNotIn("youtube", out + err)

    def test_an_uncommitted_head_stays_ambiguous(self):
        def head(_ocr, _subjects, _todos, _allowed):
            return {"label": "ambiguous", "committed": False}

        result, out, err = _run(
            lambda: classifier.classify_screen(SECRET_OCR, score=_abstain, head=head)
        )
        self.assertEqual(result["label"], "ambiguous")
        self.assertEqual(result["confidence"], 0.5)
        self.assertEqual(result["source"], "fallback")
        self.assertEqual(result["stage"], "degraded")
        self.assertEqual(result["reason"], "undecided")
        self.assertNotIn(SECRET_OCR, out + err)

    def test_a_confident_embedding_commits(self):
        result, out, err = _run(
            lambda: classifier.classify_screen(SECRET_OCR, score=_commit("off_task"))
        )
        self.assertEqual(result["label"], "off_task")
        self.assertEqual(result["source"], "embedding")
        self.assertEqual(result["stage"], "embedding")
        self.assertEqual(result["reason"], "embedding match")
        self.assertEqual(result["confidence"], classifier.EMBED_CONFIDENCE)
        self.assertNotIn(SECRET_OCR, out + err)

    def test_an_abstain_without_a_head_stays_ambiguous(self):
        result, out, err = _run(
            lambda: classifier.classify_screen("calculus on youtube", score=_abstain)
        )
        self.assertEqual(result["label"], "ambiguous")
        self.assertEqual(result["confidence"], 0.5)
        self.assertEqual(result["reason"], "undecided")
        self.assertEqual(result["source"], "fallback")
        self.assertNotIn("youtube", out + err)
        self.assertNotIn("calculus", out + err)


class SafeLogTests(unittest.TestCase):
    def test_refuses_screen_fields_and_long_strings(self):
        def emit():
            log_event(
                "classified",
                label="on_task",
                ocr_text=SECRET_OCR,
                prompt=SECRET_OCR,
                response={"response": SECRET_MODEL},
                note=SECRET_OCR * 5,
            )

        _, out, err = _run(emit)
        self.assertNotIn(SECRET_OCR, out + err)
        self.assertNotIn(SECRET_MODEL, out + err)
        payload = json.loads(out.strip())
        self.assertEqual(payload["event"], "classified")
        self.assertEqual(payload["label"], "on_task")
        self.assertNotIn("note", payload)


class SourceTests(unittest.TestCase):
    def test_sidecar_sources_do_not_hardcode_paths_or_log_screen_text(self):
        root = os.path.dirname(os.path.abspath(__file__))
        combined = ""
        for name in ("classifier.py", "server.py", "safe_log.py", "ocr_blocks.py", "embedder.py", "session_profile.py", "scorer.py", "domains.py"):
            with open(os.path.join(root, name), encoding="utf-8") as handle:
                combined += handle.read()
        self.assertNotIn("C:\\Users", combined)
        self.assertNotIn("getlogin", combined)
        self.assertNotIn("pygetwindow", combined)
        self.assertNotIn("AppKit", combined)
        self.assertNotIn("window_title", combined)
        self.assertNotIn("RAW RESPONSE", combined)
        self.assertNotIn("OCR SCANNED", combined)
        self.assertNotIn("monitors[1]", combined.replace("monitors[1:]", ""))
        self.assertNotIn("ollama", combined.lower())
        self.assertNotIn("FLOWSTATE_LLM", combined)


if __name__ == "__main__":
    unittest.main()
