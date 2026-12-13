import type { CarState, DriverProfile, PaceMode, SeasonSchema } from '@pitwall/contracts';

const PACE_WEAR_MULTIPLIER: Record<PaceMode, number> = {
  save: 0.82,
  normal: 1.0,
  push: 1.25,
};

export function computeWearIncrement(
  car: CarState,
  driver: DriverProfile,
  season: SeasonSchema,
  lapFraction: number,
  avgWetness: number,
): number {
  const spec = season.compounds[car.tyre.compound];
  const baseLapWear = spec.degPerLapMs / 4800; // ~0.023 to 0.060 wear per lap
  const driverMgmtFactor = 1.15 - driver.tyreManagement * 0.3;
  const paceFactor = PACE_WEAR_MULTIPLIER[car.paceMode];

  // Wet tyres overheat and wear faster on a drying track
  let thermalWearPenalty = 1.0;
  if (spec.code === 'W' && avgWetness < 0.35) {
    thermalWearPenalty = 1.35;
  } else if (spec.code === 'I' && avgWetness < 0.12) {
    thermalWearPenalty = 1.25;
  }

  return Math.max(0, baseLapWear * driverMgmtFactor * paceFactor * thermalWearPenalty * lapFraction);
}

export function computeTyreDeltaMs(
  car: CarState,
  season: SeasonSchema,
  sectorWetness: number,
): number {
  const spec = season.compounds[car.tyre.compound];
  const x = car.tyre.wear;

  // Explainable degradation + nonlinear cliff
  const linearDeg = spec.degPerLapMs * (x * 16);
  const cliffExcess = Math.max(0, x - spec.cliffWearThreshold);
  const cliffDeg = cliffExcess > 0 ? spec.cliffPenaltyMs * Math.pow(cliffExcess / (1 - spec.cliffWearThreshold + 0.01), 1.6) : 0;

  // Warmup penalty during early stint
  const warmupFactor = Math.max(0, 1 - car.tyre.ageLaps / Math.max(0.1, spec.warmupLaps));
  const warmupDelta = spec.warmupPenaltyMs * warmupFactor;

  // Wetness mismatch penalty
  let mismatchDelta = 0;
  if (sectorWetness < spec.optimalWetnessMin) {
    const gap = spec.optimalWetnessMin - sectorWetness;
    mismatchDelta = spec.mismatchPenaltyMs * Math.min(1.2, gap / 0.32);
  } else if (sectorWetness > spec.optimalWetnessMax) {
    const gap = sectorWetness - spec.optimalWetnessMax;
    mismatchDelta = spec.mismatchPenaltyMs * Math.min(1.5, gap / 0.28);
  }

  return spec.baseLapDeltaMs + linearDeg + cliffDeg + warmupDelta + mismatchDelta;
}
