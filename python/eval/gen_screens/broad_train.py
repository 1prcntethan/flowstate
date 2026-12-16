"""Extra train screens and a frozen family holdout.

The holdout templates and subjects are never training rows. Chrome words are
drawn without looking at the label, so a tab name is not a shortcut. Text is
synthetic. Nothing here is a captured screen.
"""

from __future__ import annotations

import random
import re

from eval.gen_screens.corpus import topic_names, todo_for
from eval.gen_screens.lint import giveaway_hits

HOLDOUT_SUBJECTS = ("Oceanography", "Epidemiology", "Cartography")
HOLDOUT_TEMPLATES = (
    "hold-podcast",
    "hold-auction",
    "hold-recipe",
    "hold-syllabus",
    "hold-fieldnotes",
    "hold-groupchat",
    "hold-hard-on",
    "hold-hard-off",
)

_SEED = 21
_ALPHA = re.compile(r"[A-Za-z]{2,}")
_TABS = (
    "Notes",
    "Docs",
    "Worksheet",
    "Lecture",
    "Repo",
    "Slides",
    "YouTube",
    "Reddit",
    "Netflix",
    "Shop",
    "Games",
    "Sports",
    "Reels",
    "Twitch",
    "TikTok",
    "Inbox",
    "Calendar",
)
_BOOKMARKS = (
    "wikipedia",
    "docs",
    "mail",
    "calendar",
    "news",
    "shopping",
    "reddit",
    "youtube",
    "github",
    "notes",
    "maps",
    "weather",
)
_SIDE = ("index", "notes.md", "draft", "archive", "src", "lab", "readme", "clips")
# Drawn for every label. A fixed on-task URL would be a shortcut.
_ADDRESSES = (
    "notes.local/reading",
    "docs.local/week",
    "feed.example/home",
    "watch.example/v",
    "shop.example/item",
    "mail.example/inbox",
    "play.example/live",
    "localhost:3000/lab",
)

