import type { DiagnosticLogEntry, RaceEvent, RaceState, TyreCompound } from '@pitwall/contracts';
import { resetSegmentTiming } from '../core/segmentTiming.js';
import { computeStandings } from '../core/ranking.js';
import { updateObservedFlagSpans } from '../core/liveTelemetry.js';
import { emitDiagnostic, emitEvent, EVENT_PRIORITY } from '../core/scheduler.js';

function snapshotLapStandings(
  state: RaceState,
  standings: ReturnType<typeof computeStandings>,
  lap: number,
  overwrite = false,
): void {
  const existingIdx = state.lapHistory.findIndex((h) => h.lap === lap);
  if (existingIdx >= 0 && !overwrite) return;
  const positions: Record<string, number> = {};
  const compounds: Record<string, TyreCompound> = {};
  for (const entry of standings) {
    positions[entry.car.driverId] = entry.position;
    compounds[entry.car.driverId] = entry.car.tyre.compound;
  }
  const snap = { lap, positions, compounds, source: 'simulated' as const };
  if (existingIdx >= 0) {
    state.lapHistory[existingIdx] = snap;
  } else {
    state.lapHistory.push(snap);
  }
}

function compressPackForRestart(state: RaceState): void {
  const standings = computeStandings(state);
  const running = standings.filter((s) => s.car.status === 'running');
  if (running.length <= 1) return;

  const leader = running[0]!.car;
  let prevTotalDist = leader.totalDistanceM;
  const lenM = state.circuit.lengthM;

  for (let idx = 1; idx < running.length; idx += 1) {
    const car = running[idx]!.car;
    if (car.path !== 'track') {
      prevTotalDist = Math.min(prevTotalDist, car.totalDistanceM);
      continue;
    }
    const rawGapM = leader.totalDistanceM - car.totalDistanceM;
    // Compress lead-lap cars cleanly behind previous car without ever advancing past pit cars, reversing rank, or silently incrementing completedLaps
    const targetGapM = idx * 28;
    const sameLapMaxM = (car.completedLaps + 1) * lenM - 1;
    const compressedTotal =
      rawGapM < lenM * 0.85
        ? Math.min(
            prevTotalDist - 4,
            sameLapMaxM,
            Math.max(car.totalDistanceM, leader.totalDistanceM - targetGapM),
          )
        : Math.min(prevTotalDist - 4, car.totalDistanceM);

    const prevTotal = car.totalDistanceM;
    const safeTotal = Math.min(sameLapMaxM, Math.max(car.totalDistanceM, compressedTotal));
    car.totalDistanceM = safeTotal;
    car.completedLaps = Math.floor(safeTotal / lenM);
    car.lapDistanceM = ((safeTotal % lenM) + lenM) % lenM;
    for (const sector of state.circuit.sectors) {
      if (car.lapDistanceM >= sector.startM && car.lapDistanceM < sector.endM) {
        car.sectorIndex = sector.index;
        break;
      }
    }
    if (safeTotal > prevTotal + 1) {
      car.lapTimingInvalidated = true;
      car.currentLapTimeMs = Math.round((car.lapDistanceM / lenM) * state.circuit.baseLapTimeMs);
      resetSegmentTiming(car, state.circuit, car.lapDistanceM);
    }
    prevTotalDist = safeTotal;
  }
}

export function transitionRacePhase(
  state: RaceState,
  targetPhase: RaceState['phase'],
  nextTimeMs: number,
  reason: string,
  events: RaceEvent[],
  diagnostics: DiagnosticLogEntry[],
  triggerId = 'rc',
): void {
  const prevPhase = state.phase;
  if (prevPhase === 'finished') return;

  state.phase = targetPhase;
  if (targetPhase === 'vsc') {
    state.globalFlag = 'vsc';
  } else if (targetPhase === 'safety_car') {
    state.globalFlag = 'sc';
  } else if (targetPhase === 'red_flag') {
    state.globalFlag = 'red';
  } else if (targetPhase === 'running') {
    state.globalFlag = state.checkeredTriggered ? 'checkered' : 'green';
  }

  updateObservedFlagSpans(state, prevPhase, state.phase);

  if (targetPhase === 'running' && prevPhase !== 'running') {
    if (prevPhase === 'red_flag') {
      compressPackForRestart(state);
    }
    if (prevPhase === 'safety_car' || prevPhase === 'red_flag') {
      state.evaluatedOvertakeIds = [];
      emitEvent(state, events, {
        simulationTimeMs: nextTimeMs,
        priority: EVENT_PRIORITY.RACE_CONTROL,
        type: 'SC_RESTART',
        message:
          prevPhase === 'red_flag'
            ? '红旗结束！安全车引领滚动重启，恢复绿旗竞争'
            : '安全车回库，比赛恢复绿旗竞争',
        payload: { previousPhase: prevPhase, scheduleId: triggerId },
      });
      emitDiagnostic(state, diagnostics, {
        simulationTimeMs: nextTimeMs,
        category: 'race_control',
        reason: 'RESTART_GREEN',
        summary: `由 ${prevPhase} 重启恢复绿旗`,
      });
    }
  }

  emitEvent(state, events, {
    simulationTimeMs: nextTimeMs,
    priority: EVENT_PRIORITY.RACE_CONTROL,
    type: 'GLOBAL_PHASE_CHANGED',
    message: `赛会指令：${reason}`,
    payload: {
      phase: state.phase,
      globalFlag: state.globalFlag,
      scheduleId: triggerId,
    },
  });
  emitDiagnostic(state, diagnostics, {
    simulationTimeMs: nextTimeMs,
    category: 'race_control',
    reason: `PHASE_${state.phase.toUpperCase()}`,
    summary: `全局阶段 -> ${state.phase} (${reason})`,
  });
}

