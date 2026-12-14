import { describe, expect, it } from 'vitest';
import type { RaceCommand } from '@pitwall/contracts';
import { getHist2022Monaco01Bundle } from '@pitwall/scenarios';
import { getSynRivieraGp01Bundle, getSynWetStreet01Bundle } from '@pitwall/scenarios/fixtures';
import {
  advanceUntil,
  buildPlayerObservation,
  buildRivalObservation,
  computeStandings,
  FIXED_STEP_MS,
  initialize,
  step,
} from './index.js';

describe('Sprint 4 — Dual Clock, Red Flag Swap/Restart, Review Telemetry & Counterfactuals', () => {
  const rivieraBundle = getSynRivieraGp01Bundle();
  const monacoBundle = getHist2022Monaco01Bundle();
  const wetStreetBundle = getSynWetStreet01Bundle();

  const createMonacoRedFlagFixture = () => {
    const cloned = structuredClone(monacoBundle);
    cloned.scenario.takeoverTimeMs = 1_380_000;
    cloned.scenario.initialTotalElapsedMs = 10_200_000;
    cloned.scenario.incidentConfig = { enabled: false };
    cloned.scenario.weatherSchedule = [
      { atMs: 1_540_000, rainIntensity: 0.12, airTempC: 21.0, trackTempC: 27.5, summary: 'drying' },
      { atMs: 1_650_000, rainIntensity: 0.0, airTempC: 22.5, trackTempC: 31.5, summary: 'dry' },
    ];
    cloned.scenario.raceControlSchedule = [
      { id: 'mc-vsc-1', atMs: 1_680_000, kind: 'GLOBAL_VSC_ON', reason: 'probe VSC' },
      { id: 'mc-red-1', atMs: 1_710_000, kind: 'GLOBAL_RED_ON', reason: 'probe Red Flag' },
      { id: 'mc-resume-1', atMs: 1_735_000, kind: 'GLOBAL_GREEN_RESUME', reason: 'probe resume' },
    ];
    return cloned;
  };

  it('does not trigger a premature fixed red flag at L19 on unmodified calibrated Monaco prototype', () => {
    const s0 = initialize(monacoBundle, 202604);
    expect(s0.scheduledLaps).toBe(78);
    expect(s0.simulationTimeMs).toBe(1_560_000);
    expect(s0.raceClock.totalElapsedMs).toBe(5_460_000);
    const afterL19Window = advanceUntil(s0, 1_750_000).state;
    expect(afterL19Window.phase).toBe('running');
  });

  it('pauses raceClock during red flag while advancing totalClock, allows free tyre swap, and finishes via total_clock_limit', () => {
    const rfFixture = createMonacoRedFlagFixture();
    const s0 = initialize(rfFixture, 202604);
    expect(s0.scheduledLaps).toBe(78);
    expect(s0.raceClock.maxTotalElapsedMs).toBe(10_800_000);

    // Advance into fixture Red Flag window (atMs 1710000..1735000)
    const inRed = advanceUntil(s0, 1_715_000).state;
    expect(inRed.phase).toBe('red_flag');
    const netBeforeRed = inRed.raceClock.elapsedMs;
    const totalBeforeRed = inRed.raceClock.totalElapsedMs;

    // Issue BOX for LEC during red flag -> executes free swap immediately!
    const swapCmd: RaceCommand = {
      id: 'rf-swap-lec',
      driverId: 'drv-lec',
      issuedAtMs: inRed.simulationTimeMs + FIXED_STEP_MS,
      type: 'BOX',
      compound: 'M',
      source: 'player',
    };
    const afterSwap = step(inRed, { dtMs: FIXED_STEP_MS, commands: [swapCmd] });
    expect(afterSwap.state.commandRecords['rf-swap-lec']?.status).toBe('completed');
    const lecAfter = afterSwap.state.cars.find((c) => c.driverId === 'drv-lec')!;
    expect(lecAfter.tyre.compound).toBe('M');
    const rfRecord = afterSwap.state.pitStopRecords.find((r) => r.wasRedFlagSwap);
    expect(rfRecord?.pitLossMs).toBe(0);
    expect(afterSwap.state.raceClock.elapsedMs).toBe(netBeforeRed); // paused net race clock
    expect(afterSwap.state.raceClock.totalElapsedMs).toBe(totalBeforeRed + FIXED_STEP_MS); // total clock ticked

    // Verify rolling restart pack compression right at GLOBAL_GREEN_RESUME preserves strict standings order
    const preRestart = advanceUntil(afterSwap.state, 1_734_750).state;
    const preRestartStandings = computeStandings(preRestart).map((s) => s.car.driverId);
    const resumed = step(preRestart, { dtMs: FIXED_STEP_MS });
    expect(resumed.state.phase).toBe('running');
    expect(resumed.events.some((e) => e.type === 'SC_RESTART')).toBe(true);
    const postRestartStandings = computeStandings(resumed.state).map((s) => s.car.driverId);
    expect(postRestartStandings).toEqual(preRestartStandings);

    // Advance to natural finish via 3-hour total clock limit
    const finished = advanceUntil(resumed.state, resumed.state.simulationTimeMs + 320_000).state;
    expect(finished.phase).toBe('finished');
    expect(finished.finishReason).toBe('total_clock_limit');
    const summary = buildPlayerObservation(finished, []).summary!;
    expect(summary.finishReason).toBe('total_clock_limit');
    expect(summary.lapHistory.length).toBeGreaterThanOrEqual(4);
    expect(summary.pitStopRecords.length).toBeGreaterThanOrEqual(1);
    expect(summary.referenceComparison?.kind).toBe('historical_result');
  });

  it('strictly isolates postRaceReference during active race and exposes it only on finish', () => {
    const s0 = initialize(rivieraBundle, 202604);
    const liveObs = buildPlayerObservation(s0, []);
    const rivalObs = buildRivalObservation(s0, 'drv-bec');
    expect(liveObs.summary).toBeNull();
    expect(JSON.stringify(liveObs)).not.toContain('driverFinishPositions');
    expect(JSON.stringify(rivalObs)).not.toContain('historicalReference');

    const fin = advanceUntil(s0, s0.simulationTimeMs + 900_000).state;
    expect(fin.phase).toBe('finished');
    expect(fin.finishReason).toBe('scheduled_laps');
    const finObs = buildPlayerObservation(fin, []);
    expect(finObs.summary?.referenceComparison?.winnerLabel).toBeTruthy();
    expect(finObs.summary?.lapHistory.length).toBeGreaterThanOrEqual(5);
  });

  it('produces explainable counterfactual outcomes across conservative vs early undercut vs premature slick on Riviera GP and Monaco', () => {
    const runPolicy = (
      bundle: typeof rivieraBundle,
      cmds: RaceCommand[],
    ) => {
      const s0 = initialize(bundle, 202604);
      const res = advanceUntil(s0, s0.simulationTimeMs + 950_000, { commands: cmds });
      expect(res.state.phase).toBe('finished');
      const obs = buildPlayerObservation(res.state, res.events);
      return {
        summary: obs.summary!,
        standings: computeStandings(res.state),
      };
    };

    // Riviera GP counterfactuals (takeoverTimeMs = 1_200_000, Red Flag = 1_480_000..1_500_000)
    const rivConservative = runPolicy(rivieraBundle, []);
    const rivOptimalTwoStage = runPolicy(rivieraBundle, [
      {
        id: 'cf-van-i',
        driverId: 'drv-van',
        issuedAtMs: 1_205_000,
        type: 'BOX',
        compound: 'I',
      },
      {
        id: 'cf-sat-i',
        driverId: 'drv-sat',
        issuedAtMs: 1_285_000,
        type: 'BOX',
        compound: 'I',
      },
      {
        id: 'cf-van-rf-m',
        driverId: 'drv-van',
        issuedAtMs: 1_482_000,
        type: 'BOX',
        compound: 'M',
      },
      {
        id: 'cf-sat-rf-m',
        driverId: 'drv-sat',
        issuedAtMs: 1_482_500,
        type: 'BOX',
        compound: 'M',
      },
    ]);
    const rivEarlySlick = runPolicy(rivieraBundle, [
      {
        id: 'cf-van-m',
        driverId: 'drv-van',
        issuedAtMs: 1_205_000,
        type: 'BOX',
        compound: 'M',
      },
      {
        id: 'cf-sat-m',
        driverId: 'drv-sat',
        issuedAtMs: 1_285_000,
        type: 'BOX',
        compound: 'M',
      },
    ]);

    // Check staggered Inter -> Red Flag Slick finishes strongly and outperforms passive stay-out;
    // Compare pre-dry distance at 1_435_000 against premature slick gamble
    expect(rivOptimalTwoStage.summary.playerPoints).toBeGreaterThan(
      rivConservative.summary.playerPoints,
    );
    const preDryOptimal = advanceUntil(initialize(rivieraBundle, 202604), 1_435_000, {
      commands: [
        { id: 'cf-van-i', driverId: 'drv-van', issuedAtMs: 1_205_000, type: 'BOX', compound: 'I' },
      ],
    }).state.cars.find((c) => c.driverId === 'drv-van')!;
    const preDryEarlySlick = advanceUntil(initialize(rivieraBundle, 202604), 1_435_000, {
      commands: [
        { id: 'cf-van-m', driverId: 'drv-van', issuedAtMs: 1_205_000, type: 'BOX', compound: 'M' },
      ],
    }).state.cars.find((c) => c.driverId === 'drv-van')!;
    expect(preDryOptimal.totalDistanceM).toBeGreaterThan(preDryEarlySlick.totalDistanceM);
    expect(rivOptimalTwoStage.summary.pitStopRecords.some((p) => p.driverId === 'drv-van')).toBe(true);
    const vanFirstStop = rivOptimalTwoStage.summary.pitStopRecords.find(
      (p) => p.driverId === 'drv-van' && !p.wasRedFlagSwap,
    );
    expect(vanFirstStop?.fromCompound).toBe('W');
    expect(vanFirstStop?.toCompound).toBe('I');

    // No car should ever record an artificially compressed bestLapMs after a Red Flag restart
    for (const s of [rivConservative, rivOptimalTwoStage, rivEarlySlick]) {
      for (const entry of s.standings) {
        if (entry.car.bestLapMs !== null) {
          expect(entry.car.bestLapMs).toBeGreaterThanOrEqual(
            rivieraBundle.circuit.baseLapTimeMs * 0.85,
          );
        }
      }
    }

    // Calibrated Monaco counterfactuals (takeoverTimeMs = 1_560_000, fast total-window horizon for test speed)
    const monCfBundle = structuredClone(monacoBundle);
    monCfBundle.scenario.initialTotalElapsedMs = 10_200_000;
    const monConservative = runPolicy(monCfBundle, []);
    const monStaggered = runPolicy(monCfBundle, [
      {
        id: 'cf-lec-i',
        driverId: 'drv-lec',
        issuedAtMs: 1_565_000,
        type: 'BOX',
        compound: 'I',
      },
      {
        id: 'cf-sai-i',
        driverId: 'drv-sai',
        issuedAtMs: 1_655_000,
        type: 'BOX',
        compound: 'I',
      },
      {
        id: 'cf-lec-m',
        driverId: 'drv-lec',
        issuedAtMs: 1_860_000,
        type: 'BOX',
        compound: 'M',
      },
      {
        id: 'cf-sai-m',
        driverId: 'drv-sai',
        issuedAtMs: 1_950_000,
        type: 'BOX',
        compound: 'M',
      },
    ]);
    expect(
      monStaggered.summary.pitStopRecords.filter(
        (p) => p.driverId === 'drv-lec' || p.driverId === 'drv-sai',
      ).length,
    ).toBeGreaterThanOrEqual(4);
    const lecFirstStop = monStaggered.summary.pitStopRecords.find(
      (p) => p.driverId === 'drv-lec' && !p.wasRedFlagSwap,
    );
    expect(lecFirstStop?.fromCompound).toBe('W');
    expect(lecFirstStop?.toCompound).toBe('I');
    expect(monStaggered.summary.playerPoints).toBeGreaterThanOrEqual(
      monConservative.summary.playerPoints,
    );
    for (const s of [monConservative, monStaggered]) {
      for (const entry of s.standings) {
        if (entry.car.bestLapMs !== null) {
          expect(entry.car.bestLapMs).toBeGreaterThanOrEqual(
            monacoBundle.circuit.baseLapTimeMs * 0.85,
          );
        }
      }
    }
    expect(monConservative.summary.winnerDriverId).toBeTruthy();

    console.log(
      'COUNTERFACTUAL_BENCHMARK',
      JSON.stringify({
        riviera: {
          conservative: {
            winner: rivConservative.summary.winnerName,
            points: rivConservative.summary.playerPoints,
            pos: rivConservative.summary.playerResults.map((r) => `${r.driverCode}:P${r.position}`),
          },
          optimalTwoStage: {
            winner: rivOptimalTwoStage.summary.winnerName,
            points: rivOptimalTwoStage.summary.playerPoints,
            pos: rivOptimalTwoStage.summary.playerResults.map((r) => `${r.driverCode}:P${r.position}`),
          },
          earlySlick: {
            winner: rivEarlySlick.summary.winnerName,
            points: rivEarlySlick.summary.playerPoints,
            pos: rivEarlySlick.summary.playerResults.map((r) => `${r.driverCode}:P${r.position}`),
          },
        },
        monaco: {
          conservative: {
            winner: monConservative.summary.winnerName,
            points: monConservative.summary.playerPoints,
            pos: monConservative.summary.playerResults.map((r) => `${r.driverCode}:P${r.position}`),
          },
          staggered: {
            winner: monStaggered.summary.winnerName,
            points: monStaggered.summary.playerPoints,
            pos: monStaggered.summary.playerResults.map((r) => `${r.driverCode}:P${r.position}`),
          },
        },
      }),
    );
  });

  it('closes race cleanly when timed limit hits during red flag without leaving cars stuck', () => {
    const modBundle = structuredClone(rivieraBundle);
    modBundle.scenario.raceControlSchedule = [
      { id: 'rf-stuck-probe', atMs: modBundle.scenario.takeoverTimeMs + 5_000, kind: 'GLOBAL_RED_ON', reason: 'suspension' },
    ];
    modBundle.ruleset.maxTotalElapsedMs = modBundle.scenario.takeoverTimeMs + 10_000;
    const s0 = initialize(modBundle, 202604);
    const fin = advanceUntil(s0, modBundle.scenario.takeoverTimeMs + 12_000).state;
    expect(fin.phase).toBe('finished');
    expect(fin.finishReason).toBe('total_clock_limit');
    expect(fin.cars.every((c) => c.status === 'finished')).toBe(true);
  });

  it('ranks higher-lap cars ahead of lapped cars crossing S/F first under timed checkered flag', () => {
    const s = initialize(rivieraBundle, 202604);
    const lenM = s.circuit.lengthM;
    const leader = s.cars[0]!;
    const lapped = s.cars[19]!;
    leader.completedLaps = 14;
    leader.lapDistanceM = lenM * 0.5;
    leader.totalDistanceM = 14 * lenM + lenM * 0.5;
    lapped.completedLaps = 12;
    lapped.lapDistanceM = lenM - 5;
    lapped.totalDistanceM = 12 * lenM + (lenM - 5);
    s.leaderCompletedLaps = 14;
    s.ruleset.maxRaceTimeMs = s.raceClock.elapsedMs + 500;
    s.raceClock.remainingMs = 500;
    s.raceControlSchedule = [];
    const r = advanceUntil(s, s.simulationTimeMs + 2_000).state;
    expect(r.finishReason).toBe('race_clock_limit');
    const ranked = computeStandings(r);
    const leaderRank = ranked.findIndex((x) => x.car.driverId === leader.driverId);
    const lappedRank = ranked.findIndex((x) => x.car.driverId === lapped.driverId);
    expect(leaderRank).toBeLessThan(lappedRank);
  });

  it('keeps legacy single-clock scenarios paused under red flag without false total_clock_limit', () => {
    const legacyBundle = structuredClone(wetStreetBundle);
    expect(legacyBundle.ruleset.maxTotalElapsedMs).toBeUndefined();
    const s0 = initialize(legacyBundle, 202604);
    expect(s0.raceClock.maxTotalElapsedMs).toBeNull();
    expect(s0.raceClock.totalRemainingMs).toBeNull();

    // Even near remaining net time, entering red flag pauses raceClock without triggering total_clock_limit
    s0.raceClock.elapsedMs = legacyBundle.ruleset.maxRaceTimeMs - 500;
    s0.raceClock.remainingMs = 500;
    s0.raceControlSchedule = [
      { id: 'rf-legacy', atMs: s0.simulationTimeMs + FIXED_STEP_MS, kind: 'GLOBAL_RED_ON', reason: 'legacy pause' },
    ];
    const inRed = advanceUntil(s0, s0.simulationTimeMs + 5_000).state;
    expect(inRed.phase).toBe('red_flag');
    expect(inRed.checkeredTriggered).toBe(false);
    expect(inRed.raceClock.remainingMs).toBe(500);
  });

  it('preserves completedLaps in compressPackForRestart across S/F without silent increments', () => {
    const s = initialize(rivieraBundle, 202604);
    const lenM = s.circuit.lengthM;
    const a = s.cars[0]!;
    const b = s.cars[1]!;
    a.completedLaps = 14;
    a.lapDistanceM = 100;
    a.totalDistanceM = 14 * lenM + 100;
    b.completedLaps = 13;
    b.lapDistanceM = lenM - 100;
    b.totalDistanceM = 13 * lenM + (lenM - 100);
    s.leaderCompletedLaps = 14;
    s.phase = 'red_flag';
    s.globalFlag = 'red';
    s.raceControlSchedule = [
      { id: 'restart-lap-guard', atMs: s.simulationTimeMs + FIXED_STEP_MS, kind: 'GLOBAL_GREEN_RESUME', reason: 'probe' },
    ];
    const res = step(s, { dtMs: FIXED_STEP_MS });
    expect(res.state.phase).toBe('running');
    // Restart compression keeps b behind S/F (lap 13); only normal green movement completes lap 14 with LAP_COMPLETED
    expect(res.events.some((e) => e.type === 'LAP_COMPLETED' && e.driverId === b.driverId)).toBe(true);
  });

  it('marks superseded pending BOX command cancelled on red flag swap and excludes red flag suspension from pitLossMs', () => {
    // 1. Superseded pending BOX record right before Red Flag becomes cancelled when red flag swap executes
    const s0 = initialize(createMonacoRedFlagFixture(), 202604);
    const preRed = advanceUntil(s0, 1_708_000).state;
    const pendingBox: RaceCommand = {
      id: 'queued-box-lec',
      driverId: 'drv-lec',
      issuedAtMs: preRed.simulationTimeMs + FIXED_STEP_MS,
      type: 'BOX',
      compound: 'I',
      source: 'player',
    };
    const withPending = step(preRed, { dtMs: FIXED_STEP_MS, commands: [pendingBox] }).state;
    expect(withPending.commandRecords['queued-box-lec']?.status).toBe('accepted');

    // Enter Red Flag and issue free swap
    const inRed = advanceUntil(withPending, 1_715_000).state;
    expect(inRed.phase).toBe('red_flag');
    const redSwap: RaceCommand = {
      id: 'red-swap-lec',
      driverId: 'drv-lec',
      issuedAtMs: inRed.simulationTimeMs + FIXED_STEP_MS,
      type: 'BOX',
      compound: 'M',
      source: 'player',
    };
    const afterRedSwap = step(inRed, { dtMs: FIXED_STEP_MS, commands: [redSwap] }).state;
    expect(afterRedSwap.commandRecords['queued-box-lec']?.status).toBe('cancelled');
    expect(afterRedSwap.commandRecords['red-swap-lec']?.status).toBe('completed');

    // 2. Red flag pause while a car is inside pit lane does not inflate pitLossMs
    const cleanBundle = structuredClone(rivieraBundle);
    cleanBundle.scenario.raceControlSchedule = [];
    const baseline = initialize(cleanBundle, 202604);
    const boxVan: RaceCommand = {
      id: 'pit-van',
      driverId: 'drv-van',
      issuedAtMs: baseline.simulationTimeMs + FIXED_STEP_MS,
      type: 'BOX',
      compound: 'I',
      source: 'player',
    };
    const baselineAfterPit = advanceUntil(baseline, baseline.simulationTimeMs + 120_000, { commands: [boxVan] }).state;
    const baselineLoss = baselineAfterPit.pitStopRecords.find((r) => r.driverId === 'drv-van')!.pitLossMs;

    // Now inject a 20-second red flag right after VAN enters pit lane
    let cur = initialize(cleanBundle, 202604);
    let enteredPit = false;
    for (let i = 0; i < 600; i += 1) {
      const cmds = i === 0 ? [boxVan] : [];
      cur = step(cur, { dtMs: FIXED_STEP_MS, commands: cmds }).state;
      const van = cur.cars.find((c) => c.driverId === 'drv-van')!;
      if (van.path !== 'track' && !enteredPit) {
        enteredPit = true;
        cur.raceControlSchedule.push(
          { id: 'rf-pit-pause', atMs: cur.simulationTimeMs + FIXED_STEP_MS, kind: 'GLOBAL_RED_ON', reason: 'pit pause' },
          { id: 'rf-pit-resume', atMs: cur.simulationTimeMs + 20_000 + FIXED_STEP_MS, kind: 'GLOBAL_GREEN_RESUME', reason: 'resume' },
        );
      }
    }
    const pausedStop = cur.pitStopRecords.find((r) => r.driverId === 'drv-van');
    expect(enteredPit).toBe(true);
    expect(pausedStop).toBeDefined();
    expect(Math.abs(pausedStop!.pitLossMs - baselineLoss)).toBeLessThanOrEqual(500);
  });

  it('tracks liveTelemetry causally on PlayerObservation while excluding it from RivalObservation', () => {
    const s0 = initialize(rivieraBundle, 202604);
    const obs0 = buildPlayerObservation(s0, []);
    const rival0 = buildRivalObservation(s0, 'drv-bec');
    expect(obs0.liveTelemetry.completedLaps.some((l) => l.source === 'takeover_snapshot')).toBe(true);
    expect(obs0.liveTelemetry.stints).toHaveLength(20);
    expect((rival0 as unknown as Record<string, unknown>).liveTelemetry).toBeUndefined();

    // Advance 2 laps and ensure newly completed simulated laps appear cleanly without future schedule leakage
    const s2 = advanceUntil(s0, s0.simulationTimeMs + 190_000).state;
    const obs2 = buildPlayerObservation(s2, []);
    const simulatedLaps = obs2.liveTelemetry.completedLaps.filter((l) => l.source === 'simulated');
    expect(simulatedLaps.length).toBeGreaterThan(0);
    expect(obs2.liveTelemetry.observedUpToLap).toBeGreaterThan(obs0.liveTelemetry.observedUpToLap);
  });
});
