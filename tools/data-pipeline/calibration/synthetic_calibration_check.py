"""Synthetic-only lap-time residual helper for offline calibration scaffolding.

Explicitly tagged `synthetic-only` per Pitwall V0.4 DATA_SPEC: never mixes
synthetic targets with real licensed historical timing data.
"""

from dataclasses import dataclass
import math
from typing import Iterable


@dataclass(frozen=True)
class CalibrationResidualReport:
    provenance: str
    sample_count: int
    mae_ms: float
    rmse_ms: float


def compute_lap_residuals(
    observed_ms: Iterable[float],
    predicted_ms: Iterable[float],
    provenance: str = "synthetic-only",
) -> CalibrationResidualReport:
    if provenance != "synthetic-only":
        raise ValueError("Sprint 2 calibration scaffold accepts synthetic-only data")

    obs = list(observed_ms)
    pred = list(predicted_ms)
    if len(obs) == 0 or len(obs) != len(pred):
        raise ValueError("observed_ms and predicted_ms must be non-empty and equal length")

    abs_errors = [abs(o - p) for o, p in zip(obs, pred)]
    sq_errors = [(o - p) ** 2 for o, p in zip(obs, pred)]
    mae = sum(abs_errors) / len(obs)
    rmse = math.sqrt(sum(sq_errors) / len(obs))
    return CalibrationResidualReport(
        provenance=provenance,
        sample_count=len(obs),
        mae_ms=round(mae, 2),
        rmse_ms=round(rmse, 2),
    )
