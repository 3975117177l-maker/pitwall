import {
  getHist2022Hungary01Bundle,
  getHist2022Monaco01Bundle,
  getSynDanubeGp01Bundle,
  getSynRivieraGp01Bundle,
} from '../packages/scenarios/dist/index.js';
import {
  advanceUntil,
  computeStandings,
  FIXED_STEP_MS,
  initialize,
} from '../packages/simulation/dist/index.js';
import { drawStochasticPitServiceMs } from '../packages/simulation/dist/pit/pitModel.js';
import { computeFreeSpeedMps } from '../packages/simulation/dist/pace/paceModel.js';

const SEEDS = [202601, 202602, 202603, 202604, 202605, 202606, 202607, 202608];

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function measurePitExecutionDistribution() {
  const danube = getSynDanubeGp01Bundle();
  const s0 = initialize(danube, 202605);
  const car = structuredClone(s0.cars[0]);
  const services = [];
  let slowCount = 0;
  let severeCount = 0;
  const sampleCount = 600;
  for (let i = 0; i < sampleCount; i += 1) {
    car.pitStops = i;
    const res = drawStochasticPitServiceMs(s0, car);
    services.push(res.serviceMs);
    if (res.issueType === 'slow') slowCount += 1;
    if (res.issueType === 'wheel_gun') severeCount += 1;
  }
  const sorted = [...services].sort((a, b) => a - b);
  return {
    sampleCount,
    medianMs: Math.round(percentile(sorted, 0.5)),
    p90Ms: Math.round(percentile(sorted, 0.9)),
    p95Ms: Math.round(percentile(sorted, 0.95)),
    nominalPct: Math.round(((sampleCount - slowCount - severeCount) / sampleCount) * 1000) / 10,
    slowStopPct: Math.round((slowCount / sampleCount) * 1000) / 10,
    severeIssuePct: Math.round((severeCount / sampleCount) * 1000) / 10,
  };
}

function measureBatchIncidents(bundle, horizonMs) {
  let totalLeaderLaps = 0;
  let yellowCount = 0;
  let vscCount = 0;
  let scCount = 0;
  let redCount = 0;
  let retirementCount = 0;
  const vscDurations = [];
  const scDurations = [];

  for (const seed of SEEDS) {
    const s0 = initialize(bundle, seed);
    const startLap = s0.leaderCompletedLaps;
    const res = advanceUntil(s0, s0.simulationTimeMs + horizonMs);
    totalLeaderLaps += Math.max(1, res.state.leaderCompletedLaps - startLap);

    for (const evt of res.events) {
      if (evt.type === 'LOCAL_FLAG_CHANGED' && evt.payload?.flag === 'yellow' && evt.payload?.durationMs) {
        yellowCount += 1;
      } else if (evt.type === 'CAR_RETIRED') {
        retirementCount += 1;
      } else if (evt.type === 'GLOBAL_PHASE_CHANGED') {
        const prev = evt.payload?.fromPhase;
        const next = evt.payload?.phase;
        if (next === 'vsc') vscCount += 1;
        if (next === 'safety_car') scCount += 1;
        if (next === 'red_flag') redCount += 1;
        if (prev === 'vsc' && next === 'running') {
          // Track standalone VSC events cleanly via incident logs
        }
      }
    }
    for (const d of res.diagnostics) {
      if (d.reason === 'GLOBAL_PHASE_CHANGED' && typeof d.summary === 'string') {
        // Fallback count only
      }
    }
    if (res.state.activeIncident?.severity === 'vsc') {
      vscDurations.push(Math.round((res.state.activeIncident.nextTransitionAtMs - res.state.activeIncident.startedAtMs) / 1000));
    }
    if (res.state.activeIncident?.severity === 'sc') {
      scDurations.push(Math.round((res.state.activeIncident.nextTransitionAtMs - res.state.activeIncident.startedAtMs) / 1000));
    }
  }

  return {
    seeds: SEEDS.length,
    totalLeaderLaps,
    yellowPer100Laps: Math.round((yellowCount / totalLeaderLaps) * 1000) / 10,
    retirementsPer100Laps: Math.round((retirementCount / totalLeaderLaps) * 1000) / 10,
    vscEvents: vscCount,
    scEvents: scCount,
    redFlagEvents: redCount,
  };
}

function measureColdHardComparison(bundle, driverId, refCompound = 'M') {
  const measureStint = (compound) => {
    const cleanBundle = structuredClone(bundle);
    cleanBundle.ruleset.requiredCapabilities = cleanBundle.ruleset.requiredCapabilities.filter(
      (c) => c !== 'rival_strategy_ai',
    );
    cleanBundle.scenario.incidentConfig = { enabled: false };
    cleanBundle.scenario.raceControlSchedule = [];
    const s0 = initialize(cleanBundle, 202605);
    const fin = advanceUntil(s0, s0.simulationTimeMs + 560_000, {
      commands: [
        {
          id: `cold-probe-${compound}`,
          driverId,
          issuedAtMs: s0.simulationTimeMs + FIXED_STEP_MS,
          type: 'BOX',
          compound,
        },
      ],
    });
    const postPitLaps = fin.state.liveTelemetry.completedLaps
      .filter(
        (l) =>
          l.driverId === driverId &&
          l.source === 'simulated' &&
          l.compound === compound &&
          !l.isPitLap,
      )
      .sort((a, b) => a.lap - b.lap);
    const stopRec = fin.state.pitStopRecords.find((r) => r.driverId === driverId && r.source === 'simulated');
    const car = fin.state.cars.find((c) => c.driverId === driverId);
    const outLapRec = postPitLaps.find((l) => l.isOutLap) ?? postPitLaps[0] ?? null;
    return {
      pitLossMs: stopRec?.pitLossMs ?? null,
      outLapMs: outLapRec?.lapTimeMs ?? null,
      firstFourLapsMs: postPitLaps.slice(0, 4).map((l) => l.lapTimeMs),
      totalDistanceM: Math.round(car?.totalDistanceM ?? 0),
    };
  };

  const reference = measureStint(refCompound);
  const hard = measureStint('H');
  const fourLapDeltaMs =
    reference.firstFourLapsMs.length >= 4 && hard.firstFourLapsMs.length >= 4
      ? hard.firstFourLapsMs.slice(0, 4).reduce((a, b) => a + b, 0) -
        reference.firstFourLapsMs.slice(0, 4).reduce((a, b) => a + b, 0)
      : null;
  return {
    referenceCompound: refCompound,
    reference,
    hard,
    outLapDeltaMs:
      reference.outLapMs !== null && hard.outLapMs !== null ? hard.outLapMs - reference.outLapMs : null,
    fourLapDeltaMs,
    distanceGainRefOverHardM: reference.totalDistanceM - hard.totalDistanceM,
  };
}

