import type {
  CarState,
  CircuitSchema,
  DriverProfile,
  PaceMode,
  RacePhase,
  SeasonSchema,
  TyreCliffRisk,
  TyreCompound,
  TyreCompoundSpec,
  TyreDegCurvePoint,
  TyreThermalDisplayState,
  TyreThermalStatus,
  TyreThermalZone,
} from '@pitwall/contracts';

const PACE_WEAR_MULTIPLIER: Record<PaceMode, number> = {
  save: 0.82,
  normal: 1.0,
  push: 1.25,
};

const PACE_EQUILIBRIUM_TEMP: Record<PaceMode, number> = {
  save: 0.94,
  normal: 1.0,
  push: 1.13,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function getTyreThermalZone(temperatureNorm: number): TyreThermalZone {
  if (temperatureNorm < 0.92) return 'cold';
  if (temperatureNorm <= 1.05) return 'optimal';
  return 'hot';
}

export function computeTyreCliffRisk(wear: number, spec: TyreCompoundSpec): TyreCliffRisk {
  if (wear >= spec.cliffWearThreshold + 0.08) return 'cliff';
  if (wear >= spec.cliffWearThreshold) return 'high';
  if (wear >= spec.cliffWearThreshold * 0.72) return 'medium';
  return 'low';
}

/**
 * Shared first-order thermal + wear integrator used identically by both the
 * authoritative race engine and isolated strategy-analysis projections.
 * NOTE: Thresholds (0.92-1.05 optimal zone, +35% overheat wear, ~30% cliff ref)
 * are Pitwall game-reference mechanics rather than empirical telemetry constants.
 */
export function getColdCompoundMetrics(spec: TyreCompoundSpec, trackTempC = 28): {
  coldFactor: number;
  effectiveWarmupLaps: number;
  effectiveWarmupPenaltyMs: number;
  coldSteadyOffsetMs: number;
  coldTrackBoost: number;
} {
  const defaultThresh = spec.code === 'H' ? 27 : 0;
  const threshold = spec.coldTrackThresholdC ?? defaultThresh;
  const coldFactor = threshold > 0 ? clamp((threshold - trackTempC) / 2, 0, 1) : 0;
  const extraLaps = spec.coldWarmupExtraLaps ?? (spec.code === 'H' ? 0.5 : 0);
  const extraPenaltyMs = spec.coldWarmupExtraPenaltyMs ?? (spec.code === 'H' ? 1320 : 0);
  const steadyOffsetBase = spec.coldSteadyOffsetMs ?? (spec.code === 'H' ? 120 : 0);
  const coldTrackBoost =
    threshold > 0 && trackTempC <= threshold
      ? 1 + (threshold - Math.max(18, trackTempC)) * 0.14
      : 1.0;
  return {
    coldFactor,
    effectiveWarmupLaps: spec.warmupLaps + extraLaps * coldFactor,
    effectiveWarmupPenaltyMs: spec.warmupPenaltyMs + extraPenaltyMs * coldFactor,
    coldSteadyOffsetMs: steadyOffsetBase * coldFactor,
    coldTrackBoost,
  };
}

export function getEffectiveWarmupLaps(spec: TyreCompoundSpec, trackTempC = 28): number {
  return getColdCompoundMetrics(spec, trackTempC).effectiveWarmupLaps;
}

export function computeTyreEquilibriumTemp(args: {
  spec: TyreCompoundSpec;
  paceMode: PaceMode;
  avgWetness: number;
  trackTempC: number;
  racePhase: RacePhase;
}): number {
  const { spec, paceMode, avgWetness, trackTempC, racePhase } = args;
  let equilibriumTemp = PACE_EQUILIBRIUM_TEMP[paceMode] + (trackTempC - 26) * 0.004;
  if (racePhase === 'safety_car' || racePhase === 'vsc') {
    equilibriumTemp = 0.8 + (trackTempC - 26) * 0.002;
  } else {
    if (spec.code === 'W' && avgWetness < 0.35) {
      equilibriumTemp += 0.22;
    } else if (spec.code === 'I' && avgWetness < 0.14) {
      equilibriumTemp += 0.16;
    }
  }
  return equilibriumTemp;
}

export function evaluateTyreThermalStatus(args: {
  temperatureNorm: number;
  tyreAgeLaps: number;
  isOutLap: boolean;
  spec: TyreCompoundSpec;
  paceMode: PaceMode;
  avgWetness: number;
  trackTempC: number;
  racePhase: RacePhase;
}): TyreThermalStatus {
  const zone = getTyreThermalZone(args.temperatureNorm);
  const equilibriumTempNorm = computeTyreEquilibriumTemp({
    spec: args.spec,
    paceMode: args.paceMode,
    avgWetness: args.avgWetness,
    trackTempC: args.trackTempC,
    racePhase: args.racePhase,
  });
  const coldMetrics = getColdCompoundMetrics(args.spec, args.trackTempC);
  const lapTimePenaltyMs = Math.round(
    computeThermalPenaltyMs(args.temperatureNorm, args.spec, args.trackTempC),
  );
  const overheatFactor = clamp((args.temperatureNorm - 1.05) / 0.25, 0, 1);
  const overheatWearExtraPct = Math.round(overheatFactor * 35);

  let state: TyreThermalDisplayState = zone;
  let warmupLapsRemaining = 0;

  if (zone === 'cold') {
    const isActivelyWarming =
      args.racePhase === 'running' &&
      equilibriumTempNorm >= 0.92 &&
      (args.isOutLap || args.tyreAgeLaps < Math.max(1.2, coldMetrics.effectiveWarmupLaps + 0.25));
    const progress = clamp((args.temperatureNorm - 0.3) / (0.92 - 0.3), 0, 1);
    if (isActivelyWarming) {
      state = 'warming';
      warmupLapsRemaining = Math.round(coldMetrics.effectiveWarmupLaps * (1 - progress) * 10) / 10;
    } else {
      state = 'cold';
      if (equilibriumTempNorm >= 0.92) {
        warmupLapsRemaining = Math.round(coldMetrics.effectiveWarmupLaps * (1 - progress) * 10) / 10;
      }
    }
  }

  return {
    state,
    zone,
    temperatureNorm: args.temperatureNorm,
    equilibriumTempNorm: Math.round(equilibriumTempNorm * 100) / 100,
    lapTimePenaltyMs,
    overheatWearExtraPct,
    warmupLapsRemaining,
  };
}

export function advanceTyreState(args: {
  wear: number;
  temperatureNorm: number;
  spec: TyreCompoundSpec;
  driverTyreManagement: number;
  paceMode: PaceMode;
  lapFraction: number;
  avgWetness: number;
  trackTempC: number;
  racePhase: RacePhase;
}): { wear: number; temperatureNorm: number } {
  const {
    wear,
    temperatureNorm,
    spec,
    driverTyreManagement,
    paceMode,
    lapFraction,
    avgWetness,
    trackTempC,
    racePhase,
  } = args;

  const equilibriumTemp = computeTyreEquilibriumTemp({
    spec,
    paceMode,
    avgWetness,
    trackTempC,
    racePhase,
  });

  const coldMetrics = getColdCompoundMetrics(spec, trackTempC);
  const threshold = spec.coldTrackThresholdC ?? (spec.code === 'H' ? 27 : 0);
  const coldHardSlowdown =
    threshold > 0 && trackTempC <= threshold
      ? 1 + (threshold - Math.max(18, trackTempC)) * 0.08
      : 1.0;
  const tau = Math.max(0.18, coldMetrics.effectiveWarmupLaps * 0.65 * coldHardSlowdown);
  const decay = Math.exp(-Math.max(0, lapFraction) / tau);
  const nextTemp = clamp(equilibriumTemp + (temperatureNorm - equilibriumTemp) * decay, 0.25, 1.35);

  const overheatFactor = clamp((nextTemp - 1.05) / 0.25, 0, 1);
  const thermalWearMultiplier = 1 + 0.35 * overheatFactor;
  const baseLapWear = spec.degPerLapMs / 4800;
  const driverMgmtFactor = 1.15 - driverTyreManagement * 0.3;
  const paceFactor = PACE_WEAR_MULTIPLIER[paceMode];
  const nextWear = Math.min(
    1,
    Math.max(0, wear) + baseLapWear * driverMgmtFactor * paceFactor * thermalWearMultiplier * Math.max(0, lapFraction),
  );

  return {
    wear: nextWear,
    temperatureNorm: nextTemp,
  };
}

export function computeWearIncrement(
  car: CarState,
  driver: DriverProfile,
  season: SeasonSchema,
  lapFraction: number,
  avgWetness: number,
  trackTempC = 28,
  racePhase: RacePhase = 'running',
): number {
  const spec = season.compounds[car.tyre.compound];
  const next = advanceTyreState({
    wear: car.tyre.wear,
    temperatureNorm: car.tyre.temperatureNorm,
    spec,
    driverTyreManagement: driver.tyreManagement,
    paceMode: car.paceMode,
    lapFraction,
    avgWetness,
    trackTempC,
    racePhase,
  });
  return Math.max(0, next.wear - car.tyre.wear);
}

/**
 * Quadratic + distinct post-cliff degradation ramp per Sprint 3 engineering audit:
 * D(w) = a*w + b*w^2 + (w > L ? 420*(w-L)/0.08 + cliffPenalty*((w-L)/(1-L))^2 : 0)
 */
export function computeTyreWearPenaltyMs(wear: number, spec: TyreCompoundSpec): number {
  const x = Math.max(0, wear);
  const a = spec.degPerLapMs * 11;
  const b = spec.degPerLapMs * 9;
  const cliffExcess = Math.max(0, x - spec.cliffWearThreshold);
  const cliffScale = Math.max(0.05, 1 - spec.cliffWearThreshold);
  const cliffDeg =
    cliffExcess > 0
      ? 420 * (cliffExcess / 0.08) + spec.cliffPenaltyMs * Math.pow(cliffExcess / cliffScale, 2)
      : 0;
  return a * x + b * x * x + cliffDeg;
}

export function computeThermalPenaltyMs(
  temperatureNorm: number,
  spec: TyreCompoundSpec,
  trackTempC = 28,
): number {
  const coldMetrics = getColdCompoundMetrics(spec, trackTempC);
  const coldPenalty =
    temperatureNorm < 0.95
      ? coldMetrics.effectiveWarmupPenaltyMs *
        coldMetrics.coldTrackBoost *
        clamp((0.95 - temperatureNorm) / 0.65, 0, 1)
      : 0;
  const overheatPenalty =
    temperatureNorm > 1.05 ? 320 * clamp((temperatureNorm - 1.05) / 0.25, 0, 1) : 0;
  return coldMetrics.coldSteadyOffsetMs + coldPenalty + overheatPenalty;
}

export function computeWetnessMismatchMs(sectorWetness: number, spec: TyreCompoundSpec): number {
  if (sectorWetness < spec.optimalWetnessMin) {
    const gap = spec.optimalWetnessMin - sectorWetness;
    return spec.mismatchPenaltyMs * Math.min(1.25, gap / 0.3);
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
  trackTempC = 28,
): number {
  const spec = season.compounds[car.tyre.compound];
  const degMs = computeTyreWearPenaltyMs(car.tyre.wear, spec);
  const thermalDelta = computeThermalPenaltyMs(car.tyre.temperatureNorm, spec, trackTempC);
  const mismatchDelta = computeWetnessMismatchMs(sectorWetness, spec);
  return spec.baseLapDeltaMs + degMs + thermalDelta + mismatchDelta;
}

export function evaluateCompoundLapTimeMs(args: {
  circuit: CircuitSchema;
  season: SeasonSchema;
  compound: TyreCompound;
  wear: number;
  temperatureNorm: number;
  avgWetness: number;
  gripLevel: number;
  trackTempC?: number;
}): number {
  const spec = args.season.compounds[args.compound];
  const degMs = computeTyreWearPenaltyMs(args.wear, spec);
  const thermalDelta = computeThermalPenaltyMs(
    args.temperatureNorm,
    spec,
    args.trackTempC ?? 28,
  );
  const mismatchDelta = computeWetnessMismatchMs(args.avgWetness, spec);
  const trackWetSlowdownMs = args.avgWetness * 4200;
  const gripDeltaMs = (1 - args.gripLevel) * 1400;
  return Math.round(
    args.circuit.baseLapTimeMs +
      spec.baseLapDeltaMs +
      degMs +
      thermalDelta +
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
  driverTyreManagement?: number;
  paceMode?: PaceMode;
  trackTempC?: number;
  racePhase?: RacePhase;
  baselineLapTimeMs?: number;
  lapsAhead?: number;
}): TyreDegCurvePoint[] {
  const spec = args.season.compounds[args.compound];
  const totalLaps = Math.max(1, args.lapsAhead ?? 8);
  const points: TyreDegCurvePoint[] = [];

  let wear = clamp(args.currentWear, 0, 1);
  let temp = clamp(args.currentTempNorm, 0.25, 1.35);

  let baselineMs = args.baselineLapTimeMs;

  for (let lap = 0; lap <= totalLaps; lap += 1) {
    if (lap > 0) {
      const next = advanceTyreState({
        wear,
        temperatureNorm: temp,
        spec,
        driverTyreManagement: args.driverTyreManagement ?? 0.85,
        paceMode: args.paceMode ?? 'normal',
        lapFraction: 1,
        avgWetness: args.avgWetness,
        trackTempC: args.trackTempC ?? 28,
        racePhase: args.racePhase ?? 'running',
      });
      wear = next.wear;
      temp = next.temperatureNorm;
    }

    const projectedLapTimeMs = evaluateCompoundLapTimeMs({
      circuit: args.circuit,
      season: args.season,
      compound: args.compound,
      wear,
      temperatureNorm: temp,
      avgWetness: args.avgWetness,
      gripLevel: args.gripLevel,
      trackTempC: args.trackTempC ?? 28,
    });
    if (baselineMs === undefined) {
      baselineMs = projectedLapTimeMs;
    }

    points.push({
      lapOffset: lap,
      projectedWearPct: Math.round(wear * 100),
      remainingLifePct: Math.max(0, Math.round((1 - wear) * 100)),
      projectedLapTimeMs,
      deltaVsStartMs: projectedLapTimeMs - baselineMs,
      cliffRisk: computeTyreCliffRisk(wear, spec),
      thermalZone: getTyreThermalZone(temp),
    });
  }
  return points;
}
