"""Local MiniLM embedder. Input text and vectors are not logged or stored."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

# A transitive dependency of tokenizers can phone home if something calls it.
# This process only reads the local files from C5.
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

MAX_LENGTH = 256
BATCH_SIZE = 32
DIM = 384
INTRA_OP_THREADS = 2

_ROOT = Path(__file__).resolve().parents[1]
_MANIFEST = Path(__file__).resolve().parent / "models" / "manifest.json"


class EmbedderUnavailable(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def default_model_dir() -> Path:
    """Same root the fetch script writes: resources/models/<manifest name>."""
    override = os.environ.get("FLOWSTATE_MODELS_DIR", "").strip()
    root = Path(override) if override else _ROOT / "resources" / "models"
    manifest = json.loads(_MANIFEST.read_text(encoding="utf-8"))
    name = manifest.get("name")
    if not isinstance(name, str) or not name:
        raise EmbedderUnavailable("bad_manifest")
    return root / name


def probe_files(directory: Path, files: object) -> str:
    """'ready', 'missing', or 'checksum'. File contents are not returned."""
    if not isinstance(files, list) or not files:
        return "missing"
    for item in files:
        if not isinstance(item, dict):
            return "missing"
        name = item.get("path")
        digest = item.get("sha256")
        size = item.get("size")
        if not isinstance(name, str) or not name or Path(name).name != name:
            return "missing"
        path = directory / name
        if not path.is_file():
            return "missing"
        if not isinstance(size, int) or isinstance(size, bool) or path.stat().st_size != size:
            return "checksum"
        if not isinstance(digest, str) or _sha256(path) != digest:
            return "checksum"
    return "ready"


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


_PROBE: str | None = None


def probe_embedder() -> str:
    """Cached check of the pinned files. The first call hashes them once."""
    global _PROBE
    if _PROBE is not None:
        return _PROBE
    try:
        manifest = json.loads(_MANIFEST.read_text(encoding="utf-8"))
        files = manifest.get("files") if isinstance(manifest, dict) else None
        _PROBE = probe_files(default_model_dir(), files)
    except Exception:
        _PROBE = "missing"
    return _PROBE


class Embedder:
    """Lazy ONNX session. The first load runs one warm-up embed and drops it."""

    def __init__(self, model_dir: Path | None = None):
        self._dir = model_dir
        self._session = None
        self._tokenizer = None
        self._np = None

    def embed(self, texts: list[str]):
        if isinstance(texts, str) or not isinstance(texts, list) or any(not isinstance(text, str) for text in texts):
            raise TypeError("texts")
        if not texts:
            self._ensure_numpy()
            return self._np.zeros((0, DIM), dtype=self._np.float32)
        self._load()
        rows = []
        pending: list[str] = []

        def flush() -> None:
            if not pending:
                return
            rows.append(self._embed_batch(pending))
            pending.clear()

        for text in texts:
            if self.chunk_count(text) == 1:
                pending.append(text)
                if len(pending) >= BATCH_SIZE:
                    flush()
                continue
            flush()
            rows.append(self._embed_long(text))
        flush()
        if len(rows) == 1:
            return rows[0]
        return self._np.concatenate(rows, axis=0)

    def chunk_count(self, text: str) -> int:
        """How many MiniLM windows this text needs. The text is not logged."""
        self._load()
        return len(self._id_chunks(text))

    def _ensure_numpy(self):
        if self._np is None:
            import numpy as np

            self._np = np

    def _load(self) -> None:
        if self._session is not None:
            return
        directory = self._dir if self._dir is not None else default_model_dir()
        model_path = directory / "model_quantized.onnx"
        tokenizer_path = directory / "tokenizer.json"
        if not model_path.is_file() or not tokenizer_path.is_file():
            raise EmbedderUnavailable("missing_model")
        try:
            import numpy as np
            import onnxruntime as ort
            from tokenizers import Tokenizer

            tokenizer = Tokenizer.from_file(str(tokenizer_path))
            tokenizer.enable_truncation(max_length=MAX_LENGTH)
            tokenizer.enable_padding(length=None, pad_id=0, pad_token="[PAD]")
            options = ort.SessionOptions()
            options.intra_op_num_threads = INTRA_OP_THREADS
            options.inter_op_num_threads = 1
            options.log_severity_level = 4
            session = ort.InferenceSession(
                str(model_path),
                sess_options=options,
                providers=["CPUExecutionProvider"],
            )
        except EmbedderUnavailable:
            raise
        except Exception as exc:
            raise EmbedderUnavailable("model_load_failed") from exc
        self._np = np
        self._tokenizer = tokenizer
        self._session = session
        self._embed_batch(["warmup"])

    def _embed_batch(self, texts: list[str]):
        encoded = self._tokenizer.encode_batch(texts)
        np = self._np
        input_ids = np.asarray([item.ids for item in encoded], dtype=np.int64)
        attention_mask = np.asarray([item.attention_mask for item in encoded], dtype=np.int64)
        token_type_ids = np.asarray([item.type_ids for item in encoded], dtype=np.int64)
        hidden = self._session.run(
            None,
            {
                "input_ids": input_ids,
                "attention_mask": attention_mask,
                "token_type_ids": token_type_ids,
            },
        )[0]
        mask = attention_mask.astype(np.float32)[:, :, None]
        summed = (hidden * mask).sum(axis=1)
        pooled = summed / np.maximum(mask.sum(axis=1), 1e-9)
        norm = np.maximum(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-12)
        return (pooled / norm).astype(np.float32)

    def _id_chunks(self, text: str) -> list[list[int]]:
        tokenizer = self._tokenizer
        tokenizer.no_truncation()
        ids = list(tokenizer.encode(text).ids)
        tokenizer.enable_truncation(max_length=MAX_LENGTH)
        if len(ids) <= MAX_LENGTH:
            return [ids]
        if len(ids) < 2:
            return [ids[:MAX_LENGTH]]
        cls_id = ids[0]
        sep_id = ids[-1]
        content = ids[1:-1]
        width = MAX_LENGTH - 2
        chunks = []
        for start in range(0, len(content), width):
            piece = content[start : start + width]
            chunks.append([cls_id, *piece, sep_id])
        return chunks or [[cls_id, sep_id]]

    def _embed_long(self, text: str):
        chunks = self._id_chunks(text)
        vectors = self._embed_id_rows(chunks)
        mean = vectors.mean(axis=0)
        norm = float(self._np.linalg.norm(mean))
        if norm < 1e-12:
            norm = 1.0
        return (mean / norm).astype(self._np.float32).reshape(1, -1)

    def _embed_id_rows(self, rows: list[list[int]]):
        np = self._np
        width = max(len(row) for row in rows)
        input_ids = np.zeros((len(rows), width), dtype=np.int64)
        attention_mask = np.zeros((len(rows), width), dtype=np.int64)
        for index, row in enumerate(rows):
            input_ids[index, : len(row)] = row
            attention_mask[index, : len(row)] = 1
        token_type_ids = np.zeros_like(input_ids)
        hidden = self._session.run(
            None,
            {
                "input_ids": input_ids,
                "attention_mask": attention_mask,
                "token_type_ids": token_type_ids,
            },
        )[0]
        mask = attention_mask.astype(np.float32)[:, :, None]
        summed = (hidden * mask).sum(axis=1)
        pooled = summed / np.maximum(mask.sum(axis=1), 1e-9)
        norm = np.maximum(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-12)
        return (pooled / norm).astype(np.float32)


def main(argv: list[str] | None = None) -> int:
    """Time a 32-string batch. Prints durations and RSS only."""
    import time

    _ = argv
    phrase = " ".join(["eigenvalue worksheet row reduction practice problem"] * 4)
    texts = [phrase for _ in range(BATCH_SIZE)]
    embedder = Embedder()
    samples = []
    for _ in range(30):
        started = time.perf_counter()
        vectors = embedder.embed(texts)
        samples.append((time.perf_counter() - started) * 1000)
    samples.sort()
    median = samples[len(samples) // 2]
    p95 = samples[min(len(samples) - 1, int(round(0.95 * (len(samples) - 1))))]
    rss_kb = _rss_kb()
    print(
        json.dumps(
            {
                "event": "embed_bench",
                "batch": BATCH_SIZE,
                "dim": int(vectors.shape[1]),
                "runs": len(samples),
                "median_ms": round(median, 2),
                "p95_ms": round(p95, 2),
                "rss_mb": None if rss_kb is None else round(rss_kb / 1024, 1),
            },
            separators=(",", ":"),
        )
    )
    return 0


def _rss_kb() -> float | None:
    try:
        import resource
        import sys

        value = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    except Exception:
        return None
    if sys.platform == "darwin":
        return value / 1024
    return float(value)


if __name__ == "__main__":
    raise SystemExit(main())
