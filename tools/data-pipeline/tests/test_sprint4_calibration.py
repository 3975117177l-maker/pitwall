import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "calibration"))

from sprint4_calibration import (  # noqa: E402
    compute_split_calibration_metrics,
    evaluate_repo_scenarios,
)


class Sprint4CalibrationTests(unittest.TestCase):
    def test_split_calibration_computes_holdout_residuals(self) -> None:
        m = compute_split_calibration_metrics(
            scenario_id="syn-test",
            provenance="synthetic-only",
            train_observed_ms=[80000, 80400, 80800],
            train_predicted_ms=[79500, 79900, 80300],
            holdout_observed_ms=[80200, 80600],
            holdout_predicted_ms=[79700, 80100],
            expected_pit_loss_ms=11200,
            simulated_pit_loss_ms=11350,
        )
        self.assertEqual(m.fitted_base_lap_ms, 500.0)
        self.assertEqual(m.train_mae_ms, 0.0)
        self.assertEqual(m.holdout_mae_ms, 0.0)
        self.assertEqual(m.pit_loss_error_ms, 150.0)

    def test_evaluate_repo_scenarios_returns_clean_split_metrics(self) -> None:
        repo_root = pathlib.Path(__file__).resolve().parents[3]
        results = evaluate_repo_scenarios(repo_root)
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0].scenario_id, "hist-2022-monaco-01")
        self.assertEqual(results[0].provenance, "public-facts-estimated")
        self.assertEqual(results[1].scenario_id, "hist-2022-hungary-01")
        self.assertEqual(results[1].provenance, "public-facts-estimated")
        for r in results:
            self.assertEqual(r.train_count, 10)
            self.assertEqual(r.holdout_count, 10)
            self.assertLess(r.holdout_mae_ms, 2200.0)
            self.assertLess(r.pit_loss_error_ms, 600.0)


if __name__ == "__main__":
    unittest.main()
