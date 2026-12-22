import type { DiagnosticLogEntry, RaceEvent, RaceState } from '@pitwall/contracts';
import { nextStreamFloat } from '../core/rng.js';
import { emitDiagnostic, emitEvent, EVENT_PRIORITY } from '../core/scheduler.js';
import { transitionRacePhase } from './raceControl.js';

function sampleTriangularMs(u: number, minMs: number, modeMs: number, maxMs: number): number {
  const c = (modeMs - minMs) / Math.max(1, maxMs - minMs);
  if (u < c) {
    return Math.round(minMs + Math.sqrt(u * (maxMs - minMs) * (modeMs - minMs)));
  }
  return Math.round(maxMs - Math.sqrt((1 - u) * (maxMs - minMs) * (maxMs - modeMs)));
}

/**
 * Endogenous dynamic incident & Race Control escalation model (R03/R04, GDD causality).
 * Calibrated from 2022-2024 FIA race-control timing logs:
 * - Local yellow: 6 / 14 / 45s (self-clearing spins & sector debris)
 * - Standalone VSC: 60 / 105 / 145s (~1-2 laps)
 * - Standalone SC: 220 / 310 / 390s (~3-4.5 laps)
 * - Red Flag escalation: VSC -> SC -> Red Flag suspension (45-65s gameplay-compressed, net clock paused) -> green restart
 */
