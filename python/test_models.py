import hashlib
import json
import subprocess
import unittest
from pathlib import Path

import requests

from models.fetch_models import (
    ModelFetchError,
    fetch_all,
    file_is_valid,
    load_manifest,
    main,
    validate_manifest,
)

MANIFEST_PATH = Path(__file__).resolve().parent / "models" / "manifest.json"
ROOT = Path(__file__).resolve().parent.parent


class FakeResponse:
    def __init__(self, data: bytes, status: int = 200):
        self._data = data
        self.status_code = status
        self.closed = False

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(str(self.status_code))

    def iter_content(self, _size):
        yield self._data

    def close(self):
        self.closed = True


class FakeSession:
    def __init__(self, data: bytes, status: int = 200):
        self.data = data
        self.status = status
        self.calls = 0

    def get(self, url, stream=True, timeout=None):
        self.calls += 1
        self.url = url
        return FakeResponse(self.data, self.status)

    def close(self):
        return None


def _manifest(payload: bytes) -> dict:
    return {
        "name": "all-MiniLM-L6-v2",
        "revision": "751bff37182d3f1213fa05d7196b954e230abad9",
        "license": "Apache-2.0",
        "files": [
            {
                "path": "weights.bin",
                "url": "https://example.com/751bff37182d3f1213fa05d7196b954e230abad9/weights.bin",
                "sha256": hashlib.sha256(payload).hexdigest(),
                "size": len(payload),
            }
        ],
    }


class ManifestTests(unittest.TestCase):
    def test_committed_manifest_pins_minilm(self):
        data = load_manifest(MANIFEST_PATH)
        validate_manifest(data)
        self.assertEqual(data["name"], "all-MiniLM-L6-v2")
        self.assertEqual(data["revision"], "751bff37182d3f1213fa05d7196b954e230abad9")
        self.assertEqual(data["license"], "Apache-2.0")
        files = {item["path"]: item for item in data["files"]}
        self.assertEqual(files["model_quantized.onnx"]["size"], 22972370)
        self.assertEqual(
            files["model_quantized.onnx"]["sha256"],
            "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1",
        )
        self.assertEqual(files["tokenizer.json"]["size"], 711661)
        self.assertEqual(
            files["tokenizer.json"]["sha256"],
            "da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0",
        )
        for item in data["files"]:
            self.assertIn(data["revision"], item["url"])
            self.assertTrue(item["url"].startswith("https://"))

    def test_schema_rejects_bad_pin_and_paths(self):
        payload = b"abc"
        good = _manifest(payload)
        validate_manifest(good)
        for broken in (
            {**good, "revision": "main"},
            {**good, "name": "../models"},
            {**good, "files": [{**good["files"][0], "url": "http://example.com/file"}]},
            {**good, "files": [{**good["files"][0], "sha256": "abcd"}]},
            {**good, "files": [{**good["files"][0], "size": 0}]},
            {**good, "files": [{**good["files"][0], "path": "../weights.bin"}]},
        ):
            with self.assertRaises(ModelFetchError):
                validate_manifest(broken)

    def test_source_does_not_import_huggingface(self):
        text = (Path(__file__).resolve().parent / "models" / "fetch_models.py").read_text(encoding="utf-8")
        self.assertNotIn("huggingface_hub", text)
        self.assertNotIn("from huggingface", text)
        combined = ""
        for name in ("classifier.py", "server.py", "safe_log.py"):
            combined += (Path(__file__).resolve().parent / name).read_text(encoding="utf-8")
        self.assertNotIn("fetch_models", combined)


class FetchTests(unittest.TestCase):
    def test_checksum_mismatch_fails_and_leaves_no_file(self):
        payload = b"correct-bytes"
        manifest = _manifest(payload)
        session = FakeSession(b"wrong-bytes")
        folder = Path(self._dest())
        with self.assertRaises(ModelFetchError) as caught:
            fetch_all(manifest, folder, session)
        self.assertEqual(caught.exception.code, "checksum_mismatch")
        dest = folder / manifest["name"]
        self.assertFalse((dest / "weights.bin").exists())
        self.assertFalse((dest / "weights.bin.partial").exists())
        self.assertEqual(session.calls, 1)

    def test_oversized_download_fails(self):
        payload = b"short"
        manifest = _manifest(payload)
        session = FakeSession(payload + b"-extra")
        folder = Path(self._dest())
        with self.assertRaises(ModelFetchError) as caught:
            fetch_all(manifest, folder, session)
        self.assertEqual(caught.exception.code, "size_mismatch")
        self.assertFalse((folder / manifest["name"] / "weights.bin").exists())

    def test_fetch_skips_a_valid_file(self):
        payload = b"already-here"
        manifest = _manifest(payload)
        folder = Path(self._dest())
        dest = folder / manifest["name"]
        dest.mkdir(parents=True)
        target = dest / "weights.bin"
        target.write_bytes(payload)
        session = FakeSession(payload)
        results = fetch_all(manifest, folder, session)
        self.assertEqual(results, [{"file": "weights.bin", "status": "skipped"}])
        self.assertEqual(session.calls, 0)
        self.assertTrue(file_is_valid(target, manifest["files"][0]["sha256"], len(payload)))

    def test_cli_reports_status_without_file_bytes(self):
        from contextlib import redirect_stdout
        from io import StringIO

        payload = b"cli-bytes"
        manifest = _manifest(payload)
        folder = Path(self._dest())
        manifest_path = folder / "manifest.json"
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        dest = folder / manifest["name"]
        dest.mkdir(parents=True)
        (dest / "weights.bin").write_bytes(payload)
        out = StringIO()
        with redirect_stdout(out):
            code = main(["--manifest", str(manifest_path), "--dest", str(folder)])
        self.assertEqual(code, 0)
        logged = out.getvalue()
        self.assertIn('"status":"skipped"', logged)
        self.assertNotIn("cli-bytes", logged)

    def test_weights_are_gitignored(self):
        ignored = subprocess.run(
            ["git", "check-ignore", "-q", "resources/models/all-MiniLM-L6-v2/model_quantized.onnx"],
            cwd=ROOT,
            check=False,
        )
        self.assertEqual(ignored.returncode, 0)
        onnx = subprocess.run(
            ["git", "check-ignore", "-q", "python/model_quantized.onnx"],
            cwd=ROOT,
            check=False,
        )
        self.assertEqual(onnx.returncode, 0)

    def _dest(self) -> str:
        import tempfile

        folder = tempfile.mkdtemp()
        self.addCleanup(lambda: __import__("shutil").rmtree(folder, ignore_errors=True))
        return folder


if __name__ == "__main__":
    unittest.main()
