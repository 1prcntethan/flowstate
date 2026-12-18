"""Fail when git tracks model weights or private eval text.

Prints paths only. File contents are not read.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

# Directories that hold weights or private OCR. A tracked file under any of these fails.
FORBIDDEN_DIRS = (
    "python/eval/private/",
    "python/eval/out/",
    "resources/models/",
    "resources/ollama/",
)
# Suffixes that are weights or private captures, at any path.
WEIGHT_SUFFIXES = (".onnx", ".gguf", ".safetensors", ".private.jsonl")
BIN_LIMIT_BYTES = 5 * 1024 * 1024


def _normalized(path: str) -> str:
    return path.replace("\\", "/").lstrip("./")


def violations(paths: list[str], sizes: dict[str, int] | None = None) -> list[str]:
    """Return the tracked paths that must not be in git. `sizes` is used for `.bin` files."""
    found: list[str] = []
    known = sizes or {}
    for raw in paths:
        path = _normalized(raw)
        if not path:
            continue
        lowered = path.casefold()
        if any(lowered.startswith(prefix.casefold()) for prefix in FORBIDDEN_DIRS):
            found.append(path)
            continue
        if lowered.endswith(WEIGHT_SUFFIXES):
            found.append(path)
            continue
        if lowered.endswith(".bin") and known.get(path, 0) > BIN_LIMIT_BYTES:
            found.append(path)
    return found


def tracked_paths(root: Path) -> list[str]:
    result = subprocess.run(
        ["git", "ls-files", "-z"],
        cwd=root,
        check=True,
        capture_output=True,
    )
    text = result.stdout.decode("utf-8", errors="surrogateescape")
    return [item for item in text.split("\0") if item]


def bin_sizes(root: Path, paths: list[str]) -> dict[str, int]:
    sizes: dict[str, int] = {}
    for raw in paths:
        path = _normalized(raw)
        if not path.casefold().endswith(".bin"):
            continue
        file = root / path
        if file.is_file():
            sizes[path] = file.stat().st_size
    return sizes


def main() -> int:
    root = Path(__file__).resolve().parents[2]
    paths = tracked_paths(root)
    found = violations(paths, bin_sizes(root, paths))
    if found:
        for path in found:
            print(f"repo_guard: {path}", file=sys.stderr)
        return 1
    print("repo_guard: pass")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
