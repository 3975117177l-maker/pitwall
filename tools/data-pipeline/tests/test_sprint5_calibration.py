import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "calibration"))

from sprint5_calibration import (  # noqa: E402
    evaluate_all_sprint5_scenarios,
    run_batch_validation,
)


class Sprint5CalibrationTests(unittest.TestCase):
    def test_four_scenario_holdout_calibration_passes_bounds(self) -> None:
        repo_root = pathlib.Path(__file__).resolve().parents[3]
        metrics = evaluate_all_sprint5_scenarios(repo_root)
        self.assertEqual(len(metrics), 4)
        ids = [m.scenario_id for m in metrics]
        self.assertEqual(
            ids,
            [
                "syn-riviera-gp-01",
                "syn-danube-gp-01",
                "hist-2022-monaco-01",
                "hist-2022-hungary-01",
            ],
        )
        for m in metrics:
            self.assertEqual(m.train_count, 10)
            self.assertEqual(m.holdout_count, 10)
            self.assertLess(m.holdout_mae_ms, 2200.0)
            self.assertLess(m.pit_loss_error_ms, 800.0)

    def test_multi_seed_batch_empirical_plausibility(self) -> None:
        repo_root = pathlib.Path(__file__).resolve().parents[3]
        batch = run_batch_validation(repo_root)

        pit = batch["pitExecution"]
        self.assertGreater(pit["nominalPct"], 84.0)
        self.assertLess(pit["nominalPct"], 94.0)
        self.assertGreater(pit["slowStopPct"], 5.0)
        self.assertGreater(pit["severeIssuePct"], 0.1)

        monaco_inc = batch["incidentsByCircuit"]["hist-2022-monaco-01"]
        hungary_inc = batch["incidentsByCircuit"]["hist-2022-hungary-01"]
        self.assertGreaterEqual(
            monaco_inc["yellowPer100Laps"] + monaco_inc["retirementsPer100Laps"],
            hungary_inc["yellowPer100Laps"] + hungary_inc["retirementsPer100Laps"],
        )

        cold_hun = batch["coldHardComparison"]["hist-2022-hungary-01"]
        self.assertGreater(cold_hun["outLapDeltaMs"], 1100)
        self.assertGreater(cold_hun["fourLapDeltaMs"], 1500)
        self.assertGreater(cold_hun["distanceGainRefOverHardM"], 200)

        rf = batch["monacoRedFlagVerification"]
        self.assertEqual(rf["seedsTested"], 12)
        self.assertGreaterEqual(rf["seedsWithRedFlag"], 1)
        self.assertLessEqual(rf["maxRedFlagsInAnySeed"], 1)
        self.assertEqual(rf["prematureRedFlags"], 0)

        anti_hindsight = batch["rivalCounterStrategyHungary"]
        self.assertGreaterEqual(anti_hindsight["dynamicShiftSeeds"], 2)


if __name__ == "__main__":
    unittest.main()
