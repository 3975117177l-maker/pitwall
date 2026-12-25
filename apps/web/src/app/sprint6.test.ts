import { describe, expect, it, vi } from 'vitest';
import type { RaceEvent } from '@pitwall/contracts';
import {
  getHist2022Hungary01Bundle,
  getHist2022Monaco01Bundle,
  listScenarios,
} from '@pitwall/scenarios';
import { advanceUntil, buildPlayerObservation, FIXED_STEP_MS, initialize, step } from '@pitwall/simulation';
import { buildRaceTraceData } from '@pitwall/strategy-analysis';
import {
  buildBestRecordFromObservation,
  getBestRecordForScenario,
  mergeBestRecord,
  sanitizeBestRecords,
} from './bestRecords.js';
import { computeCarEngineeringTelemetry } from './carEngineeringTelemetry.js';
import { GameController } from './gameController.js';
import { getBriefingMetrics, getRacePresentation, raceDisplayTitle } from './raceEntry.js';
import { buildShareReport } from './resultShare.js';
import { RaceAudio, readRaceAudioFrame } from './raceAudio.js';
import {
  checkSaveCompatibility,
  clearAllSaveSlots,
  deleteSaveSlot,
  getScenarioSaveSlotId,
  LS_FALLBACK_KEY,
  PRIMARY_SAVE_SLOT_ID,
  readAllSaveSlots,
  writeSaveSlot,
} from './saveManager.js';
import { DEFAULT_USER_SETTINGS, sanitizeUserSettings } from './userSettings.js';

