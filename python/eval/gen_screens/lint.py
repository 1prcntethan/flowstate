"""Reject narrator sentences and block pages. Patterns only, never logged text."""

from __future__ import annotations

import re

# Narrator lines that name the label. Real pages do not talk this way.
_GIVEAWAYS = (
    "nothing on this pane",
    "nothing on the page",
    "the page keeps returning",
    "no worksheet",
    "no lecture notes",
    "no textbook",
    "no notes document",
    "this pane is",
    "this is a game",
    "this is sports",
    "this pane is a streaming",
    "not the problem set",
    "not a lab",
    "not a lecture",
    "not coursework",
    "not course material",
    "not the assignment",
    "not the session subject",
    "not the session",
    "wrong topic",
    "wrong subject",
    "not a video recommendation",
    "it is not clear the session",
    "the visible messages are mixed",
    "the visible chat is not",
    "none of the posts are",
    "no assignment is open",
    "no document is open",
    "which is not the session",
    "no clear task and no clear distraction",
)

_BLOCKS = (
    "verify you are not a bot",
    "are you a robot",
    "checking your browser",
    "just a moment",
    "cloudflare",
    "access denied",
    "blocked due to a network policy",
    "captcha",
    "enable javascript",
    "sign in to continue",
    "log in to continue",
    "accept all cookies",
    "we use cookies",
    "cookie policy",
    "403 forbidden",
    "404 not found",
    "page not found",
    "this site can't be reached",
    "this site can’t be reached",
)


def giveaway_hits(text: str) -> list[str]:
    """Pattern ids found in text. The text itself is not returned."""
    lowered = text.lower()
    return [pattern for pattern in _GIVEAWAYS if pattern in lowered]


def is_block_page(text: str) -> bool:
    """True for bot checks, login walls, cookie walls, and error pages."""
    lowered = text.lower()
    head = lowered[:600]
    words = re.findall(r"[a-z]{2,}", lowered)
    for pattern in _BLOCKS:
        if pattern in head:
            return True
        if pattern in lowered and len(words) < 80:
            return True
    return False
