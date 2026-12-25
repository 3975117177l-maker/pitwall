import { describe, expect, it } from 'vitest';
import type { CarState, RaceCommand, RaceState } from '@pitwall/contracts';
import { getSynDryHighspeed01Bundle } from '@pitwall/scenarios/fixtures';
import {
  advanceBranchUntil,
  advanceUntil,
  buildIsolatedBranchStateFromObservation,
  buildPlayerObservation,
  computeStandings,
  FIXED_STEP_MS,
  initialize,
  step,
} from './index.js';

function makeCleanBundle(withCrewReadiness = false) {
  const bundle = getSynDryHighspeed01Bundle();
  bundle.ruleset.requiredCapabilities = bundle.ruleset.requiredCapabilities.filter(
    (c) => c !== 'rival_strategy_ai',
  );
  if (withCrewReadiness && !bundle.ruleset.requiredCapabilities.includes('pit_crew_readiness')) {
    bundle.ruleset.requiredCapabilities.push('pit_crew_readiness');
  }
  bundle.scenario.raceControlSchedule = [];
  bundle.scenario.weatherSchedule = [];
  bundle.scenario.incidentConfig = { enabled: false };
  bundle.scenario.scheduledLaps = 10;
  bundle.circuit.pitLane.slowStopProb = 0;
  bundle.circuit.pitLane.severeStopProb = 0;
  bundle.circuit.pitLane.normalSigmaMs = 0;
  return bundle;
}

function positionCar(state: RaceState, car: CarState, lapDistanceM: number, completedLaps = car.completedLaps) {
  car.completedLaps = completedLaps;
  car.lapDistanceM = lapDistanceM;
  car.totalDistanceM = completedLaps * state.circuit.lengthM + lapDistanceM;
  car.sectorIndex =
    state.circuit.sectors.find((s) => lapDistanceM >= s.startM && lapDistanceM < s.endM)?.index ?? 3;
}

function setupSoloPitState(distanceBeforeCommit: number, withCrewReadiness = false) {
  const bundle = makeCleanBundle(withCrewReadiness);
  const state = initialize(bundle, 12345);
  const player = state.cars.find((c) => c.isPlayer)!;
  for (const car of state.cars) {
    if (car.driverId !== player.driverId) car.status = 'retired';
  }
  positionCar(state, player, state.circuit.pitLane.commitPointM - distanceBeforeCommit);
  return { bundle, state, player };
}

function boxCmd(state: RaceState, car: CarState, id = 'box-cmd'): RaceCommand {
  const compound = car.tyreInventory.find((s) => s.available && s.compound !== car.tyre.compound)?.compound ??
    car.tyreInventory.find((s) => s.available)!.compound;
  return {
    id,
    driverId: car.driverId,
    issuedAtMs: state.simulationTimeMs,
    type: 'BOX',
    compound,
  };
}

