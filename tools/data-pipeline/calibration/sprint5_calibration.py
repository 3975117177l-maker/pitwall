"""Sprint 5 multi-scenario holdout calibration & batch empirical check.

Covers all 4 active Sprint 4/5 events:
- Public synthetic: syn-riviera-gp-01, syn-danube-gp-01
- Gated historical prototypes (licenseStatus: pending): hist-2022-monaco-01, hist-2022-hungary-01
"""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
from typing import Dict, List

from sprint4_calibration import SplitCalibrationMetrics, compute_split_calibration_metrics


def evaluate_all_sprint5_scenarios(repo_root: Path) -> List[SplitCalibrationMetrics]:
    script_path = repo_root / "scripts" / "export-calibration-rollout.mjs"
    proc = subprocess.run(
        ["node", str(script_path)],
        cwd=str(repo_root),
        capture_output=True,
        text=True,
        check=True,
    )
    rollout = json.loads(proc.stdout)["scenarios"]
    results: List[SplitCalibrationMetrics] = []

    for scenario_id in (
        "syn-riviera-gp-01",
        "syn-danube-gp-01",
        "hist-2022-monaco-01",
        "hist-2022-hungary-01",
    ):
        scen_path = repo_root / "content" / "scenarios" / scenario_id / "scenario.json"
        scen = json.loads(scen_path.read_text(encoding="utf-8"))
        obs_laps = [c["lastLapMs"] for c in scen["initialCars"]]
        sim_data = rollout[scenario_id]
        sim_laps = sim_data["simulatedLapsMs"]
        results.append(
            compute_split_calibration_metrics(
                scenario_id=scenario_id,
                provenance=sim_data["provenance"],
                train_observed_ms=obs_laps[0::2],
                train_predicted_ms=sim_laps[0::2],
                holdout_observed_ms=obs_laps[1::2],
                holdout_predicted_ms=sim_laps[1::2],
                expected_pit_loss_ms=float(sim_data["theoreticalPitLossMs"]),
                simulated_pit_loss_ms=float(sim_data["simulatedPitLossMs"]),
            )
        )
    return results


def run_batch_validation(repo_root: Path) -> Dict[str, dict]:
    script_path = repo_root / "scripts" / "export-sprint5-batch-eval.mjs"
    proc = subprocess.run(
        ["node", str(script_path)],
        cwd=str(repo_root),
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout)


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[3]
    output = {
        "holdoutCalibration": [m.__dict__ for m in evaluate_all_sprint5_scenarios(root)],
        "batchEvaluation": run_batch_validation(root),
    }
    print(json.dumps(output, ensure_ascii=False, indent=2))
