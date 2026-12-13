import type {
  CarState,
  CircuitSchema,
  DriverProfile,
  PaceMode,
  SeasonSchema,
  TyreCliffRisk,
  TyreCompound,
  TyreCompoundSpec,
  TyreDegCurvePoint,
} from '@pitwall/contracts';

const PACE_WEAR_MULTIPLIER: Record<PaceMode, number> = {
  save: 0.82,
  normal: 1.0,
  push: 1.25,
};

export function computeTyreCliffRisk(wear: number, spec: TyreCompoundSpec): TyreCliffRisk {
  if (wear >= spec.cliffWearThreshold + 0.08) return 'cliff';
  if (wear >= spec.cliffWearThreshold) return 'high';
  if (wear >= spec.cliffWearThreshold * 0.72) return 'medium';
  return 'low';
}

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

/**
 * Quadratic + nonlinear cliff degradation model per GDD:
 * D(x) = a*x + b*x^2 + c*max(0, x - L)^2
 */
export function computeTyreWearPenaltyMs(wear: number, spec: TyreCompoundSpec): number {
  const x = Math.max(0, wear);
  const a = spec.degPerLapMs * 11;
  const b = spec.degPerLapMs * 9;
  const cliffExcess = Math.max(0, x - spec.cliffWearThreshold);
  const cliffScale = Math.max(0.05, 1 - spec.cliffWearThreshold);
  const cliffDeg =
    cliffExcess > 0 ? spec.cliffPenaltyMs * Math.pow(cliffExcess / cliffScale, 2) : 0;
  return a * x + b * x * x + cliffDeg;
}

export function computeWetnessMismatchMs(sectorWetness: number, spec: TyreCompoundSpec): number {
  if (sectorWetness < spec.optimalWetnessMin) {
    const gap = spec.optimalWetnessMin - sectorWetness;
    return spec.mismatchPenaltyMs * Math.min(1.25, gap / 0.30);
  }
  if (sectorWetness > spec.optimalWetnessMax) {
    const gap = sectorWetness - spec.optimalWetnessMax;
    return spec.mismatchPenaltyMs * Math.min(1.5, gap / 0.26);
  }
  return 0;
}

export function computeTyreDeltaMs(
  car: CarState,
  season: SeasonSchema,
  sectorWetness: number,
): number {
  const spec = season.compounds[car.tyre.compound];
  const degMs = computeTyreWearPenaltyMs(car.tyre.wear, spec);
  const warmupDelta = spec.warmupPenaltyMs * Math.max(0, 1 - car.tyre.temperatureNorm);
  const mismatchDelta = computeWetnessMismatchMs(sectorWetness, spec);
  return spec.baseLapDeltaMs + degMs + warmupDelta + mismatchDelta;
}

export function evaluateCompoundLapTimeMs(args: {
  circuit: CircuitSchema;
  season: SeasonSchema;
  compound: TyreCompound;
  wear: number;
  temperatureNorm: number;
  avgWetness: number;
  gripLevel: number;
}): number {
  const spec = args.season.compounds[args.compound];
  const degMs = computeTyreWearPenaltyMs(args.wear, spec);
  const warmupDelta = spec.warmupPenaltyMs * Math.max(0, 1 - args.temperatureNorm);
  const mismatchDelta = computeWetnessMismatchMs(args.avgWetness, spec);
  const trackWetSlowdownMs = args.avgWetness * 4200;
  const gripDeltaMs = (1 - args.gripLevel) * 1400;
  return Math.round(
    args.circuit.baseLapTimeMs +
      spec.baseLapDeltaMs +
      degMs +
      warmupDelta +
      mismatchDelta +
      trackWetSlowdownMs +
      gripDeltaMs,
  );
}

export function buildTyreDegradationCurve(args: {
  circuit: CircuitSchema;
  season: SeasonSchema;
  compound: TyreCompound;
  currentWear: number;
  currentTempNorm: number;
  avgWetness: number;
  gripLevel: number;
  lapsAhead?: number;
}): TyreDegCurvePoint[] {
  const spec = args.season.compounds[args.compound];
  const totalLaps = Math.max(1, args.lapsAhead ?? 8);
  const baseWearPerLap = spec.degPerLapMs / 4800;
  const points: TyreDegCurvePoint[] = [];

  for (let lap = 0; lap <= totalLaps; lap += 1) {
    const projectedWear = Math.min(1, args.currentWear + baseWearPerLap * lap);
    const projectedTemp = Math.min(1, args.currentTempNorm + lap * 0.65);
    const projectedLapTimeMs = evaluateCompoundLapTimeMs({
      circuit: args.circuit,
      season: args.season,
      compound: args.compound,
      wear: projectedWear,
      temperatureNorm: projectedTemp,
      avgWetness: args.avgWetness,
      gripLevel: args.gripLevel,
    });
    points.push({
      lapOffset: lap,
      projectedWearPct: Math.round(projectedWear * 100),
      projectedLapTimeMs,
      cliffRisk: computeTyreCliffRisk(projectedWear, spec),
    });
  }
  return points;
}
