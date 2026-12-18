"""Resource-soak planning. The full OCR loop is the manual command, not this file."""

from __future__ import annotations

import unittest

from eval.bench_resources import (
    ACCURACY_TARGETS_MET,
    AVG_CPU_PERCENT,
    EMBED_SCORE_P95_MS,
    RSS_GROWTH_LIMIT,
    RSS_LIMIT_MB,
    WHOLE_CHECK_P95_MS,
    average_cpu_percent,
    baseline_decision,
    build_screens,
    check_count,
    percentile,
    resolve_plan,
    resource_targets,
    rss_growth,
    run_soak,
    screen_slot,
)
from screen_cache import screen_fingerprints


class SoakPlanTests(unittest.TestCase):
    def test_default_plan_is_thirty_minutes_at_a_fast_interval(self):
        self.assertEqual(check_count(30, 15), 120)
        count, session = resolve_plan(30, 15, None)
        self.assertEqual(count, 120)
        self.assertEqual(session, 1800)
        count, session = resolve_plan(30, 15, 8)
        self.assertEqual((count, session), (8, 120))

    def test_live_interval_still_counts_a_thirty_minute_session(self):
        self.assertEqual(check_count(30, 105), 17)

    def test_screen_slot_repeats_three_times(self):
        self.assertEqual([screen_slot(index) for index in range(8)], [0, 0, 0, 0, 1, 1, 1, 1])

    def test_percentile_matches_the_embedder_index(self):
        self.assertEqual(percentile([10, 20, 30, 40]), 40)
        self.assertEqual(percentile([10, 20, 30, 40], 0.5), 30)

    def test_targets_and_the_baseline_stay_shut(self):
        self.assertFalse(ACCURACY_TARGETS_MET)
        row = {
            "embed_score_p95_ms": EMBED_SCORE_P95_MS,
            "whole_check_p95_ms": WHOLE_CHECK_P95_MS,
            "rss_mb": RSS_LIMIT_MB,
            "avg_cpu_percent": AVG_CPU_PERCENT,
            "rss_growth": RSS_GROWTH_LIMIT,
        }
        self.assertTrue(all(resource_targets(row).values()))
        self.assertFalse(baseline_decision(True)["baseline_updated"])
        self.assertEqual(baseline_decision(True)["reason"], "accuracy_targets_open")
        row["rss_growth"] = RSS_GROWTH_LIMIT + 0.01
        self.assertFalse(resource_targets(row)["rss_growth"])
        self.assertFalse(baseline_decision(False)["baseline_updated"])

    def test_cpu_and_growth_math(self):
        self.assertAlmostEqual(average_cpu_percent(90, 1800), 5.0)
        self.assertAlmostEqual(rss_growth(200, 210), 0.05)
        self.assertEqual(rss_growth(200, 190), 0.0)

    def test_synthetic_screens_differ_and_are_not_saved(self):
        screens = build_screens()
        prints = []
        for image in screens:
            sampled = screen_fingerprints([image])
            self.assertIsNotNone(sampled)
            prints.append(sampled[0])
            image.close()
        self.assertEqual(len(set(prints)), 4)

    def test_stubbed_soak_records_numbers_without_a_baseline_write(self):
        def perform(slot: int) -> dict:
            if slot == 0:
                return {"stage": "cache", "label": "ambiguous", "whole_ms": 4.0, "embed_ms": None}
            return {"stage": "embedding", "label": "on_task", "whole_ms": 180.0, "embed_ms": 22.0}

        rss_values = iter([150, 150, 151, 151, 152, 152, 153, 154, 155])

        def rss():
            return next(rss_values)

        cpu_values = iter([2.0, 2.4])

        def cpu():
            return next(cpu_values)

        plan = {
            "minutes": 30,
            "interval_seconds": 15,
            "pause_ms": 0,
            "checks": 8,
            "screens": 4,
            "session_seconds": 1800,
        }
        summary = run_soak(plan, perform, rss=rss, cpu=cpu, sleep=lambda _seconds: None)
        self.assertEqual(summary["checks"], 8)
        self.assertEqual(summary["cache_checks"], 4)
        self.assertEqual(summary["full_checks"], 4)
        self.assertEqual(summary["labels"]["ambiguous"], 4)
        self.assertLessEqual(summary["embed_score_p95_ms"], EMBED_SCORE_P95_MS)
        self.assertLessEqual(summary["whole_check_p95_ms"], WHOLE_CHECK_P95_MS)
        self.assertTrue(summary["targets_pass"])
        self.assertFalse(summary["baseline_updated"])
        self.assertNotIn("text", summary)
        self.assertNotIn("screens", summary)

    def test_memory_growth_fails_its_target_and_still_skips_the_baseline(self):
        def perform(_slot: int) -> dict:
            return {"stage": "head", "label": "off_task", "whole_ms": 50.0, "embed_ms": 12.0}

        rss_values = iter([100, 140])

        summary = run_soak(
            {
                "minutes": 1,
                "interval_seconds": 15,
                "pause_ms": 0,
                "checks": 1,
                "screens": 4,
                "session_seconds": 60,
            },
            perform,
            rss=lambda: next(rss_values),
            cpu=lambda: 0.0,
            sleep=lambda _seconds: None,
        )
        self.assertFalse(summary["targets"]["rss_growth"])
        self.assertFalse(summary["targets_pass"])
        self.assertFalse(summary["baseline_updated"])
        self.assertEqual(summary["labels"]["off_task"], 1)


if __name__ == "__main__":
    unittest.main()
