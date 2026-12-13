import type { DiagnosticLogEntry, RaceEvent, RaceState } from '@pitwall/contracts';
import { nextStreamFloat } from '../core/rng.js';
import { emitDiagnostic, emitEvent, EVENT_PRIORITY } from '../core/scheduler.js';
import { transitionRacePhase } from './raceControl.js';

/**
 * Endogenous dynamic incident & Race Control escalation model (GDD causality).
 * Driven solely by runtime conditions (stability, wetness, tyre wear, circuit risk)
 * rather than pre-scripted fixed-time red flags.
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

    if (active.severity === 'red_flag') {
      if (active.stage === 'vsc') {
        active.stage = 'sc';
        active.nextTransitionAtMs = nextTimeMs + 30_000;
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
        active.nextTransitionAtMs = nextTimeMs + 25_000;
        transitionRacePhase(
          state,
          'red_flag',
          nextTimeMs,
          '护栏修复出示红旗停赛（净赛时暂停，允许安全换胎）',
          events,
          diagnostics,
          active.id,
        );
        return;
      }
      if (active.stage === 'red_flag') {
        state.activeIncident = null;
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
  const basePerLap = cfg.baseRatePerLap ?? 0.045;
  const lapProb = Math.min(0.28, basePerLap * riskFactor * (1 + avgWetness * 0.9));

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
  state.rngState = s3;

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
  const canSevere =
    currentLap >= (cfg.minLapBeforeSevere ?? 18) &&
    state.ruleset.requiredCapabilities.includes('red_flag_restart');
  const severeProb = canSevere ? (cfg.severeRedFlagProb ?? 0.35) * Math.min(1.4, riskFactor) : 0;

  if (sevRoll < 0.48) {
    // Minor spin / debris: brief local yellow, car stays running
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
      nextTransitionAtMs: nextTimeMs + 22_000,
      reason: `${driverCode} 打滑引发 S${sectorIdx} 局部黄旗`,
    };
    emitEvent(state, events, {
      simulationTimeMs: nextTimeMs,
      priority: EVENT_PRIORITY.RACE_CONTROL,
      type: 'LOCAL_FLAG_CHANGED',
      message: `S${sectorIdx} 黄旗：${driverCode} 在弯角冲出缓冲区`,
      payload: { sectorIndex: sectorIdx, flag: 'yellow', incidentId: incId },
    });
    emitDiagnostic(state, diagnostics, {
      simulationTimeMs: nextTimeMs,
      category: 'race_control',
      driverId: victim.driverId,
      reason: 'INCIDENT_LOCAL_YELLOW',
      summary: `第 ${currentLap} 圈 S${sectorIdx} 动态黄旗 (${driverCode})`,
    });
    return;
  }

  // Mechanical retirement or crash -> car retires
  victim.status = 'retired';
  victim.trafficState = 'clean_air';
  victim.blockedByDriverId = null;
  victim.activePitCommandId = null;
  victim.pendingPitCompound = null;
  victim.pendingPitSetId = null;

  const isHeavyBarrier = sevRoll >= 1 - severeProb;
  victim.retirementReason = isHeavyBarrier ? '事故撞墙退赛' : '赛车故障路边停靠';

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
    state.activeIncident = {
      id: incId,
      driverId: victim.driverId,
      sectorIndex: sectorIdx,
      severity: 'red_flag',
      stage: 'vsc',
      startedAtMs: nextTimeMs,
      nextTransitionAtMs: nextTimeMs + 18_000,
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
  } else {
    const incId = `inc-vsc-L${currentLap}`;
    state.activeIncident = {
      id: incId,
      driverId: victim.driverId,
      sectorIndex: sectorIdx,
      severity: 'vsc',
      stage: 'vsc',
      startedAtMs: nextTimeMs,
      nextTransitionAtMs: nextTimeMs + 38_000,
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
