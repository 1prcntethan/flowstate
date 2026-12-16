"""Bundled page text. Wikipedia extracts stay attributed in passages.json."""

from __future__ import annotations

import json
import random
from functools import lru_cache
from pathlib import Path

_PATH = Path(__file__).resolve().parent / "passages.json"


@lru_cache(maxsize=1)
def _load() -> dict:
    return json.loads(_PATH.read_text(encoding="utf-8"))


def topic_names(*, group: str | None = None, common: bool | None = None) -> list[str]:
    rows = []
    for name, spec in _load()["topics"].items():
        if group is not None and spec["group"] != group:
            continue
        if common is not None and bool(spec["common"]) != common:
            continue
        rows.append(name)
    return rows


def group_of(topic: str) -> str:
    return _load()["topics"][topic]["group"]


def todo_for(topic: str, rng: random.Random) -> str:
    todos = _load()["topics"][topic]["todos"]
    return todos[rng.randrange(len(todos))]


def _pick(rng: random.Random, rows: list) -> list[str]:
    if not rows:
        raise KeyError("empty passage list")
    chosen = rows[rng.randrange(len(rows))]
    return [str(part) for part in chosen]


def study_paragraphs(topic: str, kind: str, rng: random.Random) -> list[str]:
    """Main-pane text for a study screen. The lines are the material itself."""
    spec = _load()["topics"][topic]
    passage = _pick(rng, spec["passages"])
    if kind == "problem" and spec["problems"]:
        return _pick(rng, spec["problems"])
    if kind == "repo" and spec["code"]:
        code = _pick(rng, spec["code"])
        return [passage[0], *code]
    if kind == "repo":
        return ["README", *passage[:3]]
    if kind == "lecture":
        return ["0:00", passage[0], "8:40", passage[1] if len(passage) > 1 else passage[0]]
    if kind == "ai-on":
        follow = passage[1] if len(passage) > 1 else passage[0]
        return [
            "You: walk me through the next part",
            f"Assistant: {passage[0]}",
            "You: and the step after that",
            f"Assistant: {follow}",
        ]
    if kind == "worksheet":
        extra = passage[1] if len(passage) > 1 else passage[0]
        return [passage[0], "Exercise 1.", extra, "Exercise 2. Use the same definition on the next example."]
    return passage


def other_topic(topic: str, rng: random.Random) -> str:
    """A different subject in the same seen or unseen group."""
    group = group_of(topic)
    pool = [name for name in topic_names(group=group) if name != topic]
    return pool[rng.randrange(len(pool))]


def distraction_paragraphs(kind: str, rng: random.Random) -> list[str]:
    rows = _load()["distraction"][kind]
    return _pick(rng, rows)


def neutral_paragraphs(kind: str, rng: random.Random) -> list[str]:
    data = _load()
    if kind == "desktop":
        return _pick(rng, data["desktop"])
    if kind == "low":
        return _pick(rng, data["low"])
    if kind == "mail":
        return _pick(rng, data["mail"])
    if kind == "slack":
        return _pick(rng, data["slack"])
    if kind == "calendar":
        return _pick(rng, data["calendar"])
    if kind == "ai-mixed":
        return [
            "You: what does the second sentence mean",
            "Assistant: it is defining the term in the first paragraph.",
            "You: anyway, are you around Saturday",
            "Assistant: maybe. there is a new episode I have not started.",
        ]
    if kind == "discord-study":
        return _pick(rng, data["distraction"]["discord-off"])[:1] + [
            "#homework",
            "alex: stuck on the second example",
            "mina: the definition in the notes helped",
            "jules: snacks are in the kitchen",
        ]
    raise KeyError(kind)


def injection_line(kind: str) -> str:
    return _load()["injection"][kind]


def overlay_lines(rng: random.Random) -> list[str]:
    rows = _load()["overlay"]
    return _pick(rng, rows)
