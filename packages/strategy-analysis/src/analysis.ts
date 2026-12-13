import type {
  CircuitSchema,
  CompoundStrategyRow,
  DriverCatalogSchema,
  PlayerObservation,
  SeasonSchema,
  TyreCompound,
  TyreCrossoverSummary,
  TyreDegCurvePoint,
  TyreStrategyAnalysis,
} from '@pitwall/contracts';
import {
  advanceTyreState,
  buildTyreDegradationCurve,
  evaluateCompoundLapTimeMs,
  getTyreThermalZone,
} from '@pitwall/simulation';

const ALL_COMPOUNDS: TyreCompound[] = ['S', 'M', 'H', 'I', 'W'];
const DRY_COMPOUNDS: TyreCompound[] = ['S', 'M', 'H'];

export function computeTyreCrossover(
  observation: PlayerObservation,
  circuit: CircuitSchema,
  season: SeasonSchema,
): TyreCrossoverSummary {
  const avgWetness = observation.track.avgWetness;
  const gripLevel = observation.track.gripLevel;

  const compoundLapTimesMs = {} as Record<TyreCompound, number>;
  let bestComp: TyreCompound = 'M';
  let bestLapMs = Number.MAX_SAFE_INTEGER;

  for (const comp of ALL_COMPOUNDS) {
    const lapMs = evaluateCompoundLapTimeMs({
      circuit,
      season,
      compound: comp,
      wear: 0.05,
      temperatureNorm: 0.98,
      avgWetness,
      gripLevel,
    });
    compoundLapTimesMs[comp] = lapMs;
    if (lapMs < bestLapMs) {
      bestLapMs = lapMs;
      bestComp = comp;
    }
  }

  // Scan wetness from 100% -> 0% across all 5 compounds with zero hardcoded floors
  let wetToInterThresholdPct: number | null = null;
  let interToDryThresholdPct: number | null = null;

  for (let wPct = 100; wPct >= 0; wPct -= 1) {
    const w = wPct / 100;
    const g = Math.max(0.55, Math.min(1, circuit.baseGrip - w * 0.22));
    const wLap = evaluateCompoundLapTimeMs({
      circuit,
      season,
      compound: 'W',
      wear: 0.05,
      temperatureNorm: 0.98,
      avgWetness: w,
      gripLevel: g,
    });
    const iLap = evaluateCompoundLapTimeMs({
      circuit,
      season,
      compound: 'I',
      wear: 0.05,
      temperatureNorm: 0.98,
      avgWetness: w,
      gripLevel: g,
    });
    const bestDryLap = Math.min(
      ...DRY_COMPOUNDS.map((dryComp) =>
        evaluateCompoundLapTimeMs({
          circuit,
          season,
          compound: dryComp,
          wear: 0.05,
          temperatureNorm: 0.98,
          avgWetness: w,
          gripLevel: g,
        }),
      ),
    );

    if (wetToInterThresholdPct === null && iLap < wLap) {
      wetToInterThresholdPct = wPct;
    }
    if (interToDryThresholdPct === null && bestDryLap < iLap) {
      interToDryThresholdPct = wPct;
    }
  }

  const currentWetnessPct = Math.round(avgWetness * 100);
  let explanation = `当前湿度 ${currentWetnessPct}%，统一 5 胎模型估算最优配方为 ${season.compounds[bestComp].label} (${bestComp})。`;
  if (wetToInterThresholdPct !== null && currentWetnessPct > wetToInterThresholdPct) {
    explanation = `当前积水 ${currentWetnessPct}% 高于全雨/半雨交叉点（${wetToInterThresholdPct}%），全雨胎 W 占优。`;
  } else if (
    interToDryThresholdPct !== null &&
    currentWetnessPct > interToDryThresholdPct &&
    (wetToInterThresholdPct === null || currentWetnessPct <= wetToInterThresholdPct)
  ) {
    const upperLabel = wetToInterThresholdPct !== null ? `${wetToInterThresholdPct}%` : '100%';
    explanation = `当前湿度 ${currentWetnessPct}% 处于半雨区间（交叉点 ${interToDryThresholdPct}%–${upperLabel}），半雨胎 I 单圈最优。`;
  } else if (interToDryThresholdPct !== null && currentWetnessPct <= interToDryThresholdPct) {
    explanation = `当前湿度 ${currentWetnessPct}% 已低于干湿交叉点（${interToDryThresholdPct}%），${season.compounds[bestComp].label} (${bestComp}) 明显占优。`;
  }

  return {
    provenance: 'forecast',
    currentWetnessPct,
    recommendedCompound: bestComp,
    wetToInterThresholdPct,
    interToDryThresholdPct,
    compoundLapTimesMs,
    explanation,
  };
}

