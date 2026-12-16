import unittest

from eval.calibrate import (
    CHOSEN_COMMIT_CORRECT,
    CHOSEN_COMMITS,
    TUNE_N,
    pareto_resolution_accuracy,
    rows_for_sweep,
    select_thresholds,
)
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


def _chosen(**metrics):
    return _candidate(
        0.2,
        embedding_resolution=CHOSEN_COMMITS / TUNE_N,
        embedding_accuracy=CHOSEN_COMMIT_CORRECT / CHOSEN_COMMITS,
        **metrics,
    )


class CalibrationRuleTests(unittest.TestCase):
    def test_sweep_rows_are_the_tune_split(self):
        rows = load_dataset()
        tune, test = held_out_split(rows)
        chosen = rows_for_sweep(rows)
        self.assertEqual([row["id"] for row in chosen], [row["id"] for row in tune])
        self.assertTrue({row["id"] for row in chosen}.isdisjoint({row["id"] for row in test}))

    def test_hard_constraints_reject_the_chosen_point_when_it_is_illegal(self):
        legal = _chosen()
        too_many_offs = _chosen(false_off_task_rate=0.03)
        too_many_offs["thresholds"] = {"on_threshold": 0.3}
        flipped = _chosen(injection_flips=1)
        flipped["thresholds"] = {"on_threshold": 0.4}
        loose_precision = _chosen(off_task_precision=0.90)
        loose_precision["thresholds"] = {"on_threshold": 0.5}
        self.assertEqual(select_thresholds([too_many_offs, flipped, loose_precision, legal]), legal)
        self.assertIsNone(select_thresholds([too_many_offs, flipped, loose_precision]))

    def test_the_chosen_pareto_point_beats_a_higher_resolution_legal_point(self):
        wider = _candidate(0.1, embedding_resolution=0.56, embedding_accuracy=0.96)
        chosen = _chosen()
        later = _chosen()
        later["thresholds"] = {"on_threshold": 0.4}
        self.assertEqual(select_thresholds([wider, chosen, later]), chosen)

    def test_a_higher_resolution_legal_point_is_not_a_substitute(self):
        wider = _candidate(0.1, embedding_resolution=0.56, embedding_accuracy=0.96)
        self.assertIsNone(select_thresholds([wider]))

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
