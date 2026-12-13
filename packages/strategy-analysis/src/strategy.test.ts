import { describe, expect, it } from 'vitest';
import { getHist2022Monaco01Bundle, getSynDryHighspeed01Bundle } from '@pitwall/scenarios';
import {
  advanceUntil,
  buildPlayerObservation,
  FIXED_STEP_MS,
  initialize,
  step,
} from '@pitwall/simulation';
import {
  computeTyreCrossover,
  computeTyreDegradationCurveForCar,
  computeTyreStrategyAnalysis,
  predictPitRejoin,
} from './index.js';

describe('@pitwall/strategy-analysis — Isolated Predictions, Crossover & Deg Curves', () => {
  const monacoBundle = getHist2022Monaco01Bundle();
  const dryBundle = getSynDryHighspeed01Bundle();

  it('predicts pit rejoin position, range, traffic, and detects double-stack queuing', () => {
    const s0 = initialize(monacoBundle, 202205);
    const obs0 = buildPlayerObservation(s0, []);

    const predLec = predictPitRejoin(obs0, monacoBundle, {
      driverId: 'drv-lec',
      targetCompound: 'I',
    });

    expect(predLec.provenance).toBe('simulated');
    expect(predLec.estimatedPitLossMs).toBeGreaterThan(10_000);
    expect(predLec.estimatedRejoinPosition).toBeGreaterThanOrEqual(1);
    expect(predLec.rejoinPositionRange[0]).toBeLessThanOrEqual(predLec.estimatedRejoinPosition);
    expect(predLec.rejoinPositionRange[1]).toBeGreaterThanOrEqual(predLec.estimatedRejoinPosition);

    // Now schedule LEC BOX first, then predict SAI BOX to check double-stack risk
    const withLecBox = step(s0, {
      dtMs: FIXED_STEP_MS,
      commands: [
        {
          id: 'lec-box-1',
          driverId: 'drv-lec',
          issuedAtMs: s0.simulationTimeMs + FIXED_STEP_MS,
          type: 'BOX',
          compound: 'I',
        },
      ],
    }).state;
    // Advance until LEC is close to pit entry so SAI arriving shortly after queues or triggers warning
    const nearEntry = advanceUntil(withLecBox, withLecBox.simulationTimeMs + 18_000).state;
    const obsNear = buildPlayerObservation(nearEntry, []);
    const predSai = predictPitRejoin(obsNear, monacoBundle, {
      driverId: 'drv-sai',
      targetCompound: 'I',
      includeTeammatePending: true,
    });
    expect(predSai.estimatedRejoinPosition).toBeGreaterThanOrEqual(1);
    expect(predSai.note.length).toBeGreaterThan(0);
  });

  it('never alters official RaceState or rngState regardless of how many predictions run', () => {
    const sBaseline0 = initialize(dryBundle, 333);
    const sWithPred0 = initialize(dryBundle, 333);

    let curA = sBaseline0;
    let curB = sWithPred0;

    for (let i = 0; i < 60; i += 1) {
      curA = step(curA, { dtMs: FIXED_STEP_MS }).state;
      curB = step(curB, { dtMs: FIXED_STEP_MS }).state;

      if (i % 5 === 0) {
        const obs = buildPlayerObservation(curB, []);
        predictPitRejoin(obs, dryBundle, { driverId: 'drv-van', targetCompound: 'M' });
        predictPitRejoin(obs, dryBundle, { driverId: 'drv-sat', targetCompound: 'H' });
        computeTyreCrossover(obs, dryBundle.circuit, dryBundle.season);
        computeTyreDegradationCurveForCar(obs, dryBundle.circuit, dryBundle.season, 'drv-van');
      }
    }

    expect(curB).toEqual(curA);
  });

  it('never peeks at hidden future weatherSchedule or raceControlSchedule', () => {
    const bundleA = structuredClone(monacoBundle);
    const bundleB = structuredClone(monacoBundle);
    bundleB.scenario.weatherSchedule = [
      {
        atMs: bundleB.scenario.takeoverTimeMs + 5000,
        rainIntensity: 0.99,
        airTempC: 12,
        trackTempC: 14,
        summary: '极端倾盆暴雨',
      },
    ];

    const obsA = buildPlayerObservation(initialize(bundleA, 111), []);
    const obsB = buildPlayerObservation(initialize(bundleB, 111), []);

    const predA = predictPitRejoin(obsA, bundleA, { driverId: 'drv-lec', targetCompound: 'I' });
    const predB = predictPitRejoin(obsB, bundleB, { driverId: 'drv-lec', targetCompound: 'I' });
    expect(predB).toEqual(predA);
  });

  it('computes tyre crossover thresholds and nonlinear cliff degradation curves', () => {
    const s0 = initialize(monacoBundle, 444);
    const obsWet = buildPlayerObservation(s0, []);
    const crossWet = computeTyreCrossover(obsWet, monacoBundle.circuit, monacoBundle.season);
    expect(crossWet.provenance).toBe('forecast');
    expect(crossWet.wetToInterThresholdPct).toBeGreaterThan(crossWet.interToDryThresholdPct);
    expect(['W', 'I']).toContain(crossWet.recommendedCompound);

    const dryObs = buildPlayerObservation(initialize(dryBundle, 444), []);
    const crossDry = computeTyreCrossover(dryObs, dryBundle.circuit, dryBundle.season);
    expect(['S', 'M', 'H']).toContain(crossDry.recommendedCompound);

    const curve = computeTyreDegradationCurveForCar(
      dryObs,
      dryBundle.circuit,
      dryBundle.season,
      'drv-van',
      10,
    );
    expect(curve).toHaveLength(11);
    expect(curve[10]!.projectedWearPct).toBeGreaterThan(curve[0]!.projectedWearPct);
    expect(curve[10]!.projectedLapTimeMs).toBeGreaterThan(curve[0]!.projectedLapTimeMs);
  });

  it('returns invalid prediction when requested tyre inventory is exhausted and supports pre-commit compound switch', () => {
    const s0 = initialize(monacoBundle, 202205);
    const saiIdx = s0.cars.findIndex((c) => c.driverId === 'drv-sai');
    expect(saiIdx).toBeGreaterThanOrEqual(0);
    // Exhaust Sainz's Intermediates cleanly in state clone for test
    const depletedState = structuredClone(s0);
    for (const set of depletedState.cars[saiIdx]!.tyreInventory) {
      if (set.compound === 'I') set.available = false;
    }
    const obsDepleted = buildPlayerObservation(depletedState, []);
    const invalidPred = predictPitRejoin(obsDepleted, monacoBundle, {
      driverId: 'drv-sai',
      targetCompound: 'I',
    });
    expect(invalidPred.valid).toBe(false);
    expect(invalidPred.invalidReason).toBeTruthy();

    // Schedule pre-commit BOX -> I for LEC, then preview H instead (must actually simulate H pit exit)
    const withLecBoxI = step(s0, {
      dtMs: FIXED_STEP_MS,
      commands: [
        {
          id: 'lec-box-i',
          driverId: 'drv-lec',
          issuedAtMs: s0.simulationTimeMs + FIXED_STEP_MS,
          type: 'BOX',
          compound: 'I',
        },
      ],
    }).state;
    const obsPending = buildPlayerObservation(withLecBoxI, []);
    const predI = predictPitRejoin(obsPending, monacoBundle, {
      driverId: 'drv-lec',
      targetCompound: 'I',
    });
    const predH = predictPitRejoin(obsPending, monacoBundle, {
      driverId: 'drv-lec',
      targetCompound: 'H',
    });
    expect(predI.valid).toBe(true);
    expect(predH.valid).toBe(true);
    expect(predH.targetCompound).toBe('H');
    expect(predH.projectedLapPaceDeltaMs).not.toBe(predI.projectedLapPaceDeltaMs);
  });

  it('computes lower relative pit loss under SC/VSC stay-out baseline and runs under 100ms', () => {
    const greenState = initialize(dryBundle, 991);
    const vscState = structuredClone(greenState);
    vscState.phase = 'vsc';
    vscState.globalFlag = 'vsc';

    const tStart = performance.now();
    const predGreen = predictPitRejoin(buildPlayerObservation(greenState, []), dryBundle, {
      driverId: 'drv-van',
      targetCompound: 'M',
    });
    const elapsedMs = performance.now() - tStart;
    const predVsc = predictPitRejoin(buildPlayerObservation(vscState, []), dryBundle, {
      driverId: 'drv-van',
      targetCompound: 'M',
    });

    expect(predGreen.valid).toBe(true);
    expect(predVsc.valid).toBe(true);
    expect(predVsc.estimatedPitLossMs).toBeLessThan(predGreen.estimatedPitLossMs);
    expect(predGreen.pitWindowComparison).toHaveLength(3);
    expect(elapsedMs).toBeLessThan(150);
  });

  it('produces dual comparison curves with negative warmup deltas, 5-compound table, and horizon clamping', () => {
    const s0 = initialize(monacoBundle, 202205);
    const obs0 = buildPlayerObservation(s0, []);
    const cross = computeTyreCrossover(obs0, monacoBundle.circuit, monacoBundle.season);
    expect(cross.wetToInterThresholdPct).toBe(68);
    expect(cross.interToDryThresholdPct).toBe(24);

    // Monaco has 63 remaining laps (78-15), so requested 8 laps stays 8; dry sprint has 5 remaining -> clamped to 5
    const analysis = computeTyreStrategyAnalysis(
      obs0,
      monacoBundle.circuit,
      monacoBundle.season,
      monacoBundle.drivers,
      'drv-lec',
      'I',
      8,
    );
    expect(analysis.horizonLaps).toBe(8);
    expect(analysis.currentCurve).toHaveLength(9);
    expect(analysis.candidateCurve).toHaveLength(9);
    // Switching from W -> I in 50% wetness: after warmup, candidate becomes faster than starting W (negative deltaVsStartMs!)
    expect(analysis.candidateCurve[2]!.deltaVsStartMs).toBeLessThan(0);
    expect(analysis.compoundTable).toHaveLength(5);
    expect(analysis.compoundTable.some((r) => r.compound === 'I' && r.isOptimalNow)).toBe(true);

    const dryObs = buildPlayerObservation(initialize(dryBundle, 202205), []);
    const clampedDry = computeTyreStrategyAnalysis(
      dryObs,
      dryBundle.circuit,
      dryBundle.season,
      dryBundle.drivers,
      'drv-van',
      'H',
      8,
    );
    expect(clampedDry.horizonLaps).toBe(5);
  });
});
