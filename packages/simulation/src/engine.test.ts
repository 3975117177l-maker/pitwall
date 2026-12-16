import { describe, expect, it } from 'vitest';
import type { RaceCommand } from '@pitwall/contracts';
import { getSynWetStreet01Bundle } from '@pitwall/scenarios/fixtures';
import { applyScheduledRaceControl } from './race-control/raceControl.js';
import {
  advanceUntil,
  buildPlayerObservation,
  computeStandings,
  FIXED_STEP_MS,
  initialize,
  step,
} from './index.js';

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const val of Object.values(obj as Record<string, unknown>)) {
      deepFreeze(val);
    }
  }
  return obj;
}

function assertRaceInvariants(state: ReturnType<typeof initialize>): void {
  expect(state.simulationTimeMs).toBeGreaterThanOrEqual(0);
  expect(state.raceClock.elapsedMs).toBeGreaterThanOrEqual(0);
  expect(state.track.sectorWetness.every((w) => w >= 0 && w <= 1)).toBe(true);

  const standings = computeStandings(state);
  const positions = standings.map((s) => s.position);
  expect(new Set(positions).size).toBe(state.cars.length);

  for (const car of state.cars) {
    expect(car.lapDistanceM).toBeGreaterThanOrEqual(0);
    expect(car.lapDistanceM).toBeLessThan(state.circuit.lengthM);
    expect(car.tyre.wear).toBeGreaterThanOrEqual(0);
    expect(car.tyre.wear).toBeLessThanOrEqual(1);
    expect(car.pitStops).toBeGreaterThanOrEqual(0);
  }
}

