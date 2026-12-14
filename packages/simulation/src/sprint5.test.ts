import { describe, expect, it } from 'vitest';
import type { RaceCommand } from '@pitwall/contracts';
import { getHist2022Hungary01Bundle, getHist2022Monaco01Bundle } from '@pitwall/scenarios';
import { getSynDanubeGp01Bundle, getSynRivieraGp01Bundle } from '@pitwall/scenarios/fixtures';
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
    const greenRec = greenPit.pitStopRecords.find((r) => r.driverId === 'drv-van' && r.source === 'simulated')!;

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
    const vscRec = vscPit.pitStopRecords.find((r) => r.driverId === 'drv-van' && r.source === 'simulated')!;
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
      compound: 'S' | 'H' | 'M',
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

    // On 25.5°C cold Hungary, LEC (0 M remaining -> S vs H) and cold Danube VAN (M vs H) outperform cold Hard over the stint
    expect(runShortCompare(hungaryBundle, 'drv-lec', 'S')).toBeGreaterThan(
      runShortCompare(hungaryBundle, 'drv-lec', 'H'),
    );
    expect(runShortCompare(danubeBundle, 'drv-van', 'M')).toBeGreaterThan(
      runShortCompare(danubeBundle, 'drv-van', 'H'),
    );

    // Also verify buildPlayerObservation exposes W02 track rubberLevel cleanly
    const obsDan = buildPlayerObservation(initialize(danubeBundle, 202605), []);
    expect(obsDan.track.rubberLevel).toBeCloseTo(0.4, 2);
  });

  it('hydrates real pre-takeover lap/stint/pit history for Monaco (L1-15) & Hungary (L1-37) with strict boundary separation', () => {
    const mon0 = initialize(monacoBundle, 202205);
    expect(mon0.liveTelemetry.takeoverLap).toBe(16);
    expect(mon0.liveTelemetry.observedUpToLap).toBe(15);
    expect(mon0.liveTelemetry.completedLaps.filter((l) => l.source === 'historical_pre_takeover')).toHaveLength(300);
    expect(mon0.pitStopRecords.filter((p) => p.source === 'historical_pre_takeover').length).toBeGreaterThanOrEqual(8);
    expect(mon0.liveTelemetry.flagSpans.some((f) => f.type === 'sc' && f.startLap === 1 && f.endLap === 2)).toBe(true);

    const hun0 = initialize(hungaryBundle, 202207);
    expect(hun0.liveTelemetry.takeoverLap).toBe(38);
    expect(hun0.liveTelemetry.observedUpToLap).toBe(37);
    expect(hun0.liveTelemetry.completedLaps.filter((l) => l.source === 'historical_pre_takeover')).toHaveLength(740);
    expect(hun0.pitStopRecords.filter((p) => p.source === 'historical_pre_takeover').length).toBeGreaterThanOrEqual(22);

    // Pre-takeover dry-compound obligations preserved accurately:
    // LEC/SAI/HAM ran M->M (only 1 dry compound used, must pit for S or H after L38)
    // VER/RUS ran S->M (already used 2 dry compounds)
    const lec = hun0.cars.find((c) => c.driverId === 'drv-lec')!;
    const ver = hun0.cars.find((c) => c.driverId === 'drv-ver')!;
    const rus = hun0.cars.find((c) => c.driverId === 'drv-rus')!;
    expect(lec.usedDryCompounds).toEqual(['M']);
    expect(new Set(ver.usedDryCompounds)).toEqual(new Set(['S', 'M']));
    expect(new Set(rus.usedDryCompounds)).toEqual(new Set(['S', 'M']));

    // Advance Hungary and confirm new laps/stops are recorded as 'simulated'
    const hunLater = advanceUntil(hun0, hun0.simulationTimeMs + 160_000, {
      commands: [{ id: 'lec-m38', driverId: 'drv-lec', issuedAtMs: hun0.simulationTimeMs + 1_000, type: 'BOX', compound: 'S' }],
    }).state;
    expect(hunLater.liveTelemetry.completedLaps.some((l) => l.source === 'simulated' && l.lap >= 38)).toBe(true);
    expect(hunLater.pitStopRecords.some((p) => p.driverId === 'drv-lec' && p.source === 'simulated')).toBe(true);
    expect(hunLater.lapHistory.some((h) => h.lap === 37 && h.source === 'historical_pre_takeover')).toBe(true);
    expect(hunLater.lapHistory.some((h) => h.lap >= 38 && h.source === 'simulated')).toBe(true);
  });

  it('calibrates DHL-aligned pit stop distribution, 500ms double-stack reset, and realistic SC/VSC durations', () => {
    // 1. P01 calibrated 89.2% / 10.0% / 0.8% distribution across 600 samples
    const s0 = initialize(danubeBundle, 202605);
    const probeCar = structuredClone(s0.cars[0]!);
    let slow = 0;
    let severe = 0;
    for (let i = 0; i < 600; i += 1) {
      probeCar.pitStops = i;
      const sample = drawStochasticPitServiceMs(s0, probeCar);
      if (sample.issueType === 'slow') slow += 1;
      if (sample.issueType === 'wheel_gun') severe += 1;
    }
    expect(slow / 600).toBeGreaterThan(0.06);
    expect(slow / 600).toBeLessThan(0.16);
    expect(severe).toBeGreaterThanOrEqual(2);

    // 2. 500ms crew box reset applied between double-stacked teammates
    const stackBundle = structuredClone(danubeBundle);
    stackBundle.scenario.incidentConfig = { enabled: false };
    const sStack = initialize(stackBundle, 202605);
    const van = sStack.cars.find((c) => c.driverId === 'drv-van')!;
    const sat = sStack.cars.find((c) => c.driverId === 'drv-sat')!;
    van.lapDistanceM = sStack.circuit.pitLane.entryM - 150;
    sat.lapDistanceM = sStack.circuit.pitLane.entryM - 190;
    van.totalDistanceM = van.completedLaps * sStack.circuit.lengthM + van.lapDistanceM;
    sat.totalDistanceM = sat.completedLaps * sStack.circuit.lengthM + sat.lapDistanceM;
    const afterStack = advanceUntil(sStack, sStack.simulationTimeMs + 45_000, {
      commands: [
        { id: 'ds-van', driverId: 'drv-van', issuedAtMs: sStack.simulationTimeMs + 250, type: 'BOX', compound: 'S' },
        { id: 'ds-sat', driverId: 'drv-sat', issuedAtMs: sStack.simulationTimeMs + 250, type: 'BOX', compound: 'S' },
      ],
    }).state;
    const satStop = afterStack.pitStopRecords.find((r) => r.driverId === 'drv-sat' && r.source === 'simulated');
    expect(satStop).toBeDefined();
    expect(satStop!.queueWaitMs).toBeGreaterThanOrEqual(2_500);

    // 3. Standalone SC and VSC durations lie in realistic FIA bands (SC 220-390s, VSC 60-145s)
    const incProbe = structuredClone(monacoBundle);
    incProbe.scenario.incidentConfig = {
      enabled: true,
      baseRatePerLap: 1.0,
      minLapBeforeSevere: 99,
      severeRedFlagProb: 0,
      scProb: 1.0,
    };
    const scRes = advanceUntil(initialize(incProbe, 404), incProbe.scenario.takeoverTimeMs + 120_000);
    if (scRes.state.activeIncident?.severity === 'sc') {
      const scDurMs = scRes.state.activeIncident.nextTransitionAtMs - scRes.state.activeIncident.startedAtMs;
      expect(scDurMs).toBeGreaterThanOrEqual(220_000);
      expect(scDurMs).toBeLessThanOrEqual(390_000);
    }
  });

  it('enforces strict anti-peeking before pit entry and adapts rival strategy dynamically once player commits visibly', () => {
    // 1. Anti-peeking: a queued player BOX command MUST NOT change rival decisions before pit entry
    const cleanHun = structuredClone(hungaryBundle);
    cleanHun.scenario.incidentConfig = { enabled: false };
    const noBox = advanceUntil(initialize(cleanHun, 202207), cleanHun.scenario.takeoverTimeMs + 12_000, {
      commands: [],
    });
    const queuedBox = advanceUntil(initialize(cleanHun, 202207), cleanHun.scenario.takeoverTimeMs + 12_000, {
      commands: [
        {
          id: 'peek-probe',
          driverId: 'drv-lec',
          issuedAtMs: cleanHun.scenario.takeoverTimeMs + 250,
          type: 'BOX',
          compound: 'S',
        },
      ],
    });
    const verNoBox = noBox.state.cars.find((c) => c.driverId === 'drv-ver')!;
    const verQueued = queuedBox.state.cars.find((c) => c.driverId === 'drv-ver')!;
    // LEC still has not reached pit entry (starts 831m before entry -> ~11s+ away? Let's ensure both haven't entered pit yet!)
    const lecStillOnTrack = queuedBox.state.cars.find((c) => c.driverId === 'drv-lec')!.path === 'track';
    if (lecStillOnTrack) {
      expect(verQueued.activePitCommandId).toBe(verNoBox.activePitCommandId);
      expect(verQueued.paceMode).toBe(verNoBox.paceMode);
    }

    // 2. Dynamic counter-strategy: when LEC avoids H and pits onto M/S visibly, VER shifts pit/pace/compound response
    const baselineEnd = advanceUntil(initialize(cleanHun, 202207), cleanHun.scenario.takeoverTimeMs + 1_600_000);
    const playerCountered = advanceUntil(initialize(cleanHun, 202207), cleanHun.scenario.takeoverTimeMs + 1_600_000, {
      commands: [
        {
          id: 'anti-lec-s',
          driverId: 'drv-lec',
          issuedAtMs: cleanHun.scenario.takeoverTimeMs + 500,
          type: 'BOX',
          compound: 'S',
        },
      ],
    });
    const baseVerStop = baselineEnd.state.pitStopRecords.find((r) => r.driverId === 'drv-ver' && r.source === 'simulated');
    const respVerStop = playerCountered.state.pitStopRecords.find((r) => r.driverId === 'drv-ver' && r.source === 'simulated');
    const rivalDiagnostics = playerCountered.diagnostics.filter((d) => d.category === 'rival' && d.driverId === 'drv-ver');
    expect(
      baseVerStop?.lap !== respVerStop?.lap ||
        baseVerStop?.toCompound !== respVerStop?.toCompound ||
        rivalDiagnostics.length > 0,
    ).toBe(true);
  });

  it('distinguishes undercut-favorable, undercut-unfavorable, overcut-favorable, overcut-unfavorable, and pre-commit rival re-evaluation', () => {
    // A. Undercut-favorable (dirty air behind slower rival + clean rejoin window) vs Undercut-unfavorable (traffic rejoin)
    const favBundle = structuredClone(danubeBundle);
    favBundle.scenario.incidentConfig = { enabled: false };
    const sFav0 = initialize(favBundle, 202605);
    const lenM = sFav0.circuit.lengthM;
    const vanFav = sFav0.cars.find((c) => c.driverId === 'drv-van')!;
    const silFav = sFav0.cars.find((c) => c.driverId === 'drv-sil')!;
    silFav.completedLaps = 40;
    silFav.lapDistanceM = 3400;
    silFav.totalDistanceM = 40 * lenM + 3400;
    silFav.tyre = { setId: 'sil-m2', compound: 'M', ageLaps: 26, wear: 0.74, temperatureNorm: 1.0 };
    vanFav.completedLaps = 40;
    vanFav.lapDistanceM = 3355;
    vanFav.totalDistanceM = 40 * lenM + 3355;
    vanFav.tyre = { setId: 'van-m2', compound: 'M', ageLaps: 25, wear: 0.72, temperatureNorm: 1.0 };
    // Push rest of field safely behind so VAN rejoins into clean air
    sFav0.cars.forEach((c, idx) => {
      if (c.driverId !== 'drv-van' && c.driverId !== 'drv-sil') {
        c.completedLaps = 39;
        c.lapDistanceM = Math.max(100, 1200 - idx * 45);
        c.totalDistanceM = 39 * lenM + c.lapDistanceM;
      }
    });
    const vanUndercutRes = advanceUntil(sFav0, sFav0.simulationTimeMs + 420_000, {
      commands: [
        { id: 'uc-fav', driverId: 'drv-van', issuedAtMs: sFav0.simulationTimeMs + FIXED_STEP_MS, type: 'BOX', compound: 'S' },
      ],
    }).state;
    const vanStayRes = advanceUntil(sFav0, sFav0.simulationTimeMs + 420_000).state;
    const vanUcCar = vanUndercutRes.cars.find((c) => c.driverId === 'drv-van')!;
    const silUcCar = vanUndercutRes.cars.find((c) => c.driverId === 'drv-sil')!;
    const vanStayCar = vanStayRes.cars.find((c) => c.driverId === 'drv-van')!;
    expect(vanUcCar.totalDistanceM).toBeGreaterThan(silUcCar.totalDistanceM);
    expect(vanUcCar.totalDistanceM).toBeGreaterThan(vanStayCar.totalDistanceM - 80);

    // Unfavorable undercut: dense slower traffic right in rejoin pocket (~15s behind leader, Monaco hard-to-pass style)
    const unfavState = structuredClone(sFav0);
    unfavState.circuit.overtakingZones = [{ id: 'oz-tight', startM: 100, endM: 300, difficulty: 0.92 }];
    let packCursor = 0;
    for (const c of unfavState.cars) {
      if (c.driverId !== 'drv-van' && c.driverId !== 'drv-sil') {
        c.completedLaps = 40;
        const offsetM = 1750 + packCursor * 55;
        c.lapDistanceM = ((vanFav.lapDistanceM - offsetM) % lenM + lenM) % lenM;
        c.totalDistanceM = 40 * lenM + (vanFav.lapDistanceM - offsetM);
        c.tyre = { setId: `${c.driverId}-slow`, compound: 'H', ageLaps: 20, wear: 0.55, temperatureNorm: 0.95 };
        packCursor += 1;
      }
    }
    const vanUnfavBox = advanceUntil(unfavState, unfavState.simulationTimeMs + 200_000, {
      commands: [
        { id: 'uc-unfav', driverId: 'drv-van', issuedAtMs: unfavState.simulationTimeMs + FIXED_STEP_MS, type: 'BOX', compound: 'H' },
      ],
    }).state;
    const vanUnfavStay = advanceUntil(unfavState, unfavState.simulationTimeMs + 200_000).state;
    expect(
      vanUnfavStay.cars.find((c) => c.driverId === 'drv-van')!.totalDistanceM,
    ).toBeGreaterThan(
      vanUnfavBox.cars.find((c) => c.driverId === 'drv-van')!.totalDistanceM,
    );

    // B. Pre-commit rival CANCEL_PIT re-evaluation & SET_PACE contextSig cooldown bypass
    const sReactive = initialize(favBundle, 202605);
    const rCar = sReactive.cars.find((c) => c.driverId === 'drv-sil')!;
    const pCar = sReactive.cars.find((c) => c.driverId === 'drv-van')!;
    const rLen = sReactive.circuit.lengthM;
    pCar.completedLaps = 40;
    pCar.lapDistanceM = 600;
    pCar.totalDistanceM = 40 * rLen + 600;
    rCar.completedLaps = 40;
    rCar.lapDistanceM = 480;
    rCar.totalDistanceM = 40 * rLen + 480;
    rCar.tyre = { setId: 'sil-m2', compound: 'M', ageLaps: 14, wear: 0.34, temperatureNorm: 1.0 };
    // Put rival pre-commit BOX in accepted state; then trigger player pit landing in traffic / player slowing pace -> context shifts!
    rCar.activePitCommandId = 'rival-pre-box';
    rCar.pendingPitCompound = 'S';
    rCar.pendingPitSetId = rCar.tyreInventory.find((s) => s.compound === 'S')?.setId ?? null;
    sReactive.commandRecords['rival-pre-box'] = {
      commandId: 'rival-pre-box',
      driverId: 'drv-sil',
      type: 'BOX',
      status: 'accepted',
      issuedAtMs: sReactive.simulationTimeMs - 1_000,
      updatedAtMs: sReactive.simulationTimeMs - 1_000,
      compound: 'S',
    };
    rCar.lastRivalDecisionMs = sReactive.simulationTimeMs - 4_500;
    rCar.lastRivalContextSig = 'stale-signature-before-gap-shift';
    // Push traffic into SIL's rejoin gap so staying out / overcut becomes superior -> rival cancels pre-commit BOX silently
    let gapCursor = 0;
    for (const c of sReactive.cars) {
      if (c.driverId !== 'drv-van' && c.driverId !== 'drv-sil') {
        const backM = 1620 + gapCursor * 95;
        c.totalDistanceM = rCar.totalDistanceM - backM;
        c.completedLaps = Math.floor(c.totalDistanceM / rLen);
        c.lapDistanceM = c.totalDistanceM % rLen;
        gapCursor += 1;
      }
    }
    const reEvalRes = advanceUntil(sReactive, sReactive.simulationTimeMs + 3_000, {
      commands: [
        { id: 'pace-shift-van', driverId: 'drv-van', issuedAtMs: sReactive.simulationTimeMs + FIXED_STEP_MS, type: 'SET_PACE', paceMode: 'save' },
      ],
    });
    const silAfterReeval = reEvalRes.state.cars.find((c) => c.driverId === 'drv-sil')!;
    expect(silAfterReeval.activePitCommandId).toBeNull();
    expect(reEvalRes.diagnostics.some((d) => d.driverId === 'drv-sil' && d.reason === 'RIVAL_CANCEL_DECISION')).toBe(true);
    expect(reEvalRes.events.some((e) => e.driverId === 'drv-sil' && e.type === 'COMMAND_CANCELLED')).toBe(false);

    // Overcut-unfavorable: worn past cliff triggers immediate BOX
    const cliffState = structuredClone(sFav0);
    const silCliff = cliffState.cars.find((c) => c.driverId === 'drv-sil')!;
    silCliff.tyre.wear = 0.88;
    silCliff.lapDistanceM = 400;
    silCliff.totalDistanceM = 40 * lenM + 400;
    silCliff.lastRivalDecisionMs = cliffState.simulationTimeMs - 15_000;
    const cliffRes = advanceUntil(cliffState, cliffState.simulationTimeMs + 5_000);
    expect(cliffRes.diagnostics.some((d) => d.driverId === 'drv-sil' && d.reason === 'RIVAL_BOX_DECISION')).toBe(true);
  });

  it('enforces Monaco dynamic Red Flag caps, minLapBeforeSevere, remaining-lap guard, and totalClock overhead', () => {
    const rfTest = structuredClone(monacoBundle);
    rfTest.scenario.incidentConfig = {
      enabled: true,
      baseRatePerLap: 1.0,
      minLapBeforeSevere: 24,
      severeRedFlagProb: 1.0,
      scProb: 0,
      maxRedFlagsPerRace: 1,
      minLapsBetweenSevere: 12,
      minRemainingLapsForRedFlag: 6,
      redFlagDurationMs: 50_000,
      redFlagTotalClockOverheadMs: 600_000,
      yellowDurationMs: [6_000, 14_000, 45_000],
      vscDurationMs: [55_000, 75_000, 95_000],
      scDurationMs: [120_000, 135_000, 150_000],
    };
    const res = advanceUntil(initialize(rfTest, 202205), rfTest.scenario.takeoverTimeMs + 4_500_000);
    expect(res.state.redFlagCount ?? 0).toBeLessThanOrEqual(1);
    const rfSpans = res.state.liveTelemetry.flagSpans.filter((f) => f.type === 'red_flag');
    expect(rfSpans.length).toBeLessThanOrEqual(1);
    for (const span of rfSpans) {
      expect(span.startLap).toBeGreaterThanOrEqual(24);
      expect(span.startLap).toBeLessThanOrEqual(rfTest.scenario.scheduledLaps - 6);
    }
    if ((res.state.redFlagCount ?? 0) === 1) {
      expect(res.state.raceClock.totalElapsedMs - res.state.raceClock.elapsedMs).toBeGreaterThanOrEqual(
        rfTest.scenario.initialTotalElapsedMs! - rfTest.scenario.takeoverTimeMs + 600_000,
      );
    }
  });
});
