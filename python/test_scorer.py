import json
import unittest

import numpy as np

from domains import MIXED_DOMAINS, domain_signal
from scorer import (
    block_scores,
    combine,
    decide,
    load_thresholds,
    monitor_features,
    score_check,
    score_frozen,
    top_mean,
)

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
SECRET = "UNIQUE_SCORE_SENTINEL"


def _axis(index: int, size: int = 4) -> np.ndarray:
    vector = np.zeros(size, dtype=np.float32)
    vector[index] = 1.0
    return vector


def _unit(*pairs: tuple[int, float], size: int = 4) -> np.ndarray:
    vector = np.zeros(size, dtype=np.float32)
    for index, value in pairs:
        vector[index] = value
    used = float(vector @ vector)
    vector[size - 1] = np.sqrt(max(0.0, 1.0 - used))
    return vector


class ThresholdTests(unittest.TestCase):
    def test_committed_thresholds_are_calibrated(self):
        data = load_thresholds()
        self.assertTrue(data["calibrated"])
        self.assertEqual(data["embedder"], "all-MiniLM-L6-v2")
        self.assertGreater(data["on_threshold"], data["off_threshold"])
        self.assertEqual(data["top_k"], 3)
        self.assertEqual(data["delta"], 0.05)
        self.assertEqual(data["low_text_words"], 12)
        self.assertEqual(data["allowed_header_lines"], 4)


