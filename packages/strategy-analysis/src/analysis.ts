import type {
  CircuitSchema,
  CompoundStrategyRow,
  DriverCatalogSchema,
  MultiStopPlanOption,
  MultiStopStrategySummary,
  PlayerObservation,
  RulesetSchema,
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
  let explanation = `当前湿度 ${currentWetnessPct}%，综合单圈速度最优配方为 ${season.compounds[bestComp].label} (${bestComp})。`;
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
    trackTempC: observation.weather.trackTempC,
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
      trackTempC: observation.weather.trackTempC,
    });
    const steadyLapTimeMs = evaluateCompoundLapTimeMs({
      circuit,
      season,
      compound: comp,
      wear: nextWear,
      temperatureNorm: 0.98,
      avgWetness: observation.track.avgWetness,
      gripLevel: observation.track.gripLevel,
      trackTempC: observation.weather.trackTempC,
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
    modelNote: `基于当前赛道湿度（${Math.round(observation.track.avgWetness * 100)}%）与胎温实时推演，随赛况变化动态更新。`,
  };
}

function simulatePlanStintMs(args: {
  circuit: CircuitSchema;
  season: SeasonSchema;
  compound: TyreCompound;
  startWear: number;
  startTemp: number;
  laps: number;
  driverMgmt: number;
  avgWetness: number;
  gripLevel: number;
  trackTempC: number;
}): number {
  let wear = args.startWear;
  let temp = args.startTemp;
  let total = 0;
  for (let i = 0; i < args.laps; i += 1) {
    total += evaluateCompoundLapTimeMs({
      circuit: args.circuit,
      season: args.season,
      compound: args.compound,
      wear,
      temperatureNorm: temp,
      avgWetness: args.avgWetness,
      gripLevel: args.gripLevel,
      trackTempC: args.trackTempC,
    });
    const next = advanceTyreState({
      wear,
      temperatureNorm: temp,
      spec: args.season.compounds[args.compound],
      driverTyreManagement: args.driverMgmt,
      paceMode: 'normal',
      lapFraction: 1,
      avgWetness: args.avgWetness,
      trackTempC: args.trackTempC,
      racePhase: 'running',
    });
    wear = next.wear;
    temp = next.temperatureNorm;
  }
  return total;
}

/**
 * Bounded multi-stop strategy search (0 / 1 / 2 stops) for remaining race distance (S01).
 * Evaluates tyre inventory, mandatory dry-compound rules, warm-up and quadratic wear.
 */
