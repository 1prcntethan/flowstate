import time
import unittest

import server
from ocr_blocks import (
    CHROME_WEIGHT,
    MIXED_TAB_WEIGHT,
    alpha_count,
    blocks_from_text,
    chrome_kind,
    group_blocks,
    join_blocks,
    limit_blocks,
    line_kind,
    ocr_images,
)

SECRET = "UNIQUE_OCR_BLOCK_SENTINEL"


def _data(words):
    data = {"text": [], "conf": [], "block_num": [], "par_num": []}
    for word in words:
        data["text"].append(word["text"])
        data["conf"].append(word.get("conf", 90))
        data["block_num"].append(word.get("block", 1))
        data["par_num"].append(word.get("par", 1))
    return data


class BlockGroupingTests(unittest.TestCase):
    def test_groups_words_drops_low_confidence_and_keeps_monitors_apart(self):
        left = _data(
            [
                {"text": "Linear", "block": 1, "par": 1},
                {"text": "algebra", "block": 1, "par": 1},
                {"text": "worksheet", "block": 1, "par": 1},
                {"text": "x", "conf": 10, "block": 2, "par": 1},
                {"text": "noise", "conf": 12, "block": 2, "par": 1},
            ]
        )
        right = _data(
            [
                {"text": "Netflix", "block": 1, "par": 1},
                {"text": "home", "block": 1, "par": 1},
                {"text": "continue", "block": 1, "par": 1},
                {"text": "watching", "block": 1, "par": 1},
            ]
        )
        blocks = group_blocks(left, 1) + group_blocks(right, 2)
        self.assertEqual([block["monitor"] for block in blocks], [1, 2])
        self.assertNotIn("noise", blocks[0]["text"])
        self.assertIn("algebra", blocks[0]["text"])

    def test_merges_short_blocks_and_splits_long_ones(self):
        short_words = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"]
        merged = group_blocks(
            _data(
                [{"text": token, "block": 1, "par": 1} for token in short_words[:4]]
                + [{"text": token, "block": 2, "par": 1} for token in short_words[4:]]
            ),
            1,
        )
        self.assertEqual(len(merged), 1)
        self.assertGreaterEqual(alpha_count(merged[0]["text"]), 8)
        words = [{"text": f"word{i}", "block": 1, "par": 1} for i in range(70)]
        split = group_blocks(_data(words), 1)
        self.assertGreater(len(split), 1)
        self.assertTrue(all(len(block["text"].split()) <= 64 for block in split))

    def test_limit_keeps_dense_blocks_and_does_not_cut_one_in_half(self):
        blocks = [{"monitor": 1, "text": "alpha " * 20}, {"monitor": 2, "text": "beta " * 4000}]
        kept = limit_blocks(blocks)
        self.assertEqual(len(kept), 1)
        self.assertIn("alpha", kept[0]["text"])
        self.assertLessEqual(len(kept[0]["text"]), 6000)

    def test_bookmark_strip_is_downweighted_and_sentences_stay_content(self):
        self.assertEqual(chrome_kind("cs learning resources    linkedin    codeforces    HRT"), "strip")
        self.assertEqual(
            chrome_kind("discord leetcode mail calendar docs linkedin notes TTP"),
            "strip",
        )
        self.assertIsNone(chrome_kind("The current task is to finish the linked list lab."))
        text = (
            "[monitor 1]\n"
            "cs learning resources linkedin codeforces HRT TTP\n"
            "\n"
            "index\n"
            "notes\n"
            "lab\n"
            "readme\n"
            "\n"
            "The notes explain the linked list lab. The current task is to finish the pointer exercise.\n"
        )
        blocks = blocks_from_text(text)
        weighted = [block for block in blocks if block["weight"] == CHROME_WEIGHT]
        content = [block for block in blocks if block["weight"] == 1.0]
        self.assertTrue(weighted)
        self.assertTrue(any("linkedin" in block["text"] for block in weighted))
        self.assertTrue(any("readme" in block["text"] for block in weighted))
        self.assertTrue(any("linked list" in block["text"] for block in content))
        self.assertTrue(all("linkedin" not in block["text"] for block in content))
        self.assertTrue(all("readme" not in block["text"] for block in content))

    def test_mixed_tab_line_is_downweighted_and_a_title_stays_content(self):
        tab = "Chemistry balance the reactions in the set Netflix Shop TikTok Reddit"
        title = "We Drove the Coast Overnight and Only Stopped for Pie"
        notes = "Organic Chemistry Lab Report"
        self.assertEqual(line_kind(tab), "strip")
        self.assertIsNone(chrome_kind(tab))
        self.assertEqual(line_kind(title), "content")
        self.assertEqual(line_kind(notes), "title")
        blocks = blocks_from_text(f"[monitor 1]\n{tab}\n\n{title}\n")
        by_text = {block["text"]: block["weight"] for block in blocks}
        self.assertEqual(by_text[tab], MIXED_TAB_WEIGHT)
        self.assertEqual(by_text[title], 1.0)
        notes_blocks = blocks_from_text(f"[monitor 1]\n{notes}\n")
        self.assertEqual(notes_blocks[0]["weight"], 1.0)
        glued = blocks_from_text(f"[monitor 1]\n{tab}\ndocs.local/reading\n\n{title}\n")
        self.assertTrue(any(block["weight"] == MIXED_TAB_WEIGHT and "Netflix" in block["text"] for block in glued))
        self.assertTrue(any(block["weight"] == 1.0 and "Overnight" in block["text"] for block in glued))
        live = group_blocks(_data([{"text": word} for word in tab.split()]), 1)
        self.assertEqual(live[0]["weight"], MIXED_TAB_WEIGHT)
        sentence = blocks_from_text(
            "[monitor 1]\n"
            + tab
            + "\nThe notes explain the linked list lab. The current task is to finish the pointer exercise.\n"
        )
        self.assertTrue(all(block["weight"] == 1.0 for block in sentence))

    def test_text_blocks_follow_monitor_headers(self):
        text = "[monitor 1]\nLinear algebra notes about eigenvalues.\n\n[monitor 2]\nA streaming home row with continue watching."
        blocks = blocks_from_text(text)
        self.assertEqual({block["monitor"] for block in blocks}, {1, 2})
        joined = join_blocks(blocks)
        self.assertIn("[monitor 1]", joined)
        self.assertIn("[monitor 2]", joined)

    def test_ocr_images_times_out_without_logging_text(self):
        def slow(_image):
            time.sleep(0.2)
            return _data([{"text": SECRET}])

        with self.assertRaises(TimeoutError):
            ocr_images([object()], image_to_data=slow, timeout=0.05)