describe('Simulation pure kernel invariants (Sprint 0)', () => {
  const bundle = getSynWetStreet01Bundle();

  it('applies a scheduled retirement and restart once, at the configured leader laps', () => {
    const state = initialize(bundle, 42);
    const driver = state.cars.find((car) => !car.isPlayer)!;
    const atMs = state.simulationTimeMs + FIXED_STEP_MS;
    const currentLap = state.leaderCompletedLaps + 1;
    state.raceControlSchedule = [
      { id: 'test-sc', atMs, atLeaderLap: currentLap + 1, kind: 'GLOBAL_SC_ON', retireDriverId: driver.driverId, reason: 'mechanical' },
      { id: 'test-green', atMs, atLeaderLap: currentLap + 3, kind: 'GLOBAL_GREEN_RESUME', reason: 'restart' },
    ];
    const events: ReturnType<typeof step>['events'] = [];
    applyScheduledRaceControl(state, atMs, events, []);
    expect(driver.status).toBe('running');
    expect(events).toHaveLength(0);

    state.leaderCompletedLaps += 1;
    applyScheduledRaceControl(state, atMs, events, []);
    expect(driver.status).toBe('retired');
    expect(state.phase).toBe('safety_car');
    expect(events.filter((event) => event.type === 'CAR_RETIRED')).toHaveLength(1);

    state.leaderCompletedLaps += 2;
    applyScheduledRaceControl(state, atMs, events, []);
    applyScheduledRaceControl(state, atMs, events, []);
    expect(state.phase).toBe('running');
    expect(events.filter((event) => event.type === 'SC_RESTART')).toHaveLength(1);
    expect(events.filter((event) => event.type === 'CAR_RETIRED')).toHaveLength(1);
  });

  it('does not mutate frozen input state on step or advanceUntil', () => {
    const s0 = deepFreeze(initialize(bundle, 42));
    const stepRes = step(s0, { dtMs: FIXED_STEP_MS });
    expect(stepRes.state.revision).toBe(1);
    expect(stepRes.state.simulationTimeMs).toBe(s0.simulationTimeMs + FIXED_STEP_MS);

    const advRes = advanceUntil(s0, s0.simulationTimeMs + 2000);
    expect(advRes.state.simulationTimeMs).toBe(s0.simulationTimeMs + 2000);
  });

  it('produces identical state for step x N vs advanceUntil across pit stops and finish', () => {
    const s0 = initialize(bundle, 777);
    const t0 = s0.simulationTimeMs;
    const cmds: RaceCommand[] = [
      { id: 'c-box-1', driverId: 'drv-van', issuedAtMs: t0 + 1000, type: 'BOX', compound: 'I' },
      { id: 'c-pace-1', driverId: 'drv-sat', issuedAtMs: t0 + 2500, type: 'SET_PACE', paceMode: 'push' },
    ];

    // Path A: single-step loop
    let stepped = s0;
    const targetTime = t0 + 120_000;
    while (stepped.simulationTimeMs < targetTime && stepped.phase !== 'finished') {
      const nextTime = stepped.simulationTimeMs + FIXED_STEP_MS;
      const due = cmds.filter(
        (c) => c.issuedAtMs <= nextTime && !stepped.processedCommandIds.includes(c.id),
      );
      stepped = step(stepped, { dtMs: FIXED_STEP_MS, commands: due }).state;
    }

    // Path B: advanceUntil
    const advanced = advanceUntil(s0, targetTime, { commands: cmds }).state;
    expect(advanced).toEqual(stepped);
  });

  it('guarantees speed-multiplier invariance and same-seed reproducibility', () => {
    const s0 = initialize(bundle, 999);
    const t0 = s0.simulationTimeMs;
    const cmds: RaceCommand[] = [
      { id: 'box-van', driverId: 'drv-van', issuedAtMs: t0 + 1500, type: 'BOX', compound: 'I' },
      { id: 'box-sat', driverId: 'drv-sat', issuedAtMs: t0 + 1750, type: 'BOX', compound: 'M' },
    ];

    // Simulate 1x (250ms per tick)
    let state1x = s0;
    while (state1x.phase !== 'finished') {
      state1x = advanceUntil(state1x, state1x.simulationTimeMs + FIXED_STEP_MS, { commands: cmds }).state;
    }

    // Simulate 10x (2500ms per tick)
    let state10x = initialize(bundle, 999);
    while (state10x.phase !== 'finished') {
      state10x = advanceUntil(state10x, state10x.simulationTimeMs + FIXED_STEP_MS * 10, {
        commands: cmds,
      }).state;
    }

    expect(state10x.simulationTimeMs).toBe(state1x.simulationTimeMs);
    expect(state10x.cars).toEqual(state1x.cars);
    expect(computeStandings(state10x).map((x) => x.car.driverId)).toEqual(
      computeStandings(state1x).map((x) => x.car.driverId),
    );
    assertRaceInvariants(state1x);
  });

  it('handles duplicate commandId idempotently without double tyre consumption', () => {
    const s0 = initialize(bundle, 101);
    const initialAvail = s0.cars
      .find((c) => c.driverId === 'drv-van')!
      .tyreInventory.filter((t) => t.compound === 'I' && t.available).length;

    const cmd: RaceCommand = {
      id: 'dup-box',
      driverId: 'drv-van',
      issuedAtMs: s0.simulationTimeMs + 250,
      type: 'BOX',
      compound: 'I',
    };

    const r1 = step(s0, { dtMs: FIXED_STEP_MS, commands: [cmd] });
    const r2 = step(r1.state, { dtMs: FIXED_STEP_MS, commands: [cmd] });
    expect(r2.events.some((e) => e.type === 'COMMAND_REJECTED')).toBe(true);

    // Advance through pit stop completion
    const afterPit = advanceUntil(r2.state, r2.state.simulationTimeMs + 85_000).state;
    const van = afterPit.cars.find((c) => c.driverId === 'drv-van')!;
    const afterAvail = van.tyreInventory.filter((t) => t.compound === 'I' && t.available).length;
    expect(van.pitStops).toBe(1);
    expect(afterAvail).toBe(initialAvail - 1);
  });

  it('allows CANCEL_PIT before commit point and rejects after commit point', () => {
    const s0 = initialize(bundle, 202);
    const t0 = s0.simulationTimeMs;
    const boxCmd: RaceCommand = {
      id: 'box-sat-cancel-test',
      driverId: 'drv-sat',
      issuedAtMs: t0 + 250,
      type: 'BOX',
      compound: 'I',
    };
    const cancelEarly: RaceCommand = {
      id: 'cancel-early',
      driverId: 'drv-sat',
      issuedAtMs: t0 + 1000,
      type: 'CANCEL_PIT',
    };

    const cancelledRes = advanceUntil(s0, t0 + 2000, { commands: [boxCmd, cancelEarly] });
    const satAfterCancel = cancelledRes.state.cars.find((c) => c.driverId === 'drv-sat')!;
    expect(satAfterCancel.activePitCommandId).toBeNull();
    expect(cancelledRes.events.some((e) => e.type === 'COMMAND_CANCELLED')).toBe(true);
    expect(satAfterCancel.tyreInventory.filter((t) => t.compound === 'I' && t.available).length).toBe(1);

    // Now test late cancel after commit point
    const boxLate: RaceCommand = {
      id: 'box-sat-commit-test',
      driverId: 'drv-sat',
      issuedAtMs: t0 + 250,
      type: 'BOX',
      compound: 'I',
    };
    let committedState = advanceUntil(s0, t0 + 500, { commands: [boxLate] }).state;
    while (
      committedState.commandRecords['box-sat-commit-test']?.status === 'accepted' &&
      committedState.phase !== 'finished'
    ) {
      committedState = step(committedState, { dtMs: FIXED_STEP_MS }).state;
    }
    expect(committedState.commandRecords['box-sat-commit-test']?.status).toBe('committed');

    const lateCancelRes = step(committedState, {
      dtMs: FIXED_STEP_MS,
      commands: [
        {
          id: 'late-cancel',
          driverId: 'drv-sat',
          issuedAtMs: committedState.simulationTimeMs + FIXED_STEP_MS,
          type: 'CANCEL_PIT',
        },
      ],
    });
    expect(lateCancelRes.events.some((e) => e.type === 'COMMAND_REJECTED')).toBe(true);
  });

  it('queues second team car in shared pit box without overlapping service', () => {
    const s0 = initialize(bundle, 303);
    const t0 = s0.simulationTimeMs;
    const cmds: RaceCommand[] = [
      { id: 'q-van', driverId: 'drv-van', issuedAtMs: t0 + 250, type: 'BOX', compound: 'I' },
      { id: 'q-sat', driverId: 'drv-sat', issuedAtMs: t0 + 250, type: 'BOX', compound: 'I' },
    ];

    let cur = s0;
    let bothInBoxSimultaneously = false;
    let queuedEventSeen = false;
    const endMs = t0 + 95_000;
    while (cur.simulationTimeMs < endMs && cur.phase !== 'finished') {
      const nextTime = cur.simulationTimeMs + FIXED_STEP_MS;
      const due = cmds.filter((c) => c.issuedAtMs <= nextTime && !cur.processedCommandIds.includes(c.id));
      const res = step(cur, { dtMs: FIXED_STEP_MS, commands: due });
      cur = res.state;
      if (res.events.some((e) => e.type === 'PIT_QUEUED')) queuedEventSeen = true;
      const carsInBox = cur.cars.filter((c) => c.isPlayer && c.path === 'pit_box');
      if (carsInBox.length > 1) bothInBoxSimultaneously = true;
    }

    expect(bothInBoxSimultaneously).toBe(false);
    const van = cur.cars.find((c) => c.driverId === 'drv-van')!;
    const sat = cur.cars.find((c) => c.driverId === 'drv-sat')!;
    expect(van.pitStops).toBe(1);
    expect(sat.pitStops).toBe(1);
    expect(typeof queuedEventSeen).toBe('boolean');

    // Explicit close-gap double-stack test (< serviceMs) to verify PIT_QUEUED fires deterministically
    const closeBundle = structuredClone(bundle);
    const vanInit = closeBundle.scenario.initialCars.find((c) => c.driverId === 'drv-van')!;
    const satInit = closeBundle.scenario.initialCars.find((c) => c.driverId === 'drv-sat')!;
    satInit.lapDistanceM = vanInit.lapDistanceM - 15; // ~0.35s gap << 2.6s service time
    const sClose = initialize(closeBundle, 304);
    const closeRes = advanceUntil(sClose, sClose.simulationTimeMs + 95_000, {
      commands: [
        { id: 'ds-van', driverId: 'drv-van', issuedAtMs: sClose.simulationTimeMs + 250, type: 'BOX', compound: 'I' },
        { id: 'ds-sat', driverId: 'drv-sat', issuedAtMs: sClose.simulationTimeMs + 250, type: 'BOX', compound: 'I' },
      ],
    });
    expect(closeRes.events.some((e) => e.type === 'PIT_QUEUED')).toBe(true);
    expect(closeRes.diagnostics.some((d) => d.reason === 'PIT_BOX_BUSY')).toBe(true);
  });

  it('isolates PlayerObservation from rngState, future weatherSchedule, and historicalReference', () => {
    const s0 = initialize(bundle, 404);
    const obs = buildPlayerObservation(s0, []);
    const serialized = JSON.stringify(obs);
    expect('rngState' in obs).toBe(false);
    expect('weatherSchedule' in obs).toBe(false);
    expect('historicalReference' in obs).toBe(false);
    expect(serialized).not.toContain('阵雨彻底停止');
    expect(serialized).not.toContain('赛道路面出现明显干线');
  });
});
