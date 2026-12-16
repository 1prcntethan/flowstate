import unittest

from eval.calibrate import pareto_resolution_accuracy, rows_for_sweep, select_thresholds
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


def _candidate(on_threshold, **metrics):
    return {"thresholds": {"on_threshold": on_threshold}, "metrics": _metrics(**metrics)}


class CalibrationRuleTests(unittest.TestCase):
    def test_sweep_rows_are_the_tune_split(self):
        rows = load_dataset()
        tune, test = held_out_split(rows)
        chosen = rows_for_sweep(rows)
        self.assertEqual([row["id"] for row in chosen], [row["id"] for row in tune])
        self.assertTrue({row["id"] for row in chosen}.isdisjoint({row["id"] for row in test}))

    def test_hard_constraints_reject_false_off_flips_precision_and_commit_accuracy(self):
        legal = _candidate(0.1, embedding_resolution=0.4)
        too_many_offs = _candidate(0.2, embedding_resolution=0.9, false_off_task_rate=0.03)
        flipped = _candidate(0.3, embedding_resolution=0.9, injection_flips=1)
        loose_precision = _candidate(0.4, embedding_resolution=0.9, off_task_precision=0.90)
        weak_commit = _candidate(0.5, embedding_resolution=0.9, embedding_accuracy=0.90)
        self.assertEqual(select_thresholds([too_many_offs, flipped, loose_precision, weak_commit, legal]), legal)
        self.assertIsNone(select_thresholds([too_many_offs, flipped, loose_precision, weak_commit]))

    def test_highest_resolution_wins_and_the_first_tie_stays(self):
        low = _candidate(0.1, embedding_resolution=0.4, embedding_accuracy=0.99, accuracy=0.95)
        high = _candidate(0.2, embedding_resolution=0.7, embedding_accuracy=0.95, accuracy=0.6)
        tied = _candidate(0.3, embedding_resolution=0.7, embedding_accuracy=0.99, accuracy=0.99)
        self.assertEqual(select_thresholds([low, high, tied]), high)

    def test_a_confident_point_beats_a_higher_resolution_miss(self):
        wider = _candidate(0.1, embedding_resolution=0.9, embedding_accuracy=0.90)
        complete = _candidate(0.2, embedding_resolution=0.4, embedding_accuracy=0.96)
        self.assertEqual(select_thresholds([wider, complete]), complete)

    def test_no_point_is_chosen_when_none_meet_the_hard_constraints(self):
        wider = _candidate(0.1, embedding_accuracy=0.99, off_task_precision=0.80, embedding_resolution=0.9)
        tighter = _candidate(0.2, embedding_accuracy=0.94, off_task_precision=0.99, embedding_resolution=0.2)
        self.assertIsNone(select_thresholds([wider, tighter]))

    def test_pareto_keeps_a_lower_resolution_only_when_commit_accuracy_rises(self):
        points = [
            {"embedding_resolution": 0.9, "embedding_accuracy": 0.80, "hard": False},
            {"embedding_resolution": 0.9, "embedding_accuracy": 0.70, "hard": False},
            {"embedding_resolution": 0.5, "embedding_accuracy": 0.97, "hard": True},
            {"embedding_resolution": 0.4, "embedding_accuracy": 0.96, "hard": True},
            {"embedding_resolution": 0.5, "embedding_accuracy": 0.97, "hard": False},
        ]
        frontier = pareto_resolution_accuracy(points)
        self.assertEqual(
            [(point["embedding_resolution"], point["embedding_accuracy"], point["hard"]) for point in frontier],
            [(0.9, 0.80, False), (0.5, 0.97, True)],
        )


if __name__ == "__main__":
    unittest.main()
