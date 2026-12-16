import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadScenarioBundle } from '../packages/scenarios/dist/loader.js';
import {
  advanceBranchUntil, advanceUntil, buildPlayerObservation, computeStandings,
  evaluateCompoundLapTimeMs, initialize, isOvertakingAllowed,
} from '../packages/simulation/dist/index.js';

const base = new URL('../content/scenarios/hist-2022-silverstone-01/', import.meta.url);
const names = ['circuit', 'season', 'drivers', 'ruleset', 'scenario'];
const files = await Promise.all(names.map(async (name) => [
  name, JSON.parse(await readFile(new URL(name + '.json', base), 'utf8')),
]));
const bundle = loadScenarioBundle(Object.fromEntries(files));
const strategies = {
  both: ['drv-lec', 'drv-sai'],
  leclercOnly: ['drv-lec'],
  historicalSainzOnly: ['drv-sai'],
  neither: [],
};
const seeds = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [202604, 202605, 202606, 202607, 202608];
const results = [];

for (const seed of seeds) {
  const initial = initialize(bundle, seed);
  const raceStart = buildPlayerObservation(initial);
  assert.equal(raceStart.leaderLap, 38);
  assert.equal(raceStart.cars.filter((car) => car.status === 'running').length, 15);
  assert.deepEqual(computeStandings(initial).slice(0, 3).map(({ car }) => car.driverId), ['drv-lec', 'drv-sai', 'drv-ham']);
  assert.deepEqual(computeStandings(initial).slice(0, 3).map(({ gapToLeaderMs }) => gapToLeaderMs), [0, 3517, 6170]);
  assert.equal(initial.raceClock.elapsedMs, 3_585_670);
  assert.equal(initial.raceClock.totalElapsedMs, 6_669_961);
  assert.equal(bundle.scenario.preTakeoverHistory.upToLap, 37);
  assert.equal(bundle.scenario.preTakeoverHistory.laps.length, 585);
  for (const [code, age] of [['lec', 12], ['sai', 16], ['ham', 3]]) {
    const car = initial.cars.find((entry) => entry.driverId === 'drv-' + code);
    assert.equal(car.tyre.compound, 'H');
    assert.equal(car.tyre.ageLaps, age);
  }
  const dryLap = {
    circuit: bundle.circuit, season: bundle.season, avgWetness: 0,
    temperatureNorm: 1, gripLevel: initial.track.gripLevel,
    trackTempC: bundle.scenario.initialWeather.trackTempC,
  };
  const freshSoftMs = evaluateCompoundLapTimeMs({ ...dryLap, compound: 'S', wear: 0 });
  const leclercTyre = initial.cars.find((car) => car.driverId === 'drv-lec').tyre;
  const usedHardMs = evaluateCompoundLapTimeMs({ ...dryLap, compound: 'H', wear: leclercTyre.wear });
  assert.ok(freshSoftMs < usedHardMs);
  assert.equal(raceStart.summary, null);
  const beforeSafetyCar = advanceBranchUntil(
    initial, initial.simulationTimeMs + 300_000, {}, (state) => state.phase === 'safety_car',
  );
  const neutralized = beforeSafetyCar.state;
  assert.equal(neutralized.leaderCompletedLaps + 1, 39);
  assert.equal(neutralized.phase, 'safety_car');
  assert.equal(isOvertakingAllowed(neutralized, neutralized.cars.find((car) => car.driverId === 'drv-lec')), false);
  assert.equal(neutralized.cars.find((car) => car.driverId === 'drv-oco').status, 'retired');
  const rows = [];
  for (const [strategy, drivers] of Object.entries(strategies)) {
    const commands = drivers.map((driverId) => ({
      id: `silverstone-${driverId}`, driverId, issuedAtMs: neutralized.simulationTimeMs + 250,
      type: 'BOX', compound: 'S',
    }));
    const race = advanceUntil(neutralized, neutralized.simulationTimeMs + 2_100_000, { commands });
    const summary = buildPlayerObservation(race.state).summary;
    assert.ok(summary, `Expected finish for seed ${seed} ${strategy}`);
    assert.equal(summary.finishReason, 'scheduled_laps');
    assert.equal(summary.completedLeaderLaps, 52);
    const stops = summary.pitStopRecords.filter((stop) => stop.source === 'simulated');
    const picks = stops.filter((stop) => bundle.scenario.playerDriverIds.includes(stop.driverId));
    assert.deepEqual(picks.map((stop) => stop.driverId).sort(), [...drivers].sort());
    assert.ok(picks.every((stop) => stop.toCompound === 'S'));
    if (strategy === 'both') assert.ok(picks.some((stop) => stop.queueWaitMs > 0));
    const restart = race.events.find((event) => event.type === 'SC_RESTART');
    assert.ok(restart, 'Expected scheduled restart');
    rows.push({
      strategy,
      leclerc: summary.playerResults.find((result) => result.driverId === 'drv-lec').position,
      sainz: summary.playerResults.find((result) => result.driverId === 'drv-sai').position,
      winner: summary.winnerDriverId,
      points: summary.playerPoints,
      deltaFromHistoricalPoints: summary.playerPoints - bundle.scenario.historicalReference.playerTeamPoints,
      restartElapsedMs: restart.simulationTimeMs - neutralized.simulationTimeMs,
      stops: picks.map(({driverId, lap, queueWaitMs, pitLossMs, serviceMs, positionBefore, positionAfter}) => ({
        driverId, lap, queueWaitMs, pitLossMs, serviceMs, positionBefore, positionAfter,
      })),
      rivalStops: stops.filter((stop) => !bundle.scenario.playerDriverIds.includes(stop.driverId))
        .map(({driverId, lap, toCompound}) => ({driverId, lap, toCompound})),
      rivalCorrections: race.diagnostics
        .filter(({ reason }) => reason === 'RIVAL_CANCEL_DECISION' || reason === 'RIVAL_SWITCH_COMPOUND')
        .map(({ driverId, reason }) => ({ driverId, reason })),
    });
  }
  const preSafetyCarStops = beforeSafetyCar.events
    .filter(({ type }) => type === 'PIT_ENTRY')
    .map(({ driverId }) => driverId);
  results.push({ seed, freshSoftAdvantageMs: Math.round(usedHardMs - freshSoftMs), preSafetyCarStops, rows });
  console.error(`Completed seed ${seed}`);
}
console.log(JSON.stringify(results, null, 2));
