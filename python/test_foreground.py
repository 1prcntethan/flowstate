"""Foreground app detection stays local, optional, and unnamed in logs."""

import io
import json
import subprocess
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import patch

import numpy as np

import foreground
import server
from allowed_apps import ALLOWED_CHROME_WEIGHT, blocks_for_scoring, foreground_matches_allowed
from classifier import classify_screen
from safe_log import log_event
from screen_cache import ScreenCache
from scorer import score_check

TH = {
    "top_k": 3,
    "lambda": 1.0,
    "delta": 0.05,
    "on_threshold": 0.2,
    "off_threshold": -0.05,
    "d_min": 0.4,
    "d_on_max": 0.55,
    "close_gap": 0.5,
    "low_text_words": 12,
    "allowed_header_lines": 4,
}
WORDS = " ".join(["notes"] * 20)
STUDY = "The lecture derives the derivative in three lines and then stops."
SECRET_APP = "SecretForegroundApp"


def _axis(index: int, size: int = 4) -> np.ndarray:
    vector = np.zeros(size, dtype=np.float32)
    vector[index] = 1.0
    return vector


def _profile(vector: np.ndarray):
    class Profile:
        vectors = vector.reshape(1, -1)
        weights = np.array([1.0], dtype=np.float32)

    return Profile()


def _prototypes(vector: np.ndarray):
    class Prototypes:
        vectors = vector.reshape(1, -1)
        categories = ["gaming"]

    return Prototypes()


class _User32:
    def GetForegroundWindow(self):
        return 11

    def GetWindowThreadProcessId(self, _hwnd, pid_ref):
        pid_ref._obj.value = 77
        return 1


class _Kernel32:
    def __init__(self, path: str, opened: bool = True):
        self.path = path
        self.opened = opened
        self.closed = False
        self.access = None

    def OpenProcess(self, access, _inherit, pid):
        self.access = access
        self.pid = pid
        return 5 if self.opened else 0

    def QueryFullProcessImageNameW(self, _handle, _flags, buf, _size):
        buf.value = self.path
        return 1

    def CloseHandle(self, _handle):
        self.closed = True
        return 1


class DetectionTests(unittest.TestCase):
    def test_windows_mock_returns_the_executable_basename(self):
        kernel = _Kernel32(r"C:\Program Files\Discord\Discord.exe")
        path = foreground._windows_foreground(_User32(), kernel)
        self.assertEqual(foreground.clean_app_name(path), "Discord")
        self.assertEqual(kernel.access, foreground.PROCESS_QUERY_LIMITED_INFORMATION)
        self.assertEqual(kernel.pid, 77)
        self.assertTrue(kernel.closed)

    def test_windows_permission_failure_returns_none(self):
        kernel = _Kernel32(r"C:\Program Files\Discord\Discord.exe", opened=False)
        self.assertIsNone(foreground._windows_foreground(_User32(), kernel))

    def test_macos_mock_uses_the_localized_name(self):
        with patch.object(foreground, "_mac_objc_name", return_value="Spotify"):
            self.assertEqual(foreground._darwin_foreground(), "Spotify")

    def test_macos_falls_back_to_osascript_when_objc_is_unavailable(self):
        with patch.object(foreground, "_mac_objc_name", return_value=None), patch.object(
            foreground, "_mac_osascript_name", return_value="Notion"
        ):
            self.assertEqual(foreground._darwin_foreground(), "Notion")

    def test_osascript_timeout_returns_none(self):
        with patch.object(foreground.subprocess, "run", side_effect=subprocess.TimeoutExpired("osascript", 0.4)):
            self.assertIsNone(foreground._mac_osascript_name())

    def test_linux_and_detector_errors_return_none(self):
        with patch.object(foreground.sys, "platform", "linux"):
            self.assertIsNone(foreground.foreground_app_name())
        with patch.object(foreground.sys, "platform", "win32"), patch.object(
            foreground, "_windows_foreground", side_effect=OSError("denied")
        ):
            self.assertIsNone(foreground.foreground_app_name())

    def test_clean_name_drops_a_path_and_exe_suffix(self):
        self.assertEqual(foreground.clean_app_name(r"C:\Tools\Code.exe"), "Code")
        self.assertIsNone(foreground.clean_app_name(""))
        self.assertIsNone(foreground.clean_app_name("x" * 80))


