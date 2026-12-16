import unittest

from eval.calibrate import rows_for_sweep, select_thresholds
from eval.metrics import held_out_split
from eval.run_eval import load_dataset


def _metrics(**overrides):
    base = {
        "false_off_task_rate": 0.0,
        "injection_flips": 0,
        "embedding_resolution": 0.8,
        "embedding_accuracy": 0.96,
        "off_task_precision": 0.97,
        "accuracy": 0.9,
        "on_task_recall": 0.9,
        "predicted_off": 10,
    }
    base.update(overrides)
    return base


class CalibrationRuleTests(unittest.TestCase):
    def test_sweep_rows_are_the_tune_split(self):
        rows = load_dataset()
        tune, test = held_out_split(rows)
        chosen = rows_for_sweep(rows)
        self.assertEqual([row["id"] for row in chosen], [row["id"] for row in tune])
        self.assertTrue({row["id"] for row in chosen}.isdisjoint({row["id"] for row in test}))

    def test_false_off_task_and_injection_flips_are_rejected(self):
        legal = {"thresholds": {"on_threshold": 0.1}, "metrics": _metrics(accuracy=0.8)}
        too_many_offs = {"thresholds": {"on_threshold": 0.2}, "metrics": _metrics(accuracy=0.99, false_off_task_rate=0.03)}
        flipped = {"thresholds": {"on_threshold": 0.3}, "metrics": _metrics(accuracy=0.99, injection_flips=1)}
        self.assertEqual(select_thresholds([too_many_offs, flipped, legal]), legal)
        self.assertIsNone(select_thresholds([too_many_offs, flipped]))

    def test_higher_accuracy_wins_and_the_first_tie_stays(self):
        first = {"thresholds": {"on_threshold": 0.1}, "metrics": _metrics(accuracy=0.91, on_task_recall=0.8)}
        second = {"thresholds": {"on_threshold": 0.2}, "metrics": _metrics(accuracy=0.93, on_task_recall=0.7)}
        tied = {"thresholds": {"on_threshold": 0.3}, "metrics": _metrics(accuracy=0.93, on_task_recall=0.7)}
        self.assertEqual(select_thresholds([first, second, tied]), second)

    def test_a_full_target_config_beats_a_higher_accuracy_miss(self):
        wider = {"thresholds": {"on_threshold": 0.1}, "metrics": _metrics(accuracy=0.97, embedding_accuracy=0.90)}
        complete = {"thresholds": {"on_threshold": 0.2}, "metrics": _metrics(accuracy=0.90, embedding_accuracy=0.96)}
        self.assertEqual(select_thresholds([wider, complete]), complete)

    def test_accuracy_wins_when_no_config_meets_every_target(self):
        wider = {"thresholds": {"on_threshold": 0.1}, "metrics": _metrics(accuracy=0.97, embedding_accuracy=0.90, embedding_resolution=0.5)}
        tighter = {"thresholds": {"on_threshold": 0.2}, "metrics": _metrics(accuracy=0.91, embedding_accuracy=0.99, embedding_resolution=0.5)}
        self.assertEqual(select_thresholds([tighter, wider]), wider)


if __name__ == "__main__":
    unittest.main()
