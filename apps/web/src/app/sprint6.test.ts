import { describe, expect, it } from 'vitest';
import {
  getSynDanubeGp01Bundle,
  getSynRivieraGp01Bundle,
  getSynWetStreet01Bundle,
} from '@pitwall/scenarios';
import { advanceUntil, FIXED_STEP_MS, initialize, step } from '@pitwall/simulation';
import { buildRaceTraceData } from '@pitwall/strategy-analysis';
import { GameController } from './gameController.js';
import { buildShareReport } from './resultShare.js';
import { checkSaveCompatibility, PRIMARY_SAVE_SLOT_ID } from './saveManager.js';
import { getFunnelSnapshot, trackFunnelEvent } from './telemetryFunnel.js';

describe('Sprint 6 — Batched Performance, Deterministic Save/Resume, Sharing & Funnel', () => {
  const rivieraBundle = getSynRivieraGp01Bundle();
  const danubeBundle = getSynDanubeGp01Bundle();
  const wetBundle = getSynWetStreet01Bundle();

  it('produces bit-for-bit identical authoritative state after save & deterministic resume on both Riviera (wet) and Danube (dry)', () => {
    for (const bundle of [rivieraBundle, danubeBundle]) {
      const pA = bundle.scenario.playerDriverIds[0];
      const pB = bundle.scenario.playerDriverIds[1];
      const compA = bundle.ruleset.mandatoryDryCompounds >= 2 ? 'M' : 'I';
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
    const ctl = new GameController(danubeBundle, 202606, 'casual');
    const baseEnv = ctl.exportSaveEnvelope(PRIMARY_SAVE_SLOT_ID, {});

    const badFormat = structuredClone(baseEnv);
    badFormat.summary.saveFormatVersion = 999;
    expect(checkSaveCompatibility(badFormat.summary, danubeBundle).compatible).toBe(false);
    expect(ctl.restoreFromSaveEnvelope(danubeBundle, badFormat).ok).toBe(false);

    const badEngine = structuredClone(baseEnv);
    badEngine.summary.engineVersion = '0.1.0';
    expect(checkSaveCompatibility(badEngine.summary, danubeBundle).compatible).toBe(false);
    expect(ctl.restoreFromSaveEnvelope(danubeBundle, badEngine).ok).toBe(false);

    const badHash = structuredClone(baseEnv);
    badHash.summary.contentHash = '0000000000000000';
    expect(checkSaveCompatibility(badHash.summary, danubeBundle).compatible).toBe(false);
    expect(ctl.restoreFromSaveEnvelope(danubeBundle, badHash).ok).toBe(false);

    const badStep = structuredClone(baseEnv);
    badStep.summary.fixedStepMs = 500;
    expect(checkSaveCompatibility(badStep.summary, danubeBundle).compatible).toBe(false);
  });

  it('keeps batched tick(8) identical to 8 individual step() calls while reducing clone overhead', () => {
    const ctl = new GameController(danubeBundle, 202604, 'casual');
    ctl.setSpeed(20);
    ctl.tick(8);
    const batched = ctl.getAuthoritativeStateForTests();

    let manual = initialize(danubeBundle, 202604);
    for (let i = 0; i < 8; i += 1) {
      manual = step(manual, { dtMs: FIXED_STEP_MS }).state;
    }

    expect(batched.revision).toBe(manual.revision);
    expect(batched.simulationTimeMs).toBe(manual.simulationTimeMs);
    expect(batched.rngState).toEqual(manual.rngState);
    expect(batched.cars.map((c) => c.totalDistanceM)).toEqual(manual.cars.map((c) => c.totalDistanceM));
  });

  it('keeps RaceTrace carA/carB reference locked to stable playerDriverIds even if Car B overtakes Car A', () => {
    const ctl = new GameController(danubeBundle, 202604, 'casual');
    const obs = ctl.getSnapshot().observation;
    const orig = buildRaceTraceData(obs, 'carA').referenceLabel;
    const flipped = buildRaceTraceData({ ...obs, cars: [...obs.cars].reverse() }, 'carA').referenceLabel;
    expect(orig).toBe('VAN 车');
    expect(flipped).toBe('VAN 车');
  });

  it('generates permission-safe plain-text and SVG share reports with strategy vs reference delta', () => {
    let st = initialize(wetBundle, 202606);
    st = advanceUntil(st, st.simulationTimeMs + 30 * 60_000).state;
    const ctl = new GameController(wetBundle, 202606, 'pro');
    const env = ctl.exportSaveEnvelope(PRIMARY_SAVE_SLOT_ID, {});
    env.state = st;
    ctl.restoreFromSaveEnvelope(wetBundle, env);
    const obs = ctl.getSnapshot().observation;

    const report = buildShareReport(obs, 202606, 'pro');
    expect(report.plainText).toContain(wetBundle.scenario.title);
    expect(report.plainText).toContain('专业模式');
    expect(report.plainText).toContain('#202606');
    expect(report.plainText).toContain('原创合成赛事');
    expect(report.svgCard).toContain('<svg');
    expect(report.svgCard).toContain('PITWALL');
    expect(report.fileName).toMatch(/^pitwall-syn-wet-street-01-seed202606\.svg$/);
  });

  it('records privacy-safe local funnel milestones without collecting PII', () => {
    const before = getFunnelSnapshot().counts.race_start;
    trackFunnelEvent('race_start', 'syn-danube-gp-01', { difficulty: 'casual' });
    trackFunnelEvent('race_save', 'syn-danube-gp-01', { lap: 37 });
    trackFunnelEvent('result_share', 'syn-danube-gp-01', { method: 'copy' });
    const after = getFunnelSnapshot();
    expect(after.counts.race_start).toBe(before + 1);
    expect(after.counts.race_save).toBeGreaterThanOrEqual(1);
    expect(after.counts.result_share).toBeGreaterThanOrEqual(1);
    expect(after.piiCollected).toBe(false);
  });
});
