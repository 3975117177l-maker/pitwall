import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "calibration"))

from synthetic_calibration_check import compute_lap_residuals  # noqa: E402


class SyntheticCalibrationTest(unittest.TestCase):
    def test_computes_mae_and_rmse_for_synthetic_samples(self) -> None:
        report = compute_lap_residuals(
            observed_ms=[80000.0, 81200.0, 79500.0],
            predicted_ms=[80150.0, 81000.0, 79600.0],
            provenance="synthetic-only",
        )
        self.assertEqual(report.provenance, "synthetic-only")
        self.assertEqual(report.sample_count, 3)
        self.assertAlmostEqual(report.mae_ms, 150.0, places=2)
        self.assertGreater(report.rmse_ms, 140.0)

    def test_rejects_non_synthetic_provenance_in_sprint2_scaffold(self) -> None:
        with self.assertRaises(ValueError):
            compute_lap_residuals([80000.0], [80000.0], provenance="unlicensed-real")


if __name__ == "__main__":
    unittest.main()