function estimateLapsToWearThreshold(args: {
  startWear: number;
  startTemp: number;
  targetWear: number;
  circuit: CircuitSchema;
  season: SeasonSchema;
  compound: TyreCompound;
  driverTyreManagement: number;
  paceMode: 'save' | 'normal' | 'push';
  avgWetness: number;
  trackTempC: number;
  racePhase: PlayerObservation['phase'];
}): number | null {
  if (args.startWear >= args.targetWear) return 0;
  let wear = args.startWear;
  let temp = args.startTemp;
  const spec = args.season.compounds[args.compound];
  for (let lap = 1; lap <= 30; lap += 1) {
    const next = advanceTyreState({
      wear,
      temperatureNorm: temp,
      spec,
      driverTyreManagement: args.driverTyreManagement,
      paceMode: args.paceMode,
      lapFraction: 1,
      avgWetness: args.avgWetness,
      trackTempC: args.trackTempC,
      racePhase: args.racePhase,
    });
    wear = next.wear;
    temp = next.temperatureNorm;
    if (wear >= args.targetWear) {
      return lap;
    }
  }
  return null;
}

export function computeTyreDegradationCurveForCar(
  observation: PlayerObservation,
  circuit: CircuitSchema,
  season: SeasonSchema,
  driverId: string,
  lapsAhead = 8,
  driverTyreManagement = 0.85,
): TyreDegCurvePoint[] {
  const car = observation.cars.find((c) => c.driverId === driverId);
  if (!car) return [];
  return buildTyreDegradationCurve({
    circuit,
    season,
    compound: car.tyreCompound,
    currentWear: car.tyreWearPct / 100,
    currentTempNorm: car.tyreTemperatureNorm,
    avgWetness: observation.track.avgWetness,
    gripLevel: observation.track.gripLevel,
    driverTyreManagement,
    paceMode: car.paceMode,
    trackTempC: observation.weather.trackTempC,
    racePhase: observation.phase,
    lapsAhead: Math.max(1, lapsAhead),
  });
}