export function applyScheduledRaceControl(
  state: RaceState,
  nextTimeMs: number,
  events: RaceEvent[],
  diagnostics: DiagnosticLogEntry[],
): void {
  for (const rcEvt of state.raceControlSchedule) {
    if (
      rcEvt.atMs > nextTimeMs ||
      (rcEvt.atLeaderLap !== undefined && state.leaderCompletedLaps + 1 < rcEvt.atLeaderLap) ||
      state.appliedRaceControlEventIds.includes(rcEvt.id)
    ) {
      continue;
    }
    state.appliedRaceControlEventIds.push(rcEvt.id);

    if (rcEvt.kind === 'LOCAL_YELLOW_ON' || rcEvt.kind === 'LOCAL_YELLOW_OFF') {
      const sectorIdx = rcEvt.sectorIndex ?? 1;
      const target = state.localFlags.find((f) => f.sectorIndex === sectorIdx);
      if (target) {
        target.flag = rcEvt.kind === 'LOCAL_YELLOW_ON' ? 'yellow' : 'clear';
        target.reason = rcEvt.kind === 'LOCAL_YELLOW_ON' ? rcEvt.reason : undefined;
      }
      emitEvent(state, events, {
        simulationTimeMs: nextTimeMs,
        priority: EVENT_PRIORITY.RACE_CONTROL,
        type: 'LOCAL_FLAG_CHANGED',
        message: `S${sectorIdx} 旗帜变更：${rcEvt.reason}`,
        payload: {
          sectorIndex: sectorIdx,
          flag: target?.flag ?? 'clear',
          scheduleId: rcEvt.id,
        },
      });
      emitDiagnostic(state, diagnostics, {
        simulationTimeMs: nextTimeMs,
        category: 'race_control',
        reason: rcEvt.kind,
        summary: `S${sectorIdx} -> ${target?.flag ?? 'clear'} (${rcEvt.reason})`,
      });
      continue;
    }

    const nextPhaseMap = {
      GLOBAL_VSC_ON: 'vsc',
      GLOBAL_SC_ON: 'safety_car',
      GLOBAL_RED_ON: 'red_flag',
      GLOBAL_GREEN_RESUME: 'running',
    } as const;
    if (rcEvt.retireDriverId) {
      const car = state.cars.find((entry) => entry.driverId === rcEvt.retireDriverId);
      if (car?.status === 'running') {
        car.status = 'retired';
        car.retirementReason = rcEvt.reason;
        const pending = car.activePitCommandId ? state.commandRecords[car.activePitCommandId] : undefined;
        if (pending && pending.status !== 'completed') {
          pending.status = 'cancelled';
          pending.updatedAtMs = nextTimeMs;
        }
        car.pendingPitCompound = null;
        car.pendingPitSetId = null;
        car.activePitCommandId = null;
        if (state.ruleset.requiredCapabilities.includes('pit_crew_readiness')) car.pitCallIssuedAtMs = null;
        const box = state.pitResources.boxes[car.teamId];
        if (box) {
          if (box.occupiedByDriverId === car.driverId) box.occupiedByDriverId = null;
          box.queueDriverIds = box.queueDriverIds.filter((id) => id !== car.driverId);
        }
        emitEvent(state, events, {
          simulationTimeMs: nextTimeMs,
          priority: EVENT_PRIORITY.RACE_CONTROL,
          type: 'CAR_RETIRED',
          driverId: car.driverId,
          message: rcEvt.reason,
          payload: { lap: car.completedLaps + 1, reason: rcEvt.reason },
        });
      }
    }
    transitionRacePhase(
      state,
      nextPhaseMap[rcEvt.kind],
      nextTimeMs,
      rcEvt.reason,
      events,
      diagnostics,
      rcEvt.id,
    );
  }
}