describe('R1.1 COMPLETE_MANUAL_PIT & unsafe release (+5s penalty)', () => {
  it('writes exact serviceMs into pitTargetMs and PitStopRecord.serviceMs when submitted during pit_entry (even with pit_crew_readiness)', () => {
    const { state, player } = setupSoloPitState(10, true);
    const entered = advanceBranchUntil(
      state,
      state.simulationTimeMs + 30_000,
      { commands: [boxCmd(state, player)] },
      (_s, events) => events.some((e) => e.type === 'PIT_ENTRY'),
    );
    const entryCar = entered.state.cars.find((c) => c.driverId === player.driverId)!;
    expect(entryCar.path).toBe('pit_entry');

    const manualCmd: RaceCommand = {
      id: 'manual-pit-entry',
      driverId: player.driverId,
      issuedAtMs: entered.state.simulationTimeMs,
      type: 'COMPLETE_MANUAL_PIT',
      serviceMs: 2150,
    };
    const recorded = step(entered.state, { dtMs: 0, commands: [manualCmd] });
    expect(recorded.events.some((e) => e.type === 'COMMAND_ACCEPTED')).toBe(true);
    expect(recorded.state.commandRecords['manual-pit-entry']?.serviceMs).toBe(2150);

    const boxStart = advanceBranchUntil(
      recorded.state,
      recorded.state.simulationTimeMs + 30_000,
      {},
      (_s, events) => events.some((e) => e.type === 'PIT_SERVICE_START'),
    );
    const boxCar = boxStart.state.cars.find((c) => c.driverId === player.driverId)!;
    expect(boxCar.path).toBe('pit_box');
    expect(boxCar.pitTargetMs).toBe(2150);
    expect(boxCar.pitBoxServiceMs).toBe(2150);
    expect(boxStart.events.some((e) => e.payload.issueType === 'unprepared')).toBe(false);

    const exited = advanceBranchUntil(
      boxStart.state,
      boxStart.state.simulationTimeMs + 30_000,
      {},
      (_s, events) => events.some((e) => e.type === 'PIT_EXIT'),
    );
    const rec = exited.state.pitStopRecords.at(-1)!;
    expect(rec.serviceMs).toBe(2150);
    expect(rec.unsafeRelease).toBeUndefined();
    expect(rec.penaltyMs).toBeUndefined();

    const exitedCar = exited.state.cars.find((c) => c.driverId === player.driverId)!;
    expect(exitedCar.manualPitServiceMs).toBeUndefined();
    expect(exitedCar.manualPitUnsafeRelease).toBeUndefined();
  });

  it('writes exact serviceMs when submitted during pit_lane (queued behind teammate)', () => {
    const { state, player } = setupSoloPitState(10);
    const teammate = state.cars.find((c) => c.isPlayer && c.driverId !== player.driverId)!;
    teammate.status = 'running';
    positionCar(state, teammate, player.lapDistanceM - 20);

    const queued = advanceBranchUntil(
      state,
      state.simulationTimeMs + 40_000,
      { commands: [boxCmd(state, player, 'box-1'), boxCmd(state, teammate, 'box-2')] },
      (_s, events) => events.some((e) => e.type === 'PIT_QUEUED'),
    );
    const queuedCar = queued.state.cars.find((c) => c.driverId === teammate.driverId)!;
    expect(queuedCar.path).toBe('pit_lane');

    const withManual = step(queued.state, {
      dtMs: 0,
      commands: [
        {
          id: 'manual-pit-lane',
          driverId: teammate.driverId,
          issuedAtMs: queued.state.simulationTimeMs,
          type: 'COMPLETE_MANUAL_PIT',
          serviceMs: 2345,
        },
      ],
    });
    expect(withManual.state.commandRecords['manual-pit-lane']?.status).toBe('completed');

    const finishedStops = advanceUntil(withManual.state, withManual.state.simulationTimeMs + 40_000);
    const teammateRec = finishedStops.state.pitStopRecords.find(
      (r) => r.driverId === teammate.driverId && r.source === 'simulated',
    )!;
    expect(teammateRec.serviceMs).toBe(2345);
  });

  it('overrides pitTargetMs and PitStopRecord.serviceMs when submitted during pit_box', () => {
    const { state, player } = setupSoloPitState(10);
    const inBox = advanceBranchUntil(
      state,
      state.simulationTimeMs + 40_000,
      { commands: [boxCmd(state, player)] },
      (_s, events) => events.some((e) => e.type === 'PIT_SERVICE_START'),
    );
    const boxCar = inBox.state.cars.find((c) => c.driverId === player.driverId)!;
    expect(boxCar.path).toBe('pit_box');
    expect(boxCar.pitTargetMs).not.toBe(3950);

    const updated = step(inBox.state, {
      dtMs: 0,
      commands: [
        {
          id: 'manual-pit-box',
          driverId: player.driverId,
          issuedAtMs: inBox.state.simulationTimeMs,
          type: 'COMPLETE_MANUAL_PIT',
          serviceMs: 3950,
        },
      ],
    });
    const updatedCar = updated.state.cars.find((c) => c.driverId === player.driverId)!;
    expect(updatedCar.pitTargetMs).toBe(3950);
    expect(updatedCar.pitBoxServiceMs).toBe(3950);
    expect(updatedCar.pitBoxIsSlow).toBe(true);

    const exited = advanceBranchUntil(
      updated.state,
      updated.state.simulationTimeMs + 40_000,
      {},
      (_s, events) => events.some((e) => e.type === 'PIT_EXIT'),
    );
    const rec = exited.state.pitStopRecords.at(-1)!;
    expect(rec.serviceMs).toBe(3950);
    expect(rec.isSlowStop).toBe(true);
  });

  it('rejects duplicate COMPLETE_MANUAL_PIT for the same stop and invalid path/serviceMs/rival commands', () => {
    const { state, player } = setupSoloPitState(200);
    const rival = state.cars.find((c) => !c.isPlayer)!;

    // On track -> rejected
    const onTrackReject = step(state, {
      dtMs: 0,
      commands: [
        {
          id: 'reject-track',
          driverId: player.driverId,
          issuedAtMs: state.simulationTimeMs,
          type: 'COMPLETE_MANUAL_PIT',
          serviceMs: 2200,
        },
      ],
    });
    expect(onTrackReject.state.commandRecords['reject-track']?.status).toBe('rejected');

    // Rival car -> rejected
    const rivalReject = step(state, {
      dtMs: 0,
      commands: [
        {
          id: 'reject-rival',
          driverId: rival.driverId,
          issuedAtMs: state.simulationTimeMs,
          type: 'COMPLETE_MANUAL_PIT',
          serviceMs: 2200,
        },
      ],
    });
    expect(rivalReject.state.commandRecords['reject-rival']?.status).toBe('rejected');

    // Enter pit_entry
    const entered = advanceBranchUntil(
      state,
      state.simulationTimeMs + 30_000,
      { commands: [boxCmd(state, player)] },
      (_s, events) => events.some((e) => e.type === 'PIT_ENTRY'),
    );

    // Out-of-range serviceMs -> rejected
    const badService = step(entered.state, {
      dtMs: 0,
      commands: [
        {
          id: 'reject-range',
          driverId: player.driverId,
          issuedAtMs: entered.state.simulationTimeMs,
          type: 'COMPLETE_MANUAL_PIT',
          serviceMs: 500,
        },
      ],
    });
    expect(badService.state.commandRecords['reject-range']?.status).toBe('rejected');

    // First valid submission -> completed
    const first = step(entered.state, {
      dtMs: 0,
      commands: [
        {
          id: 'first-manual',
          driverId: player.driverId,
          issuedAtMs: entered.state.simulationTimeMs,
          type: 'COMPLETE_MANUAL_PIT',
          serviceMs: 2250,
        },
      ],
    });
    expect(first.state.commandRecords['first-manual']?.status).toBe('completed');

    // Duplicate submission in same stop -> rejected
    const dup = step(first.state, {
      dtMs: 0,
      commands: [
        {
          id: 'dup-manual',
          driverId: player.driverId,
          issuedAtMs: first.state.simulationTimeMs,
          type: 'COMPLETE_MANUAL_PIT',
          serviceMs: 1900,
        },
      ],
    });
    expect(dup.state.commandRecords['dup-manual']?.status).toBe('rejected');
    expect(dup.state.cars.find((c) => c.driverId === player.driverId)!.manualPitServiceMs).toBe(2250);
  });

  it('applies +5s unsafe release penalty to CarState, CarStandingView, PitStopRecord, finishTimeMs, and final classification', () => {
    const bundle = makeCleanBundle();
    const state = initialize(bundle, 12345);
    const player = state.cars.find((c) => c.isPlayer)!;
    const rival = state.cars.find((c) => !c.isPlayer)!;
    for (const car of state.cars) {
      if (car.driverId !== player.driverId && car.driverId !== rival.driverId) {
        car.status = 'retired';
      }
    }

    // Put player in pit_entry on lap 0
    positionCar(state, player, state.circuit.pitLane.commitPointM - 10, 0);
    positionCar(state, rival, 100, 0);

    const entered = advanceBranchUntil(
      state,
      state.simulationTimeMs + 30_000,
      { commands: [boxCmd(state, player)] },
      (_s, events) => events.some((e) => e.type === 'PIT_ENTRY'),
    );

    const penalized = step(entered.state, {
      dtMs: 0,
      commands: [
        {
          id: 'manual-unsafe',
          driverId: player.driverId,
          issuedAtMs: entered.state.simulationTimeMs,
          type: 'COMPLETE_MANUAL_PIT',
          serviceMs: 2100,
          unsafeRelease: true,
        },
      ],
    });

    expect(penalized.events.some((e) => e.type === 'RULE_WARNING' && e.driverId === player.driverId)).toBe(true);
    expect(penalized.diagnostics.some((d) => d.reason === 'PIT_UNSAFE_RELEASE')).toBe(true);
    const penCar = penalized.state.cars.find((c) => c.driverId === player.driverId)!;
    expect(penCar.timePenaltyMs).toBe(5000);

    const obs = buildPlayerObservation(penalized.state);
    expect(obs.cars.find((c) => c.driverId === player.driverId)?.timePenaltyMs).toBe(5000);

    const branch = buildIsolatedBranchStateFromObservation(
      obs,
      {
        circuit: penalized.state.circuit,
        season: penalized.state.season,
        ruleset: penalized.state.ruleset,
        drivers: {
          schemaVersion: 1,
          id: 'test',
          version: '1.0.0',
          seasonId: penalized.state.season.id,
          drivers: Object.values(penalized.state.drivers),
        },
      },
      999,
    );
    expect(branch.cars.find((c) => c.driverId === player.driverId)?.timePenaltyMs).toBe(5000);

    const exited = advanceBranchUntil(
      penalized.state,
      penalized.state.simulationTimeMs + 40_000,
      {},
      (_s, events) => events.some((e) => e.type === 'PIT_EXIT'),
    );
    const pitRec = exited.state.pitStopRecords.at(-1)!;
    expect(pitRec.serviceMs).toBe(2100);
    expect(pitRec.unsafeRelease).toBe(true);
    expect(pitRec.penaltyMs).toBe(5000);

    // Position both cars right before final lap finish line: player leads rival by ~1.5s (~120m)
    const finState = structuredClone(exited.state);
    finState.scheduledLaps = 3;
    const fPlayer = finState.cars.find((c) => c.driverId === player.driverId)!;
    const fRival = finState.cars.find((c) => c.driverId === rival.driverId)!;
    positionCar(finState, fPlayer, finState.circuit.lengthM - 150, 2);
    positionCar(finState, fRival, finState.circuit.lengthM - 270, 2);

    const finished = advanceBranchUntil(
      finState,
      finState.simulationTimeMs + 30_000,
      {},
      (s) => s.phase === 'finished',
    );
    expect(finished.state.phase).toBe('finished');

    const finalPlayer = finished.state.cars.find((c) => c.driverId === player.driverId)!;
    const finalRival = finished.state.cars.find((c) => c.driverId === rival.driverId)!;
    expect(finalPlayer.finishTimeMs!).toBeGreaterThan(finalRival.finishTimeMs!);

    const standings = computeStandings(finished.state);
    expect(standings[0]!.car.driverId).toBe(rival.driverId);
    expect(standings[1]!.car.driverId).toBe(player.driverId);
    expect(standings[1]!.gapToLeaderMs).toBe(
      Math.round(finalPlayer.finishTimeMs! - finalRival.finishTimeMs!),
    );
  });
});