function measureMonacoRedFlagVerification() {
  const monaco = getHist2022Monaco01Bundle();
  let seedsWithRedFlag = 0;
  let maxRedFlagsInAnySeed = 0;
  let prematureRedFlags = 0;
  let totalClockFinishes = 0;
  const rfLaps = [];

  for (let i = 1; i <= 12; i += 1) {
    const seed = 202200 + i;
    const s0 = initialize(monaco, seed);
    const fin = advanceUntil(s0, s0.simulationTimeMs + 9_000_000);
    const rfSpans = fin.state.liveTelemetry.flagSpans.filter((f) => f.type === 'red_flag');
    if (rfSpans.length > 0) seedsWithRedFlag += 1;
    maxRedFlagsInAnySeed = Math.max(maxRedFlagsInAnySeed, rfSpans.length);
    for (const span of rfSpans) {
      rfLaps.push(span.startLap);
      if (span.startLap < (monaco.scenario.incidentConfig?.minLapBeforeSevere ?? 24)) {
        prematureRedFlags += 1;
      }
    }
    if (fin.state.finishReason === 'total_clock_limit') {
      totalClockFinishes += 1;
    }
  }

  return {
    seedsTested: 12,
    seedsWithRedFlag,
    maxRedFlagsInAnySeed,
    prematureRedFlags,
    totalClockFinishes,
    redFlagLaps: rfLaps,
  };
}

function measureRivalCounterStrategyResponse() {
  const hungary = getHist2022Hungary01Bundle();
  let passivePlayerWins = 0;
  let earlySoftPlayerWins = 0;
  let dynamicShiftSeeds = 0;

  for (const seed of SEEDS.slice(0, 4)) {
    const base = advanceUntil(initialize(hungary, seed), hungary.scenario.takeoverTimeMs + 2_900_000);
    // Player avoids historical L39 Hard trap: boxes LEC early onto S at L38, SAI onto M
    const playerAvoidsHard = advanceUntil(
      initialize(hungary, seed),
      hungary.scenario.takeoverTimeMs + 2_900_000,
      {
        commands: [
          { id: 'anti-lec-s', driverId: 'drv-lec', issuedAtMs: hungary.scenario.takeoverTimeMs + 1_000, type: 'BOX', compound: 'S' },
          { id: 'anti-sai-s', driverId: 'drv-sai', issuedAtMs: hungary.scenario.takeoverTimeMs + 480_000, type: 'BOX', compound: 'S' },
        ],
      },
    );

    const baseVerStop = base.state.pitStopRecords.find((r) => r.driverId === 'drv-ver' && r.source === 'simulated');
    const respVerStop = playerAvoidsHard.state.pitStopRecords.find((r) => r.driverId === 'drv-ver' && r.source === 'simulated');
    const paceEvents = playerAvoidsHard.diagnostics.filter(
      (d) => d.category === 'rival' && d.driverId === 'drv-ver',
    ).length;

    if (
      baseVerStop?.lap !== respVerStop?.lap ||
      baseVerStop?.toCompound !== respVerStop?.toCompound ||
      paceEvents > 0
    ) {
      dynamicShiftSeeds += 1;
    }

    const baseLeader = computeStandings(base.state)[0]?.car;
    const respLeader = computeStandings(playerAvoidsHard.state)[0]?.car;
    if (baseLeader?.isPlayer) passivePlayerWins += 1;
    if (respLeader?.isPlayer) earlySoftPlayerWins += 1;
  }

  return {
    seedsTested: 4,
    dynamicShiftSeeds,
    passivePlayerWins,
    earlySoftPlayerWins,
  };
}

const riviera = getSynRivieraGp01Bundle();
const danube = getSynDanubeGp01Bundle();
const monaco = getHist2022Monaco01Bundle();
const hungary = getHist2022Hungary01Bundle();

console.log(
  JSON.stringify(
    {
      pitExecution: measurePitExecutionDistribution(),
      incidentsByCircuit: {
        'syn-riviera-gp-01': measureBatchIncidents(riviera, 680_000),
        'syn-danube-gp-01': measureBatchIncidents(danube, 1_400_000),
        'hist-2022-monaco-01': measureBatchIncidents(monaco, 1_400_000),
        'hist-2022-hungary-01': measureBatchIncidents(hungary, 1_600_000),
      },
      coldHardComparison: {
        'hist-2022-hungary-01': measureColdHardComparison(hungary, 'drv-lec', 'S'),
        'syn-danube-gp-01': measureColdHardComparison(danube, 'drv-van', 'M'),
      },
      monacoRedFlagVerification: measureMonacoRedFlagVerification(),
      rivalCounterStrategyHungary: measureRivalCounterStrategyResponse(),
    },
    null,
    2,
  ),
);
