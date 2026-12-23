import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { getScenarioBundleById, validateScenarioBundle } from '@pitwall/scenarios';
import type { CarState, RaceCommand, RaceState, RuleCapability } from '@pitwall/contracts';
import { getSynDryHighspeed01Bundle, getSynWetStreet01Bundle } from '@pitwall/scenarios/fixtures';
import { predictPitRejoin } from '@pitwall/strategy-analysis';
import { advanceBranchUntil, advanceUntil, buildIsolatedBranchStateFromObservation, buildPlayerObservation, initialize, step } from './index.js';
import { aquaplaningProbability } from './pace/aquaplaning.js';

describe('Legacy capability compatibility with baseline 104f66d', () => {
  it.each([
    ['hist-2022-monaco-01', '5a4d16e3956d804a55e2956544767ea828d2d7fa780190732b95c382ee29aac2'],
    ['hist-2022-hungary-01', '4c9f3d56cdb086ee644afde41a2ac677e566f7a438d76436bf21c69cf8d35a27'],
    ['hist-2022-silverstone-01', '12742f478d2bf7b361f6da837e20dae14435b8274a1bd89aea9daf8d0209eefc'],
  ])('%s', (id, baseline) => {
    const bundle = getScenarioBundleById(id);
    const state = initialize(bundle, 85374);
    const car = state.cars.find(c => c.isPlayer)!;
    const compound = car.tyreInventory.find(s => s.available)!.compound;
    const result = advanceUntil(state, state.simulationTimeMs + 110_000, {
      commands: [{ id: 'legacy-box', driverId: car.driverId, type: 'BOX', compound, issuedAtMs: state.simulationTimeMs }],
    });
    const hash = createHash('sha256').update(JSON.stringify([result, buildPlayerObservation(result.state)])).digest('hex');
    expect(hash).toBe(baseline);
  });
});


function testBundle(capability: RuleCapability, wet = false) {
  const bundle = wet ? getSynWetStreet01Bundle() : getSynDryHighspeed01Bundle();
  bundle.ruleset.requiredCapabilities = bundle.ruleset.requiredCapabilities.filter(cap => cap !== 'rival_strategy_ai');
  bundle.ruleset.requiredCapabilities.push(capability);
  bundle.scenario.raceControlSchedule = [];
  bundle.scenario.weatherSchedule = [];
  bundle.scenario.incidentConfig = { enabled: false };
  bundle.scenario.scheduledLaps = 12;
  bundle.circuit.pitLane.slowStopProb = 0;
  bundle.circuit.pitLane.severeStopProb = 0;
  bundle.circuit.pitLane.normalSigmaMs = 0;
  return bundle;
}

function position(state: RaceState, car: CarState, distance: number) {
  car.lapDistanceM = distance;
  car.totalDistanceM = car.completedLaps * state.circuit.lengthM + distance;
  car.sectorIndex = state.circuit.sectors.find(s => distance >= s.startM && distance < s.endM)!.index;
}

function pitState(distanceBeforeCommit: number, wet = false) {
  const bundle = testBundle('pit_crew_readiness', wet);
  const state = initialize(bundle, 85374);
  const player = state.cars.find(c => c.isPlayer)!;
  for (const car of state.cars) if (car !== player) car.status = 'retired';
  position(state, player, state.circuit.pitLane.commitPointM - distanceBeforeCommit);
  return { state, player, bundle };
}

function box(state: RaceState, car: CarState, id = 'box'): Extract<RaceCommand, { type: 'BOX' }> {
  return {
    id, driverId: car.driverId, type: 'BOX', issuedAtMs: state.simulationTimeMs,
    compound: car.tyreInventory.find(s => s.available)!.compound,
  };
}

function untilExit(state: RaceState, commands: RaceCommand[] = []) {
  return advanceBranchUntil(state, state.simulationTimeMs + 260_000, { commands },
    (_s, events) => events.some(e => e.type === 'PIT_EXIT'));
}