describe('R1.4 dtMs === 0 paused command execution', () => {
  it('executes due commands and increments revision without advancing clock, physics, or RNG', () => {
    const bundle = makeCleanBundle();
    const state = initialize(bundle, 777);
    const player = state.cars.find((c) => c.isPlayer)!;
    const snapshotBefore = structuredClone(state);

    const commands: RaceCommand[] = [
      {
        id: 'paused-pace',
        driverId: player.driverId,
        issuedAtMs: state.simulationTimeMs,
        type: 'SET_PACE',
        paceMode: 'push',
      },
      {
        id: 'paused-ers',
        driverId: player.driverId,
        issuedAtMs: state.simulationTimeMs,
        type: 'SET_ERS',
        ersMode: 'overtake',
      },
      {
        id: 'future-fuel-ignored',
        driverId: player.driverId,
        issuedAtMs: state.simulationTimeMs + FIXED_STEP_MS,
        type: 'SET_FUEL',
        fuelMode: 'save',
      },
    ];

    const res = step(state, { dtMs: 0, commands });
    expect(res.state.revision).toBe(snapshotBefore.revision + 1);
    expect(res.state.simulationTimeMs).toBe(snapshotBefore.simulationTimeMs);
    expect(res.state.raceClock).toEqual(snapshotBefore.raceClock);
    expect(res.state.weather).toEqual(snapshotBefore.weather);
    expect(res.state.track).toEqual(snapshotBefore.track);
    expect(res.state.rngState).toEqual(snapshotBefore.rngState);
    expect(res.state.rivalPendingCommands).toEqual(snapshotBefore.rivalPendingCommands);

    const updatedPlayer = res.state.cars.find((c) => c.driverId === player.driverId)!;
    const beforePlayer = snapshotBefore.cars.find((c) => c.driverId === player.driverId)!;
    expect(updatedPlayer.paceMode).toBe('push');
    expect(updatedPlayer.ersMode).toBe('overtake');
    expect(updatedPlayer.fuelMode).toBe(beforePlayer.fuelMode);
    expect(updatedPlayer.lapDistanceM).toBe(beforePlayer.lapDistanceM);
    expect(updatedPlayer.totalDistanceM).toBe(beforePlayer.totalDistanceM);
    expect(updatedPlayer.tyre.wear).toBe(beforePlayer.tyre.wear);
    expect(updatedPlayer.tyre.ageLaps).toBe(beforePlayer.tyre.ageLaps);
    expect(updatedPlayer.fuelRemainingKg).toBe(beforePlayer.fuelRemainingKg);
    expect(updatedPlayer.ersEnergyPct).toBe(beforePlayer.ersEnergyPct);

    // No-op when dtMs === 0 and no due commands exist
    const noop = step(res.state, {
      dtMs: 0,
      commands: [
        {
          id: 'still-future',
          driverId: player.driverId,
          issuedAtMs: res.state.simulationTimeMs + 1,
          type: 'SET_FUEL',
          fuelMode: 'save',
        },
      ],
    });
    expect(noop.state.revision).toBe(res.state.revision);
    expect(noop.events).toHaveLength(0);
  });
});
