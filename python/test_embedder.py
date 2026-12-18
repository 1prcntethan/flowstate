import hashlib
import os
import socket
import tempfile
import unittest
from pathlib import Path

from embedder import BATCH_SIZE, DIM, Embedder, EmbedderUnavailable, default_model_dir, probe_files

SECRET = "UNIQUE_EMBED_SENTINEL"


class EmbedderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = default_model_dir()
        model = directory / "model_quantized.onnx"
        if not model.is_file():
            raise AssertionError("missing_model")
        if os.environ.get("FLOWSTATE_REQUIRE_MODELS") == "1" and not model.is_file():
            raise AssertionError("missing_model")
        cls.embedder = Embedder()

    def test_shape_norm_and_determinism(self):
        text = "linear algebra eigenvalues"
        first = self.embedder.embed([text])
        second = self.embedder.embed([text])
        self.assertEqual(first.shape, (1, DIM))
        self.assertEqual(first.dtype.name, "float32")
        norm = float((first[0] ** 2).sum() ** 0.5)
        self.assertAlmostEqual(norm, 1.0, places=4)
        self.assertTrue((abs(first - second) < 1e-6).all())

    def test_similar_sentence_is_closer_than_an_unrelated_one(self):
        vectors = self.embedder.embed(
            [
                "linear algebra eigenvalues and eigenvectors homework",
                "eigenvalue problem set for the exam",
                "minecraft speedrun world record highlights",
            ]
        )
        near = float(vectors[0] @ vectors[1])
        far = float(vectors[0] @ vectors[2])
        self.assertGreater(near, far)
        self.assertGreater(near, 0.5)
        self.assertLess(far, near - 0.15)

    def test_batches_match_a_single_row_and_truncate(self):
        texts = [f"algebra note number {index} about matrices" for index in range(BATCH_SIZE + 1)]
        batched = self.embedder.embed(texts)
        single = self.embedder.embed([texts[BATCH_SIZE]])
        self.assertEqual(batched.shape, (BATCH_SIZE + 1, DIM))
        self.assertTrue((abs(batched[BATCH_SIZE] - single[0]) < 1e-5).all())
        long_text = "eigenvalue " * 500
        long = self.embedder.embed([long_text])
        self.assertEqual(long.shape, (1, DIM))
        self.assertGreater(self.embedder.chunk_count(long_text), 1)
        self.assertEqual(self.embedder.chunk_count("linear algebra eigenvalues"), 1)
        long_norm = float((long[0] ** 2).sum() ** 0.5)
        self.assertAlmostEqual(long_norm, 1.0, places=4)

    def test_empty_input_and_rejected_types(self):
        empty = self.embedder.embed([])
        self.assertEqual(empty.shape, (0, DIM))
        with self.assertRaises(TypeError):
            self.embedder.embed("not a list")
        with self.assertRaises(TypeError):
            self.embedder.embed(["ok", 5])

    def test_embed_does_not_log_text_or_open_a_socket(self):
        import io
        from contextlib import redirect_stderr, redirect_stdout

        def refuse(self, *args, **kwargs):
            raise AssertionError("network")

        original = socket.socket.connect
        socket.socket.connect = refuse
        out, err = io.StringIO(), io.StringIO()
        try:
            with redirect_stdout(out), redirect_stderr(err):
                before = set(Path(".").iterdir())
                self.embedder.embed([SECRET + " linear algebra eigenvalues"])
                self.assertEqual(set(Path(".").iterdir()), before)
        finally:
            socket.socket.connect = original
        self.assertNotIn(SECRET, out.getvalue() + err.getvalue())

    def test_missing_and_corrupt_files_are_unavailable(self):
        with tempfile.TemporaryDirectory() as folder:
            missing = Embedder(Path(folder))
            with self.assertRaises(EmbedderUnavailable) as caught:
                missing.embed(["hello"])
            self.assertEqual(caught.exception.code, "missing_model")
            bad = Path(folder) / "broken"
            bad.mkdir()
            (bad / "tokenizer.json").write_text("{", encoding="utf-8")
            (bad / "model_quantized.onnx").write_bytes(b"not-an-onnx-file")
            corrupt = Embedder(bad)
            with self.assertRaises(EmbedderUnavailable) as caught:
                corrupt.embed(["hello"])
            self.assertEqual(caught.exception.code, "model_load_failed")
            self.assertNotIn(SECRET, str(caught.exception))

    def test_session_uses_two_threads_and_source_stays_local(self):
        self.embedder.embed(["thread check"])
        options = self.embedder._session.get_session_options()
        self.assertEqual(options.intra_op_num_threads, 2)
        self.assertEqual(self.embedder._tokenizer.truncation["max_length"], 256)
        short = self.embedder._tokenizer.encode("a short note")
        self.assertLess(len(short.ids), 32)
        source = Path(__file__).resolve().parent.joinpath("embedder.py").read_text(encoding="utf-8")
        self.assertNotIn("huggingface", source)
        self.assertNotIn("requests", source)
        self.assertIn('HF_HUB_OFFLINE', source)


class ProbeTests(unittest.TestCase):
    def test_missing_checksum_and_ready(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            digest = hashlib.sha256(b"ok").hexdigest()
            spec = [{"path": "model_quantized.onnx", "sha256": digest, "size": 2}]
            self.assertEqual(probe_files(root, spec), "missing")
            target = root / "model_quantized.onnx"
            target.write_bytes(b"no")
            self.assertEqual(probe_files(root, spec), "checksum")
            target.write_bytes(b"ok")
            self.assertEqual(probe_files(root, spec), "ready")


if __name__ == "__main__":
    unittest.main()
