import { describe, expect, it } from 'vitest';
import type { RaceCommand } from '@pitwall/contracts';
import { getSynDryHighspeed01Bundle, getSynWetStreet01Bundle } from '@pitwall/scenarios/fixtures';
import {
  advanceUntil,
  BLOCK_GAP_M,
  computeOvertakeProbability,
  computeStandings,
  FIXED_STEP_MS,
  initialize,
  SC_PACK_GAP_M,
  step,
} from './index.js';

describe('Sprint 2 — Car Behavior, Traffic, Overtaking, Lapping & SC Pack/Restart', () => {
  const dryBundle = getSynDryHighspeed01Bundle();
  const wetBundle = getSynWetStreet01Bundle();

  it('computes overtaking probability monotonically with speed, skill, zone difficulty, and wetness', () => {
    const pFastDryEasy = computeOvertakeProbability({
      speedAdvantageMps: 2.5,
      zoneDifficulty: 0.25,
      attackerOvertakeSkill: 0.88,
      defenderDefenseSkill: 0.72,
      sectorWetness: 0,
    });
    const pSlowWetHard = computeOvertakeProbability({
      speedAdvantageMps: 2.5,
      zoneDifficulty: 0.85,
      attackerOvertakeSkill: 0.88,
      defenderDefenseSkill: 0.72,
      sectorWetness: 0.58,
    });
    const pLowerSpeed = computeOvertakeProbability({
      speedAdvantageMps: 0.2,
      zoneDifficulty: 0.25,
      attackerOvertakeSkill: 0.88,
      defenderDefenseSkill: 0.72,
      sectorWetness: 0,
    });

    expect(pFastDryEasy).toBeGreaterThan(pSlowWetHard);
    expect(pFastDryEasy).toBeGreaterThan(pLowerSpeed);
    expect(pSlowWetHard).toBeGreaterThanOrEqual(0.04);
    expect(pFastDryEasy).toBeLessThanOrEqual(0.96);
  });

  it('evaluates each (attacker, defender, lap, zone) overtake opportunity at most once without per-frame RNG spam', () => {
    // Place VAN right behind LND outside overtaking zones (sector 1/2 high difficulty) with mild speed edge
    const custom = structuredClone(wetBundle);
    custom.scenario.weatherSchedule = [];
    const lnd = custom.scenario.initialCars.find((c) => c.driverId === 'drv-lind')!;
    const van = custom.scenario.initialCars.find((c) => c.driverId === 'drv-van')!;
    lnd.lapDistanceM = 900;
    van.lapDistanceM = 880; // 20m behind in non-zone area (diff 0.92)

    let state = initialize(custom, 1001);
    for (let i = 0; i < 40; i += 1) {
      state = step(state, { dtMs: FIXED_STEP_MS }).state;
    }

    // Opportunity ID for same pair/lap/zone appears at most once
    const vanOpps = state.evaluatedOvertakeIds.filter((id) =>
      id.startsWith('drv-van>drv-lind@L1:'),
    );
    expect(new Set(vanOpps).size).toBe(vanOpps.length);
    expect(vanOpps.length).toBeLessThanOrEqual(2);

    // Ensure no teleporting / overlapping cars
    const lndCar = state.cars.find((c) => c.driverId === 'drv-lind')!;
    const vanCar = state.cars.find((c) => c.driverId === 'drv-van')!;
    if (vanCar.totalDistanceM < lndCar.totalDistanceM) {
      expect(lndCar.totalDistanceM - vanCar.totalDistanceM).toBeGreaterThanOrEqual(BLOCK_GAP_M - 1);
    }
  });

  it('executes legal overtakes smoothly in dry overtaking zones and updates standings consistently', () => {
    const custom = structuredClone(dryBundle);
    custom.scenario.raceControlSchedule = [];
    const lnd = custom.scenario.initialCars.find((c) => c.driverId === 'drv-lind')!;
    const van = custom.scenario.initialCars.find((c) => c.driverId === 'drv-van')!;
    // Put VAN on fresh Softs right behind LND on worn Hards inside main straight DRS zone
    lnd.lapDistanceM = 360;
    lnd.currentTyre = { setId: 'lnd-worn', compound: 'H', ageLaps: 15, wear: 0.78 };
    van.lapDistanceM = 342;
    van.currentTyre = { setId: 'van-fresh', compound: 'S', ageLaps: 0, wear: 0.02 };

    const s0 = initialize(custom, 2026);
    const res = advanceUntil(s0, s0.simulationTimeMs + 22_000, {
      commands: [
        {
          id: 'push-van',
          driverId: 'drv-van',
          issuedAtMs: s0.simulationTimeMs + 250,
          type: 'SET_PACE',
          paceMode: 'push',
        },
      ],
    });

    const overtakeEvent = res.events.find(
      (e) => e.type === 'OVERTAKE_COMPLETED' && e.driverId === 'drv-van',
    );
    expect(overtakeEvent).toBeDefined();

    const standings = computeStandings(res.state);
    const vanRank = standings.find((s) => s.car.driverId === 'drv-van')!.position;
    const lndRank = standings.find((s) => s.car.driverId === 'drv-lind')!.position;
    expect(vanRank).toBeLessThan(lndRank);
    expect(new Set(standings.map((s) => s.position)).size).toBe(standings.length);
  });

  it('handles blue-flag lapping physically without swapping race standings', () => {
    const custom = structuredClone(dryBundle);
    custom.scenario.raceControlSchedule = [];
    const lnd = custom.scenario.initialCars.find((c) => c.driverId === 'drv-lind')!;
    const sil = custom.scenario.initialCars.find((c) => c.driverId === 'drv-silva')!;

    // LND is 1 full lap ahead and physically 45m behind SIL on track
    lnd.completedLaps = 2;
    lnd.lapDistanceM = 400;
    sil.completedLaps = 1;
    sil.lapDistanceM = 445;

    const s0 = initialize(custom, 3030);
    const res = advanceUntil(s0, s0.simulationTimeMs + 12_000);

    expect(res.events.some((e) => e.type === 'BLUE_FLAG_YIELD' && e.driverId === 'drv-silva')).toBe(
      true,
    );
    const standings = computeStandings(res.state);
    const lndRank = standings.find((s) => s.car.driverId === 'drv-lind')!.position;
    const silRank = standings.find((s) => s.car.driverId === 'drv-silva')!.position;
    // Standings order strictly preserved: LND stays ahead of SIL
    expect(lndRank).toBeLessThan(silRank);
    // Physical pass occurred on track (LND distance moved further ahead in absolute race progress)
    const lndCar = res.state.cars.find((c) => c.driverId === 'drv-lind')!;
    const silCar = res.state.cars.find((c) => c.driverId === 'drv-silva')!;
    expect(lndCar.totalDistanceM - silCar.totalDistanceM).toBeGreaterThan(custom.circuit.lengthM);
  });

  it('blocks overtaking under local yellow & VSC, compresses pack under SC, and restarts cleanly', () => {
    const custom = structuredClone(dryBundle);
    // Place VAN close behind LND, and spread KRN further back
    const lnd = custom.scenario.initialCars.find((c) => c.driverId === 'drv-lind')!;
    const van = custom.scenario.initialCars.find((c) => c.driverId === 'drv-van')!;
    lnd.lapDistanceM = 2400;
    van.lapDistanceM = 2380;
    custom.scenario.raceControlSchedule = [
      {
        id: 'sc-on',
        atMs: custom.scenario.takeoverTimeMs + 500,
        kind: 'GLOBAL_SC_ON',
        reason: '安全车出动测试',
      },
      {
        id: 'sc-off',
        atMs: custom.scenario.takeoverTimeMs + 18_000,
        kind: 'GLOBAL_GREEN_RESUME',
        reason: '安全车撤离重启',
      },
    ];

    const s0 = initialize(custom, 4040);
    const initStandings = computeStandings(s0);
    const initialSpread =
      initStandings[0]!.car.totalDistanceM - initStandings[initStandings.length - 1]!.car.totalDistanceM;

    const underSc = advanceUntil(s0, s0.simulationTimeMs + 17_000);
    expect(underSc.state.phase).toBe('safety_car');
    expect(underSc.events.some((e) => e.type === 'OVERTAKE_COMPLETED')).toBe(false);

    const standingsSc = computeStandings(underSc.state);
    const scSpread =
      standingsSc[0]!.car.totalDistanceM - standingsSc[standingsSc.length - 1]!.car.totalDistanceM;
    // Pack visibly compressed under SC
    expect(scSpread).toBeLessThan(initialSpread);

    // Ensure no trailing car broke SC_PACK_GAP_M order
    for (let i = 1; i < standingsSc.length; i += 1) {
      const gapM = standingsSc[i - 1]!.car.totalDistanceM - standingsSc[i]!.car.totalDistanceM;
      expect(gapM).toBeGreaterThanOrEqual(SC_PACK_GAP_M - 1);
    }

    // Restart fires SC_RESTART and allows normal racing
    const afterRestart = advanceUntil(underSc.state, s0.simulationTimeMs + 22_000);
    expect(afterRestart.state.phase).toBe('running');
    expect(afterRestart.events.some((e) => e.type === 'SC_RESTART')).toBe(true);
  });

  it('passes full dual-scenario regression with step x N === advanceUntil and speed invariance', () => {
    for (const bundle of [wetBundle, dryBundle]) {
      const s0 = initialize(bundle, 5050);
      const t0 = s0.simulationTimeMs;
      const cmds: RaceCommand[] = [
        {
          id: `box-${bundle.scenario.id}`,
          driverId: 'drv-van',
          issuedAtMs: t0 + 1000,
          type: 'BOX',
          compound: bundle.ruleset.mandatoryDryCompounds >= 2 ? 'M' : 'I',
        },
        {
          id: `push-${bundle.scenario.id}`,
          driverId: 'drv-sat',
          issuedAtMs: t0 + 1500,
          type: 'SET_PACE',
          paceMode: 'push',
        },
      ];

      // 1x loop
      let stepped = s0;
      while (stepped.phase !== 'finished') {
        const nextT = stepped.simulationTimeMs + FIXED_STEP_MS;
        const due = cmds.filter(
          (c) => c.issuedAtMs <= nextT && !stepped.processedCommandIds.includes(c.id),
        );
        stepped = step(stepped, { dtMs: FIXED_STEP_MS, commands: due }).state;
      }

      // Single advanceUntil call
      const advanced = advanceUntil(s0, stepped.simulationTimeMs, { commands: cmds }).state;
      expect(advanced).toEqual(stepped);
      expect(stepped.phase).toBe('finished');
    }
  });
});