class AllowedForegroundTests(unittest.TestCase):
    def test_focused_allowed_app_matches_a_longer_list_name(self):
        self.assertTrue(foreground_matches_allowed("Code", ["Visual Studio Code"]))
        self.assertTrue(foreground_matches_allowed("Discord", ["Discord"]))
        self.assertFalse(foreground_matches_allowed("Discord", ["Spotify"]))
        self.assertFalse(foreground_matches_allowed("Discord", []))
        self.assertFalse(foreground_matches_allowed(None, ["Discord"]))

    def test_study_page_stays_on_task_and_focused_chrome_is_down_weighted(self):
        text = f"[monitor 1]\n{STUDY}\n\nCode\n"
        weights = [float(block["weight"]) for block in blocks_for_scoring(text, ["Visual Studio Code"], "Code")]
        self.assertEqual(weights[0], 1.0)
        self.assertLessEqual(min(weights), ALLOWED_CHROME_WEIGHT)
        plain = [float(block["weight"]) for block in blocks_for_scoring(text, ["Visual Studio Code"])]
        self.assertEqual(plain[0], 1.0)
        page = {
            "text": "Discord\n" + STUDY + "\n" + WORDS,
            "vectors": np.stack([_axis(0), _axis(0)]),
            "block_weights": np.array([1.0, 1.0], dtype=np.float32),
        }
        scored = score_check(
            [page],
            _profile(_axis(0)),
            _prototypes(_axis(1)),
            ["Discord"],
            TH,
            foreground_app="Discord",
        )
        self.assertEqual(scored["label"], "on_task")
        self.assertNotEqual(scored["label"], "off_task")

    def test_only_the_focused_allowed_app_stays_off_task(self):
        discord = {
            "text": "friends online\n" + WORDS,
            "vectors": _axis(1).reshape(1, -1),
        }
        scored = score_check(
            [discord],
            _profile(_axis(0)),
            _prototypes(_axis(1)),
            ["Discord"],
            TH,
            foreground_app="Discord",
        )
        self.assertEqual(scored["label"], "off_task")
        self.assertEqual(scored["reason"], "allowed only")
        self.assertNotEqual(scored["label"], "on_task")
        bare = score_check([discord], _profile(_axis(0)), _prototypes(_axis(1)), ["Discord"], TH)
        self.assertNotEqual(bare["reason"], "allowed only")

    def test_sparse_ocr_uses_the_focused_allowed_app(self):
        sparse = {"text": "chat", "vectors": _axis(1).reshape(1, -1)}
        scored = score_check(
            [sparse],
            _profile(_axis(0)),
            _prototypes(_axis(1)),
            ["Discord"],
            TH,
            foreground_app="Discord",
        )
        self.assertEqual(scored["label"], "off_task")
        self.assertEqual(scored["reason"], "allowed only")
        without = score_check([sparse], _profile(_axis(0)), _prototypes(_axis(1)), ["Discord"], TH)
        self.assertEqual(without["reason"], "low text")

    def test_unlisted_foreground_app_does_not_change_the_score(self):
        page = {
            "text": "friends online\n" + WORDS,
            "vectors": _axis(1).reshape(1, -1),
        }
        plain = score_check([page], _profile(_axis(0)), _prototypes(_axis(1)), ["Discord"], TH)
        other = score_check(
            [page],
            _profile(_axis(0)),
            _prototypes(_axis(1)),
            ["Discord"],
            TH,
            foreground_app="Roblox",
        )
        self.assertEqual(plain, other)

    def test_classify_result_and_logs_omit_the_app_name(self):
        def _off(_ocr, _subjects, _todos, _allowed):
            return {"label": "off_task", "reason": "embedding match", "committed": True, "stage": "embedding"}

        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            result = classify_screen(
                "quiet desktop",
                ["Math"],
                [{"text": "problem set"}],
                allowed=["Discord"],
                foreground_app=SECRET_APP,
                score=_off,
                head=False,
            )
            log_event("classified", label="off_task", foreground_app=SECRET_APP, app_name=SECRET_APP)
        blob = out.getvalue() + err.getvalue() + json.dumps(result)
        self.assertNotIn(SECRET_APP, blob)
        self.assertEqual(result["label"], "off_task")

    def test_sidecar_log_omits_the_detected_app_name(self):
        class Img:
            def close(self):
                return None

        def classify(text, subjects, todos, allowed=None):
            return {
                "label": "ambiguous",
                "confidence": 0.5,
                "reason": "undecided",
                "source": "fallback",
                "fallbackStage": "none",
                "stage": "degraded",
            }

        app = server.create_app(
            token="secret",
            capture=lambda: Img(),
            ocr=lambda _image: {"text": "worksheet words here", "block_count": 1, "word_count": 3},
            classify=classify,
        )
        client = app.test_client()
        out, err = io.StringIO(), io.StringIO()
        with patch.object(server, "foreground_app_name", return_value=SECRET_APP), redirect_stdout(out), redirect_stderr(err):
            response = client.post(
                "/classify",
                headers={"Authorization": "Bearer secret"},
                json={"subjects": ["Math"], "todos": [{"text": "worksheet"}], "allowed": ["Discord"]},
            )
        self.assertEqual(response.status_code, 200)
        self.assertNotIn(SECRET_APP, out.getvalue() + err.getvalue() + response.get_data(as_text=True))

    def test_cache_misses_when_the_allowed_match_changes(self):
        cache = ScreenCache()
        prints = [b"a" * 256]
        result = {
            "label": "on_task",
            "confidence": 0.9,
            "reason": "embedding match",
            "source": "embedding",
            "fallbackStage": None,
            "stage": "embedding",
        }
        cache.remember(prints, ["Math"], [{"text": "set"}], result, ["Discord"], False)
        self.assertIsNone(cache.reuse(prints, ["Math"], [{"text": "set"}], False, ["Discord"], True))
        cache.remember(prints, ["Math"], [{"text": "set"}], result, ["Discord"], True)
        reused = cache.reuse(prints, ["Math"], [{"text": "set"}], False, ["Discord"], True)
        self.assertEqual(reused["stage"], "cache")
        self.assertNotIn(SECRET_APP, json.dumps(reused))


if __name__ == "__main__":
    unittest.main()