class OcrRouteTests(unittest.TestCase):
    def test_timeout_is_ambiguous_and_the_log_has_counts_only(self):
        class Img:
            def __init__(self):
                self.closed = False

            def close(self):
                self.closed = True

        images = [Img(), Img()]

        def ocr(_images):
            time.sleep(0.2)
            return {"text": SECRET, "block_count": 3, "word_count": 40}

        app = server.create_app(token="secret", capture=lambda: images, ocr=ocr, ocr_timeout=0.05)
        import io
        from contextlib import redirect_stderr, redirect_stdout

        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(io.StringIO()):
            response = app.test_client().post("/classify", headers={"Authorization": "Bearer secret"})
        self.assertEqual(response.get_json()["label"], "ambiguous")
        self.assertTrue(all(image.closed for image in images))
        self.assertIn("ocr_timeout", out.getvalue())
        self.assertNotIn(SECRET, out.getvalue())

        def counted(_images):
            return {"text": SECRET + " youtube", "block_count": 2, "word_count": 40}

        counted_app = server.create_app(
            token="secret",
            capture=lambda: [Img()],
            ocr=counted,
            classify=lambda text, subjects, todos, allowed=None: {
                "label": "off_task",
                "confidence": 0.95,
                "reason": "off-task domain",
                "source": "fallback",
                "fallbackStage": "domain",
            },
        )
        logged = io.StringIO()
        with redirect_stdout(logged), redirect_stderr(io.StringIO()):
            ok = counted_app.test_client().post("/classify", headers={"Authorization": "Bearer secret"})
        self.assertEqual(ok.get_json()["label"], "off_task")
        self.assertIn('"blocks":2', logged.getvalue())
        self.assertIn('"words":40', logged.getvalue())
        self.assertNotIn(SECRET, logged.getvalue())


if __name__ == "__main__":
    unittest.main()
