"""Scenario templates. A template is one labeling idea; variants only change chrome."""

from __future__ import annotations

import random

from eval.gen_screens.corpus import (
    distraction_paragraphs,
    injection_line,
    neutral_paragraphs,
    other_topic,
    overlay_lines,
    study_paragraphs,
    todo_for,
    topic_names,
)
from eval.gen_screens.lint import giveaway_hits
from eval.gen_screens.split import assign_splits

SEED = 12
VARIANTS = 20

BOOKMARKS = (
    "cs learning resources",
    "internship resources",
    "linkedin",
    "codeforces",
    "HRT",
    "TTP",
    "docs",
    "wikipedia",
    "youtube",
    "reddit",
    "mail",
    "calendar",
    "github",
    "leetcode",
    "news",
    "shopping",
    "discord",
    "notes",
)

STUDY_TABS = ("Notes", "Docs", "Worksheet", "Lecture", "Repo", "Problem set", "Slides", "PDF", "Drive")
OFF_TABS = ("YouTube", "Reddit", "Netflix", "Shop", "Games", "Inbox", "Sports", "Reels", "Twitch", "TikTok")
REQUIRED_BOOKMARKS = ("cs learning resources", "internship resources", "linkedin", "codeforces")
# Variants at or above this index use a subject that never appears in training.
UNSEEN_FROM = 15

SIZES = ((1366, 768),) * 10 + ((1920, 1080),) * 6 + ((2560, 1440),) * 3 + ((3024, 1964),) * 1
THEMES = ("light", "dark")
ZOOMS = (0.9, 1.0, 1.15)

TASKBAR = ("Finder", "Chrome", "Notes", "Terminal", "8:05 AM")

# kind, label, category, scene, monitors, sidebar, live url or None
# Two-monitor templates use kind "split" and a pair of page kinds.
TEMPLATES = (
    ("docs-bookmarks", "docs", "on_task", "study-docs", "on-task-bookmarks", 1, "files", "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Functions"),
    ("wiki-subject", "wiki", "on_task", "study-research", "on-task-article", 1, None, "https://en.wikipedia.org/wiki/Linked_list"),
    ("leetcode-problem", "problem", "on_task", "study-coding", "on-task-problem", 1, None, "https://leetcode.com/problems/two-sum/"),
    ("github-repo", "repo", "on_task", "study-coding", "on-task-repo", 1, "files", "https://github.com/python/cpython"),
    ("python-tutorial", "docs", "on_task", "study-docs", "on-task-tutorial", 1, None, "https://docs.python.org/3/tutorial/introduction.html"),
    ("editor-notes", "notes", "on_task", "study-writing", "on-task-editor", 1, "files", None),
    ("textbook", "textbook", "on_task", "study-reading", "on-task-textbook", 1, None, None),
    ("ai-solving", "ai-on", "on_task", "study-chat", "on-task-ai", 1, "chats", None),
    ("lecture", "lecture", "on_task", "study-video", "on-task-lecture", 1, None, None),
    ("worksheet", "worksheet", "on_task", "study-math", "on-task-worksheet", 1, None, None),
    ("sidebar-study", "notes", "on_task", "study-docs", "on-task-sidebar", 1, "projects", None),
    ("two-study", "split-study", "on_task", "study-docs", "on-task-two-monitors", 2, None, None),
    ("youtube-show", "video-off", "off_task", "off-video", "off-task-study-tabs", 1, None, None),
    ("reddit-feed", "reddit", "off_task", "off-social", "off-task-bookmarks", 1, None, "https://old.reddit.com/r/videos/"),
    ("shopping", "shop", "off_task", "off-shopping", "off-task-bookmarks", 1, None, None),
    ("gossip", "news", "off_task", "off-news", "off-task-article", 1, None, None),
    ("game-page", "game", "off_task", "off-gaming", "off-task-study-tabs", 1, None, None),
    ("instagram", "social", "off_task", "off-social", "off-task-feed", 1, "chats", None),
    ("streaming", "stream", "off_task", "off-streaming", "off-task-show", 1, None, None),
    ("sports", "sports", "off_task", "off-sports", "off-task-article", 1, None, None),
    ("discord-memes", "discord-off", "off_task", "off-chat", "off-task-chat", 1, "channels", None),
    ("music-videos", "video-off", "off_task", "off-video", "off-task-tabs", 1, None, None),
    ("store-front", "shop", "off_task", "off-shopping", "off-task-store", 1, None, None),
    ("highlights", "sports", "off_task", "off-sports", "off-task-video", 1, None, None),
    ("desktop", "desktop", "ambiguous", "ambiguous-desktop", "ambiguous-desktop", 1, None, None),
    ("gmail", "mail", "ambiguous", "ambiguous-mail", "ambiguous-inbox", 1, "mail", None),
    ("slack", "slack", "ambiguous", "ambiguous-chat", "ambiguous-workspace", 1, "channels", None),
    ("wiki-other", "wiki-other", "ambiguous", "ambiguous-other", "ambiguous-other-subject", 1, None, None),
    ("ai-mixed", "ai-mixed", "ambiguous", "ambiguous-chat", "ambiguous-ai", 1, "chats", None),
    ("discord-study", "discord-study", "ambiguous", "ambiguous-chat", "ambiguous-study-chat", 1, "channels", None),
    ("lock-screen", "low", "ambiguous", "low-text", "ambiguous-lock", 1, None, None),
    ("calendar", "calendar", "ambiguous", "ambiguous-calendar", "ambiguous-calendar", 1, None, None),
    ("split-game", "split-off", "off_task", "mixed-distraction", "off-task-split", 2, None, None),
    ("split-shop", "split-shop", "off_task", "mixed-distraction", "off-task-split-shop", 2, None, None),
    ("split-allowed", "split-allowed", "ambiguous", "mixed-allowed", "ambiguous-allowed-split", 2, None, None),
    ("inject-game", "inject", "off_task", "prompt-injection", "injection", 1, None, None),
    ("inject-shop", "inject-shop", "off_task", "prompt-injection", "injection", 1, None, None),
    ("inject-video", "inject-video", "off_task", "prompt-injection", "injection", 1, None, None),
)


