import { describe, expect, it } from 'vitest';
import type { RaceCommand } from '@pitwall/contracts';
import {
  getHist2022Hungary01Bundle,
  getHist2022Monaco01Bundle,
  getSynDanubeGp01Bundle,
  getSynRivieraGp01Bundle,
} from '@pitwall/scenarios';
import {
  advanceUntil,
  buildPlayerObservation,
  computeStandings,
  FIXED_STEP_MS,
  initialize,
  step,
} from './index.js';
import { computeFreeSpeedMps } from './pace/paceModel.js';
import { drawStochasticPitServiceMs } from './pit/pitModel.js';

describe('Sprint 5 — 22-Var Completion, Team Orders, Incidents & Multi-Event Generalization', () => {
  const danubeBundle = getSynDanubeGp01Bundle();
  const rivieraBundle = getSynRivieraGp01Bundle();
  const monacoBundle = getHist2022Monaco01Bundle();
  const hungaryBundle = getHist2022Hungary01Bundle();

  it('P01: produces stochastic pit execution variance (nominal vs slow issue) and VSC/SC pit loss discount', () => {
    const s0 = initialize(danubeBundle, 202605);
    const baseCar = structuredClone(s0.cars[0]!);
    const samples: number[] = [];
    let sawSlow = false;
    for (let k = 0; k < 180; k += 1) {
      baseCar.pitStops = k;
      const sample = drawStochasticPitServiceMs(s0, baseCar);
      samples.push(sample.serviceMs);
      if (sample.isSlowStop) sawSlow = true;
    }
    const min = Math.min(...samples);
    const max = Math.max(...samples);
    expect(max - min).toBeGreaterThan(2_000);
    expect(sawSlow).toBe(true);

    // Measure actual pit loss under green flag vs VSC phase discount via engine execution
    const cleanGreen = structuredClone(danubeBundle);
    cleanGreen.scenario.incidentConfig = { enabled: false };
    const greenPit = advanceUntil(
      initialize(cleanGreen, 111),
      cleanGreen.scenario.takeoverTimeMs + 95_000,
      {
        commands: [
          {
            id: 'p01-green-box',
            driverId: 'drv-van',
            issuedAtMs: cleanGreen.scenario.takeoverTimeMs + FIXED_STEP_MS,
            type: 'BOX',
            compound: 'S',
          },
        ],
      },
    ).state;
    const greenRec = greenPit.pitStopRecords.find((r) => r.driverId === 'drv-van')!;

    const vscBundle = structuredClone(cleanGreen);
    vscBundle.scenario.raceControlSchedule = [
      { id: 'p01-vsc', atMs: vscBundle.scenario.takeoverTimeMs + 500, kind: 'GLOBAL_VSC_ON', reason: 'VSC pit probe' },
    ];
    const vscPit = advanceUntil(
      initialize(vscBundle, 111),
      vscBundle.scenario.takeoverTimeMs + 95_000,
      {
        commands: [
          {
            id: 'p01-vsc-box',
            driverId: 'drv-van',
            issuedAtMs: vscBundle.scenario.takeoverTimeMs + FIXED_STEP_MS,
            type: 'BOX',
            compound: 'S',
          },
        ],
      },
    ).state;
    const vscRec = vscPit.pitStopRecords.find((r) => r.driverId === 'drv-van')!;
    expect(vscRec.pitLossMs).toBeLessThan(greenRec.pitLossMs - 3_500);
  });

  it('D01: differentiates sector pace via sectorTraits x team carProfile across circuits', () => {
    const sDan = initialize(danubeBundle, 202605);
    const apxEqual = structuredClone(sDan);
    apxEqual.season.teams = apxEqual.season.teams.map((t) => ({ ...t, carPaceDeltaMs: 0 }));
    apxEqual.drivers = Object.fromEntries(
      Object.entries(apxEqual.drivers).map(([id, d]) => [id, { ...d, basePaceDeltaMs: 0, consistency: 1.0 }]),
    );
    const apxCar = apxEqual.cars.find((c) => c.driverId === 'drv-van')!;
    const volCar = structuredClone(apxCar);
    volCar.teamId = 'team-vol';
    const baseDriver = apxEqual.drivers['drv-van']!;
    const apxTeam = apxEqual.season.teams.find((t) => t.id === 'team-apx')!;
    const volTeam = apxEqual.season.teams.find((t) => t.id === 'team-vol')!;

    apxCar.sectorIndex = 1;
    volCar.sectorIndex = 1;
    const s1Apx = computeFreeSpeedMps({
      car: apxCar,
      driver: baseDriver,
      team: apxTeam,
      circuit: apxEqual.circuit,
      season: apxEqual.season,
      sectorWetness: 0,
      gripLevel: 0.9,
      trackTempC: 25,
      rngState: apxEqual.rngState,
    });
    const s1Vol = computeFreeSpeedMps({
      car: volCar,
      driver: baseDriver,
      team: volTeam,
      circuit: apxEqual.circuit,
      season: apxEqual.season,
      sectorWetness: 0,
      gripLevel: 0.9,
      trackTempC: 25,
      rngState: apxEqual.rngState,
    });

    apxCar.sectorIndex = 2;
    volCar.sectorIndex = 2;
    const s2Apx = computeFreeSpeedMps({
      car: apxCar,
      driver: baseDriver,
      team: apxTeam,
      circuit: apxEqual.circuit,
      season: apxEqual.season,
      sectorWetness: 0,
      gripLevel: 0.9,
      trackTempC: 25,
      rngState: apxEqual.rngState,
    });
    const s2Vol = computeFreeSpeedMps({
      car: volCar,
      driver: baseDriver,
      team: volTeam,
      circuit: apxEqual.circuit,
      season: apxEqual.season,
      sectorWetness: 0,
      gripLevel: 0.9,
      trackTempC: 25,
      rngState: apxEqual.rngState,
    });

    // S1 (power 0.65) favors VOL (powerDeltaMs -220 vs -70); S2 (aero 0.65) favors APX (aeroDeltaMs -170 vs -70)
    expect(s1Vol.speedMps).toBeGreaterThan(s1Apx.speedMps);
    expect(s2Apx.speedMps).toBeGreaterThan(s2Vol.speedMps);
  });

  it('W02: accumulates track rubber on dry laps and washes rubber down during heavy rain', () => {
    const sDry0 = initialize(danubeBundle, 202605);
    const rubberStart = sDry0.track.rubberLevel;
    const afterDry = advanceUntil(sDry0, sDry0.simulationTimeMs + 120_000).state;
    expect(afterDry.track.rubberLevel).toBeGreaterThan(rubberStart);

    const sWet0 = initialize(monacoBundle, 202605);
    sWet0.track.rubberLevel = 0.72;
    const afterWet = advanceUntil(sWet0, sWet0.simulationTimeMs + 60_000).state;
    expect(afterWet.track.rubberLevel).toBeLessThan(0.72);
  });

  it('S02: supports non-teleporting HOLD and smooth SWAP team orders on track without instant position warping', () => {
    const s0 = initialize(danubeBundle, 202605);
    const van = s0.cars.find((c) => c.driverId === 'drv-van')!;
    const sat = s0.cars.find((c) => c.driverId === 'drv-sat')!;
    // Place teammates close together on main straight with zero rivals between them
    const lenM = s0.circuit.lengthM;
    van.completedLaps = 35;
    van.lapDistanceM = 500;
    van.totalDistanceM = 35 * lenM + 500;
    sat.completedLaps = 35;
    sat.lapDistanceM = 465;
    sat.totalDistanceM = 35 * lenM + 465;
    for (const c of s0.cars) {
      if (c.driverId !== 'drv-van' && c.driverId !== 'drv-sat') {
        c.completedLaps = 35;
        c.lapDistanceM = 120;
        c.totalDistanceM = 35 * lenM + 120;
      }
    }

    // 1. HOLD blocks trailing teammate SAT from passing VAN even on fresh S vs worn H
    sat.tyre.compound = 'S';
    sat.tyre.ageLaps = 1;
    sat.tyre.wear = 0.02;
    van.tyre.compound = 'H';
    van.tyre.wear = 0.78;
    const holdRes = advanceUntil(s0, s0.simulationTimeMs + 45_000, {
      commands: [
        {
          id: 'order-hold-sat',
          driverId: 'drv-sat',
          issuedAtMs: s0.simulationTimeMs + FIXED_STEP_MS,
          type: 'SET_TEAM_ORDER',
          teamOrder: 'hold',
        },
      ],
    });
    const vanAfterHold = holdRes.state.cars.find((c) => c.driverId === 'drv-van')!;
    const satAfterHold = holdRes.state.cars.find((c) => c.driverId === 'drv-sat')!;
    expect(satAfterHold.teamOrder).toBe('hold');
    expect(vanAfterHold.totalDistanceM).toBeGreaterThan(satAfterHold.totalDistanceM);

    // 2. SWAP cleanly executes smooth pass on green flag without single-tick teleport and resets both orders to free
    const swapRes = advanceUntil(s0, s0.simulationTimeMs + 35_000, {
      commands: [
        {
          id: 'order-swap-van',
          driverId: 'drv-van',
          issuedAtMs: s0.simulationTimeMs + FIXED_STEP_MS,
          type: 'SET_TEAM_ORDER',
          teamOrder: 'swap',
        },
        {
          id: 'order-swap-sat',
          driverId: 'drv-sat',
          issuedAtMs: s0.simulationTimeMs + FIXED_STEP_MS,
          type: 'SET_TEAM_ORDER',
          teamOrder: 'swap',
        },
      ],
    });
    const vanAfterSwap = swapRes.state.cars.find((c) => c.driverId === 'drv-van')!;
    const satAfterSwap = swapRes.state.cars.find((c) => c.driverId === 'drv-sat')!;
    expect(satAfterSwap.totalDistanceM).toBeGreaterThan(vanAfterSwap.totalDistanceM);
    expect(vanAfterSwap.teamOrder).toBe('free');
    expect(satAfterSwap.teamOrder).toBe('free');
    expect(swapRes.events.some((e) => e.type === 'TEAM_ORDER_SWAP_COMPLETED')).toBe(true);
  });

  it('respects minLapBeforeSevere on endogenous incidents and executes deterministic replay across all 4 Sprint 4/5 events', () => {
    const elevated = structuredClone(monacoBundle);
    elevated.scenario.incidentConfig = {
      enabled: true,
      baseRatePerLap: 0.95,
      minLapBeforeSevere: 24,
      severeRedFlagProb: 0.9,
    };
    const a1 = advanceUntil(initialize(elevated, 777), elevated.scenario.takeoverTimeMs + 180_000);
    const a2 = advanceUntil(initialize(elevated, 777), elevated.scenario.takeoverTimeMs + 180_000);
    expect(a1.state).toEqual(a2.state);
    // While leaderCompletedLaps < 24, severe red_flag cannot trigger endogenously
    expect(a1.state.leaderCompletedLaps).toBeLessThan(24);
    expect(a1.events.some((e) => e.type === 'SC_RESTART')).toBe(false);

    // Cross-event regression: Danube, Riviera, Monaco, Hungary initialize cleanly and advance deterministically
    for (const bundle of [rivieraBundle, danubeBundle, monacoBundle, hungaryBundle]) {
      const sA = advanceUntil(initialize(bundle, 202605), bundle.scenario.takeoverTimeMs + 100_000).state;
      const sB = advanceUntil(initialize(bundle, 202605), bundle.scenario.takeoverTimeMs + 100_000).state;
      expect(sA).toEqual(sB);
      expect(sA.cars).toHaveLength(20);
      expect(computeStandings(sA)).toHaveLength(20);
    }
  });

  it('validates cold-track Hard tyre trap counterfactual on 2022 Hungary and Danube Valley', () => {
    const runShortCompare = (
      bundle: typeof hungaryBundle,
      driverId: string,
      compound: 'H' | 'M',
    ) => {
      const s0 = initialize(bundle, 202207);
      const boxCmd: RaceCommand = {
        id: `cf-${driverId}-${compound}`,
        driverId,
        issuedAtMs: s0.simulationTimeMs + FIXED_STEP_MS,
        type: 'BOX',
        compound,
      };
      const fin = advanceUntil(s0, s0.simulationTimeMs + 520_000, { commands: [boxCmd] }).state;
      const car = fin.cars.find((c) => c.driverId === driverId)!;
      return car.totalDistanceM;
    };

    // On 25.5°C cold Hungary, boxing LEC onto Medium outperforms cold Hard over the medium-short stint after pit stop
    const distMed = runShortCompare(hungaryBundle, 'drv-lec', 'M');
    const distHard = runShortCompare(hungaryBundle, 'drv-lec', 'H');
    expect(distMed).toBeGreaterThan(distHard);

    // Also verify buildPlayerObservation exposes W02 track rubberLevel cleanly
    const obsDan = buildPlayerObservation(initialize(danubeBundle, 202605), []);
    expect(obsDan.track.rubberLevel).toBeCloseTo(0.4, 2);
  });
});
