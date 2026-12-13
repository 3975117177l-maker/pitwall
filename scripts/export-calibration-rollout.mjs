import {
  getHist2022Hungary01Bundle,
  getHist2022Monaco01Bundle,
  getSynDanubeGp01Bundle,
  getSynRivieraGp01Bundle,
} from '../packages/scenarios/dist/index.js';
import { FIXED_STEP_MS, initialize, step } from '../packages/simulation/dist/index.js';

function measureCleanFlyingLaps(bundle) {
  const probeBundle = structuredClone(bundle);
  probeBundle.ruleset.requiredCapabilities = probeBundle.ruleset.requiredCapabilities.filter(
    (c) => c !== 'rival_strategy_ai',
  );
  probeBundle.scenario.raceControlSchedule = [];
  probeBundle.scenario.incidentConfig = { enabled: false };

  let state = initialize(probeBundle, 202604);
  const startTimeMs = state.simulationTimeMs;
  const horizonMs = startTimeMs + 240_000;
  const firstCleanLapByDriver = new Map();

  while (state.simulationTimeMs < horizonMs && firstCleanLapByDriver.size < state.cars.length) {
    const res = step(state, { dtMs: FIXED_STEP_MS });
    state = res.state;
    for (const evt of res.events) {
      if (evt.type === 'LAP_COMPLETED' && evt.driverId && !firstCleanLapByDriver.has(evt.driverId)) {
        const lapMs = Number(evt.payload?.lapTimeMs);
        if (Number.isFinite(lapMs) && lapMs > 0) {
          firstCleanLapByDriver.set(evt.driverId, lapMs);
        }
      }
    }
  }

  return bundle.scenario.initialCars.map((spec) => {
    const lapMs = firstCleanLapByDriver.get(spec.driverId);
    if (typeof lapMs !== 'number') {
      throw new Error(`Missing clean simulated lap for ${spec.driverId} in ${bundle.scenario.id}`);
    }
    return lapMs;
  });
}

function measurePitStopLoss(bundle, pitDriverId, targetCompound) {
  const probeBundle = structuredClone(bundle);
  probeBundle.scenario.raceControlSchedule = [];
  probeBundle.scenario.incidentConfig = { enabled: false };

  const losses = [];
  let lastRecord = null;

  for (const seed of [202604, 202605, 202606]) {
    let state = initialize(probeBundle, seed);
    const startTimeMs = state.simulationTimeMs;
    const horizonMs = startTimeMs + 240_000;
    let pitIssued = false;
    let recordedPitStop = null;

    while (state.simulationTimeMs < horizonMs && !recordedPitStop) {
      const commands = [];
      if (!pitIssued && state.simulationTimeMs >= startTimeMs + 5_000) {
        pitIssued = true;
        commands.push({
          id: `cal-box-${pitDriverId}`,
          driverId: pitDriverId,
          issuedAtMs: state.simulationTimeMs + FIXED_STEP_MS,
          type: 'BOX',
          compound: targetCompound,
          source: 'player',
        });
      }
      const res = step(state, { dtMs: FIXED_STEP_MS, commands });
      state = res.state;
      recordedPitStop =
        state.pitStopRecords.find(
          (r) =>
            r.driverId === pitDriverId &&
            !r.wasRedFlagSwap &&
            r.source !== 'historical_pre_takeover',
        ) ?? null;
    }

    if (!recordedPitStop) {
      throw new Error(`Missing simulated pit stop record for ${pitDriverId} in ${bundle.scenario.id}`);
    }
    losses.push(recordedPitStop.pitLossMs);
    lastRecord = recordedPitStop;
  }

  losses.sort((a, b) => a - b);
  return {
    ...lastRecord,
    pitLossMs: losses[Math.floor(losses.length / 2)],
  };
}

function runCalibrationRollout(bundle, pitDriverId, targetCompound) {
  const simulatedLapsMs = measureCleanFlyingLaps(bundle);
  const recordedPitStop = measurePitStopLoss(bundle, pitDriverId, targetCompound);

  const { lengthM, baseLapTimeMs, pitLane } = bundle.circuit;
  const bypassSpanM = lengthM - pitLane.entryM + pitLane.exitM;
  const equivSpeedMps = lengthM / (baseLapTimeMs / 1000);
  const equivTrackMs = (bypassSpanM / equivSpeedMps) * 1000;
  const theoreticalPitLossMs = Math.round(pitLane.baseTransitMs + pitLane.baseServiceMs - equivTrackMs);

  return {
    provenance: bundle.scenario.id.startsWith('syn-') ? 'synthetic-only' : 'public-facts-estimated',
    simulatedLapsMs,
    theoreticalPitLossMs,
    simulatedPitLossMs: recordedPitStop.pitLossMs,
    pitDriverId,
    pitLap: recordedPitStop.lap,
  };
}

const riviera = getSynRivieraGp01Bundle();
const danube = getSynDanubeGp01Bundle();
const monaco = getHist2022Monaco01Bundle();
const hungary = getHist2022Hungary01Bundle();

console.log(
  JSON.stringify(
    {
      scenarios: {
        'syn-riviera-gp-01': runCalibrationRollout(riviera, 'drv-van', 'I'),
        'syn-danube-gp-01': runCalibrationRollout(danube, 'drv-van', 'S'),
        'hist-2022-monaco-01': runCalibrationRollout(monaco, 'drv-lec', 'I'),
        'hist-2022-hungary-01': runCalibrationRollout(hungary, 'drv-lec', 'S'),
      },
    },
    null,
    2,
  ),
);
