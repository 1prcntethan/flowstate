"""Tune-split text for the dev-only MiniLM fine-tune.

This module does not import PyTorch. It refuses held-out templates, held-out
subjects, and the v2 test split. Screen text stays in memory and is not logged.
"""

from __future__ import annotations

import hashlib
import random

from eval.gen_screens.broad_train import HOLDOUT_SUBJECTS, HOLDOUT_TEMPLATES
from eval.train_head import combined_training_rows
from ocr_blocks import blocks_from_text

FOLDS = 5
_CONTENT_WEIGHT = 0.5


def assert_train_only(rows: list[dict]) -> None:
    """Held-out screens are not training rows."""
    held_templates = set(HOLDOUT_TEMPLATES)
    held_subjects = set(HOLDOUT_SUBJECTS)
    for row in rows:
        if row.get("split") in ("test", "unseen", "holdout"):
            raise RuntimeError("held_out_row")
        template = row.get("template")
        if template in held_templates:
            raise RuntimeError("template_leak")
        for subject in row.get("subjects") or []:
            if subject in held_subjects:
                raise RuntimeError("subject_leak")


def content_text(ocr_text: object) -> str:
    """High-weight blocks joined into one training string. Chrome counts less."""
    if not isinstance(ocr_text, str) or not ocr_text.strip():
        return ""
    blocks = blocks_from_text(ocr_text)
    heavy = [block["text"] for block in blocks if float(block.get("weight", 1.0)) >= _CONTENT_WEIGHT and block.get("text")]
    chosen = heavy or [block["text"] for block in blocks if block.get("text")]
    return " ".join(chosen).strip()


def ocr_noise(text: str, rng: random.Random) -> str:
    """Light character swaps. The label is not an input."""
    if rng.random() > 0.5:
        return text
    chars = list(text)
    for index in range(len(chars) - 1):
        if chars[index].isalpha() and chars[index + 1].isalpha() and rng.random() < 0.01:
            chars[index], chars[index + 1] = chars[index + 1], chars[index]
    return "".join(chars)


def family_fold(template: str, folds: int = FOLDS) -> int:
    """Stable fold for one template family. Rows with no template stay in every fit."""
    if not template:
        return -1
    digest = hashlib.sha256(template.encode("utf-8")).hexdigest()
    return int(digest[:8], 16) % folds


def build_examples(rows: list[dict] | None = None) -> list[dict]:
    """One training row per screen. The caller must not log the text field."""
    if rows is None:
        rows, _test = combined_training_rows()
    assert_train_only(rows)
    examples = []
    for row in rows:
        text = content_text(row.get("ocr_text"))
        if len(text.split()) < 6:
            continue
        subjects = row.get("subjects") or []
        subject = subjects[0] if subjects and isinstance(subjects[0], str) and subjects[0] else "session"
        label = row.get("expected_label")
        if label not in ("on_task", "off_task", "ambiguous"):
            continue
        examples.append(
            {
                "label": label,
                "template": str(row.get("template") or ""),
                "subject": subject,
                "group": "realistic" if str(row.get("id", "")).startswith("realistic-") else "v2",
                "text": text,
            }
        )
    if len(examples) < 50:
        raise RuntimeError("too_few_examples")
    return examples
