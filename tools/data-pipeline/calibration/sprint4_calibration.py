"""Sprint 4 offline calibration & split validation tool (synthetic & public-estimate only).

Respects V0.4 DATA_SPEC isolation:
- Keeps `tools/data-pipeline` completely outside TypeScript workspaces.
- Evaluates real `@pitwall/simulation` rollouts via `scripts/export-calibration-rollout.mjs`
  against train/holdout splits (`synthetic-only` vs `public-facts-estimated`).
- Never embeds restricted/paid telemetry feeds or F1TV cached files.
"""

from dataclasses import dataclass
import json
import math
from pathlib import Path
import subprocess
from typing import Dict, List, Sequence


@dataclass(frozen=True)
class SplitCalibrationMetrics:
    scenario_id: str
    provenance: str
    train_count: int
    holdout_count: int
    train_mae_ms: float
    holdout_mae_ms: float
    holdout_rmse_ms: float
    fitted_base_lap_ms: float
    pit_loss_error_ms: float


def fit_base_lap_offset(
    observed_lap_ms: Sequence[float],
    predicted_no_offset_ms: Sequence[float],
) -> float:
    if len(observed_lap_ms) == 0 or len(observed_lap_ms) != len(predicted_no_offset_ms):
        raise ValueError("Calibration inputs must be non-empty equal-length sequences")
    residuals = [obs - pred for obs, pred in zip(observed_lap_ms, predicted_no_offset_ms)]
    return round(sum(residuals) / len(residuals), 2)


def compute_split_calibration_metrics(
    *,
    scenario_id: str,
    provenance: str,
    train_observed_ms: Sequence[float],
    train_predicted_ms: Sequence[float],
    holdout_observed_ms: Sequence[float],
    holdout_predicted_ms: Sequence[float],
    expected_pit_loss_ms: float,
    simulated_pit_loss_ms: float,
) -> SplitCalibrationMetrics:
    if provenance not in ("synthetic-only", "public-facts-estimated"):
        raise ValueError(f"Unsupported provenance tag: {provenance}")
    if (
        len(train_observed_ms) == 0
        or len(holdout_observed_ms) == 0
        or len(train_observed_ms) != len(train_predicted_ms)
        or len(holdout_observed_ms) != len(holdout_predicted_ms)
    ):
        raise ValueError("Train and holdout splits must be non-empty and aligned")

    offset = fit_base_lap_offset(train_observed_ms, train_predicted_ms)
    train_errs = [abs(obs - (pred + offset)) for obs, pred in zip(train_observed_ms, train_predicted_ms)]
    hold_errs = [obs - (pred + offset) for obs, pred in zip(holdout_observed_ms, holdout_predicted_ms)]

    train_mae = sum(train_errs) / len(train_errs)
    hold_mae = sum(abs(e) for e in hold_errs) / len(hold_errs)
    hold_rmse = math.sqrt(sum(e * e for e in hold_errs) / len(hold_errs))

    return SplitCalibrationMetrics(
        scenario_id=scenario_id,
        provenance=provenance,
        train_count=len(train_observed_ms),
        holdout_count=len(holdout_observed_ms),
        train_mae_ms=round(train_mae, 2),
        holdout_mae_ms=round(hold_mae, 2),
        holdout_rmse_ms=round(hold_rmse, 2),
        fitted_base_lap_ms=offset,
        pit_loss_error_ms=round(abs(simulated_pit_loss_ms - expected_pit_loss_ms), 2),
    )


def load_simulation_rollout(repo_root: Path) -> Dict[str, dict]:
    script_path = repo_root / "scripts" / "export-calibration-rollout.mjs"
    proc = subprocess.run(
        ["node", str(script_path)],
        cwd=str(repo_root),
        capture_output=True,
        text=True,
        check=True,
    )
    payload = json.loads(proc.stdout)
    return payload["scenarios"]


def evaluate_repo_scenarios(repo_root: Path) -> List[SplitCalibrationMetrics]:
    """Runs deterministic train/holdout split evaluation on real `@pitwall/simulation` rollouts."""
    rollout = load_simulation_rollout(repo_root)
    results: List[SplitCalibrationMetrics] = []

    for scenario_id in ("hist-2022-monaco-01", "hist-2022-hungary-01"):
        scen_path = repo_root / "content" / "scenarios" / scenario_id / "scenario.json"
        scen = json.loads(scen_path.read_text(encoding="utf-8"))
        obs_laps = [c["lastLapMs"] for c in scen["initialCars"]]
        sim_data = rollout[scenario_id]
        sim_laps = sim_data["simulatedLapsMs"]

        # Alternating grid index split (even -> train, odd -> holdout) across 20 cars
        metrics = compute_split_calibration_metrics(
            scenario_id=scenario_id,
            provenance=sim_data["provenance"],
            train_observed_ms=obs_laps[0::2],
            train_predicted_ms=sim_laps[0::2],
            holdout_observed_ms=obs_laps[1::2],
            holdout_predicted_ms=sim_laps[1::2],
            expected_pit_loss_ms=float(sim_data["theoreticalPitLossMs"]),
            simulated_pit_loss_ms=float(sim_data["simulatedPitLossMs"]),
        )
        results.append(metrics)

    return results


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[3]
    summary: Dict[str, dict] = {}
    for row in evaluate_repo_scenarios(root):
        summary[row.scenario_id] = row.__dict__
    print(json.dumps(summary, ensure_ascii=False, indent=2))
