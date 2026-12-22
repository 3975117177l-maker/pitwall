import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadScenarioBundle } from '../packages/scenarios/dist/loader.js';
import { advanceBranchUntil, buildPlayerObservation, computeStandings, initialize } from '../packages/simulation/dist/index.js';

const base = new URL('../content/scenarios/hist-2019-germany-01/', import.meta.url);
const files = await Promise.all(['circuit', 'season', 'drivers', 'ruleset', 'scenario'].map(async name =>
  [name, JSON.parse(await readFile(new URL(name + '.json', base), 'utf8'))]));
const bundle = loadScenarioBundle(Object.fromEntries(files));
const players = bundle.scenario.playerDriverIds;
const seeds = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [202604, 202605, 202606, 202607, 202608];
const strategies = ['early_slick', 'hold_inter', 'split', 'hurried_box'];
const results = [];

for (const seed of seeds) {
  const initial = initialize(bundle, seed);
  const start = computeStandings(initial);
  assert.equal(initial.leaderCompletedLaps, 24);
  assert.equal(start.filter(({ car }) => car.status === 'running').length, 18);
  assert.deepEqual(start.slice(0, 4).map(({ car }) => car.driverId), ['drv-ham','drv-bot','drv-ver','drv-lec']);
  assert.deepEqual(start.slice(0, 4).map(({ gapToLeaderMs }) => gapToLeaderMs), [0,8111,9159,12109]);
  assert.equal(initial.raceClock.elapsedMs, 2305969);
  for (const strategy of strategies) {
    let state = initial;
    let counter = 0;
    const events = [], diagnostics = [], trace = [];
    let previousLap = 0;
    const car = id => state.cars.find(c => c.driverId === id);
    const step = (until, commands = []) => {
      const run = advanceBranchUntil(state, initial.simulationTimeMs + 5_000_000, { commands },
        (s) => {
          const lap = s.leaderCompletedLaps + 1;
          if (lap !== previousLap) {
            previousLap = lap;
            trace.push({ lap, elapsedMs: s.simulationTimeMs - initial.simulationTimeMs,
              phase: s.phase, wetness: s.track.sectorWetness.map(x => +x.toFixed(3)),
              playerTyres: players.map(id => s.cars.find(c => c.driverId === id).tyre.compound) });
          }
          return until(s);
        });
      state = run.state;
      events.push(...run.events);
      diagnostics.push(...run.diagnostics);
      assert.ok(until(state) || state.phase === 'finished', 'Advance timeout');
    };
    const waitLap = lap => step(s => s.leaderCompletedLaps + 1 >= lap);
    const command = (driverId, type, fields) => ({
      id: `germany-${strategy}-${++counter}`, driverId, type, issuedAtMs: state.simulationTimeMs + 250, ...fields,
    });
    const early = strategy === 'early_slick' ? players : strategy === 'split' ? [players[1]] : [];
    if (early.length) {
      waitLap(26);
      const commands = early.flatMap(id => [
        command(id, 'BOX', { compound: 'S' }), command(id, 'SET_PACE', { paceMode: 'push' }),
      ]);
      step(s => early.every(id => {
        const c = s.cars.find(c => c.driverId === id);
        return c.tyre.compound === 'S' || c.status !== 'running';
      }), commands);
      // Remain exposed through the brief rain return, then recover on intermediates under SC.
      step(s => s.appliedRaceControlEventIds.includes('lec-sc'));
      waitLap(29);
      const recover = early.flatMap(id => [
        command(id, 'BOX', { compound: 'I' }), command(id, 'SET_PACE', { paceMode: 'normal' }),
      ]);
      step(s => early.every(id => {
        const c = s.cars.find(c => c.driverId === id);
        return c.tyre.compound === 'I' || c.status !== 'running';
      }), recover);
    }
    waitLap(45);
    // Choose the same upcoming own-car lap for the ready and hurried calls.
    const pit = bundle.circuit.pitLane;
    const target = strategy === 'hurried_box' ? pit.commitPointM - 45 : 100;
    const planned = new Map(players.filter(id => car(id).status === 'running').map(id => [
      id, car(id).completedLaps + (car(id).lapDistanceM > 100 ? 1 : 0),
    ]));
    const eligible = (s, id) => {
      const c = s.cars.find(c => c.driverId === id);
      return c.status !== 'running' || (c.path === 'track' && c.completedLaps >= planned.get(id) &&
        c.lapDistanceM >= target && c.lapDistanceM < target + (strategy === 'hurried_box' ? 35 : 200));
    };
    while (planned.size) {
      step(s => [...planned.keys()].some(id => eligible(s, id)));
      const ids = [...planned.keys()].filter(id => eligible(state, id));
      if (state.phase === 'finished') break;
      const commands = ids.filter(id => car(id).status === 'running').map(id => command(id, 'BOX', { compound: 'S' }));
      for (const id of ids) planned.delete(id);
      if (commands.length) step(() => true, commands);
    }
    step(s => s.phase === 'finished');
    const summary = buildPlayerObservation(state).summary;
    assert.ok(summary);
    assert.equal(summary.finishReason, 'scheduled_laps');
    assert.equal(summary.completedLeaderLaps, 64);
    const stops = summary.pitStopRecords.filter(s => s.source === 'simulated');
    const playerStops = stops.filter(s => players.includes(s.driverId));
    const rivalStops = stops.filter(s => !players.includes(s.driverId));
    const rivalCounts = Object.fromEntries(bundle.drivers.drivers.filter(d => !players.includes(d.id))
      .map(d => [d.code, stops.filter(s => s.driverId === d.id).length]));
    const corrections = diagnostics.filter(d => ['RIVAL_CANCEL_DECISION','RIVAL_SWITCH_COMPOUND'].includes(d.reason));
    const counts = Object.fromEntries(Object.keys(rivalCounts).map(code => [code, corrections.filter(d => d.driverId === 'drv-'+code.toLowerCase()).length]));
    const row = {
      seed, strategy, points: summary.playerPoints,
      positions: players.map(id => summary.playerResults.find(r => r.driverId === id).position),
      winner: summary.winnerDriverId, playerStops, rivalStops: rivalStops.map(({driverId,lap,toCompound}) => ({driverId,lap,toCompound})),
      rivalCounts, rivalCorrections: counts,
      aquaplaning: events.filter(e => e.type === 'AQUAPLANING').map(({driverId,simulationTimeMs,payload}) => ({driverId,simulationTimeMs,payload})),
      unprepared: events.filter(e => e.payload.issueType === 'unprepared').map(({driverId,simulationTimeMs,payload}) => ({driverId,simulationTimeMs,payload})),
      control: events.filter(e => e.type === 'GLOBAL_PHASE_CHANGED').map(({simulationTimeMs,payload}) => ({simulationTimeMs,payload})),
      trace,
    };
    results.push(row);
    console.error(`${seed} ${strategy}: ${row.positions.join('/')} ${row.points}pt, player aquaplaning ${row.aquaplaning.filter(e=>players.includes(e.driverId)).length}, hurried ${row.unprepared.filter(e=>players.includes(e.driverId)).length}, rival stops ${rivalStops.length}, corrections ${corrections.length}`);
  }
}
console.log(JSON.stringify(results, null, 2));
