"""Domain lists are a nudge, not a decision. Mixed sites stay at zero."""

from __future__ import annotations

import re

# Distraction sites. YouTube and Reddit are mixed, so they are not in this list.
DISTRACTION_DOMAINS = (
    "netflix",
    "tiktok",
    "instagram",
    "twitch",
    "hulu",
    "snapchat",
    "facebook",
    "twitter",
    "buzzfeed",
    "espn",
)

# Study tools. GitHub and Wikipedia are mixed, so they are not in this list.
STUDY_DOMAINS = (
    "khanacademy",
    "coursera",
    "overleaf",
    "stackoverflow",
    "desmos",
    "wolframalpha",
    "scholar.google",
    "quizlet",
    "notion",
    "obsidian",
    "anki",
    "visual studio code",
    "pycharm",
    "intellij",
    "jupyter",
)

# Present so the split is explicit. They do not move the signal.
MIXED_DOMAINS = (
    "youtube",
    "reddit",
    "github",
    "wikipedia",
    "pinterest",
)


def contains_term(text: str, term: str) -> bool:
    if not isinstance(text, str) or not isinstance(term, str):
        return False
    cleaned = term.strip()
    if not cleaned:
        return False
    pattern = r"(?<![A-Za-z0-9])" + re.escape(cleaned) + r"(?![A-Za-z0-9])"
    return re.search(pattern, text, flags=re.IGNORECASE) is not None


def domain_signal(text: str) -> int:
    """-1 distraction, +1 study, 0 mixed, absent, or both."""
    distraction = any(contains_term(text, term) for term in DISTRACTION_DOMAINS)
    study = any(contains_term(text, term) for term in STUDY_DOMAINS)
    if distraction and not study:
        return -1
    if study and not distraction:
        return 1
    return 0
