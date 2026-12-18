"""Repo guard rejects tracked weights and private eval text."""

import unittest

from eval.repo_guard import BIN_LIMIT_BYTES, violations


class RepoGuardTests(unittest.TestCase):
    def test_a_clean_tree_passes(self):
        self.assertEqual(
            violations(
                ["README.md", "python/eval/baseline.json", "src/main/ipc.ts", "assets/icon.bin"],
                {"assets/icon.bin": 100},
            ),
            [],
        )

    def test_weights_and_private_text_fail(self):
        paths = [
            "resources/models/all-MiniLM-L6-v2/model_quantized.onnx",
            "resources/ollama/ollama",
            "python/eval/out/cascade_head.json",
            "python/eval/private/session.jsonl",
            "notes/capture.private.jsonl",
            "vendor/model.gguf",
            "vendor/model.safetensors",
        ]
        found = violations(paths)
        self.assertEqual(found, paths)

    def test_a_bin_over_five_megabytes_fails_and_a_smaller_one_does_not(self):
        small = "build/tiny.bin"
        large = "build/weights.bin"
        sizes = {small: BIN_LIMIT_BYTES, large: BIN_LIMIT_BYTES + 1}
        self.assertEqual(violations([small, large], sizes), [large])

    def test_a_similar_path_is_not_the_private_directory(self):
        self.assertEqual(violations(["python/eval/private_notes.txt"]), [])


if __name__ == "__main__":
    unittest.main()