class ScoreTests(unittest.TestCase):
    def test_every_band_including_low_text_and_the_distraction_guard(self):
        self.assertEqual(decide(1.0, 0.0, 40, 0, TH)["label"], "on_task")
        self.assertTrue(decide(1.0, 0.0, 40, 0, TH)["committed"])
        off = decide(0.0, 1.0, 40, 0, TH)
        self.assertEqual(off["label"], "off_task")
        self.assertEqual(off["reason"], "embedding match")
        self.assertEqual(decide(0.5, 0.5, 40, 0, TH)["label"], "ambiguous")
        self.assertFalse(decide(0.5, 0.5, 40, 0, TH)["committed"])
        guarded = decide(0.1, 0.2, 40, 0, TH)
        self.assertEqual(guarded["label"], "ambiguous")
        self.assertNotEqual(guarded["reason"], "low text")
        blocked = decide(1.0, 0.7, 40, 0, TH)
        self.assertEqual(blocked["label"], "ambiguous")
        low = decide(1.0, 0.0, 11, 0, TH)
        self.assertEqual(low, {"label": "ambiguous", "reason": "low text", "committed": False, "stage": "abstain"})
        self.assertEqual(decide(1.0, 0.0, 12, 0, TH)["label"], "on_task")

    def test_domain_signal_does_not_flip_or_decide_alone(self):
        self.assertEqual(domain_signal("Watch Netflix tonight"), -1)
        self.assertEqual(domain_signal("Review the khanacademy assignment"), 1)
        self.assertEqual(domain_signal("A YouTube lecture and a Wikipedia page"), 0)
        for mixed in MIXED_DOMAINS:
            self.assertEqual(domain_signal(mixed), 0)
        committed_on = decide(1.0, 0.0, 40, -1, TH)
        committed_off = decide(0.0, 1.0, 40, 1, TH)
        self.assertEqual(committed_on["label"], "on_task")
        self.assertEqual(committed_off["label"], "off_task")
        self.assertEqual(decide(0.5, 0.45, 40, -1, TH)["label"], "ambiguous")
        self.assertEqual(decide(0.5, 0.45, 40, 1, TH)["label"], "ambiguous")

    def test_score_falls_as_distraction_rises(self):
        scores = [combine(0.5, distraction, 1.0) for distraction in (0.0, 0.2, 0.4, 0.9)]
        self.assertEqual(scores, sorted(scores, reverse=True))
        self.assertGreater(scores[0], scores[-1])

    def test_top_k_and_block_scores(self):
        self.assertAlmostEqual(top_mean(np.array([0.1, 0.9, 0.8, 0.2, 0.7]), 3), 0.8)
        topic, distraction = block_scores(
            np.stack([_axis(0), _axis(1)]),
            _axis(0),
            np.array([1.0], dtype=np.float32),
            _axis(1),
        )
        self.assertAlmostEqual(float(topic[0]), 1.0, places=5)
        self.assertAlmostEqual(float(distraction[0]), 0.0, places=5)
        self.assertAlmostEqual(float(topic[1]), 0.0, places=5)
        self.assertAlmostEqual(float(distraction[1]), 1.0, places=5)

    def test_chrome_weight_cannot_outvote_the_page(self):
        page = {
            "text": "Chapter notes\n" + WORDS,
            "vectors": np.stack([_axis(0), _axis(1)]),
            "block_weights": np.array([1.0, 0.25], dtype=np.float32),
        }
        profile = _profile(_axis(0))
        prototypes = _prototypes(_axis(1))
        weighted = score_check([page], profile, prototypes, [], TH)
        self.assertEqual(weighted["label"], "on_task")
        bare = {
            "text": "Chapter notes\n" + WORDS,
            "vectors": np.stack([_axis(0), _axis(1)]),
        }
        self.assertNotEqual(score_check([bare], profile, prototypes, [], TH)["label"], "on_task")

    def test_allowed_list_and_mixed_monitors(self):
        study = {
            "text": "Chapter notes\n" + WORDS,
            "vectors": _axis(0).reshape(1, -1),
        }
        game = {
            "text": "Match lobby\n" + WORDS,
            "vectors": _axis(1).reshape(1, -1),
        }
        profile = _profile(_axis(0))
        prototypes = _prototypes(_axis(1))
        mixed = score_check([study, game], profile, prototypes, [], TH)
        self.assertEqual(mixed["label"], "off_task")
        self.assertTrue(mixed["committed"])
        close_study = {
            "text": "Chapter notes\n" + WORDS,
            "vectors": _unit((0, 0.42), (1, 0.2)).reshape(1, -1),
        }
        close_game = {
            "text": "Match lobby\n" + WORDS,
            "vectors": _unit((0, 0.42), (1, 0.50)).reshape(1, -1),
        }
        close = score_check([close_study, close_game], profile, prototypes, [], TH)
        self.assertEqual(close["label"], "ambiguous")
        self.assertEqual(close["reason"], "mixed screen")
        discord = {
            "text": "Discord\nfriends\n" + WORDS,
            "vectors": _axis(1).reshape(1, -1),
        }
        allowed = score_check([discord], profile, prototypes, ["Discord"], TH)
        self.assertEqual(allowed["label"], "off_task")
        self.assertEqual(allowed["reason"], "allowed only")
        weak = {
            "text": "Discord\nfriends\n" + WORDS,
            "vectors": _unit((2, 1.0)).reshape(1, -1),
        }
        weak_allowed = score_check([weak], profile, prototypes, ["Discord"], TH)
        self.assertEqual(weak_allowed["label"], "ambiguous")
        self.assertEqual(weak_allowed["reason"], "allowed only")
        study_header = {
            "text": "Discord\n" + WORDS,
            "vectors": _axis(0).reshape(1, -1),
        }
        kept = score_check([study_header], profile, prototypes, ["Discord"], TH)
        self.assertEqual(kept["label"], "on_task")
        dumped = json.dumps(score_check([{"text": SECRET + "\n" + WORDS, "vectors": _axis(0).reshape(1, -1)}], profile, prototypes, [], TH))
        self.assertNotIn(SECRET, dumped)
        live = score_check([discord, study], profile, prototypes, ["Discord"], TH)
        frozen = [
            monitor_features(discord, profile, prototypes, ["Discord"], 4),
            monitor_features(study, profile, prototypes, ["Discord"], 4),
        ]
        self.assertEqual(score_frozen(frozen, TH), live)
        self.assertNotIn("text", frozen[0])


def _profile(vector: np.ndarray):
    class Profile:
        vectors = vector.reshape(1, -1)
        weights = np.array([1.0], dtype=np.float32)

    return Profile()


def _prototypes(vector: np.ndarray):
    class Prototypes:
        vectors = vector.reshape(1, -1)

    return Prototypes()


if __name__ == "__main__":
    unittest.main()
