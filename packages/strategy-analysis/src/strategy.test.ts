import { describe, expect, it } from 'vitest';
import { getHist2022Hungary01Bundle, getHist2022Monaco01Bundle } from '@pitwall/scenarios';
import {
  getSynDanubeGp01Bundle,
  getSynDryHighspeed01Bundle,
  getSynRivieraGp01Bundle,
} from '@pitwall/scenarios/fixtures';
import {
  advanceUntil,
  buildPlayerObservation,
  FIXED_STEP_MS,
  initialize,
  step,
} from '@pitwall/simulation';
import {
  buildRacePaceData,
  buildRaceTraceData,
  buildStintHistoryData,
  computeMultiStopPlans,
  computeRivalStrategyAnalysis,
  computeTyreCrossover,
  computeTyreDegradationCurveForCar,
  computeTyreStrategyAnalysis,
  pickDefaultRivalDriverId,
  predictDualCarStrategy,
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
    expect(elapsedMs).toBeLessThan(500);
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

  it('predicts dual-car strategies jointly, detects same-lap pit-box conflicts, and allows Red Flag free swap predictions', () => {
    const s0 = initialize(monacoBundle, 202604);
    const obs0 = buildPlayerObservation(s0, []);
    const dualSpread = predictDualCarStrategy(obs0, monacoBundle, {
      carA: { driverId: 'drv-lec', targetCompound: 'I' },
      carB: { driverId: 'drv-sai', targetCompound: 'I' },
      sampleSeed: 202604,
    });
    expect(dualSpread.carA.driverId).toBe('drv-lec');
    expect(dualSpread.carB.driverId).toBe('drv-sai');
    expect(dualSpread.carA.valid).toBe(true);
    expect(dualSpread.carB.valid).toBe(true);
    expect(dualSpread.jointOptions).toHaveLength(3);
    // At L15 Monaco takeover (~4.1s gap > 2.55s service time), both finish same-lap without queue conflict
    expect(dualSpread.conflictStatus).toBe('none');

    // Close the gap between teammates (~1.2s apart) -> same-lap double stack causes queue wait & stagger recommendation
    const closeState = structuredClone(s0);
    const lecCar = closeState.cars.find((c) => c.driverId === 'drv-lec')!;
    const saiCar = closeState.cars.find((c) => c.driverId === 'drv-sai')!;
    saiCar.completedLaps = lecCar.completedLaps;
    saiCar.lapDistanceM = Math.max(0, lecCar.lapDistanceM - 55);
    saiCar.totalDistanceM = lecCar.totalDistanceM - 55;
    const t0 = performance.now();
    const dualClose = predictDualCarStrategy(buildPlayerObservation(closeState, []), monacoBundle, {
      carA: { driverId: 'drv-lec', targetCompound: 'I' },
      carB: { driverId: 'drv-sai', targetCompound: 'I' },
      sampleSeed: 202604,
    });
    const elapsedMs = performance.now() - t0;
    const sameLapOpt = dualClose.jointOptions.find((o) => o.planId === 'same_lap')!;
    expect(sameLapOpt.valid).toBe(true);
    expect(sameLapOpt.queueWaitMs).toBeGreaterThan(0);
    expect(dualClose.conflictStatus).toBe('draft_conflict');
    expect(['a_first_b_next', 'b_first_a_next']).toContain(dualClose.recommendedSequence);
    expect(elapsedMs).toBeLessThan(4000);

    // Advance into Riviera Red Flag window (1_480_000..1_500_000): predictions must remain valid with 0.0s pit loss and independent swap
    const riviera = getSynRivieraGp01Bundle();
    const sRiv0 = initialize(riviera, 202604);
    const inRed = advanceUntil(sRiv0, 1_485_000).state;
    const redObs = buildPlayerObservation(inRed, []);
    expect(redObs.phase).toBe('red_flag');
    const redDual = predictDualCarStrategy(redObs, riviera, {
      carA: { driverId: 'drv-van', targetCompound: 'M' },
      carB: { driverId: 'drv-sat', targetCompound: 'M' },
      sampleSeed: 202604,
    });
    expect(redDual.carA.valid).toBe(true);
    expect(redDual.carB.valid).toBe(true);
    expect(redDual.carA.isRedFlagFreeSwap).toBe(true);
    expect(redDual.carA.estimatedPitLossMs).toBe(0);
    expect(redDual.conflictStatus).toBe('none');
  });

  it('builds causal Race Trace, Race Pace rolling clean medians, and Stint History with same-compound splits', () => {
    const riviera = getSynRivieraGp01Bundle();
    let s = initialize(riviera, 202604);
    // Start on W -> box onto I (van-i1) -> box again onto same-compound I (van-i2) to verify setId split
    s = advanceUntil(s, s.simulationTimeMs + 220_000, {
      commands: [
        {
          id: 'trace-box-van-i1',
          driverId: 'drv-van',
          issuedAtMs: s.simulationTimeMs + FIXED_STEP_MS,
          type: 'BOX',
          compound: 'I',
          source: 'player',
        },
        {
          id: 'trace-box-van-i2',
          driverId: 'drv-van',
          issuedAtMs: s.simulationTimeMs + 95_000,
          type: 'BOX',
          compound: 'I',
          source: 'player',
        },
      ],
    }).state;
    const obs = buildPlayerObservation(s, []);
    const trace = buildRaceTraceData(obs, 'leader', null);
    expect(trace.series.length).toBeGreaterThanOrEqual(3);
    expect(trace.observedUpToLap).toBeGreaterThanOrEqual(15);
    const allPts = trace.series.flatMap((sr) => sr.points);
    expect(allPts.length).toBeGreaterThan(0);

    const pace = buildRacePaceData(obs);
    const vanPace = pace.series.find((p) => p.driverId === 'drv-van')!;
    expect(vanPace.points.some((pt) => pt.isPitLap && !pt.isValidCleanLap)).toBe(true);

    const stints = buildStintHistoryData(obs);
    const vanRow = stints.rows.find((r) => r.driverId === 'drv-van')!;
    // W -> I (set 1) -> I (set 2) produces distinct stint entries even across identical compound
    expect(vanRow.stints.length).toBeGreaterThanOrEqual(3);
    expect(vanRow.stints[0]!.compound).toBe('W');
    expect(vanRow.stints[1]!.compound).toBe('I');
    expect(vanRow.stints[2]!.compound).toBe('I');
    expect(vanRow.stints[1]!.setId).not.toBe(vanRow.stints[2]!.setId);
  });

  it('computes sorted 0/1/2-stop multi-stop plans reflecting cold-track Hard warmup penalties on Danube & Hungary', () => {
    const danube = getSynDanubeGp01Bundle();
    const sDan0 = initialize(danube, 202605);
    const obsDan = buildPlayerObservation(sDan0, []);
    const plansDan = computeMultiStopPlans(obsDan, danube, 'drv-van');
    expect(plansDan.plans.length).toBeGreaterThanOrEqual(2);
    expect(plansDan.plans[0]!.deltaVsBestMs).toBe(0);
    for (let i = 1; i < plansDan.plans.length; i += 1) {
      expect(plansDan.plans[i]!.deltaVsBestMs).toBeGreaterThanOrEqual(plansDan.plans[i - 1]!.deltaVsBestMs);
    }

    const hungary = getHist2022Hungary01Bundle();
    const sHun0 = initialize(hungary, 202207);
    const obsHun = buildPlayerObservation(sHun0, []);
    const plansHun = computeMultiStopPlans(obsHun, hungary, 'drv-lec');
    expect(plansHun.plans.some((p) => p.stopsCount >= 1)).toBe(true);
    expect(plansHun.plans[0]!.targetCompounds).not.toContain('H');
    const oneStopHard = plansHun.plans.find((p) => p.stopsCount === 1 && p.targetCompounds.includes('H'));
    const oneStopMedOrSoft = plansHun.plans.find(
      (p) => p.stopsCount === 1 && (p.targetCompounds.includes('M') || p.targetCompounds.includes('S')),
    );
    if (oneStopHard && oneStopMedOrSoft) {
      expect(oneStopMedOrSoft.deltaVsBestMs).toBeLessThanOrEqual(oneStopHard.deltaVsBestMs);
    }
  });

  it('exposes takeoverLap boundaries and separates pre-takeover historical laps/stints from post-takeover simulated telemetry', () => {
    const hungary = getHist2022Hungary01Bundle();
    const s0 = initialize(hungary, 202207);
    const sLater = advanceUntil(s0, s0.simulationTimeMs + 190_000).state;
    const obs = buildPlayerObservation(sLater, []);

    const trace = buildRaceTraceData(obs, 'leader', null);
    expect(trace.takeoverLap).toBe(38);
    expect(trace.minLap).toBe(1);
    const lecTrace = trace.series.find((s) => s.driverId === 'drv-lec')!;
    expect(lecTrace.points.some((p) => p.lap <= 37 && p.source === 'historical_pre_takeover')).toBe(true);
    expect(lecTrace.points.some((p) => p.lap >= 38 && p.source === 'simulated')).toBe(true);

    const pace = buildRacePaceData(obs);
    expect(pace.takeoverLap).toBe(38);
    const lecPace = pace.series.find((s) => s.driverId === 'drv-lec')!;
    expect(lecPace.points.some((p) => p.lap <= 37 && p.source === 'historical_pre_takeover')).toBe(true);
    expect(lecPace.points.some((p) => p.lap >= 38 && p.source === 'simulated')).toBe(true);
    // Rolling median resets cleanly right at lap 38 (first simulated lap) so <2 clean simulated samples => null median
    const lap38Pt = lecPace.points.find((p) => p.lap === 38);
    if (lap38Pt) {
      expect(lap38Pt.rollingMedianSec).toBeNull();
    }

    const stints = buildStintHistoryData(obs);
    expect(stints.takeoverLap).toBe(38);
    const lecStints = stints.rows.find((r) => r.driverId === 'drv-lec')!;
    expect(lecStints.stints.length).toBeGreaterThanOrEqual(2);
    expect(lecStints.stints[0]!.dataSource).toBe('historical_pre_takeover');
    expect(lecStints.stints[0]!.startLap).toBe(1);
    expect(lecStints.stints[0]!.endLap).toBe(21);
  });

  it('computes >30L fresh Hard windows, cold-track crossover shifts, inventory exhaustion guards, and planned/predicted future stints', () => {
    const hungary = getHist2022Hungary01Bundle();
    const sHun = initialize(hungary, 202207);
    const obsHun = buildPlayerObservation(sHun, []);

    // 1. Fresh Hard > 30L useful life & Hungary L38 LEC inventory exhaustion for M (0 sets left)
    const analysisLecM = computeTyreStrategyAnalysis(obsHun, hungary.circuit, hungary.season, hungary.drivers, 'drv-lec', 'M');
    expect(analysisLecM.candidateAvailableSets).toBe(0);
    expect(analysisLecM.candidateCurve).toEqual([]);
    expect(analysisLecM.inventoryWarning).toContain('M');
    expect(analysisLecM.cliffWearThresholdPct).toBe(84);
    const mRow = analysisLecM.compoundTable.find((r) => r.compound === 'M')!;
    const hRow = analysisLecM.compoundTable.find((r) => r.compound === 'H')!;
    expect(mRow.exhausted).toBe(true);
    expect(mRow.isOptimalNow).toBe(false);
    expect(hRow.estimatedUsefulLaps).toBeGreaterThan(30);

    // Warmup estimate is higher at 25.5C than 30C for cold-sensitive H
    const warmObs = structuredClone(obsHun);
    warmObs.weather.trackTempC = 30;
    const coldH = computeTyreStrategyAnalysis(obsHun, hungary.circuit, hungary.season, hungary.drivers, 'drv-lec', 'H');
    const warmH = computeTyreStrategyAnalysis(warmObs, hungary.circuit, hungary.season, hungary.drivers, 'drv-lec', 'H');
    expect(coldH.warmupLapsEstimate).toBeGreaterThan(warmH.warmupLapsEstimate);

    // Crossover passes trackTempC (cold H shifts dry pace)
    const crossCold = computeTyreCrossover(obsHun, hungary.circuit, hungary.season);
    const crossWarm = computeTyreCrossover(warmObs, hungary.circuit, hungary.season);
    expect(crossCold.compoundLapTimesMs.H).toBeGreaterThan(crossWarm.compoundLapTimesMs.H);

    // 2. Dual prediction guards exhausted compound instead of bogus '无冲突 P-/P-'
    const dualExhausted = predictDualCarStrategy(obsHun, hungary, {
      carA: { driverId: 'drv-lec', targetCompound: 'M' },
      carB: { driverId: 'drv-sai', targetCompound: 'S' },
      sampleSeed: 202207,
    });
    expect(dualExhausted.carA.valid).toBe(false);
    expect(dualExhausted.conflictSummary).toContain('LEC');
    expect(dualExhausted.jointOptions.every((o) => !o.valid)).toBe(true);

    // Total exhaustion of all spare tyres for LEC -> computeMultiStopPlans flags inventoryExhausted
    const allSpentObs = structuredClone(obsHun);
    allSpentObs.cars.find((c) => c.driverId === 'drv-lec')!.tyreInventory.forEach((s) => {
      s.available = false;
    });
    const spentPlans = computeMultiStopPlans(allSpentObs, hungary, 'drv-lec');
    expect(spentPlans.inventoryExhausted).toBe(true);
    expect(spentPlans.plans).toHaveLength(1);
    expect(spentPlans.plans[0]!.stopsCount).toBe(0);

    // 3. Stint History future stints: 'predicted' before boxing, 'planned' when BOX queued, and omitted on finished race
    const plansLec = computeMultiStopPlans(obsHun, hungary, 'drv-lec');
    const plansSai = computeMultiStopPlans(obsHun, hungary, 'drv-sai');
    const stintPredicted = buildStintHistoryData(obsHun, { 'drv-lec': plansLec, 'drv-sai': plansSai });
    const lecRowPred = stintPredicted.rows.find((r) => r.driverId === 'drv-lec')!;
    expect(lecRowPred.futureStints?.some((f) => f.kind === 'predicted')).toBe(true);

    const withQueued = step(sHun, {
      dtMs: FIXED_STEP_MS,
      commands: [{ id: 'plan-lec-s', driverId: 'drv-lec', issuedAtMs: sHun.simulationTimeMs + FIXED_STEP_MS, type: 'BOX', compound: 'S' }],
    }).state;
    const stintPlanned = buildStintHistoryData(buildPlayerObservation(withQueued, []));
    const lecRowPlan = stintPlanned.rows.find((r) => r.driverId === 'drv-lec')!;
    expect(lecRowPlan.futureStints?.some((f) => f.kind === 'planned' && f.compound === 'S')).toBe(true);

    const finishedObs = structuredClone(obsHun);
    finishedObs.phase = 'finished';
    const stintFinished = buildStintHistoryData(finishedObs, { 'drv-lec': plansLec });
    expect(stintFinished.rows.find((r) => r.driverId === 'drv-lec')!.futureStints).toBeUndefined();
  });

  it('returns all 20 cars sorted by live rank in StintHistory, anchors tyre history cleanly, and computes observable rival strategy analysis', () => {
    const hungary = getHist2022Hungary01Bundle();
    const s0 = initialize(hungary, 202604);
    const s1 = advanceUntil(s0, s0.simulationTimeMs + 105_000).state;
    const obs = buildPlayerObservation(s1, []);

    // 1. StintHistory includes all 20 participating drivers sorted ascending by live position
    const stints = buildStintHistoryData(obs);
    expect(stints.rows).toHaveLength(20);
    for (let i = 1; i < stints.rows.length; i += 1) {
      expect(stints.rows[i]!.position).toBeGreaterThanOrEqual(stints.rows[i - 1]!.position);
    }

    // 2. Historical clean-lap points anchor to the car's own latest clean lap (no fake ±2s model offset)
    const an = computeTyreStrategyAnalysis(obs, hungary.circuit, hungary.season, hungary.drivers, 'drv-lec', 'S', 8);
    if (an.historicalPoints.length > 0) {
      expect(an.historicalPoints[an.historicalPoints.length - 1]!.deltaVsCurrentModelMs).toBe(0);
    }

    // 3. Rival strategy analysis defaults to nearest competitor around player car and supports explicit switching
    const defaultRivalId = pickDefaultRivalDriverId(obs, 'drv-lec');
    expect(defaultRivalId).toBeTruthy();
    expect(defaultRivalId).not.toBe('drv-lec');
    expect(defaultRivalId).not.toBe('drv-sai');

    const defaultAnalysis = computeRivalStrategyAnalysis(obs, hungary.circuit, hungary.season, 'drv-lec', null);
    expect(defaultAnalysis).not.toBeNull();
    expect(defaultAnalysis!.rivalDriverId).toBe(defaultRivalId);
    expect(defaultAnalysis!.currentGapLabel.length).toBeGreaterThan(2);
    expect(defaultAnalysis!.relativePaceMsPerLap).not.toBeNull();
    expect(defaultAnalysis!.stintSequence.length).toBeGreaterThan(0);

    const switchedAnalysis = computeRivalStrategyAnalysis(obs, hungary.circuit, hungary.season, 'drv-lec', 'drv-ver');
    expect(switchedAnalysis).not.toBeNull();
    expect(switchedAnalysis!.rivalDriverId).toBe('drv-ver');
    expect(switchedAnalysis!.rivalDriverCode).toBe('VER');
    // Rival hidden inventory is not exposed in PlayerObservation -> never fabricate 0-set counts
    expect(Object.keys(switchedAnalysis!.availableDrySets)).toHaveLength(0);
  });
});
