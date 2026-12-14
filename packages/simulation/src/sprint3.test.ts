import { describe, expect, it } from 'vitest';
import { getHist2022Monaco01Bundle } from '@pitwall/scenarios';
import { getSynDryHighspeed01Bundle, getSynWetStreet01Bundle } from '@pitwall/scenarios/fixtures';
import {
  advanceTyreState,
  advanceUntil,
  buildPlayerObservation,
  computeStandings,
  computeThermalPenaltyMs,
  computeTyreWearPenaltyMs,
  evaluateTyreThermalStatus,
  FIXED_STEP_MS,
  getTyreThermalZone,
  initialize,
  step,
} from './index.js';

describe('Sprint 3 — Rival AI, Mini-Sectors, Warmup & 20-Car 2022 Monaco Regression', () => {
  const wetBundle = getSynWetStreet01Bundle();
  const dryBundle = getSynDryHighspeed01Bundle();
  const monacoBundle = getHist2022Monaco01Bundle();

  it('triggers dynamic rival AI pit strategy without exposing pending rival commands prematurely', () => {
    const s0 = initialize(monacoBundle, 2022);
    // Advance 90s through drying Lap 16-17 so rivals (e.g. PER/VER) organically pit onto Intermediates
    const res = advanceUntil(s0, s0.simulationTimeMs + 90_000);
    const rivalBoxLogs = res.diagnostics.filter(
      (d) => d.category === 'rival' && d.reason === 'RIVAL_BOX_DECISION',
    );
    expect(rivalBoxLogs.length).toBeGreaterThan(0);

    // Verify PlayerObservation never leaks rival activePitCommandId or pendingPitCompound
    const obs = buildPlayerObservation(res.state, res.events);
    for (const car of obs.cars) {
      if (!car.isPlayer) {
        expect(car.activePitCommandId).toBeNull();
        expect(car.pendingPitCompound).toBeNull();
        expect(car.tyreInventory).toHaveLength(0);
      }
    }
  });

  it('tracks 9 mini-sectors and S1/S2/S3 purple/green/yellow statuses deterministically', () => {
    const s0 = initialize(dryBundle, 707);
    const res = advanceUntil(s0, s0.simulationTimeMs + 95_000);
    const obs = buildPlayerObservation(res.state, res.events);

    const anyPurpleOrGreenSector = obs.cars.some((c) =>
      c.sectorStatuses.some((st) => st === 'purple' || st === 'green'),
    );
    const anyMiniLit = obs.cars.some((c) =>
      c.miniSectorStatuses.some((st) => st === 'purple' || st === 'green' || st === 'yellow'),
    );
    expect(anyPurpleOrGreenSector).toBe(true);
    expect(anyMiniLit).toBe(true);
  });

  it('completes 20-car 2022 Monaco scenario cleanly with unique ranks and step === advanceUntil', () => {
    const monacoSprint3 = structuredClone(monacoBundle);
    monacoSprint3.scenario.initialTotalElapsedMs = 10_200_000;
    const s0 = initialize(monacoSprint3, 5555);
    const t0 = s0.simulationTimeMs;
    const cmds = [
      {
        id: 'lec-box-i',
        driverId: 'drv-lec',
        issuedAtMs: t0 + 1000,
        type: 'BOX' as const,
        compound: 'I' as const,
      },
    ];

    // Run via advanceUntil
    const adv = advanceUntil(s0, t0 + 900_000, { commands: cmds });
    expect(adv.state.phase).toBe('finished');

    const standings = computeStandings(adv.state);
    expect(standings).toHaveLength(20);
    expect(new Set(standings.map((s) => s.position)).size).toBe(20);

    // Compare first 30s with single-step loop for exact equality
    let stepped = s0;
    const target30s = t0 + 30_000;
    while (stepped.simulationTimeMs < target30s) {
      const nextT = stepped.simulationTimeMs + FIXED_STEP_MS;
      const due = cmds.filter(
        (c) => c.issuedAtMs <= nextT && !stepped.processedCommandIds.includes(c.id),
      );
      stepped = step(stepped, { dtMs: FIXED_STEP_MS, commands: due }).state;
    }
    const adv30s = advanceUntil(s0, target30s, { commands: cmds }).state;
    expect(adv30s).toEqual(stepped);
  });

  it('rejects external commands attempting to impersonate rival AI', () => {
    const s0 = initialize(monacoBundle, 7777);
    const rival = s0.cars.find((c) => !c.isPlayer)!;
    const originalPace = rival.paceMode;

    const after = step(s0, {
      dtMs: FIXED_STEP_MS,
      commands: [
        {
          id: 'spoof-rival-pace-1',
          driverId: rival.driverId,
          issuedAtMs: s0.simulationTimeMs + FIXED_STEP_MS,
          type: 'SET_PACE',
          paceMode: 'save',
          source: 'rival',
        },
      ],
    });

    const record = after.state.commandRecords['spoof-rival-pace-1'];
    expect(record?.status).toBe('rejected');
    expect(after.state.cars.find((c) => c.driverId === rival.driverId)?.paceMode).toBe(originalPace);
    expect(after.events.some((e) => e.type === 'COMMAND_REJECTED')).toBe(true);
  });

  it('unifies thermal warmup, overheating under push, SC cooling, and sharp post-cliff penalty', () => {
    const softSpec = monacoBundle.season.compounds.S;

    // 1. Out-lap cold warmup brings temperature into optimal zone rapidly
    const coldOut = advanceTyreState({
      wear: 0,
      temperatureNorm: 0.3,
      spec: softSpec,
      driverTyreManagement: 0.9,
      paceMode: 'normal',
      lapFraction: 1,
      avgWetness: 0,
      trackTempC: 28,
      racePhase: 'running',
    });
    expect(coldOut.temperatureNorm).toBeGreaterThan(0.9);
    expect(computeThermalPenaltyMs(0.3, softSpec)).toBeGreaterThan(
      computeThermalPenaltyMs(coldOut.temperatureNorm, softSpec),
    );

    // 2. Prolonged push on hot track heats into 'hot' zone and accelerates wear
    let hotState = { wear: 0.1, temperatureNorm: 1.0 };
    for (let i = 0; i < 3; i += 1) {
      hotState = advanceTyreState({
        wear: hotState.wear,
        temperatureNorm: hotState.temperatureNorm,
        spec: softSpec,
        driverTyreManagement: 0.85,
        paceMode: 'push',
        lapFraction: 1,
        avgWetness: 0,
        trackTempC: 36,
        racePhase: 'running',
      });
    }
    expect(getTyreThermalZone(hotState.temperatureNorm)).toBe('hot');
    expect(computeThermalPenaltyMs(hotState.temperatureNorm, softSpec)).toBeGreaterThan(0);

    // 3. Safety Car cools tyres down below optimal equilibrium
    const scCooled = advanceTyreState({
      wear: hotState.wear,
      temperatureNorm: hotState.temperatureNorm,
      spec: softSpec,
      driverTyreManagement: 0.85,
      paceMode: 'normal',
      lapFraction: 2,
      avgWetness: 0,
      trackTempC: 25,
      racePhase: 'safety_car',
    });
    expect(scCooled.temperatureNorm).toBeLessThan(0.92);
    expect(getTyreThermalZone(scCooled.temperatureNorm)).toBe('cold');

    // 4. Crossing cliff threshold +8% produces sharp >400ms incremental jump
    const atCliffMs = computeTyreWearPenaltyMs(softSpec.cliffWearThreshold, softSpec);
    const pastCliffMs = computeTyreWearPenaltyMs(softSpec.cliffWearThreshold + 0.08, softSpec);
    expect(pastCliffMs - atCliffMs).toBeGreaterThan(420);

    // 5. evaluateTyreThermalStatus distinguishes cold / warming / optimal / hot with authentic penalties
    const warmingStatus = evaluateTyreThermalStatus({
      temperatureNorm: 0.55,
      tyreAgeLaps: 0.2,
      isOutLap: true,
      spec: softSpec,
      paceMode: 'normal',
      avgWetness: 0,
      trackTempC: 28,
      racePhase: 'running',
    });
    expect(warmingStatus.state).toBe('warming');
    expect(warmingStatus.lapTimePenaltyMs).toBeGreaterThan(200);

    const coldScStatus = evaluateTyreThermalStatus({
      temperatureNorm: 0.82,
      tyreAgeLaps: 14,
      isOutLap: false,
      spec: softSpec,
      paceMode: 'normal',
      avgWetness: 0,
      trackTempC: 25,
      racePhase: 'safety_car',
    });
    expect(coldScStatus.state).toBe('cold');
    expect(coldScStatus.lapTimePenaltyMs).toBeGreaterThan(50);

    const optimalStatus = evaluateTyreThermalStatus({
      temperatureNorm: 0.99,
      tyreAgeLaps: 8,
      isOutLap: false,
      spec: softSpec,
      paceMode: 'normal',
      avgWetness: 0,
      trackTempC: 28,
      racePhase: 'running',
    });
    expect(optimalStatus.state).toBe('optimal');
    expect(optimalStatus.overheatWearExtraPct).toBe(0);

    const hotStatus = evaluateTyreThermalStatus({
      temperatureNorm: 1.13,
      tyreAgeLaps: 10,
      isOutLap: false,
      spec: softSpec,
      paceMode: 'push',
      avgWetness: 0,
      trackTempC: 32,
      racePhase: 'running',
    });
    expect(hotStatus.state).toBe('hot');
    expect(hotStatus.lapTimePenaltyMs).toBeGreaterThan(50);
    expect(hotStatus.overheatWearExtraPct).toBeGreaterThan(0);
  });

  it('passes regression across all 3 scenarios (wet synthetic, dry synthetic, 2022 Monaco) on same engine', () => {
    const monacoSprint3 = structuredClone(monacoBundle);
    monacoSprint3.scenario.initialTotalElapsedMs = 10_200_000;
    for (const bundle of [wetBundle, dryBundle, monacoSprint3]) {
      const s0 = initialize(bundle, 8888);
      const res = advanceUntil(s0, s0.simulationTimeMs + 950_000);
      expect(res.state.phase).toBe('finished');
      const standings = computeStandings(res.state);
      expect(standings).toHaveLength(bundle.scenario.initialCars.length);
      expect(new Set(standings.map((s) => s.position)).size).toBe(bundle.scenario.initialCars.length);
    }
  });
});