describe('Sprint 6 — Batched Performance, Deterministic Save/Resume, Sharing', () => {
  const monacoBundle = getHist2022Monaco01Bundle();
  const hungaryBundle = getHist2022Hungary01Bundle();

  it('produces bit-for-bit identical authoritative state after save & deterministic resume on both 2022 Monaco (wet) and 2022 Hungary (dry)', () => {
    for (const bundle of [monacoBundle, hungaryBundle]) {
      const pA = bundle.scenario.playerDriverIds[0];
      const pB = bundle.scenario.playerDriverIds[1];
      const compA = bundle.ruleset.mandatoryDryCompounds >= 2 ? 'S' : 'I';
      const compB = bundle.ruleset.mandatoryDryCompounds >= 2 ? 'S' : 'I';

      const ctlContinuous = new GameController(bundle, 202606, 'casual');
      ctlContinuous.setSpeed(20);
      ctlContinuous.setPace(pA, 'push');
      ctlContinuous.setErsMode(pA, 'deploy');
      ctlContinuous.setFuelMode(pB, 'save');
      ctlContinuous.boxDriver(pB, compB);

      // Advance 6 batches (48 steps = 12s sim) into mid-pit/mid-race
      for (let i = 0; i < 6; i += 1) {
        ctlContinuous.tick(8);
      }

      // Export versioned save envelope at committed boundary
      const envelope = ctlContinuous.exportSaveEnvelope(PRIMARY_SAVE_SLOT_ID, {
        [pA]: compA,
        [pB]: compB,
      });
      expect(checkSaveCompatibility(envelope.summary, bundle)).toEqual({ compatible: true });

      // Restore into a brand-new controller
      const ctlRestored = new GameController(bundle, 999999, 'pro');
      const restored = ctlRestored.restoreFromSaveEnvelope(bundle, envelope);
      expect(restored.ok).toBe(true);
      ctlRestored.setPaused(false);
      ctlRestored.setSpeed(20);

      // Continue ticking BOTH controllers identically for another 15 batches (120 steps = 30s sim)
      for (let i = 0; i < 15; i += 1) {
        ctlContinuous.tick(8);
        ctlRestored.tick(8);
      }

      const stCont = ctlContinuous.getAuthoritativeStateForTests();
      const stRest = ctlRestored.getAuthoritativeStateForTests();

      expect(stRest.revision).toBe(stCont.revision);
      expect(stRest.simulationTimeMs).toBe(stCont.simulationTimeMs);
      expect(stRest.rngState).toEqual(stCont.rngState);
      expect(stRest.phase).toBe(stCont.phase);
      expect(stRest.cars.map((c) => ({
        id: c.driverId,
        laps: c.completedLaps,
        dist: c.lapDistanceM,
        total: c.totalDistanceM,
        wear: c.tyre.wear,
        ers: c.ersEnergyPct,
        fuel: c.fuelRemainingKg,
        stops: c.pitStops,
        path: c.path,
      }))).toEqual(
        stCont.cars.map((c) => ({
          id: c.driverId,
          laps: c.completedLaps,
          dist: c.lapDistanceM,
          total: c.totalDistanceM,
          wear: c.tyre.wear,
          ers: c.ersEnergyPct,
          fuel: c.fuelRemainingKg,
          stops: c.pitStops,
          path: c.path,
        })),
      );
    }
  });

  it('rejects incompatible save format, engine version, scenario version, step size, or content hash explicitly', () => {
    const ctl = new GameController(hungaryBundle, 202606, 'casual');
    const baseEnv = ctl.exportSaveEnvelope(PRIMARY_SAVE_SLOT_ID, {});

    const badFormat = structuredClone(baseEnv);
    badFormat.summary.saveFormatVersion = 999;
    expect(checkSaveCompatibility(badFormat.summary, hungaryBundle).compatible).toBe(false);
    expect(ctl.restoreFromSaveEnvelope(hungaryBundle, badFormat).ok).toBe(false);

    const badEngine = structuredClone(baseEnv);
    badEngine.summary.engineVersion = '0.1.0';
    expect(checkSaveCompatibility(badEngine.summary, hungaryBundle).compatible).toBe(false);
    expect(ctl.restoreFromSaveEnvelope(hungaryBundle, badEngine).ok).toBe(false);

    const badHash = structuredClone(baseEnv);
    badHash.summary.contentHash = '0000000000000000';
    expect(checkSaveCompatibility(badHash.summary, hungaryBundle).compatible).toBe(false);
    expect(ctl.restoreFromSaveEnvelope(hungaryBundle, badHash).ok).toBe(false);

    const badStep = structuredClone(baseEnv);
    badStep.summary.fixedStepMs = 500;
    expect(checkSaveCompatibility(badStep.summary, hungaryBundle).compatible).toBe(false);
  });

  it('keeps batched tick(8) identical to 8 individual step() calls while reducing clone overhead', () => {
    const ctl = new GameController(hungaryBundle, 202604, 'casual');
    ctl.setSpeed(20);
    ctl.tick(8);
    const batched = ctl.getAuthoritativeStateForTests();

    let manual = initialize(hungaryBundle, 202604);
    for (let i = 0; i < 8; i += 1) {
      manual = step(manual, { dtMs: FIXED_STEP_MS }).state;
    }

    expect(batched.revision).toBe(manual.revision);
    expect(batched.simulationTimeMs).toBe(manual.simulationTimeMs);
    expect(batched.rngState).toEqual(manual.rngState);
    expect(batched.cars.map((c) => c.totalDistanceM)).toEqual(manual.cars.map((c) => c.totalDistanceM));
  });

  it('keeps RaceTrace carA/carB reference locked to stable playerDriverIds even if Car B overtakes Car A', () => {
    const ctl = new GameController(hungaryBundle, 202604, 'casual');
    const obs = ctl.getSnapshot().observation;
    const orig = buildRaceTraceData(obs, 'carA').referenceLabel;
    const flipped = buildRaceTraceData({ ...obs, cars: [...obs.cars].reverse() }, 'carA').referenceLabel;
    expect(orig).toBe('LEC 车');
    expect(flipped).toBe('LEC 车');
  });

  it('generates permission-safe plain-text and SVG share reports with strategy vs historical reference delta', () => {
    const shortHungary = structuredClone(hungaryBundle);
    shortHungary.scenario.scheduledLaps = 39;
    let st = initialize(shortHungary, 202606);
    st = advanceUntil(st, st.simulationTimeMs + 10 * 60_000).state;
    const ctl = new GameController(shortHungary, 202606, 'pro');
    const env = ctl.exportSaveEnvelope(PRIMARY_SAVE_SLOT_ID, {});
    env.state = st;
    ctl.restoreFromSaveEnvelope(shortHungary, env);
    const obs = ctl.getSnapshot().observation;

    const report = buildShareReport(obs, 202606, 'pro');
    expect(report.plainText).toContain(shortHungary.scenario.title);
    expect(report.plainText).toContain('专业模式');
    expect(report.plainText).toContain('#202606');
    expect(report.plainText).toContain('历史经典赛事');
    expect(report.svgCard).toContain('<svg');
    expect(report.svgCard).toContain('PITWALL');
    expect(report.fileName).toMatch(/^pitwall-hist-2022-hungary-01-seed202606\.svg$/);
  });

  it('sanitizes persisted user settings safely and caps 20x speed when ff_20x is disabled', () => {
    expect(sanitizeUserSettings(null, true)).toEqual(DEFAULT_USER_SETTINGS);
    expect(
      sanitizeUserSettings(
        { defaultDifficulty: 'pro', autoPauseOnCritical: false, defaultSpeed: 20 },
        true,
      ),
    ).toEqual({
      defaultDifficulty: 'pro',
      autoPauseOnCritical: false,
      defaultSpeed: 20,
      soundEnabled: true,
    });
    expect(
      sanitizeUserSettings(
        { defaultDifficulty: 'pro', autoPauseOnCritical: false, defaultSpeed: 20 },
        false,
      ).defaultSpeed,
    ).toBe(10);
    expect(
      sanitizeUserSettings(
        { defaultDifficulty: 'invalid', autoPauseOnCritical: 'yes', defaultSpeed: 99, soundEnabled: 'yes' } as unknown as Partial<typeof DEFAULT_USER_SETTINGS>,
        true,
      ),
    ).toEqual(DEFAULT_USER_SETTINGS);
  });

  it('keeps the race audio preference across settings normalization, including old settings', () => {
    expect(DEFAULT_USER_SETTINGS.soundEnabled).toBe(true);
    expect(sanitizeUserSettings({ defaultSpeed: 5 }).soundEnabled).toBe(true);
    expect(sanitizeUserSettings({ soundEnabled: false }).soundEnabled).toBe(false);
  });

  it('projects retirement reasons and null for legacy cars without mutating authoritative state in two scenarios', () => {
    for (const bundle of [monacoBundle, hungaryBundle]) {
      const state = initialize(bundle, 202606);
      const car = state.cars.find((c) => c.isPlayer)!;
      const other = state.cars.find((c) => c.isPlayer && c !== car)!;
      car.status = 'retired';
      car.retirementReason = '合成测试：机械故障';
      delete other.retirementReason;
      const before = structuredClone(state);
      const observation = buildPlayerObservation(state);
      expect(observation.cars.find((c) => c.driverId === car.driverId)?.retirementReason).toBe(car.retirementReason);
      expect(observation.cars.find((c) => c.driverId === other.driverId)?.retirementReason).toBeNull();
      expect(state).toEqual(before);
    }
  });

  it('marks DNF in both share formats while keeping authoritative rank and points and tolerating missing reference positions', () => {
    const state = initialize(hungaryBundle, 202606);
    const retired = state.cars.find((c) => c.isPlayer)!;
    for (const car of state.cars) {
      if (car.status === 'running') car.status = 'finished';
    }
    retired.status = 'retired';
    retired.retirementReason = '合成测试：机械故障';
    state.phase = 'finished';
    if (state.postRaceReference?.driverFinishPositions) {
      delete state.postRaceReference.driverFinishPositions[retired.driverId];
    }
    const observation = buildPlayerObservation(state);
    const result = observation.summary!.playerResults.find((c) => c.driverId === retired.driverId)!;
    const report = buildShareReport(observation, 202606, 'pro');
    expect(report.plainText).toContain(`${result.driverCode}：P${result.position} · DNF（参考 —）`);
    expect(report.svgCard).toContain(`${result.driverCode}  P${result.position} · DNF`);
    expect(report.svgCard).toContain('参考 —');
    expect(report.plainText).toContain(`我方总积分：${observation.summary!.playerPoints} 分`);
    expect(report.svgCard).toContain(`${observation.summary!.playerPoints} 分`);
    expect(report.plainText.match(/DNF/g)).toHaveLength(1);
    expect(report.svgCard.match(/DNF/g)).toHaveLength(1);
    for (const color of ['#090a0c', '#16191e', '#e10600']) expect(report.svgCard).toContain(color);
  });

  it('consumes audio events once per generation, prioritizes new alerts and skips historical and muted frames', () => {
    const snapshot = new GameController(hungaryBundle, 202606, 'casual').getSnapshot();
    const driverId = snapshot.observation.playerDriverIds[0];
    const event = (seq: number, type: RaceEvent['type'], payload: RaceEvent['payload'] = {}): RaceEvent => ({
      id: `evt-${seq}`, seq, type, payload, driverId, priority: 1, simulationTimeMs: 0, revision: 0, message: '',
    });
    const frame = (...recentEvents: RaceEvent[]) => ({
      ...snapshot, observation: { ...snapshot.observation, recentEvents },
    });
    const box = event(6, 'COMMAND_ACCEPTED', { type: 'BOX' });
    const alert = event(5, 'LOCAL_FLAG_CHANGED', { flag: 'yellow' });
    const baseline = readRaceAudioFrame(null, 1, frame(event(4, 'CHECKERED_FLAG')), true);
    expect(baseline.sound).toBeNull();
    const first = readRaceAudioFrame(baseline.cursor, 1, frame(box, alert), true);
    expect(first.sound).toBe('alert');
    expect(first.cursor.eventSeq).toBe(6);
    expect(readRaceAudioFrame(first.cursor, 1, frame(alert, box), true).sound).toBeNull();
    const swap = event(7, 'PIT_EXIT', { wasRedFlagSwap: true });
    const redFlagSwap = readRaceAudioFrame(first.cursor, 1, frame(swap), true);
    expect(redFlagSwap.sound).toBe('box');
    const muted = readRaceAudioFrame(redFlagSwap.cursor, 1, frame(event(8, 'TYRE_CLIFF_WARNING')), false);
    expect(muted.sound).toBeNull();
    expect(readRaceAudioFrame(muted.cursor, 1, frame(event(8, 'TYRE_CLIFF_WARNING')), true).sound).toBeNull();
    const restored = readRaceAudioFrame(muted.cursor, 2, frame(event(20, 'CHECKERED_FLAG')), true);
    expect(restored.sound).toBeNull();
    expect(readRaceAudioFrame(restored.cursor, 2, frame(event(21, 'CHECKERED_FLAG')), true).sound).toBe('finish');
  });

  it('limits native audio to short, bounded bursts while allowing a checkered flag through', () => {
    const start = vi.fn();
    const context = {
      state: 'running',
      currentTime: 0,
      destination: {},
      createOscillator: () => ({
        frequency: { setValueAtTime: vi.fn() },
        connect: vi.fn(), start, stop: vi.fn(),
      }),
      createGain: () => ({
        gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
      }),
      close: () => Promise.resolve(),
    };
    try {
      vi.stubGlobal('AudioContext', function () { return context; });
      const audio = new RaceAudio();
      audio.unlock();
      audio.play('radio');
      for (let i = 0; i < 20; i += 1) audio.play('radio');
      expect(start).toHaveBeenCalledTimes(1);
      context.currentTime = 0.5;
      audio.play('alert');
      expect(start).toHaveBeenCalledTimes(3);
      audio.play('finish');
      expect(start).toHaveBeenCalledTimes(7);
      audio.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('safely degrades without Web Audio or with a blocked AudioContext', async () => {
    try {
      vi.stubGlobal('AudioContext', undefined);
      const audio = new RaceAudio();
      expect(() => {
        audio.unlock();
        audio.play('radio');
        audio.dispose();
      }).not.toThrow();
      vi.stubGlobal('AudioContext', class { constructor() { throw new Error('blocked'); } });
      expect(() => audio.unlock()).not.toThrow();
      vi.stubGlobal('AudioContext', class {
        state = 'suspended';
        resume() { return Promise.reject(new Error('blocked')); }
        close() { return Promise.reject(new Error('blocked')); }
      });
      expect(() => {
        audio.unlock();
        audio.play('alert');
        audio.dispose();
      }).not.toThrow();
      await Promise.resolve();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('projects concise race titles and wet/dry briefing metrics from the licensed scenarios', () => {
    expect(raceDisplayTitle(monacoBundle.scenario.title)).toBe('2022 摩纳哥大奖赛');
    expect(raceDisplayTitle(hungaryBundle.scenario.title)).toBe('2022 匈牙利大奖赛');
    expect(getRacePresentation(monacoBundle.scenario.id)?.image).toBe('monaco-hero.webp');
    expect(getRacePresentation(hungaryBundle.scenario.id)?.image).toBe('hungary-hero.webp');
    expect(getRacePresentation('hist-2019-germany-01')?.image).toBe('germany-hero.webp');
    expect(getRacePresentation('hist-2022-silverstone-01')?.image).toBe('silverstone-hero.webp');
    expect(getBriefingMetrics(monacoBundle)).toEqual({
      takeoverLap: 16, remainingLaps: 63, trackTempC: 25.5, wetness: 50, raining: true, pitLossSec: 21.75,
    });
    expect(getBriefingMetrics(hungaryBundle)).toEqual({
      takeoverLap: 38, remainingLaps: 33, trackTempC: 25.5, wetness: 0, raining: false, pitLossSec: 20.8,
    });
  });

  it('exposes complete catalog metadata for scenario selection cards across licensed historical races', () => {
    const scenarios = listScenarios().filter((entry) => entry.licenseStatus === 'licensed');
    expect(scenarios.map((s) => s.id)).toEqual([
      'hist-2022-monaco-01',
      'hist-2022-hungary-01',
      'hist-2022-silverstone-01',
      'hist-2019-germany-01',
    ]);
    for (const entry of scenarios) {
      expect(entry.briefing.length).toBeGreaterThan(20);
      expect(entry.difficultyLabel.length).toBeGreaterThan(0);
      expect(entry.takeoverLap).toBeGreaterThanOrEqual(1);
      expect(entry.takeoverLap).toBeLessThan(entry.scheduledLaps);
      expect(entry.circuitLengthM).toBeGreaterThan(2000);
      expect(entry.pitLossApproxSec).toBeGreaterThan(10);
      expect(entry.objectives.length).toBeGreaterThanOrEqual(2);
    }
    const monaco = scenarios.find((s) => s.id === 'hist-2022-monaco-01')!;
    const hungary = scenarios.find((s) => s.id === 'hist-2022-hungary-01')!;
    expect(monaco.takeoverLap).toBe(16);
    expect(monaco.initialAvgWetnessPct).toBeGreaterThan(0);
    expect(hungary.takeoverLap).toBe(38);
    expect(hungary.mandatoryDryCompounds).toBe(2);
  });

  it('isolates per-scenario save slots, preserves legacy fallback envelopes, and deletes slots selectively', async () => {
    const store = new Map<string, string>();
    const fakeLocalStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); },
    };
    try {
      vi.stubGlobal('indexedDB', undefined);
      vi.stubGlobal('localStorage', fakeLocalStorage);

      const monacoCtl = new GameController(monacoBundle, 202604, 'casual');
      const hungaryCtl = new GameController(hungaryBundle, 202606, 'pro');
      const monacoEnv = monacoCtl.exportSaveEnvelope(getScenarioSaveSlotId(monacoBundle.scenario.id), {});
      monacoEnv.summary.savedAtIso = '2026-04-01T10:00:00.000Z';
      const hungaryEnv = hungaryCtl.exportSaveEnvelope(getScenarioSaveSlotId(hungaryBundle.scenario.id), {});
      hungaryEnv.summary.savedAtIso = '2026-04-01T11:00:00.000Z';

      expect((await writeSaveSlot(monacoEnv)).ok).toBe(true);
      expect((await writeSaveSlot(hungaryEnv)).ok).toBe(true);

      const all = await readAllSaveSlots();
      expect(all.map((s) => s.summary.slotId)).toEqual([
        getScenarioSaveSlotId(hungaryBundle.scenario.id),
        getScenarioSaveSlotId(monacoBundle.scenario.id),
      ]);

      await deleteSaveSlot(getScenarioSaveSlotId(hungaryBundle.scenario.id));
      const remaining = await readAllSaveSlots();
      expect(remaining.map((s) => s.summary.slotId)).toEqual([
        getScenarioSaveSlotId(monacoBundle.scenario.id),
      ]);

      // Legacy single bare envelope in pitwall_save_envelope_v1 remains readable and deletable
      const legacyEnv = hungaryCtl.exportSaveEnvelope(PRIMARY_SAVE_SLOT_ID, {});
      fakeLocalStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(legacyEnv));
      const legacyRead = await readAllSaveSlots();
      expect(legacyRead.map((s) => s.summary.slotId)).toEqual([PRIMARY_SAVE_SLOT_ID]);
      await deleteSaveSlot(PRIMARY_SAVE_SLOT_ID);
      expect(await readAllSaveSlots()).toEqual([]);

      // Clear all wipes multiple slots at once
      await writeSaveSlot(monacoEnv);
      await writeSaveSlot(hungaryEnv);
      await clearAllSaveSlots();
      expect(await readAllSaveSlots()).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('tracks personal best records per scenario version and difficulty with idempotent updates and DNF formatting', () => {
    const state = initialize(hungaryBundle, 202606);
    const playerCars = state.cars.filter((c) => c.isPlayer);
    for (const car of state.cars) {
      if (car.status === 'running') car.status = 'finished';
    }
    playerCars[1]!.status = 'retired';
    state.phase = 'finished';
    const obs = buildPlayerObservation(state);

    const candidate = buildBestRecordFromObservation(
      obs,
      hungaryBundle.scenario.version,
      202606,
      'pro',
      '2026-04-01T12:00:00.000Z',
    )!;
    expect(candidate).not.toBeNull();
    expect(candidate.playerFinishSummary).toContain('DNF');

    const first = mergeBestRecord({}, candidate);
    expect(first.isNewBest).toBe(true);
    // Recording the exact same result again is idempotent
    const repeat = mergeBestRecord(first.records, candidate);
    expect(repeat.isNewBest).toBe(false);

    // Higher points beats previous best; separate difficulty has its own key
    const higherCasual = { ...candidate, difficulty: 'casual' as const, playerPoints: candidate.playerPoints + 10 };
    const second = mergeBestRecord(first.records, higherCasual);
    expect(second.isNewBest).toBe(true);
    expect(
      getBestRecordForScenario(second.records, hungaryBundle.scenario.id, hungaryBundle.scenario.version, 'pro')?.playerPoints,
    ).toBe(candidate.playerPoints);
    expect(
      getBestRecordForScenario(second.records, hungaryBundle.scenario.id, hungaryBundle.scenario.version)?.playerPoints,
    ).toBe(higherCasual.playerPoints);

    // Sanitizing malformed localStorage payloads keeps only valid entries
    const sanitized = sanitizeBestRecords({
      bad: { scenarioId: 123 },
      good: higherCasual,
    });
    expect(Object.keys(sanitized)).toHaveLength(1);
  });

  it('computes deterministic F1 car engineering telemetry across aero, 4-corner tyres/brakes, PU, ERS, gearbox and cooling', () => {
    for (const bundle of [monacoBundle, hungaryBundle]) {
      const ctl = new GameController(bundle, 202606, 'casual');
      const driverId = bundle.scenario.playerDriverIds[0];
      const baseObs = ctl.getSnapshot().observation;
      const baseCar = baseObs.cars.find((c) => c.driverId === driverId)!;
      const baseTel = computeCarEngineeringTelemetry(baseCar, baseObs);

      expect(baseTel.corners).toHaveLength(4);
      expect(baseTel.powerUnit.subsystems.map((s) => s.code)).toEqual(['ICE', 'TC', 'MGU-K', 'MGU-H']);
      expect(baseTel.aero.frontWing.integrityPct).toBe(100);
      expect(baseTel.aero.rideHeightFrontMm).toBeGreaterThan(10);
      expect(baseTel.aero.rideHeightRearMm).toBeGreaterThan(baseTel.aero.rideHeightFrontMm);
      expect(baseTel.powerUnit.fuelFlowKgh).toBeGreaterThan(20);
      expect(baseTel.powerUnit.fuelFlowKgh).toBeLessThanOrEqual(100);
      expect(baseTel.ers.batterySocPct).toBe(baseCar.ersEnergyPct);
      for (const corner of baseTel.corners) {
        expect(corner.outerTempC).toBeGreaterThan(0);
        expect(corner.middleTempC).toBeGreaterThan(0);
        expect(corner.innerTempC).toBeGreaterThan(0);
        expect(corner.caliperTempC).toBeGreaterThan(50);
        expect(corner.brakePressureBar).toBeGreaterThanOrEqual(0);
      }

      // Push + fuel push + dirty air + damage must monotonically increase temps and reduce aero integrity
      const stressedCar = {
        ...baseCar,
        paceMode: 'push' as const,
        fuelMode: 'push' as const,
        ersMode: 'deploy' as const,
        ersDeploying: true,
        trafficState: 'blocked' as const,
        damagePaceLossMs: 420,
      };
      const stressedTel = computeCarEngineeringTelemetry(stressedCar, baseObs);
      expect(stressedTel.aero.frontWing.integrityPct).toBeLessThan(baseTel.aero.frontWing.integrityPct);
      expect(stressedTel.aero.floor.integrityPct).toBeLessThan(baseTel.aero.floor.integrityPct);
      expect(stressedTel.cooling.coolantTempC).toBeGreaterThan(baseTel.cooling.coolantTempC);
      expect(stressedTel.cooling.coolingMarginC).toBeLessThan(baseTel.cooling.coolingMarginC);
      expect(stressedTel.gearbox.oilTempC).toBeGreaterThan(baseTel.gearbox.oilTempC);
      expect(stressedTel.corners[0].brakeTempC).toBeGreaterThan(baseTel.corners[0].brakeTempC);
      expect(stressedTel.ers.flowDirection).toBe('deploy');
      expect(stressedTel.ers.flowKw).toBe(120);
    }
  });
});

describe('Advanced mechanics save envelope', () => {
  it('restores an active BOX preparation clock and aquaplaning slowdown through the versioned controller API', () => {
    const bundle = getHist2022Hungary01Bundle();
    bundle.ruleset.requiredCapabilities.push('pit_crew_readiness', 'wet_slick_aquaplaning');
    bundle.scenario.initialWeather.sectorWetness = [0.85, 0.85, 0.85];
    bundle.scenario.initialWeather.rainIntensity = 1;
    bundle.scenario.raceControlSchedule = [];
    bundle.scenario.incidentConfig = { enabled: false };
    const driverId = bundle.scenario.playerDriverIds[0];
    const initialCar = bundle.scenario.initialCars.find(c => c.driverId === driverId)!;
    initialCar.lapDistanceM = bundle.circuit.pitLane.commitPointM - 100;
    const compound = initialCar.tyreInventory.find(s => s.available)!.compound;
    let controller = new GameController(bundle, 1, 'casual');
    for (let seed = 1; seed <= 100; seed++) {
      controller = new GameController(bundle, seed, 'casual');
      controller.boxDriver(driverId, compound);
      if ((controller.getAuthoritativeStateForTests().cars.find(c => c.driverId === driverId)!.aquaplaningRemainingMs ?? 0) > 0) break;
    }
    const envelope = controller.exportSaveEnvelope(PRIMARY_SAVE_SLOT_ID, { [driverId]: compound });
    const car = envelope.state.cars.find(c => c.driverId === driverId)!;
    expect(car.pitCallIssuedAtMs).toBeGreaterThan(0);
    expect(car.aquaplaningRemainingMs).toBeGreaterThan(0);
    expect(car.aquaplaningCheckedKey).toContain(driverId);
    const restored = new GameController(bundle, 999, 'casual');
    expect(restored.restoreFromSaveEnvelope(bundle, JSON.parse(JSON.stringify(envelope))).ok).toBe(true);
    restored.setPaused(false);
    for (let i = 0; i < 20; i++) {
      controller.tick(8);
      restored.tick(8);
    }
    expect(restored.getAuthoritativeStateForTests()).toEqual(controller.getAuthoritativeStateForTests());
  });
});