describe('Pit crew readiness', () => {
  it.each([false, true])('early call is ready in either circuit (wet=%s)', (wet) => {
    const { state, player } = pitState(1400, wet);
    const result = untilExit(state, [box(state, player)]);
    expect(result.events.some(e => e.type === 'PIT_EXIT')).toBe(true);
    expect(result.events.filter(e => e.payload.issueType === 'unprepared')).toHaveLength(0);
    expect(result.state.cars.find(c => c.driverId === player.driverId)!.pitCallIssuedAtMs).toBeNull();
  });

  it('late call produces deterministic linear penalty and monotonic pit distance', () => {
    const { state, player } = pitState(1);
    const command = box(state, player);
    let prevDistance = player.totalDistanceM;
    const result = advanceBranchUntil(state, state.simulationTimeMs + 60_000, { commands: [command] }, (s, events) => {
      const car = s.cars.find(c => c.driverId === player.driverId)!;
      expect(car.totalDistanceM).toBeGreaterThanOrEqual(prevDistance);
      prevDistance = car.totalDistanceM;
      return events.some(e => e.type === 'PIT_EXIT');
    });
    const issue = result.events.find(e => e.payload.issueType === 'unprepared')!;
    expect(issue).toBeDefined();
    const penalty = Math.round((14_000 - Number(issue.payload.elapsedPrepMs)) / 14_000 * 18_000);
    expect(penalty).toBeGreaterThan(0);
    expect(issue.payload.unpreparedPenaltyMs).toBe(penalty);
    expect(result.state.pitStopRecords.at(-1)!.serviceMs).toBe(state.circuit.pitLane.baseServiceMs + penalty);
    expect(result.state.pitStopRecords.at(-1)!.pitLossMs).toBeGreaterThan(penalty);
  });

  it('queues the second car long enough to prepare tyres', () => {
    const { state, player } = pitState(1);
    const teammate = state.cars.find(c => c.isPlayer && c.driverId !== player.driverId)!;
    teammate.status = 'running';
    position(state, teammate, player.lapDistanceM - 25);
    const result = advanceUntil(state, state.simulationTimeMs + 70_000, { commands: [box(state, player, 'a'), box(state, teammate, 'b')] });
    expect(result.events.some(e => e.type === 'PIT_QUEUED')).toBe(true);
    const entries = result.state.pitStopRecords.filter(r => r.source === 'simulated');
    expect(entries).toHaveLength(2);
    expect(entries[1]!.queueWaitMs).toBeGreaterThan(0);
    expect(entries[1]!.serviceMs).toBe(state.circuit.pitLane.baseServiceMs);
  });

  it('cancel and reissue resets effective clock; past commit remains next-lap', () => {
    const { state, player } = pitState(1000);
    const first = step(state, { commands: [box(state, player)] }).state;
    const elapsed = first.raceClock.elapsedMs;
    const second = advanceUntil(first, first.simulationTimeMs + 1000).state;
    const next = step(second, { commands: [
      { id: 'cancel', type: 'CANCEL_PIT', driverId: player.driverId, issuedAtMs: second.simulationTimeMs },
      box(second, player, 'reissue'),
    ] }).state;
    const car = next.cars.find(c => c.driverId === player.driverId)!;
    expect(car.pitCallIssuedAtMs).toBe(next.raceClock.elapsedMs);
    expect(car.pitCallIssuedAtMs).toBeGreaterThan(elapsed);
    const late = pitState(-10);
    const accepted = step(late.state, { commands: [box(late.state, late.player)] }).state;
    const view = buildPlayerObservation(accepted).cars.find(c => c.driverId === late.player.driverId)!;
    expect(view.pitCallReadiness).toBe('next_lap');
    expect(view.canCancelPit).toBe(true);
    expect(untilExit(accepted).state.cars.find(c => c.driverId === late.player.driverId)!.completedLaps)
      .toBe(late.player.completedLaps + 2);
  });

  it('red flag free swap bypasses the preparation requirement', () => {
    const { state, player } = pitState(1);
    state.phase = 'red_flag'; state.globalFlag = 'red';
    state.ruleset.allowFreeTyreChangeUnderRedFlag = true;
    const result = step(state, { commands: [box(state, player)] });
    expect(result.events.some(e => e.payload.issueType === 'unprepared')).toBe(false);
    expect(result.state.pitStopRecords.at(-1)!.wasRedFlagSwap).toBe(true);
    expect(result.state.pitStopRecords.at(-1)!.pitLossMs).toBe(0);
    expect(result.state.cars.find(c => c.driverId === player.driverId)!.pitCallIssuedAtMs).toBeNull();
  });

  it('serializes an executing prolonged stop and restores deterministic continuation', () => {
    const { state, player } = pitState(1);
    const entered = advanceBranchUntil(state, state.simulationTimeMs + 35_000, { commands: [box(state, player)] },
      (_s, events) => events.some(e => e.type === 'PIT_SERVICE_START')).state;
    const saved: RaceState = JSON.parse(JSON.stringify(entered));
    expect(untilExit(saved)).toEqual(untilExit(entered));
    const observation = buildPlayerObservation(entered);
    const branch = buildIsolatedBranchStateFromObservation(observation, enteredMeta(entered), 85374);
    const restored = branch.cars.find(c => c.driverId === player.driverId)!;
    const actual = entered.cars.find(c => c.driverId === player.driverId)!;
    expect(restored.pitTargetMs).toBe(actual.pitTargetMs);
    expect(restored.pitCallIssuedAtMs).toBe(actual.pitCallIssuedAtMs);
    expect(untilExit(branch).state.pitStopRecords.at(-1)!.serviceMs).toBe(actual.pitBoxServiceMs);
  });

  it('prediction reports actual branch service and authoritative net pit loss', () => {
    const { state, player, bundle } = pitState(1);
    const obs = buildPlayerObservation(state);
    const command = box(state, player);
    const branch = buildIsolatedBranchStateFromObservation(obs, bundle, 85374);
    const actual = untilExit(branch, [command]).state.pitStopRecords.at(-1)!;
    const prediction = predictPitRejoin(obs, bundle, { driverId: player.driverId, targetCompound: command.compound, sampleSeed: 85374 });
    expect(prediction.valid).toBe(true);
    expect(prediction.pitServiceMs).toBe(actual.serviceMs);
    expect(prediction.estimatedPitLossMs).toBe(actual.pitLossMs);
    expect(prediction.pitServiceMs).toBeGreaterThan(bundle.circuit.pitLane.baseServiceMs);
  });
});