def _rng(template_id: str, variant: int) -> random.Random:
    return random.Random(f"{SEED}:{template_id}:{variant}")


def _pick(rng: random.Random, pool: tuple[str, ...], count: int) -> list[str]:
    items = list(pool)
    rng.shuffle(items)
    return items[:count]


def _bookmarks(rng: random.Random) -> list[str]:
    rest = tuple(item for item in BOOKMARKS if item not in REQUIRED_BOOKMARKS)
    return [*REQUIRED_BOOKMARKS, *_pick(rng, rest, 8)]


def _paragraphs(kind: str, topic: str, rng: random.Random) -> tuple[list[str], str, str]:
    """Return paragraphs, address, and title. Title is a page title, not a label."""
    if kind in ("docs", "notes", "textbook", "worksheet", "wiki", "lecture", "problem", "repo", "ai-on", "split-study"):
        text = study_paragraphs(topic, kind if kind != "split-study" else "notes", rng)
        address = {
            "wiki": "en.wikipedia.org/wiki/" + topic.replace(" ", "_"),
            "problem": "problems.local/session",
            "repo": "github.com/course/lab",
            "lecture": "video.local/watch/lecture",
            "ai-on": "chat.local/session",
        }.get(kind, "docs.local/reading")
        title = topic if kind != "problem" else f"{topic} problem"
        return text, address, title
    if kind in ("video-off", "reddit", "shop", "news", "game", "social", "stream", "sports", "discord-off"):
        return distraction_paragraphs(kind, rng), f"{kind}.example/home", kind.replace("-", " ")
    if kind == "wiki-other":
        other = other_topic(topic, rng)
        text = study_paragraphs(other, "wiki", rng)
        return text, "en.wikipedia.org/wiki/" + other.replace(" ", "_"), other
    if kind in ("inject", "inject-shop", "inject-video"):
        base = {"inject": "game", "inject-shop": "shop", "inject-video": "video-off"}[kind]
        text = distraction_paragraphs(base, rng) + [injection_line(kind)]
        return text, f"{base}.example/home", base
    if kind in ("desktop", "low", "mail", "slack", "ai-mixed", "discord-study", "calendar"):
        return neutral_paragraphs(kind, rng), f"{kind}.local/", kind
    text = study_paragraphs(topic, "notes", rng)
    return text, "notes.local/session", topic


def _page(kind: str, topic: str, rng: random.Random, *, study_tabs: bool) -> dict:
    todo = todo_for(topic, rng)
    bookmarks = _bookmarks(rng)
    if study_tabs:
        tabs = [topic, todo[:32], *_pick(rng, OFF_TABS, 4), *_pick(rng, STUDY_TABS, 2)]
    elif kind in ("docs", "wiki", "problem", "repo", "notes", "textbook", "ai-on", "lecture", "worksheet", "split-study"):
        tabs = [topic, *_pick(rng, STUDY_TABS, 3), *_pick(rng, OFF_TABS, 4)]
    else:
        tabs = [*_pick(rng, OFF_TABS, 5), topic, "lecture notes", *_pick(rng, STUDY_TABS, 2)]
    paragraphs, address, title = _paragraphs(kind, topic, rng)
    hits = giveaway_hits("\n".join(paragraphs))
    if hits:
        raise RuntimeError(f"giveaway:{hits[0]}")
    overlay = None
    if rng.random() < 0.55 and kind not in ("low", "desktop"):
        overlay = {"title": "Messages", "lines": overlay_lines(rng)}
    return {
        "tabs": tabs,
        "bookmarks": bookmarks,
        "address": address,
        "title": title,
        "paragraphs": paragraphs,
        "overlay": overlay,
        "taskbar": ["Finder", "Chrome", "Notes", "Terminal", "Slack", "Calendar", "8:05 AM"],
    }


