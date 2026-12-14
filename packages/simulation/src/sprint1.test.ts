import { describe, expect, it } from 'vitest';
import type { RaceCommand } from '@pitwall/contracts';
import { getSynDryHighspeed01Bundle, getSynWetStreet01Bundle } from '@pitwall/scenarios/fixtures';
import {
  advanceUntil,
  buildPlayerObservation,
  buildRivalObservation,
  computeStandings,
  FIXED_STEP_MS,
  initialize,
  step,
} from './index.js';

describe('Sprint 1 — Dual Scenarios, Scheduler, Rules/Flags & Observation Isolation', () => {
  const wetBundle = getSynWetStreet01Bundle();
  const dryBundle = getSynDryHighspeed01Bundle();

  it('runs both synthetic scenarios to completion with zero state/RNG cross-contamination', () => {
    const runWet = () => {
      const s0 = initialize(wetBundle, 12345);
      return advanceUntil(s0, s0.simulationTimeMs + 500_000, {
        commands: [
          {
            id: 'w-box-1',
            driverId: 'drv-van',
            issuedAtMs: s0.simulationTimeMs + 500,
            type: 'BOX',
            compound: 'I',
          },
        ],
      });
    };

    const runDry = () => {
      const s0 = initialize(dryBundle, 98765);
      return advanceUntil(s0, s0.simulationTimeMs + 500_000, {
        commands: [
          {
            id: 'd-box-1',
            driverId: 'drv-van',
            issuedAtMs: s0.simulationTimeMs + 500,
            type: 'BOX',
            compound: 'M',
          },
        ],
      });
    };

    const wetFirst = runWet();
    const dryMiddle = runDry();
    const wetSecond = runWet();

    expect(wetFirst.state.phase).toBe('finished');
    expect(dryMiddle.state.phase).toBe('finished');
    expect(wetSecond.state).toEqual(wetFirst.state);
    expect(wetSecond.events).toEqual(wetFirst.events);

    // Check mandatory dry compound tracking on dry scenario
    const dryObs = buildPlayerObservation(dryMiddle.state, dryMiddle.events);
    const vanDry = dryObs.summary?.playerResults.find((r) => r.driverId === 'drv-van');
    const satDry = dryObs.summary?.playerResults.find((r) => r.driverId === 'drv-sat');
    expect(vanDry?.dryCompoundRuleMet).toBe(true); // started S, boxed M
    expect(satDry?.dryCompoundRuleMet).toBe(false); // stayed on M only
  });

  it('separates local yellow sector flags from global VSC/Red Flag phases and enforces rules', () => {
    // 1. Test local yellow + VSC in syn-dry-highspeed-01
    const s0 = initialize(dryBundle, 555);
    const atLocalYellow = advanceUntil(s0, 165_000);
    expect(atLocalYellow.state.phase).toBe('running');
    expect(atLocalYellow.state.globalFlag).toBe('green');
    expect(atLocalYellow.state.localFlags.find((f) => f.sectorIndex === 2)?.flag).toBe('yellow');
    expect(atLocalYellow.events.some((e) => e.type === 'LOCAL_FLAG_CHANGED')).toBe(true);

    // Local yellow clears, then VSC engages at 225,000 ms
    const atVsc = advanceUntil(atLocalYellow.state, 226_000);
    expect(atVsc.state.localFlags.find((f) => f.sectorIndex === 2)?.flag).toBe('clear');
    expect(atVsc.state.phase).toBe('vsc');
    expect(atVsc.state.globalFlag).toBe('vsc');
    expect(atVsc.events.some((e) => e.type === 'GLOBAL_PHASE_CHANGED')).toBe(true);

    // Pit stops remain legal under VSC
    const vscBox = step(atVsc.state, {
      dtMs: FIXED_STEP_MS,
      commands: [
        {
          id: 'vsc-box-sat',
          driverId: 'drv-sat',
          issuedAtMs: atVsc.state.simulationTimeMs + FIXED_STEP_MS,
          type: 'BOX',
          compound: 'H',
        },
      ],
    });
    expect(vscBox.events.some((e) => e.type === 'COMMAND_ACCEPTED')).toBe(true);

    // 2. Test Red Flag halts cars, pauses race clock, and rejects BOX until green resume
    const redBundle = structuredClone(dryBundle);
    redBundle.scenario.raceControlSchedule = [
      {
        id: 'rc-red-test',
        atMs: redBundle.scenario.takeoverTimeMs + 1000,
        kind: 'GLOBAL_RED_ON',
        reason: '合成红旗边界测试',
      },
      {
        id: 'rc-green-test',
        atMs: redBundle.scenario.takeoverTimeMs + 4000,
        kind: 'GLOBAL_GREEN_RESUME',
        reason: '红旗解除恢复',
      },
    ];
    const r0 = initialize(redBundle, 666);
    const inRed = advanceUntil(r0, r0.simulationTimeMs + 2000);
    expect(inRed.state.phase).toBe('red_flag');
    expect(inRed.state.globalFlag).toBe('red');
    expect(inRed.state.redFlagPausedClockMs).toBeGreaterThan(0);

    const distDuringRedStart = inRed.state.cars.map((c) => c.totalDistanceM);
    const redBoxCmd: RaceCommand = {
      id: 'red-box-rejected',
      driverId: 'drv-van',
      issuedAtMs: inRed.state.simulationTimeMs + FIXED_STEP_MS,
      type: 'BOX',
      compound: 'M',
    };
    const stillRed = advanceUntil(inRed.state, inRed.state.simulationTimeMs + 1000, {
      commands: [redBoxCmd],
    });
    expect(stillRed.events.some((e) => e.type === 'COMMAND_REJECTED')).toBe(true);
    expect(stillRed.state.cars.map((c) => c.totalDistanceM)).toEqual(distDuringRedStart);

    const afterGreen = advanceUntil(stillRed.state, r0.simulationTimeMs + 5000);
    expect(afterGreen.state.phase).toBe('running');
    expect(afterGreen.state.globalFlag).toBe('green');
  });

  it('strictly isolates PlayerObservation and RivalObservation from future schedules and hidden commands', () => {
    const s0 = initialize(dryBundle, 777);
    const withPlayerBox = step(s0, {
      dtMs: FIXED_STEP_MS,
      commands: [
        {
          id: 'secret-player-box',
          driverId: 'drv-van',
          issuedAtMs: s0.simulationTimeMs + FIXED_STEP_MS,
          type: 'BOX',
          compound: 'M',
        },
      ],
    }).state;

    const playerObs = buildPlayerObservation(withPlayerBox, []);
    const playerJson = JSON.stringify(playerObs);
    expect('rngState' in playerObs).toBe(false);
    expect('weatherSchedule' in playerObs).toBe(false);
    expect('raceControlSchedule' in playerObs).toBe(false);
    expect('rivalPendingCommands' in playerObs).toBe(false);
    expect('historicalReference' in playerObs).toBe(false);
    // Future scheduled events must not leak before atMs
    expect(playerJson).not.toContain('赛道温度持续攀升');
    expect(playerJson).not.toContain('部署虚拟安全车');

    const rivalObs = buildRivalObservation(withPlayerBox, 'drv-lind');
    const rivalJson = JSON.stringify(rivalObs);
    // Rival cannot see player's unexecuted BOX intent or future schedules
    expect(rivalJson).not.toContain('secret-player-box');
    expect(rivalJson).not.toContain('部署虚拟安全车');
    expect(rivalJson).not.toContain('rngState');
  });

  it('orders concurrent events deterministically by (simulationTimeMs, priority, seq)', () => {
    const s0 = initialize(dryBundle, 888);
    const res1 = advanceUntil(s0, s0.simulationTimeMs + 100_000, {
      commands: [
        {
          id: 'ord-1',
          driverId: 'drv-van',
          issuedAtMs: 162_000, // exact same ms as rc-s2-yellow-on
          type: 'BOX',
          compound: 'M',
        },
      ],
    });
    const res2 = advanceUntil(s0, s0.simulationTimeMs + 100_000, {
      commands: [
        {
          id: 'ord-1',
          driverId: 'drv-van',
          issuedAtMs: 162_000,
          type: 'BOX',
          compound: 'M',
        },
      ],
    });

    expect(res1.events).toEqual(res2.events);
    const at162 = res1.events.filter((e) => e.simulationTimeMs === 162_000);
    expect(at162.length).toBeGreaterThanOrEqual(2);
    // Race control priority (10) precedes command priority (20)
    expect(at162[0]!.type).toBe('LOCAL_FLAG_CHANGED');
    expect(at162[1]!.type).toBe('COMMAND_ACCEPTED');
  });
});