export function computeTyreStrategyAnalysis(
  observation: PlayerObservation,
  circuit: CircuitSchema,
  season: SeasonSchema,
  drivers: DriverCatalogSchema,
  driverId: string,
  candidateCompound: TyreCompound,
  requestedHorizonLaps = 8,
): TyreStrategyAnalysis {
  const car =
    observation.cars.find((c) => c.driverId === driverId) ??
    observation.cars.find((c) => c.isPlayer) ??
    observation.cars[0]!;
  const driverProfile = drivers.drivers.find((d) => d.id === car.driverId);
  const driverMgmt = driverProfile?.tyreManagement ?? 0.85;

  const remainingRaceLaps = Math.max(1, observation.scheduledLaps - car.completedLaps);
  const horizonLaps = Math.max(1, Math.min(requestedHorizonLaps, remainingRaceLaps));

  const currentCurve = buildTyreDegradationCurve({
    circuit,
    season,
    compound: car.tyreCompound,
    currentWear: car.tyreWearPct / 100,
    currentTempNorm: car.tyreTemperatureNorm,
    avgWetness: observation.track.avgWetness,
    gripLevel: observation.track.gripLevel,
    driverTyreManagement: driverMgmt,
    paceMode: car.paceMode,
    trackTempC: observation.weather.trackTempC,
    racePhase: observation.phase,
    lapsAhead: horizonLaps,
  });

  const baselineLapMs = currentCurve[0]?.projectedLapTimeMs ?? circuit.baseLapTimeMs;
  const activeStint = [...observation.liveTelemetry.stints]
    .reverse()
    .find((s) => s.driverId === car.driverId && s.isActive);
  const historicalPoints = observation.liveTelemetry.completedLaps
    .filter(
      (r) =>
        r.driverId === car.driverId &&
        r.source === 'simulated' &&
        r.isValidCleanLap &&
        (!activeStint || r.setId === activeStint.setId),
    )
    .sort((a, b) => a.lap - b.lap)
    .slice(-8)
    .map((r) => ({
      lap: r.lap,
      ageLaps: r.tyreAgeLaps,
      lapTimeMs: r.lapTimeMs,
      deltaVsCurrentModelMs: r.lapTimeMs - baselineLapMs,
      compound: r.compound,
    }));

  const candidateSet = car.tyreInventory.find(
    (s) => s.compound === candidateCompound && s.available,
  );
  const candidateStartWear = candidateSet?.wear ?? 0;

  const candidateCurve = buildTyreDegradationCurve({
    circuit,
    season,
    compound: candidateCompound,
    currentWear: candidateStartWear,
    currentTempNorm: 0.3, // authentic pit exit tyre temp in pitModel.ts
    avgWetness: observation.track.avgWetness,
    gripLevel: observation.track.gripLevel,
    driverTyreManagement: driverMgmt,
    paceMode: car.paceMode,
    trackTempC: observation.weather.trackTempC,
    racePhase: observation.phase,
    baselineLapTimeMs: baselineLapMs,
    lapsAhead: horizonLaps,
  });

  const currentSpec = season.compounds[car.tyreCompound];
  const lapsToCliff = estimateLapsToWearThreshold({
    startWear: car.tyreWearPct / 100,
    startTemp: car.tyreTemperatureNorm,
    targetWear: currentSpec.cliffWearThreshold,
    circuit,
    season,
    compound: car.tyreCompound,
    driverTyreManagement: driverMgmt,
    paceMode: car.paceMode,
    avgWetness: observation.track.avgWetness,
    trackTempC: observation.weather.trackTempC,
    racePhase: observation.phase,
  });

  const currentSteadyMs = evaluateCompoundLapTimeMs({
    circuit,
    season,
    compound: car.tyreCompound,
    wear: car.tyreWearPct / 100,
    temperatureNorm: Math.max(0.95, Math.min(1.04, car.tyreTemperatureNorm)),
    avgWetness: observation.track.avgWetness,
    gripLevel: observation.track.gripLevel,
  });

  const rawRows: CompoundStrategyRow[] = ALL_COMPOUNDS.map((comp) => {
    const spec = season.compounds[comp];
    const sets = car.tyreInventory.filter((s) => s.compound === comp && s.available);
    const nextWear = sets[0]?.wear ?? 0;
    const outLapTimeMs = evaluateCompoundLapTimeMs({
      circuit,
      season,
      compound: comp,
      wear: nextWear,
      temperatureNorm: 0.3,
      avgWetness: observation.track.avgWetness,
      gripLevel: observation.track.gripLevel,
    });
    const steadyLapTimeMs = evaluateCompoundLapTimeMs({
      circuit,
      season,
      compound: comp,
      wear: nextWear,
      temperatureNorm: 0.98,
      avgWetness: observation.track.avgWetness,
      gripLevel: observation.track.gripLevel,
    });
    const usefulLaps =
      estimateLapsToWearThreshold({
        startWear: nextWear,
        startTemp: 0.3,
        targetWear: spec.cliffWearThreshold,
        circuit,
        season,
        compound: comp,
        driverTyreManagement: driverMgmt,
        paceMode: 'normal',
        avgWetness: observation.track.avgWetness,
        trackTempC: observation.weather.trackTempC,
        racePhase: observation.phase,
      }) ?? 30;

    return {
      compound: comp,
      label: spec.label,
      category: spec.category,
      availableSets: sets.length,
      outLapTimeMs,
      steadyLapTimeMs,
      deltaVsCurrentSteadyMs: steadyLapTimeMs - currentSteadyMs,
      estimatedUsefulLaps: usefulLaps,
      isOptimalNow: false,
    };
  });

  const minSteady = Math.min(...rawRows.map((r) => r.steadyLapTimeMs));
  for (const row of rawRows) {
    if (row.steadyLapTimeMs === minSteady) {
      row.isOptimalNow = true;
    }
  }

  return {
    driverId: car.driverId,
    observedLap: observation.leaderLap,
    currentAvgWetnessPct: Math.round(observation.track.avgWetness * 100),
    currentRacePhase: observation.phase,
    currentCompound: car.tyreCompound,
    candidateCompound,
    horizonLaps,
    remainingLifePct: Math.max(0, 100 - car.tyreWearPct),
    lapsToCliff,
    thermalZone: getTyreThermalZone(car.tyreTemperatureNorm),
    historicalPoints,
    currentCurve,
    candidateCurve,
    compoundTable: rawRows,
    modelNote:
      observation.synthetic || observation.licenseStatus === 'pending'
        ? `当前假设：湿度 ${Math.round(observation.track.avgWetness * 100)}% · 同源热区间与 ~30% 断崖估算模型，非官方遥测。`
        : `当前假设：湿度 ${Math.round(observation.track.avgWetness * 100)}% · 同源物理估算模型（仅作策略参考）。`,
  };
}