export function evaluateAndAdvanceIncidents(
  state: RaceState,
  nextTimeMs: number,
  events: RaceEvent[],
  diagnostics: DiagnosticLogEntry[],
): void {
  // 1. Advance active incident lifecycle stages first
  const active = state.activeIncident;
  if (active) {
    if (nextTimeMs < active.nextTransitionAtMs) {
      return;
    }

    if (active.severity === 'yellow') {
      const target = state.localFlags.find((f) => f.sectorIndex === active.sectorIndex);
      if (target) {
        target.flag = 'clear';
        target.reason = undefined;
      }
      emitEvent(state, events, {
        simulationTimeMs: nextTimeMs,
        priority: EVENT_PRIORITY.RACE_CONTROL,
        type: 'LOCAL_FLAG_CHANGED',
        message: `S${active.sectorIndex} 赛道清理完毕，恢复绿旗`,
        payload: { sectorIndex: active.sectorIndex, flag: 'clear', incidentId: active.id },
      });
      state.activeIncident = null;
      return;
    }

    if (active.severity === 'vsc') {
      state.activeIncident = null;
      transitionRacePhase(
        state,
        'running',
        nextTimeMs,
        '事故车辆移出缓冲区，VSC 结束恢复绿旗',
        events,
        diagnostics,
        active.id,
      );
      return;
    }

    if (active.severity === 'sc') {
      state.activeIncident = null;
      transitionRacePhase(
        state,
        'running',
        nextTimeMs,
        '事故清理与车辆吊离完成，安全车撤离恢复竞争',
        events,
        diagnostics,
        active.id,
      );
      return;
    }

    if (active.severity === 'red_flag') {
      if (active.stage === 'vsc') {
        active.stage = 'sc';
        active.nextTransitionAtMs = nextTimeMs + 135_000;
        transitionRacePhase(
          state,
          'safety_car',
          nextTimeMs,
          '护栏受损需清理，VSC 升级为实体安全车 (SC)',
          events,
          diagnostics,
          active.id,
        );
        return;
      }
      if (active.stage === 'sc') {
        active.stage = 'red_flag';
        const redDurationMs = state.incidentConfig?.redFlagDurationMs ?? 50_000;
        active.nextTransitionAtMs = nextTimeMs + redDurationMs;
        state.redFlagCount = (state.redFlagCount ?? 0) + 1;
        state.lastSevereIncidentLap = state.leaderCompletedLaps + 1;
        transitionRacePhase(
          state,
          'red_flag',
          nextTimeMs,
          '护栏修复出示红旗停赛（净赛时暂停，总窗口继续计时并允许安全换胎）',
          events,
          diagnostics,
          active.id,
        );
        return;
      }
      if (active.stage === 'red_flag') {
        state.activeIncident = null;
        const clockOverheadMs = state.incidentConfig?.redFlagTotalClockOverheadMs ?? 0;
        if (clockOverheadMs > 0) {
          state.raceClock.totalElapsedMs += clockOverheadMs;
          state.raceClock.totalRemainingMs =
            state.raceClock.maxTotalElapsedMs !== null
              ? Math.max(0, state.raceClock.maxTotalElapsedMs - state.raceClock.totalElapsedMs)
              : null;
        }
        transitionRacePhase(
          state,
          'running',
          nextTimeMs,
          '红旗结束，安全车引领滚动重启恢复竞争',
          events,
          diagnostics,
          active.id,
        );
        return;
      }
    }
    return;
  }

  // 2. Sample new endogenous incident once per leader lap when configured
  const cfg = state.incidentConfig;
  if (!cfg?.enabled) return;
  if (state.phase !== 'running' || state.checkeredTriggered) return;

  const currentLap = state.leaderCompletedLaps + 1;
  const evaluatedLaps = state.evaluatedIncidentLaps ?? [];
  if (evaluatedLaps.includes(currentLap)) return;
  evaluatedLaps.push(currentLap);
  state.evaluatedIncidentLaps = evaluatedLaps;

  const remainingLaps = state.scheduledLaps - state.leaderCompletedLaps;
  if (remainingLaps <= 1) return;

  const avgWetness =
    (state.track.sectorWetness[0] + state.track.sectorWetness[1] + state.track.sectorWetness[2]) / 3;
  const riskFactor = state.circuit.incidentRiskFactor ?? 1.0;

  // Use explicit scenario override when supplied, else empirical F1 baseline (~0.018 local yellow + field DNF hazard)
  const runningCount = state.cars.filter((c) => c.status === 'running').length;
  const empiricalRate =
    0.018 * riskFactor * (1 + avgWetness * 0.7) +
    runningCount * (0.0007 + 0.0005 * riskFactor * (1 + avgWetness * 0.9));
  const basePerLap =
    cfg.baseRatePerLap !== undefined ? cfg.baseRatePerLap * riskFactor : empiricalRate;
  const lapProb = Math.min(0.45, basePerLap * (1 + avgWetness * 0.75));

  const { value: triggerRoll, nextState: s1 } = nextStreamFloat(
    state.rngState,
    `incident:L${currentLap}:trigger`,
  );
  state.rngState = s1;
  if (triggerRoll >= lapProb) return;

  // Select non-player running car weighted by low consistency, high wear, and wet mismatch
  const candidates = state.cars.filter((c) => !c.isPlayer && c.status === 'running' && c.path === 'track');
  if (candidates.length === 0) return;

  let totalWeight = 0;
  const weighted = candidates.map((car) => {
    const profile = state.drivers[car.driverId];
    const spec = state.season.compounds[car.tyre.compound];
    const instability = Math.max(0.05, 1 - (profile?.consistency ?? 0.85));
    const wearRisk = car.tyre.wear >= spec.cliffWearThreshold ? 2.2 : 1.0;
    const mismatchRisk =
      spec.category === 'dry' && avgWetness > spec.optimalWetnessMax + 0.08 ? 2.6 : 1.0;
    const w = instability * wearRisk * mismatchRisk;
    totalWeight += w;
    return { car, weight: w };
  });

  const { value: pickRoll, nextState: s2 } = nextStreamFloat(
    state.rngState,
    `incident:L${currentLap}:driver`,
  );
  const { value: sevRoll, nextState: s3 } = nextStreamFloat(
    state.rngState,
    `incident:L${currentLap}:sev`,
  );
  const { value: durRoll, nextState: s4 } = nextStreamFloat(
    s3,
    `incident:L${currentLap}:dur`,
  );
  state.rngState = s4;

  let cursor = pickRoll * Math.max(1e-6, totalWeight);
  let victim = weighted[weighted.length - 1]!.car;
  for (const item of weighted) {
    cursor -= item.weight;
    if (cursor <= 0) {
      victim = item.car;
      break;
    }
  }

  const sectorIdx = victim.sectorIndex;
  const driverCode = state.drivers[victim.driverId]?.code ?? victim.driverId;
  const maxRedFlags = cfg.maxRedFlagsPerRace ?? 1;
  const minLapsBetween = cfg.minLapsBetweenSevere ?? 12;
  const minRemainingForRf = cfg.minRemainingLapsForRedFlag ?? 6;
  const redFlagCapOk = (state.redFlagCount ?? 0) < maxRedFlags;
  const cooldownOk =
    state.lastSevereIncidentLap === undefined ||
    currentLap - state.lastSevereIncidentLap >= minLapsBetween;
  const canSevere =
    currentLap >= (cfg.minLapBeforeSevere ?? 18) &&
    remainingLaps >= minRemainingForRf &&
    redFlagCapOk &&
    cooldownOk &&
    state.ruleset.requiredCapabilities.includes('red_flag_restart');
  const severeProb = canSevere ? (cfg.severeRedFlagProb ?? 0.24) * Math.min(1.3, riskFactor) : 0;
  const scEnabled = state.ruleset.requiredCapabilities.includes('safety_car');
  const scShare = scEnabled && cooldownOk ? (cfg.scProb ?? 0.28) : 0;

  if (sevRoll < 0.50) {
    const [yMin, yMode, yMax] = cfg.yellowDurationMs ?? [6_000, 14_000, 45_000];
    const yellowMs = sampleTriangularMs(durRoll, yMin, yMode, yMax);
    const target = state.localFlags.find((f) => f.sectorIndex === sectorIdx);
    if (target) {
      target.flag = 'yellow';
      target.reason = `${driverCode} 冲出赛道引发碎片`;
    }
    const incId = `inc-yellow-L${currentLap}`;
    state.activeIncident = {
      id: incId,
      driverId: victim.driverId,
      sectorIndex: sectorIdx,
      severity: 'yellow',
      stage: 'yellow',
      startedAtMs: nextTimeMs,
      nextTransitionAtMs: nextTimeMs + yellowMs,
      reason: `${driverCode} 打滑引发 S${sectorIdx} 局部黄旗`,
    };
    emitEvent(state, events, {
      simulationTimeMs: nextTimeMs,
      priority: EVENT_PRIORITY.RACE_CONTROL,
      type: 'LOCAL_FLAG_CHANGED',
      message: `S${sectorIdx} 黄旗：${driverCode} 在弯角冲出缓冲区`,
      payload: { sectorIndex: sectorIdx, flag: 'yellow', incidentId: incId, durationMs: yellowMs },
    });
    emitDiagnostic(state, diagnostics, {
      simulationTimeMs: nextTimeMs,
      category: 'race_control',
      driverId: victim.driverId,
      reason: 'INCIDENT_LOCAL_YELLOW',
      summary: `第 ${currentLap} 圈 S${sectorIdx} 动态黄旗 (${driverCode}, ${Math.round(yellowMs / 1000)}s)`,
    });
    return;
  }

  // Mechanical retirement or crash -> car retires cleanly
  victim.status = 'retired';
  victim.trafficState = 'clean_air';
  victim.blockedByDriverId = null;
  victim.activePitCommandId = null;
  if (state.ruleset.requiredCapabilities.includes('pit_crew_readiness')) victim.pitCallIssuedAtMs = null;
  victim.pendingPitCompound = null;
  victim.pendingPitSetId = null;

  const isHeavyBarrier = sevRoll >= 1 - severeProb * 0.50;
  const isStandaloneSc = !isHeavyBarrier && sevRoll >= 1 - severeProb * 0.50 - scShare * 0.50;
  victim.retirementReason = isHeavyBarrier
    ? '事故撞墙退赛'
    : isStandaloneSc
      ? '冲出护栏区退赛'
      : '赛车故障路边停靠';

  emitEvent(state, events, {
    simulationTimeMs: nextTimeMs,
    priority: EVENT_PRIORITY.RACE_CONTROL,
    type: 'CAR_RETIRED',
    driverId: victim.driverId,
    message: `${driverCode} ${victim.retirementReason}（第 ${currentLap} 圈）`,
    payload: { lap: currentLap, sectorIndex: sectorIdx, reason: victim.retirementReason },
  });

  if (isHeavyBarrier) {
    const incId = `inc-red-L${currentLap}`;
    const vscStageMs = sampleTriangularMs(durRoll, 55_000, 75_000, 95_000);
    state.lastSevereIncidentLap = currentLap;
    state.activeIncident = {
      id: incId,
      driverId: victim.driverId,
      sectorIndex: sectorIdx,
      severity: 'red_flag',
      stage: 'vsc',
      startedAtMs: nextTimeMs,
      nextTransitionAtMs: nextTimeMs + vscStageMs,
      reason: `${driverCode} 撞车损毁护栏`,
    };
    transitionRacePhase(
      state,
      'vsc',
      nextTimeMs,
      `${driverCode} 在 S${sectorIdx} 发生严重事故，触发虚拟安全车 VSC`,
      events,
      diagnostics,
      incId,
    );
  } else if (isStandaloneSc) {
    const incId = `inc-sc-L${currentLap}`;
    const [scMin, scMode, scMax] = cfg.scDurationMs ?? [220_000, 310_000, 390_000];
    const scMs = sampleTriangularMs(durRoll, scMin, scMode, scMax);
    state.lastSevereIncidentLap = currentLap;
    state.activeIncident = {
      id: incId,
      driverId: victim.driverId,
      sectorIndex: sectorIdx,
      severity: 'sc',
      stage: 'sc',
      startedAtMs: nextTimeMs,
      nextTransitionAtMs: nextTimeMs + scMs,
      reason: `${driverCode} 停靠危险缓冲区出动安全车`,
    };
    transitionRacePhase(
      state,
      'safety_car',
      nextTimeMs,
      `${driverCode} 在 S${sectorIdx} 引发安全车 (SC) 出动清理`,
      events,
      diagnostics,
      incId,
    );
  } else {
    const incId = `inc-vsc-L${currentLap}`;
    const [vscMin, vscMode, vscMax] = cfg.vscDurationMs ?? [60_000, 105_000, 145_000];
    const vscMs = sampleTriangularMs(durRoll, vscMin, vscMode, vscMax);
    state.activeIncident = {
      id: incId,
      driverId: victim.driverId,
      sectorIndex: sectorIdx,
      severity: 'vsc',
      stage: 'vsc',
      startedAtMs: nextTimeMs,
      nextTransitionAtMs: nextTimeMs + vscMs,
      reason: `${driverCode} 停车触发 VSC`,
    };
    transitionRacePhase(
      state,
      'vsc',
      nextTimeMs,
      `${driverCode} 赛车停在 S${sectorIdx} 危险区域，启用 VSC 清理`,
      events,
      diagnostics,
      incId,
    );
  }
}
