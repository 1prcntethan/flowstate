"""Topic vectors and distraction prototypes. Held in RAM. Nothing is logged."""

from __future__ import annotations

import hashlib
import json
from collections import OrderedDict
from pathlib import Path

from classifier import TEXT_MAX, clean_context, sanitize_subjects, sanitize_todos
from embedder import Embedder

PROTOTYPE_PATH = Path(__file__).resolve().parent / "prototypes.json"
CATEGORIES = (
    "gaming",
    "social",
    "short-form",
    "streaming",
    "shopping",
    "gossip",
    "sports-news",
    "messaging",
)
MIN_DESCRIPTIONS = 6
MAX_DESCRIPTIONS = 10
MAX_DESCRIPTION_CHARS = 80
EXPANSION_MAX_COUNT = 12
TOPIC_WEIGHT = 1.0
EXPANSION_WEIGHT = 0.9
PROFILE_CACHE_SIZE = 8


class PrototypeError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def sanitize_expansions(expansions: object) -> list[str]:
    if not isinstance(expansions, list):
        return []
    cleaned: list[str] = []
    for item in expansions[:EXPANSION_MAX_COUNT]:
        text = clean_context(item)
        if text:
            cleaned.append(text)
    return cleaned


def context_parts(subjects: object, todos: object, expansions: object = None) -> tuple:
    return (
        tuple(sanitize_subjects(subjects)),
        tuple(sanitize_todos(todos)),
        tuple(sanitize_expansions(expansions)),
    )


def context_id(parts: tuple) -> str:
    payload = json.dumps(parts, ensure_ascii=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def load_prototype_document(path: Path = PROTOTYPE_PATH) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    validate_prototypes(data)
    return data


def validate_prototypes(data: object) -> None:
    if not isinstance(data, dict) or data.get("version") != 1:
        raise PrototypeError("bad_prototypes")
    categories = data.get("categories")
    if not isinstance(categories, list) or len(categories) != len(CATEGORIES):
        raise PrototypeError("bad_prototypes")
    seen: set[str] = set()
    for expected, category in zip(CATEGORIES, categories):
        if not isinstance(category, dict) or category.get("id") != expected:
            raise PrototypeError("bad_prototypes")
        descriptions = category.get("descriptions")
        if not isinstance(descriptions, list) or not MIN_DESCRIPTIONS <= len(descriptions) <= MAX_DESCRIPTIONS:
            raise PrototypeError("bad_prototypes")
        for description in descriptions:
            if not isinstance(description, str):
                raise PrototypeError("bad_prototypes")
            if clean_context(description, limit=MAX_DESCRIPTION_CHARS) != description:
                raise PrototypeError("bad_prototypes")
            if description in seen:
                raise PrototypeError("bad_prototypes")
            seen.add(description)


class SessionProfile:
    def __init__(self, profile_id: str, subjects: tuple, todos: tuple, expansions: tuple, vectors, weights):
        self.profile_id = profile_id
        self.subjects = subjects
        self.todos = todos
        self.expansions = expansions
        self.vectors = vectors
        self.weights = weights


class PrototypeSet:
    def __init__(self, categories: list[str], vectors):
        self.categories = categories
        self.vectors = vectors


class SessionProfiles:
    def __init__(self, embedder=None, capacity: int = PROFILE_CACHE_SIZE):
        if capacity < 1:
            raise ValueError("capacity")
        self._embedder = embedder if embedder is not None else Embedder()
        self._capacity = capacity
        self._profiles: OrderedDict[str, SessionProfile] = OrderedDict()
        self._prototypes: PrototypeSet | None = None

    def profile(self, subjects: object, todos: object, expansions: object = None) -> SessionProfile:
        parts = context_parts(subjects, todos, expansions)
        profile_id = context_id(parts)
        cached = self._profiles.get(profile_id)
        if cached is not None:
            self._profiles.move_to_end(profile_id)
            return cached
        texts = list(parts[0]) + list(parts[1]) + list(parts[2])
        if texts:
            vectors = self._embedder.embed(texts)
            weights = self._weights(len(parts[0]) + len(parts[1]), len(parts[2]), vectors.dtype)
        else:
            vectors = self._embedder.embed([])
            weights = vectors.sum(axis=1)
        built = SessionProfile(profile_id, parts[0], parts[1], parts[2], vectors, weights)
        self._profiles[profile_id] = built
        while len(self._profiles) > self._capacity:
            self._profiles.popitem(last=False)
        return built

    def prototypes(self) -> PrototypeSet:
        if self._prototypes is not None:
            return self._prototypes
        document = load_prototype_document()
        texts: list[str] = []
        categories: list[str] = []
        for category in document["categories"]:
            for description in category["descriptions"]:
                texts.append(description)
                categories.append(category["id"])
        self._prototypes = PrototypeSet(categories, self._embedder.embed(texts))
        return self._prototypes

    def clear(self) -> None:
        """Drop session topic vectors. The shared distraction prototypes stay."""
        self._profiles.clear()

    def _weights(self, topic_count: int, expansion_count: int, dtype):
        import numpy as np

        weights = np.empty(topic_count + expansion_count, dtype=dtype)
        weights[:topic_count] = TOPIC_WEIGHT
        weights[topic_count:] = EXPANSION_WEIGHT
        return weights


def topic_match(vector, profile: SessionProfile) -> float:
    if len(profile.vectors) == 0:
        return 0.0
    scores = profile.weights * (profile.vectors @ vector)
    return float(scores.max())


def distraction_match(vector, prototypes: PrototypeSet) -> float:
    if len(prototypes.vectors) == 0:
        return 0.0
    return float((prototypes.vectors @ vector).max())


def main(argv: list[str] | None = None) -> int:
    """Print topic and distraction cosines for three typed probes. Numbers only."""
    _ = argv
    try:
        store = SessionProfiles()
        profile = store.profile(["Linear algebra"], [{"text": "eigenvalue worksheet"}])
        prototypes = store.prototypes()
        probes = store._embedder.embed(
            [
                "eigenvalue problem set for the exam",
                "Valorant ranked queue agent select",
                "Netflix continue watching",
            ]
        )
    except Exception as exc:
        code = getattr(exc, "code", None) or type(exc).__name__
        print(json.dumps({"event": "profile_probe_failed", "error": code}, separators=(",", ":")))
        return 1
    rows = []
    for vector in probes:
        rows.append(
            {
                "t": round(topic_match(vector, profile), 4),
                "d": round(distraction_match(vector, prototypes), 4),
            }
        )
    print(json.dumps({"event": "profile_probe", "rows": rows}, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