export function updateRaceControl(
  state: RaceState,
  nextTimeMs: number,
  events: RaceEvent[],
  diagnostics: DiagnosticLogEntry[],
): void {
  const standings = computeStandings(state);
  const leader = standings[0]?.car;

  if (leader && leader.completedLaps > state.leaderCompletedLaps) {
    state.leaderCompletedLaps = leader.completedLaps;
    updateObservedFlagSpans(state, state.phase, state.phase);
    snapshotLapStandings(state, standings, leader.completedLaps);
  }

  // Trigger checkered flag once leader completes scheduledLaps or either clock expires
  if (!state.checkeredTriggered) {
    let reason: RaceState['finishReason'] = null;
    if (state.leaderCompletedLaps >= state.scheduledLaps) {
      reason = 'scheduled_laps';
    } else if (state.raceClock.remainingMs <= 0) {
      reason = 'race_clock_limit';
    } else if (state.raceClock.totalRemainingMs !== null && state.raceClock.totalRemainingMs <= 0) {
      reason = 'total_clock_limit';
    }

    if (reason !== null) {
      state.checkeredTriggered = true;
      state.finishReason = reason;
      state.globalFlag = 'checkered';
      const flagMsg =
        reason === 'scheduled_laps'
          ? `方格旗挥动！领跑者已完成 ${state.scheduledLaps} 圈`
          : reason === 'total_clock_limit'
            ? `总赛事窗口时限到期，本圈挥动方格旗收车（第 ${state.leaderCompletedLaps + 1} 圈）`
            : `净赛时时限到期，本圈挥动方格旗收车（第 ${state.leaderCompletedLaps + 1} 圈）`;

      emitEvent(state, events, {
        simulationTimeMs: nextTimeMs,
        priority: EVENT_PRIORITY.FINISH,
        type: 'CHECKERED_FLAG',
        message: flagMsg,
        payload: {
          leaderCompletedLaps: state.leaderCompletedLaps,
          finishReason: reason,
        },
      });
      emitDiagnostic(state, diagnostics, {
        simulationTimeMs: nextTimeMs,
        category: 'race_control',
        reason: 'CHECKERED_FLAG',
        summary: `触发方格旗 (${reason}，完成圈数 ${state.leaderCompletedLaps})`,
      });
    }
  }

  // If timed checkered flag is active while red-flagged (cars halted), conclude classification immediately
  const redFlagTimedFinish = state.checkeredTriggered && state.phase === 'red_flag';
  if (redFlagTimedFinish) {
    for (const car of state.cars) {
      if (car.status === 'running') {
        car.status = 'finished';
        car.finishTimeMs = nextTimeMs + (car.timePenaltyMs ?? 0);
      }
    }
  }

  // Check if all cars are finished or retired
  const allDone = state.cars.every((c) => c.status !== 'running');
  if (allDone && state.phase !== 'finished') {
    state.phase = 'finished';
    state.globalFlag = 'checkered';
    if (!state.finishReason) {
      state.finishReason = 'scheduled_laps';
    }
    const finalStandings = redFlagTimedFinish ? computeStandings(state) : standings;
    const finalLeader = finalStandings[0]?.car;
    const finalLap = Math.max(
      state.leaderCompletedLaps,
      finalLeader?.completedLaps ?? state.leaderCompletedLaps,
    );
    snapshotLapStandings(state, finalStandings, finalLap, true);

    const winner = finalStandings[0]?.car;
    emitEvent(state, events, {
      simulationTimeMs: nextTimeMs,
      priority: EVENT_PRIORITY.FINISH,
      type: 'RACE_FINISHED',
      driverId: winner?.driverId,
      message: `比赛结束！冠军：${winner?.driverId ?? '未知'}`,
      payload: { winnerDriverId: winner?.driverId ?? null, finishReason: state.finishReason },
    });
    emitDiagnostic(state, diagnostics, {
      simulationTimeMs: nextTimeMs,
      category: 'race_control',
      driverId: winner?.driverId,
      reason: 'RACE_FINISHED',
      summary: `全员完赛，冠军 ${winner?.driverId ?? '未知'} (${state.finishReason})`,
    });
  }
}