function enteredMeta(state: RaceState) {
  return { circuit: state.circuit, season: state.season, ruleset: state.ruleset,
    drivers: { schemaVersion: 1, id: 'test', version: '1.0.0', seasonId: state.season.id, drivers: Object.values(state.drivers) } };
}

function wetState(seed: number, pace: CarState['paceMode'] = 'push') {
  const state = initialize(testBundle('wet_slick_aquaplaning'), seed);
  const car = state.cars.find(c => c.isPlayer)!;
  for (const other of state.cars) if (other !== car) other.status = 'retired';
  state.track.sectorWetness = [0.85, 0.85, 0.85];
  state.weather.rainIntensity = 1;
  position(state, car, 200);
  car.paceMode = pace;
  return { state, car };
}

describe('Wet slick aquaplaning', () => {
  it('probability increases with pace, wetness and lower wet skill, including actual seeded rolls', () => {
    expect(aquaplaningProbability(0.6, 0.38, 'push', 0.5)).toBeGreaterThan(aquaplaningProbability(0.6, 0.38, 'normal', 0.5));
    expect(aquaplaningProbability(0.6, 0.38, 'normal', 0.5)).toBeGreaterThan(aquaplaningProbability(0.6, 0.38, 'save', 0.5));
    expect(aquaplaningProbability(0.7, 0.38, 'normal', 0.5)).toBeGreaterThan(aquaplaningProbability(0.6, 0.38, 'normal', 0.5));
    expect(aquaplaningProbability(0.6, 0.38, 'normal', 0.2)).toBeGreaterThan(aquaplaningProbability(0.6, 0.38, 'normal', 0.8));
    let push = 0, save = 0;
    for (let seed = 1; seed <= 80; seed++) {
      push += Number(step(wetState(seed, 'push').state).events.some(e => e.type === 'AQUAPLANING'));
      save += Number(step(wetState(seed, 'save').state).events.some(e => e.type === 'AQUAPLANING'));
    }
    expect(push).toBeGreaterThan(save);
    expect(save).toBeGreaterThan(0);
  });

  it('checks each sector once, reduces speed without reversing, and restores ongoing slowdown', () => {
    let seed = 1;
    let fixture = wetState(seed);
    let first = step(fixture.state);
    while (!first.events.some(e => e.type === 'AQUAPLANING') && seed < 100) {
      fixture = wetState(++seed);
      first = step(fixture.state);
    }
    const car = first.state.cars.find(c => c.driverId === fixture.car.driverId)!;
    expect(car.aquaplaningRemainingMs).toBeGreaterThan(0);
    const control = structuredClone(fixture.state);
    control.ruleset.requiredCapabilities = control.ruleset.requiredCapabilities.filter(c => c !== 'wet_slick_aquaplaning');
    expect(car.lastSpeedMps).toBeLessThan(step(control).state.cars.find(c => c.driverId === car.driverId)!.lastSpeedMps * 0.5);
    let previous = car.totalDistanceM;
    const continued = advanceBranchUntil(first.state, first.state.simulationTimeMs + 3000, {}, (s) => {
      const current = s.cars.find(c => c.driverId === car.driverId)!;
      expect(current.totalDistanceM).toBeGreaterThanOrEqual(previous);
      previous = current.totalDistanceM;
      return false;
    });
    expect(continued.events.some(e => e.type === 'AQUAPLANING')).toBe(false);
    expect(advanceUntil(JSON.parse(JSON.stringify(first.state)), first.state.simulationTimeMs + 3000)).toEqual(continued);
    const branch = buildIsolatedBranchStateFromObservation(buildPlayerObservation(first.state), enteredMeta(first.state), 85374);
    const branchCar = branch.cars.find(c => c.driverId === car.driverId)!;
    expect(branchCar.aquaplaningRemainingMs).toBe(car.aquaplaningRemainingMs);
    expect(branchCar.aquaplaningCheckedKey).toBe(car.aquaplaningCheckedKey);
    expect(step(branch).events.some(e => e.type === 'AQUAPLANING')).toBe(false);
  });

  it('caps accumulated light damage and never retires the driver', () => {
    const { state, car } = wetState(44);
    state.ruleset.aquaplaningConfig = { maxCumulativeDamageMs: 300 };
    let current = state;
    for (let lap = 0; lap < 100; lap++) {
      const target = current.cars.find(c => c.driverId === car.driverId)!;
      target.completedLaps = lap;
      current.scheduledLaps = 200;
      position(current, target, 200);
      current = step(current).state;
      const after = current.cars.find(c => c.driverId === car.driverId)!;
      expect(after.damagePaceLossMs ?? 0).toBeLessThanOrEqual(300);
      expect(after.status).toBe('running');
    }
    expect(current.cars.find(c => c.driverId === car.driverId)!.damagePaceLossMs).toBe(300);
  });

  it.each(['I', 'W', 'safety_car', 'vsc'] as const)('does not roll for %s', (mode) => {
    const { state, car } = wetState(44);
    if (mode === 'I' || mode === 'W') car.tyre.compound = mode;
    else { state.phase = mode; state.globalFlag = mode === 'vsc' ? 'vsc' : 'sc'; }
    const result = advanceUntil(state, state.simulationTimeMs + 1000);
    expect(result.events.some(e => e.type === 'AQUAPLANING')).toBe(false);
    expect(Object.keys(result.state.rngState.streams).some(key => key.startsWith('aquaplaning:'))).toBe(false);
  });
});