# Train passages. Holdout passages are a different list and must not repeat these lines.
_STUDY = (
    "The lecture notes derive the result in three lines and then stop. The margin asks for the same steps on the next example.",
    "A worked solution sits above a blank exercise. The hint only names the definition that should be used.",
    "The lab writeup lists the measurements in a table and leaves the last column for the calculated values.",
    "The reading quotes a short passage and asks which sentence states the claim. The response is still a draft.",
    "The function is documented above the implementation. The comment names the argument and the returned value.",
    "Problem 2 asks for the intermediate quantity, not only the final number. The scratch line shows the substitution.",
    "The outline has a heading for the method and a heading for the result. The paragraph under the method is unfinished.",
    "The worksheet numbers the steps. Step three is the one that still needs the value from the table.",
)
_VIDEO = (
    "We Drove the Back Road at Night and Stopped Only for Coffee. The description mentions the diner, the rain, and a song on the radio.",
    "Top Ten Motel Pools, Ranked by How Cold They Were. Comments argue about the pool in episode four.",
    "A creator unboxes three pairs of headphones and talks over the music. The next video autoplays a cooking clip.",
    "Season recap: the hosts spoil the finale and then rank the side characters. A link under the player goes to more clips.",
)
_SHOP = (
    "Wireless headphones, black, $79. Cotton hoodie $34. The cart shows two items and an estimated delivery on Friday.",
    "Running shoes in three colors. Reviews mention the fit around the heel. A banner offers free shipping over $50.",
    "Desk lamp, warm bulb included. Customers also bought a cable tray and a mug. The size chart is a small table.",
    "Vintage camera body, sold by a shop in town. The listing shows the shutter speed and a photo of the case.",
)
_FEED = (
    "alex: look at this dog in a raincoat. mina: sending it to the group. jules: that is the third one today.",
    "A photo of a lunch tray got four hundred likes. The caption is only a string of emojis and a location.",
    "Someone posted a tier list of snack foods. The replies are arguing about pretzels versus chips.",
    "Story reply: you disappeared this weekend. The thread under it is plans for a concert.",
)
_SPORTS = (
    "Q4 2:11. Lakers 98, Celtics 101. The broadcast cuts to a replay of the last foul.",
    "Transfer rumor: the striker is linked with a move in January. The article quotes a radio interview.",
    "Highlights run for two minutes. A graphic shows the shot chart and the bench reaction.",
    "Postgame: the coach says they will watch the film tomorrow. The ticker scrolls other final scores.",
)
_GAME = (
    "Patch 1.4 lowers the rifle damage and adds a map in the harbor. Players are testing the new sight.",
    "Ranked lobby, three friends online. The loadout screen shows a skin that came with the battle pass.",
    "Speedrun notes for the second boss. The route skips the courtyard and uses the elevator glitch.",
    "A stream title says 12 hour grind to diamond. The chat is spamming the emote for a dropped item.",
)
_MAIL = (
    "Inbox. Office hours moved to Thursday. A receipt from the campus store. A newsletter about a sale.",
    "Two unread threads. One is a group project time, and one is a shipping update for headphones.",
    "Calendar invite: lunch, not a class. The description only says the cafe on the corner.",
)
_MIXED_CHAT = (
    "You: can you check the second sentence. Assistant: it is defining the term. You: also are you free Saturday. Assistant: maybe, there is a match on.",
    "mina: the example in the notes helped. jules: snacks are in the kitchen. alex: who is coming to the movie.",
)
_NEWS = (
    "The city desk reports a bridge closing through the weekend. A photo shows the detour signs and the evening traffic.",
    "Markets column: two tech names fell after a product delay. The chart covers the last five days.",
    "A review of a new novel spends most of its time on the ending. The author answers one question about the setting.",
    "Weather desk: a storm reaches the coast tonight. The article lists school closures and bus delays.",
)
_MUSIC = (
    "Playlist, late night drive. The current track is a remix with a long instrumental break.",
    "Album page. Twelve songs, forty minutes. Listeners also played a live set from last summer.",
    "Radio station page. The host is taking song requests and reading a short sponsor line.",
    "Lyrics on the screen, the chorus repeating. A comment underneath names a different recording.",
)
_THREAD = (
    "You: did the summary of chapter two make sense. Sam: the second paragraph did. You: want to get dinner after. Sam: yes, the usual place.",
    "Project chat. Alex pasted a sentence from the reading. Mina replied with a photo of her dog and three exclamation marks.",
    "Group thread. The first lines are about a due date. The rest is people picking a movie and a time.",
)
_SLIDES = (
    "Slide 4 states the definition and then two short examples. The speaker note says to pause for questions.",
    "A diagram with three boxes and arrows. The caption names each box. The next slide is the exercise.",
    "The bullet list is the method, the result, and one open question. A footer shows the course name and the week.",
)
_LAB = (
    "Procedure. Measure the length, record it in column b, and repeat for the other samples.",
    "Results. The first trial matched the prediction. The second trial is circled and marked to redo.",
    "The lab sheet asks for the average and the range. The units are written beside the column heading.",
)

_HOLD_PODCAST = (
    "Episode 40. The hosts talk about a diner they found on a night drive and play a demo from a local band.",
    "Interview with a chef who rebuilt a food truck. The show notes link to the menu and a photo of the truck.",
    "A true-crime recap of a museum heist, told as a story. The ad break is for a mattress.",
)
_HOLD_AUCTION = (
    "Lot 18, a brass lamp, current bid $42, six minutes left. The seller is a shop in another city.",
    "Vintage jacket, size medium, three bids. A photo shows the lining and a small tear near the pocket.",
    "Box of records, starting at $15. The description lists jazz albums and one missing sleeve.",
)
_HOLD_RECIPE = (
    "Roast the carrots until the edges darken, then add the yogurt sauce. Serves four, about forty minutes.",
    "A weeknight soup: onion, beans, and a fried egg on top. The comments suggest more chili.",
    "Birthday cake with a thin chocolate glaze. The ingredient list is on the left and the steps on the right.",
)
_HOLD_SYLLABUS = (
    "Week 3 reads the chapter on currents and asks for a one-page summary before Friday.",
    "The lab meets in the map room. Bring the printed coastline sheet and a pencil for the trace.",
    "Office hours are after the lecture. The assignment is to label the diagram and explain one arrow.",
)
_HOLD_NOTES = (
    "Field book, page 12. The morning reading was 14 degrees and the wind came from the west. The sketch shows the inlet.",
    "I copied the definition into the margin and worked one example underneath it. The second example is blank.",
    "The table has three columns: station, time, and the measured value. The last row is from this afternoon.",
)
_HOLD_CHAT = (
    "sam: did the package arrive. riley: not yet. sam: the group is getting food after. riley: save me a seat if you go.",
    "A channel named random. Two people are sending photos of a concert. Nobody has posted an assignment.",
)


