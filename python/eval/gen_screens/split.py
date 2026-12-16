"""Assign every screen of a template to train or test together."""

from __future__ import annotations

import hashlib

SPLIT_SEED = 12
TEST_CUT = int(0.30 * 256)


def template_split(template_id: str) -> str:
    """Hash the template id. Screens from one template never land on both sides."""
    digest = hashlib.sha256(f"{SPLIT_SEED}:{template_id}".encode("utf-8")).hexdigest()
    if int(digest[:2], 16) < TEST_CUT:
        return "test"
    return "train"


def assign_splits(template_ids: list[str], *, must_hold_out: tuple[str, ...] = ()) -> dict[str, str]:
    """Hash split, then move a held-out category onto the test side if none landed there."""
    assigned = {template_id: template_split(template_id) for template_id in template_ids}
    for prefix in must_hold_out:
        matching = [template_id for template_id in template_ids if template_id.startswith(prefix)]
        if not matching or any(assigned[template_id] == "test" for template_id in matching):
            continue
        chosen = max(
            matching,
            key=lambda template_id: hashlib.sha256(f"{SPLIT_SEED}:{template_id}".encode("utf-8")).hexdigest(),
        )
        assigned[chosen] = "test"
    return assigned