export function computeMultiStopPlans(
  observation: PlayerObservation,
  meta: {
    circuit: CircuitSchema;
    season: SeasonSchema;
    drivers: DriverCatalogSchema;
    ruleset: RulesetSchema;
  },
  driverId: string,
): MultiStopStrategySummary {
  const car = observation.cars.find((c) => c.driverId === driverId) ?? observation.cars[0]!;
  const driverProfile = meta.drivers.drivers.find((d) => d.id === car.driverId);
  const driverMgmt = driverProfile?.tyreManagement ?? 0.85;
  const currentLap = Math.min(observation.scheduledLaps, car.completedLaps + 1);
  const remainingLaps = Math.max(1, observation.scheduledLaps - car.completedLaps);
  const { circuit, season, ruleset } = meta;

  const avgSpeed = circuit.lengthM / (circuit.baseLapTimeMs / 1000);
  const bypassSpanM = circuit.lengthM - circuit.pitLane.entryM + circuit.pitLane.exitM;
  const phaseFactor = Math.max(0.42, ruleset.speedLimitFactorByPhase[observation.phase] ?? 1.0);
  const pitTransitLossMs = Math.max(
    1800,
    Math.round(
      circuit.pitLane.baseTransitMs +
        circuit.pitLane.baseServiceMs -
        (bypassSpanM / (avgSpeed * phaseFactor)) * 1000,
    ),
  );

  const countByComp = new Map<TyreCompound, number>();
  for (const s of car.tyreInventory) {
    if (s.available) {
      countByComp.set(s.compound, (countByComp.get(s.compound) ?? 0) + 1);
    }
  }
  const availableCompounds = ALL_COMPOUNDS.filter((c) => (countByComp.get(c) ?? 0) > 0);
  const candidates: Array<MultiStopPlanOption & { rawTotalMs: number }> = [];

  const checkDrySatisfied = (compoundsUsedInFuture: TyreCompound[]) => {
    if (ruleset.mandatoryDryCompounds <= 0) return true;
    const wetNowOrLater =
      season.compounds[car.tyreCompound].category === 'wet' ||
      compoundsUsedInFuture.some((c) => season.compounds[c].category === 'wet');
    if (wetNowOrLater && observation.track.avgWetness > 0.14) return true;
    const distinctDry = new Set([
      ...car.usedDryCompounds,
      ...compoundsUsedInFuture.filter((c) => season.compounds[c].category === 'dry'),
    ]);
    return distinctDry.size >= ruleset.mandatoryDryCompounds;
  };

  // 0-stop stay out
  const stayRuleOk = checkDrySatisfied([]);
  const stayTotalMs = simulatePlanStintMs({
    circuit,
    season,
    compound: car.tyreCompound,
    startWear: car.tyreWearPct / 100,
    startTemp: car.tyreTemperatureNorm,
    laps: remainingLaps,
    driverMgmt,
    avgWetness: observation.track.avgWetness,
    gripLevel: observation.track.gripLevel,
    trackTempC: observation.weather.trackTempC,
  });
  candidates.push({
    planId: 'plan-0-stay',
    label: `一跑到底 (${car.tyreCompound})`,
    stopsCount: 0,
    targetCompounds: [],
    legs: [],
    deltaVsBestMs: 0,
    satisfiesDryRule: stayRuleOk,
    isRecommended: false,
    note: stayRuleOk ? `维持当前 ${car.tyreCompound} 胎跑完剩余 ${remainingLaps} 圈` : '警告：不进站将违反双干胎规则',
    rawTotalMs: stayTotalMs + (stayRuleOk ? 0 : 45_000),
  });

  // 1-stop candidate split windows
  if (remainingLaps >= 2) {
    const pitOffsets = Array.from(
      new Set([0, Math.min(3, remainingLaps - 1), Math.max(1, Math.floor(remainingLaps * 0.35))]),
    ).filter((d) => d < remainingLaps);

    const bestOneByComp: Map<TyreCompound, MultiStopPlanOption & { rawTotalMs: number }> = new Map();
    for (const c1 of availableCompounds) {
      for (const offset of pitOffsets) {
        const preLaps = offset;
        const postLaps = Math.max(1, remainingLaps - offset);
        const totalMs =
          (preLaps > 0
            ? simulatePlanStintMs({
                circuit,
                season,
                compound: car.tyreCompound,
                startWear: car.tyreWearPct / 100,
                startTemp: car.tyreTemperatureNorm,
                laps: preLaps,
                driverMgmt,
                avgWetness: observation.track.avgWetness,
                gripLevel: observation.track.gripLevel,
                trackTempC: observation.weather.trackTempC,
              })
            : 0) +
          pitTransitLossMs +
          simulatePlanStintMs({
            circuit,
            season,
            compound: c1,
            startWear: 0,
            startTemp: 0.35,
            laps: postLaps,
            driverMgmt,
            avgWetness: observation.track.avgWetness,
            gripLevel: observation.track.gripLevel,
            trackTempC: observation.weather.trackTempC,
          });
        const ruleOk = checkDrySatisfied([c1]);
        const scoredMs = totalMs + (ruleOk ? 0 : 45_000);
        const pitLap = currentLap + offset;
        const prevBest = bestOneByComp.get(c1);
        if (!prevBest || scoredMs < prevBest.rawTotalMs) {
          bestOneByComp.set(c1, {
            planId: `plan-1-${c1}-L${pitLap}`,
            label: `1停 → ${c1} (第${pitLap}圈)`,
            stopsCount: 1,
            targetCompounds: [c1],
            legs: [{ pitLap, toCompound: c1, stintLaps: postLaps }],
            deltaVsBestMs: 0,
            satisfiesDryRule: ruleOk,
            isRecommended: false,
            note: `第 ${pitLap} 圈进站换 ${season.compounds[c1].label}，跑完最后 ${postLaps} 圈`,
            rawTotalMs: scoredMs,
          });
        }
      }
    }
    candidates.push(...bestOneByComp.values());
  }

  // 2-stop multi-stint plans when remaining laps >= 10
  if (remainingLaps >= 10) {
    const leg1 = Math.max(3, Math.floor(remainingLaps * 0.48));
    const leg2 = Math.max(3, remainingLaps - leg1);
    const seenPairs = new Set<string>();

    for (const c1 of availableCompounds) {
      for (const c2 of availableCompounds) {
        if (c1 === c2 && (countByComp.get(c1) ?? 0) < 2) continue;
        const pairKey = `${c1}-${c2}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        const totalMs =
          pitTransitLossMs * 2 +
          simulatePlanStintMs({
            circuit,
            season,
            compound: c1,
            startWear: 0,
            startTemp: 0.35,
            laps: leg1,
            driverMgmt,
            avgWetness: observation.track.avgWetness,
            gripLevel: observation.track.gripLevel,
            trackTempC: observation.weather.trackTempC,
          }) +
          simulatePlanStintMs({
            circuit,
            season,
            compound: c2,
            startWear: 0,
            startTemp: 0.35,
            laps: leg2,
            driverMgmt,
            avgWetness: observation.track.avgWetness,
            gripLevel: observation.track.gripLevel,
            trackTempC: observation.weather.trackTempC,
          });
        const ruleOk = checkDrySatisfied([c1, c2]);
        const scoredMs = totalMs + (ruleOk ? 0 : 45_000);
        const stop1Lap = currentLap;
        const stop2Lap = currentLap + leg1;
        candidates.push({
          planId: `plan-2-${c1}-${c2}`,
          label: `2停 → ${c1} → ${c2} (L${stop1Lap}/L${stop2Lap})`,
          stopsCount: 2,
          targetCompounds: [c1, c2],
          legs: [
            { pitLap: stop1Lap, toCompound: c1, stintLaps: leg1 },
            { pitLap: stop2Lap, toCompound: c2, stintLaps: leg2 },
          ],
          deltaVsBestMs: 0,
          satisfiesDryRule: ruleOk,
          isRecommended: false,
          note: `双停进攻：L${stop1Lap} 换 ${c1}(${leg1}圈) + L${stop2Lap} 换 ${c2}(${leg2}圈)`,
          rawTotalMs: scoredMs,
        });
      }
    }
  }

  candidates.sort((a, b) => a.rawTotalMs - b.rawTotalMs);
  const topPlans = candidates.slice(0, 5);
  const bestRaw = topPlans[0]?.rawTotalMs ?? 0;

  return {
    driverId: car.driverId,
    driverCode: car.driverCode,
    observedLap: observation.leaderLap,
    remainingLaps,
    plans: topPlans.map((p, idx) => ({
      planId: p.planId,
      label: p.label,
      stopsCount: p.stopsCount,
      targetCompounds: p.targetCompounds,
      legs: p.legs,
      deltaVsBestMs: Math.round(p.rawTotalMs - bestRaw),
      satisfiesDryRule: p.satisfiesDryRule,
      isRecommended: idx === 0 && p.satisfiesDryRule,
      note: p.note,
    })),
  };
}