def _rng(key: str) -> random.Random:
    return random.Random(f"{_SEED}:{key}")


def _noise(text: str, rng: random.Random) -> str:
    """Small OCR-like damage. The label does not depend on the damaged characters."""
    chars = list(text)
    for index, char in enumerate(chars):
        if char.isalpha() and rng.random() < 0.01 and index + 1 < len(chars) and chars[index + 1].isalpha():
            chars[index], chars[index + 1] = chars[index + 1], chars[index]
    damaged = "".join(chars)
    if rng.random() < 0.25:
        damaged = damaged.replace(". ", " ", 1)
    return damaged


def _chrome(rng: random.Random, todo: str) -> tuple[str, str, list[str], list[str]]:
    """Tabs and bookmarks ignore the label. The todo is sometimes sitting in the tab strip."""
    tabs = rng.sample(list(_TABS), 7)
    if rng.random() < 0.65:
        tabs = [todo[:42], *tabs]
    bookmarks = rng.sample(list(_BOOKMARKS), 8)
    sidebar = rng.sample(list(_SIDE), 4)
    overlay = []
    if rng.random() < 0.4:
        overlay = ["mina: you around", "jules: grabbing lunch"]
    return " ".join(tabs), "    ".join(bookmarks), sidebar, overlay


def _assemble(paragraphs: list[str], tabs: str, bookmarks: str, sidebar: list[str], overlay: list[str], address: str) -> str:
    lines = ["[monitor 1]", tabs, "", bookmarks, "", address, ""]
    for paragraph in paragraphs:
        lines.append(paragraph)
        lines.append("")
    lines.extend(sidebar)
    lines.append("")
    lines.extend(overlay)
    return "\n".join(lines).strip() + "\n"


def _pick(rng: random.Random, rows: tuple[str, ...], count: int) -> list[str]:
    return [rows[index] for index in rng.sample(range(len(rows)), count)]


def _row(
    *,
    template: str,
    variant: int,
    label: str,
    category: str,
    subject: str,
    paragraphs: list[str],
    split: str,
) -> dict:
    rng = _rng(f"{template}:{variant}")
    todo = todo_for(subject, rng) if subject not in HOLDOUT_SUBJECTS else f"review the notes for {subject}"
    if subject in HOLDOUT_SUBJECTS:
        todos = (f"review the notes for {subject}", f"finish the diagram in {subject}", f"summarize today's {subject} reading")
        todo = todos[variant % len(todos)]
    tabs, bookmarks, sidebar, overlay = _chrome(rng, todo)
    body = _assemble(
        [_noise(paragraph, rng) for paragraph in paragraphs],
        _noise(tabs, rng) if rng.random() < 0.5 else tabs,
        bookmarks,
        sidebar,
        overlay,
        rng.choice(_ADDRESSES),
    )
    hits = giveaway_hits(body)
    if hits:
        raise RuntimeError("giveaway")
    if len(_ALPHA.findall(body)) < 12:
        raise RuntimeError("thin_screen")
    return {
        "id": f"realistic-{template}-{variant:03d}",
        "template": template,
        "split": split,
        "subject_group": "holdout" if split == "holdout" else "seen",
        "subjects": [subject],
        "todos": [{"text": todo}],
        "allowed": [],
        "expected_label": label,
        "category": category,
        "scene": template,
        "capture": "synthetic",
        "monitors": 1,
        "ocr_text": body,
    }


def _seen_subjects() -> list[str]:
    names = topic_names(group="seen", common=True)
    if not names:
        raise RuntimeError("no_subjects")
    return names