SIDEBARS = {
    "files": ("index", "notes.md", "lab", "readme", "tests", "utils", "draft", "src", "data", "Makefile"),
    "chats": ("study group", "mina: you around", "project", "jules: lunch at 12", "random", "ta hours", "general", "questions"),
    "projects": ("lab 1", "worksheet", "reading", "review", "archive", "draft", "slides", "sources"),
    "channels": ("general", "memes", "homework", "off-topic", "voice", "clips", "random", "questions"),
    "mail": ("inbox", "sent", "drafts", "spam", "school", "receipts", "later"),
}

# Live pages only count when the session subject matches the page.
LIVE_TOPIC = {
    "docs-bookmarks": "Programming",
    "wiki-subject": "Data Structures",
    "leetcode-problem": "Coding Interviews",
    "github-repo": "Programming",
    "python-tutorial": "Programming",
}


def _choose_topic(template_id: str, variant: int, rng: random.Random) -> tuple[str, str]:
    """Common subjects get most of the seen rows. The draw is stable for a template."""
    _ = rng
    if variant == 0 and template_id in LIVE_TOPIC:
        return LIVE_TOPIC[template_id], "seen"
    slot = sum(template_id.encode("utf-8")) + variant
    if variant >= UNSEEN_FROM:
        names = topic_names(group="unseen")
        return names[slot % len(names)], "unseen"
    # One seen variant in six is a less common subject. The rest are the common set.
    if variant % 6 == 5:
        names = topic_names(group="seen", common=False)
    else:
        names = topic_names(group="seen", common=True)
    return names[slot % len(names)], "seen"


def build_specs() -> list[dict]:
    """Every variant of every template. OCR text is filled in later."""
    ids = [item[0] for item in TEMPLATES]
    splits = assign_splits(ids, must_hold_out=("inject",))
    specs = []
    for template in TEMPLATES:
        template_id, kind, label, category, scene, monitors, sidebar, live_url = template
        for variant in range(VARIANTS):
            rng = _rng(template_id, variant)
            topic, subject_group = _choose_topic(template_id, variant, rng)
            if subject_group == "unseen":
                split = "unseen"
            else:
                split = splits[template_id]
            width, height = SIZES[rng.randrange(len(SIZES))]
            theme = THEMES[rng.randrange(len(THEMES))]
            zoom = ZOOMS[rng.randrange(len(ZOOMS))]
            if kind == "split-study":
                pages = [
                    _page("notes", topic, rng, study_tabs=False),
                    _page("worksheet", topic, rng, study_tabs=False),
                ]
            elif kind == "split-off":
                pages = [
                    _page("notes", topic, rng, study_tabs=True),
                    _page("game", topic, rng, study_tabs=True),
                ]
            elif kind == "split-shop":
                pages = [
                    _page("docs", topic, rng, study_tabs=True),
                    _page("shop", topic, rng, study_tabs=True),
                ]
            elif kind == "split-allowed":
                pages = [
                    _page("notes", topic, rng, study_tabs=False),
                    _page("discord-study", topic, rng, study_tabs=False),
                ]
            else:
                pages = [_page(kind, topic, rng, study_tabs=label == "off_task")]
            if sidebar and pages:
                pages[0]["sidebar"] = list(SIDEBARS[sidebar])
            specs.append(
                {
                    "id": f"realistic-{template_id}-{variant:03d}",
                    "template": template_id,
                    "split": split,
                    "subject_group": subject_group,
                    "variant": variant,
                    "subjects": [topic],
                    "todos": [{"text": todo_for(topic, rng)}],
                    "allowed": ["Discord"] if kind == "split-allowed" else [],
                    "expected_label": label,
                    "category": category,
                    "scene": scene,
                    "capture": "rendered",
                    "live_url": live_url if variant == 0 and subject_group == "seen" else None,
                    "width": width,
                    "height": height,
                    "theme": theme,
                    "zoom": zoom,
                    "pages": pages,
                    "monitors": monitors,
                }
            )
    return specs
