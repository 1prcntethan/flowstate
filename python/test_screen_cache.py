import io
import json
import unittest
from contextlib import redirect_stderr, redirect_stdout

from PIL import Image

import server
from screen_cache import FINGERPRINT_SIZE, MAX_CONSECUTIVE_REUSES, screen_fingerprints


def _image(color):
    return Image.new("RGB", (64, 32), color)


def _app(colors, calls):
    def capture():
        return [_image(color) for color in colors()]

    def ocr(_images):
        calls["ocr"] += 1
        return {"text": "worksheet", "block_count": 1, "word_count": 12}

    def classify(_text, _subjects, _todos, allowed=None):
        calls["classify"] += 1
        return {
            "label": "on_task",
            "confidence": 0.95,
            "reason": "embedding match",
            "source": "embedding",
            "fallbackStage": None,
            "stage": "embedding",
        }

    app = server.create_app(token="secret", capture=capture, ocr=ocr, classify=classify)
    return app.test_client()


def _post(client, payload):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        response = client.post(
            "/classify",
            headers={"Authorization": "Bearer secret"},
            json=payload,
        )
    return response, out.getvalue(), err.getvalue()


class ShortcutTests(unittest.TestCase):
    def test_unchanged_screen_skips_ocr_and_the_head_three_times(self):
        calls = {"ocr": 0, "classify": 0}
        current = ["#112233"]

        def colors():
            return list(current)

        client = _app(colors, calls)
        payload = {"subjects": ["Algebra"], "todos": [{"text": "problem set"}]}
        first, out, err = _post(client, payload)
        self.assertEqual(first.get_json()["stage"], "embedding")
        self.assertEqual(calls, {"ocr": 1, "classify": 1})

        for _ in range(MAX_CONSECUTIVE_REUSES):
            response, reuse_out, reuse_err = _post(client, payload)
            body = response.get_json()
            self.assertEqual(body["label"], "on_task")
            self.assertEqual(body["reason"], "embedding match")
            self.assertEqual(body["source"], "embedding")
            self.assertEqual(body["stage"], "cache")
            self.assertNotIn("fingerprint", body)
            self.assertNotIn("fingerprint", reuse_out + reuse_err)
            self.assertEqual(calls["ocr"], 1)
            self.assertEqual(calls["classify"], 1)

        forced, _, _ = _post(client, payload)
        self.assertEqual(forced.get_json()["stage"], "embedding")
        self.assertEqual(calls, {"ocr": 2, "classify": 2})
        self.assertNotIn("fingerprint", out + err)

    def test_a_changed_screen_or_subject_or_away_runs_the_full_check(self):
        calls = {"ocr": 0, "classify": 0}
        current = ["#112233"]
        client = _app(lambda: list(current), calls)
        payload = {"subjects": ["Algebra"], "todos": [{"text": "problem set"}]}
        _post(client, payload)
        current[0] = "#445566"
        changed, _, _ = _post(client, payload)
        self.assertEqual(changed.get_json()["stage"], "embedding")
        self.assertEqual(calls["ocr"], 2)

        current[0] = "#112233"
        _post(client, payload)
        other = {"subjects": ["History"], "todos": [{"text": "problem set"}]}
        subject, _, _ = _post(client, other)
        self.assertEqual(subject.get_json()["stage"], "embedding")
        listed, _, _ = _post(client, {**other, "allowed": ["Discord"]})
        self.assertEqual(listed.get_json()["stage"], "embedding")
        away, _, _ = _post(client, {**other, "away": True})
        self.assertEqual(away.get_json()["stage"], "embedding")
        self.assertEqual(calls["ocr"], 6)
        self.assertEqual(calls["classify"], 6)

    def test_fingerprint_is_grayscale_bytes_and_is_not_a_file(self):
        image = _image("#abcdef")
        sampled = screen_fingerprints([image])
        self.assertEqual(len(sampled), 1)
        self.assertEqual(len(sampled[0]), FINGERPRINT_SIZE[0] * FINGERPRINT_SIZE[1])
        self.assertEqual(sampled, screen_fingerprints([_image("#abcdef")]))
        self.assertNotEqual(sampled, screen_fingerprints([_image("#000000")]))
        self.assertIsNone(screen_fingerprints([object()]))
        image.close()


if __name__ == "__main__":
    unittest.main()
