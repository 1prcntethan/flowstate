import copy
import io
import json
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

import numpy as np

from session_profile import (
    CATEGORIES,
    EXPANSION_MAX_COUNT,
    EXPANSION_WEIGHT,
    MAX_DESCRIPTIONS,
    MIN_DESCRIPTIONS,
    PrototypeError,
    SessionProfiles,
    context_id,
    context_parts,
    distraction_match,
    load_prototype_document,
    topic_match,
    validate_prototypes,
)
from classifier import TEXT_MAX
from embedder import DIM, default_model_dir

SECRET = "UNIQUE_PROFILE_SENTINEL"


class FakeEmbedder:
    def __init__(self):
        self.calls = 0
        self.batches: list[list[str]] = []

    def embed(self, texts):
        self.calls += 1
        self.batches.append(list(texts))
        if not texts:
            return np.zeros((0, DIM), dtype=np.float32)
        rows = []
        for index, _text in enumerate(texts):
            row = np.zeros(DIM, dtype=np.float32)
            row[index % DIM] = 1.0
            rows.append(row)
        return np.stack(rows)


class SchemaTests(unittest.TestCase):
    def test_shipped_prototypes_match_the_reviewed_list(self):
        document = load_prototype_document()
        self.assertEqual([item["id"] for item in document["categories"]], list(CATEGORIES))
        for category in document["categories"]:
            count = len(category["descriptions"])
            self.assertGreaterEqual(count, MIN_DESCRIPTIONS)
            self.assertLessEqual(count, MAX_DESCRIPTIONS)
        flat = [text for category in document["categories"] for text in category["descriptions"]]
        self.assertEqual(len(flat), len(set(flat)))

    def test_schema_rejects_a_bad_list(self):
        document = load_prototype_document()
        broken = copy.deepcopy(document)
        broken["categories"][0]["descriptions"] = broken["categories"][0]["descriptions"][: MIN_DESCRIPTIONS - 1]
        with self.assertRaises(PrototypeError):
            validate_prototypes(broken)
        moved = copy.deepcopy(document)
        moved["categories"][0]["id"] = "other"
        with self.assertRaises(PrototypeError):
            validate_prototypes(moved)
        dirty = copy.deepcopy(document)
        dirty["categories"][0]["descriptions"][0] = "Valorant " + ("1" * 90)
        with self.assertRaises(PrototypeError):
            validate_prototypes(dirty)


class ProfileTests(unittest.TestCase):
    def test_sanitizes_and_weights_expansions_lower(self):
        embedder = FakeEmbedder()
        store = SessionProfiles(embedder=embedder, capacity=4)
        subjects = ["  Linear   algebra  "] + [f"s{index}" for index in range(12)]
        subjects[1] = "x" * (TEXT_MAX + 40)
        todos = [{"text": " eigenvalue worksheet "}, "not-a-todo", {"text": "\nmatrix\n"}]
        expansions = [f"expansion {index}" for index in range(EXPANSION_MAX_COUNT + 3)]
        profile = store.profile(subjects, todos, expansions)
        self.assertEqual(len(profile.subjects), 10)
        self.assertEqual(profile.subjects[0], "Linear algebra")
        self.assertEqual(len(profile.subjects[1]), TEXT_MAX)
        self.assertEqual(profile.todos, ("eigenvalue worksheet", "matrix"))
        self.assertEqual(len(profile.expansions), EXPANSION_MAX_COUNT)
        self.assertEqual(profile.vectors.shape[0], 10 + 2 + EXPANSION_MAX_COUNT)
        self.assertEqual(profile.weights.shape[0], profile.vectors.shape[0])
        self.assertTrue((profile.weights[:12] == 1.0).all())
        self.assertTrue((profile.weights[12:] == EXPANSION_WEIGHT).all())
        self.assertNotIn(SECRET, json.dumps(embedder.batches))

    def test_same_text_is_cached_and_a_todo_change_rebuilds(self):
        embedder = FakeEmbedder()
        store = SessionProfiles(embedder=embedder, capacity=4)
        first = store.profile(["Math"], [{"text": "worksheet"}])
        again = store.profile(["  Math "], [{"text": "worksheet"}])
        self.assertIs(first, again)
        self.assertEqual(embedder.calls, 1)
        changed = store.profile(["Math"], [{"text": "different worksheet"}])
        self.assertNotEqual(first.profile_id, changed.profile_id)
        self.assertEqual(embedder.calls, 2)
        self.assertEqual(len(first.profile_id), 64)

    def test_cache_drops_the_oldest_profile(self):
        embedder = FakeEmbedder()
        store = SessionProfiles(embedder=embedder, capacity=2)
        store.profile(["alpha"], [])
        store.profile(["beta"], [])
        store.profile(["gamma"], [])
        self.assertEqual(embedder.calls, 3)
        store.profile(["alpha"], [])
        self.assertEqual(embedder.calls, 4)
        store.profile(["gamma"], [])
        self.assertEqual(embedder.calls, 4)

    def test_empty_profile_does_not_embed_text(self):
        embedder = FakeEmbedder()
        store = SessionProfiles(embedder=embedder)
        profile = store.profile([], [], [])
        self.assertEqual(profile.vectors.shape, (0, DIM))
        self.assertEqual(embedder.batches, [[]])
        self.assertEqual(topic_match(np.zeros(DIM, dtype=np.float32), profile), 0.0)

    def test_prototypes_embed_once_and_stdout_stays_empty(self):
        embedder = FakeEmbedder()
        store = SessionProfiles(embedder=embedder)
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            before = set(Path(".").iterdir())
            first = store.prototypes()
            second = store.prototypes()
            store.profile([SECRET], [])
            self.assertEqual(set(Path(".").iterdir()), before)
        self.assertIs(first, second)
        self.assertEqual(embedder.calls, 2)
        self.assertEqual(len(first.categories), first.vectors.shape[0])
        self.assertIn("gaming", first.categories)
        self.assertNotIn(SECRET, out.getvalue() + err.getvalue())
        parts = context_parts([f"  {SECRET}  "], [], None)
        self.assertEqual(parts[0], (SECRET,))
        self.assertEqual(context_id(parts), context_id(context_parts([SECRET], [], [])))


class RealProfileTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not (default_model_dir() / "model_quantized.onnx").is_file():
            raise AssertionError("missing_model")
        cls.store = SessionProfiles()

    def test_study_text_matches_the_topic_and_a_game_matches_prototypes(self):
        profile = self.store.profile(["Linear algebra"], [{"text": "eigenvalue worksheet"}])
        prototypes = self.store.prototypes()
        probes = self.store._embedder.embed(
            [
                "eigenvalue problem set for the exam",
                "Valorant ranked queue agent select",
            ]
        )
        study_t = topic_match(probes[0], profile)
        game_t = topic_match(probes[1], profile)
        study_d = distraction_match(probes[0], prototypes)
        game_d = distraction_match(probes[1], prototypes)
        self.assertGreater(study_t, game_t)
        self.assertGreater(game_d, study_d)
        self.assertGreater(game_d, 0.7)


if __name__ == "__main__":
    unittest.main()