describe('Advanced capability validation', () => {
  it('accepts new capabilities and rejects nonfinite or out-of-range configurations', () => {
    const bundle = testBundle('pit_crew_readiness');
    bundle.ruleset.requiredCapabilities.push('wet_slick_aquaplaning');
    expect(() => validateScenarioBundle(bundle)).not.toThrow();
    for (const invalid of [-1, Infinity, NaN, 120_001]) {
      bundle.circuit.pitLane.crewPrepLeadMs = invalid;
      expect(() => validateScenarioBundle(bundle)).toThrow('crewPrepLeadMs');
    }
    bundle.circuit.pitLane.crewPrepLeadMs = 0;
    bundle.ruleset.aquaplaningConfig = { wetnessThreshold: 1.1 };
    expect(() => validateScenarioBundle(bundle)).toThrow('wetnessThreshold');
  });

  it('validates VSC retirement targets and retires only once during runtime', () => {
    const bundle = testBundle('pit_crew_readiness');
    const victim = bundle.scenario.initialCars.find(c => !bundle.scenario.playerDriverIds.includes(c.driverId))!;
    const event = { id: 'vsc-retirement', kind: 'GLOBAL_VSC_ON' as const, atMs: bundle.scenario.takeoverTimeMs + 250,
      retireDriverId: victim.driverId, reason: '合成机械故障' };
    bundle.scenario.raceControlSchedule = [event];
    expect(() => validateScenarioBundle(bundle)).not.toThrow();
    const state = initialize(bundle, 1);
    const result = advanceUntil(state, state.simulationTimeMs + 1000);
    expect(result.state.phase).toBe('vsc');
    expect(result.state.cars.find(c => c.driverId === victim.driverId)!.status).toBe('retired');
    expect(result.events.filter(e => e.type === 'CAR_RETIRED')).toHaveLength(1);
    event.retireDriverId = 'unknown';
    expect(() => validateScenarioBundle(bundle)).toThrow('scheduled retirement');
    event.retireDriverId = victim.driverId;
    victim.retirementReason = 'already retired';
    expect(() => validateScenarioBundle(bundle)).toThrow('scheduled retirement');
  });
});
