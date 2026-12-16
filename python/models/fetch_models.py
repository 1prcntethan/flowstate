"""Download the pinned embedding model into a gitignored directory.

Uses requests, which is already a sidecar dependency. The app does not call this at runtime.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MANIFEST = Path(__file__).resolve().parent / "manifest.json"
DEFAULT_DEST = ROOT / "resources" / "models"

_SHA = re.compile(r"^[0-9a-f]{64}$")
_REVISION = re.compile(r"^[0-9a-f]{40}$")
_NAME = re.compile(r"^[A-Za-z0-9._-]+$")


class ModelFetchError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def load_manifest(path: Path) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ModelFetchError("bad_manifest")
    return data


def validate_manifest(data: dict) -> None:
    name = data.get("name")
    if not isinstance(name, str) or not _NAME.fullmatch(name):
        raise ModelFetchError("bad_manifest")
    revision = data.get("revision")
    if not isinstance(revision, str) or not _REVISION.fullmatch(revision):
        raise ModelFetchError("bad_manifest")
    license_name = data.get("license")
    if not isinstance(license_name, str) or not license_name.strip():
        raise ModelFetchError("bad_manifest")
    files = data.get("files")
    if not isinstance(files, list) or not files:
        raise ModelFetchError("bad_manifest")
    for item in files:
        if not isinstance(item, dict):
            raise ModelFetchError("bad_manifest")
        path = item.get("path")
        url = item.get("url")
        digest = item.get("sha256")
        size = item.get("size")
        if not isinstance(path, str) or Path(path).name != path or not _NAME.fullmatch(path):
            raise ModelFetchError("bad_manifest")
        if not isinstance(url, str) or not url.startswith("https://") or revision not in url:
            raise ModelFetchError("bad_manifest")
        if not isinstance(digest, str) or not _SHA.fullmatch(digest):
            raise ModelFetchError("bad_manifest")
        if not isinstance(size, int) or isinstance(size, bool) or size <= 0:
            raise ModelFetchError("bad_manifest")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def file_is_valid(path: Path, digest: str, size: int) -> bool:
    if not path.is_file() or path.stat().st_size != size:
        return False
    return sha256_file(path) == digest


def fetch_file(entry: dict, dest_dir: Path, session: requests.Session, timeout: float = 120) -> str:
    dest = dest_dir / entry["path"]
    if file_is_valid(dest, entry["sha256"], entry["size"]):
        return "skipped"
    dest_dir.mkdir(parents=True, exist_ok=True)
    partial = dest.with_suffix(dest.suffix + ".partial")
    try:
        try:
            response = session.get(entry["url"], stream=True, timeout=timeout)
            response.raise_for_status()
        except requests.RequestException as exc:
            raise ModelFetchError("http_error") from exc
        digest = hashlib.sha256()
        written = 0
        try:
            with partial.open("wb") as handle:
                for chunk in response.iter_content(1024 * 1024):
                    if not chunk:
                        continue
                    written += len(chunk)
                    if written > entry["size"]:
                        raise ModelFetchError("size_mismatch")
                    digest.update(chunk)
                    handle.write(chunk)
        finally:
            response.close()
        if written != entry["size"] or digest.hexdigest() != entry["sha256"]:
            raise ModelFetchError("checksum_mismatch")
        partial.replace(dest)
        return "fetched"
    finally:
        if partial.exists():
            partial.unlink()


def fetch_all(manifest: dict, dest_root: Path, session: requests.Session | None = None) -> list[dict]:
    validate_manifest(manifest)
    owned = session is None
    client = session or requests.Session()
    dest_dir = dest_root / manifest["name"]
    try:
        results = []
        for entry in manifest["files"]:
            status = fetch_file(entry, dest_dir, client)
            results.append({"file": entry["path"], "status": status})
        return results
    finally:
        if owned:
            client.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fetch pinned embedding weights. Skips files that already match.")
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST)
    parser.add_argument("--dest", type=Path, default=DEFAULT_DEST)
    args = parser.parse_args(argv)
    try:
        manifest = load_manifest(args.manifest)
        results = fetch_all(manifest, args.dest)
    except ModelFetchError as exc:
        print(json.dumps({"event": "model_fetch_failed", "error": exc.code}, separators=(",", ":")))
        return 1
    for item in results:
        print(json.dumps({"event": "model_fetch", "file": item["file"], "status": item["status"]}, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