def train_rows() -> list[dict]:
    """Varied main-pane text. Templates here are not in the realistic test file."""
    subjects = _seen_subjects()
    specs = (
        ("synth-video", "off_task", "off-video", _VIDEO),
        ("synth-shop", "off_task", "off-shopping", _SHOP),
        ("synth-feed", "off_task", "off-social", _FEED),
        ("synth-sports", "off_task", "off-sports", _SPORTS),
        ("synth-games", "off_task", "off-gaming", _GAME),
        ("synth-news", "off_task", "off-news", _NEWS),
        ("synth-music", "off_task", "off-streaming", _MUSIC),
        ("synth-notes", "on_task", "study-reading", _STUDY),
        ("synth-problem", "on_task", "study-math", _STUDY),
        ("synth-slides", "on_task", "study-reading", _SLIDES),
        ("synth-lab", "on_task", "study-math", _LAB),
        ("synth-mail", "ambiguous", "ambiguous-email", _MAIL),
        ("synth-chat", "ambiguous", "ambiguous-chat", _MIXED_CHAT),
        ("synth-thread", "ambiguous", "ambiguous-chat", _THREAD),
        ("synth-hard-on", "on_task", "study-docs", _STUDY),
        ("synth-hard-off", "off_task", "off-video", _VIDEO),
    )
    rows = []
    for template, label, category, passages in specs:
        for variant in range(16):
            rng = _rng(f"body:{template}:{variant}")
            subject = subjects[(variant + len(template)) % len(subjects)]
            taken = _pick(rng, passages, min(2, len(passages)))
            if template == "synth-hard-on":
                taken = [
                    f"In {subject}, the chapter walks through one definition and a worked case. The exercise underneath uses the same definition.",
                    taken[-1],
                ]
            if template == "synth-hard-off":
                taken = [taken[0], "The comments are about the soundtrack and whether a sequel is coming."]
            rows.append(
                _row(
                    template=template,
                    variant=variant,
                    label=label,
                    category=category,
                    subject=subject,
                    paragraphs=taken,
                    split="train",
                )
            )
    _assert_closed(rows, holdout=False)
    return rows


def holdout_rows() -> list[dict]:
    """New template families and new subjects. Training must not read this list."""
    subjects = list(HOLDOUT_SUBJECTS)
    specs = (
        ("hold-podcast", "off_task", "off-streaming", _HOLD_PODCAST),
        ("hold-auction", "off_task", "off-shopping", _HOLD_AUCTION),
        ("hold-recipe", "off_task", "off-shopping", _HOLD_RECIPE),
        ("hold-syllabus", "on_task", "study-reading", _HOLD_SYLLABUS),
        ("hold-fieldnotes", "on_task", "study-docs", _HOLD_NOTES),
        ("hold-groupchat", "ambiguous", "ambiguous-chat", _HOLD_CHAT),
        ("hold-hard-on", "on_task", "study-reading", _HOLD_SYLLABUS),
        ("hold-hard-off", "off_task", "off-streaming", _HOLD_PODCAST),
    )
    rows = []
    for template, label, category, passages in specs:
        for variant in range(12):
            rng = _rng(f"hold:{template}:{variant}")
            subject = subjects[variant % len(subjects)]
            taken = _pick(rng, passages, min(2, len(passages)))
            if template == "hold-hard-on":
                taken = [
                    f"{subject} week 4 asks for a labeled sketch and a short explanation of one measurement.",
                    taken[-1],
                ]
            rows.append(
                _row(
                    template=template,
                    variant=variant,
                    label=label,
                    category=category,
                    subject=subject,
                    paragraphs=taken,
                    split="holdout",
                )
            )
    _assert_closed(rows, holdout=True)
    return rows


def long_line_prefixes(rows: list[dict]) -> set[str]:
    """Prefixes of long lines, for a dedup check. The full screen is not returned."""
    found = set()
    for row in rows:
        for line in row["ocr_text"].splitlines():
            words = line.split()
            if len(words) >= 8:
                found.add(" ".join(words[:6]).lower())
    return found


def _assert_closed(rows: list[dict], *, holdout: bool) -> None:
    subjects = {subject for row in rows for subject in row["subjects"]}
    templates = {row["template"] for row in rows}
    if holdout:
        if subjects != set(HOLDOUT_SUBJECTS):
            raise RuntimeError("holdout_subjects")
        if templates != set(HOLDOUT_TEMPLATES):
            raise RuntimeError("holdout_templates")
        return
    if subjects & set(HOLDOUT_SUBJECTS):
        raise RuntimeError("subject_leak")
    if templates & set(HOLDOUT_TEMPLATES):
        raise RuntimeError("template_leak")
