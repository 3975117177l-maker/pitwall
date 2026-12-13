import type { DiagnosticLogEntry, RaceEvent, RaceState } from '@pitwall/contracts';
import { computeStandings } from '../core/ranking.js';
import { emitDiagnostic, emitEvent, EVENT_PRIORITY } from '../core/scheduler.js';

export function applyScheduledRaceControl(
  state: RaceState,
  nextTimeMs: number,
  events: RaceEvent[],
  diagnostics: DiagnosticLogEntry[],
): void {
  for (const rcEvt of state.raceControlSchedule) {
    if (rcEvt.atMs > nextTimeMs || state.appliedRaceControlEventIds.includes(rcEvt.id)) {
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

    const prevPhase = state.phase;
    if (rcEvt.kind === 'GLOBAL_VSC_ON') {
      state.phase = 'vsc';
      state.globalFlag = 'vsc';
    } else if (rcEvt.kind === 'GLOBAL_SC_ON') {
      state.phase = 'safety_car';
      state.globalFlag = 'sc';
    } else if (rcEvt.kind === 'GLOBAL_RED_ON') {
      state.phase = 'red_flag';
      state.globalFlag = 'red';
    } else if (rcEvt.kind === 'GLOBAL_GREEN_RESUME') {
      state.phase = 'running';
      state.globalFlag = state.checkeredTriggered ? 'checkered' : 'green';
      if (prevPhase === 'safety_car' || prevPhase === 'red_flag') {
        state.evaluatedOvertakeIds = [];
        emitEvent(state, events, {
          simulationTimeMs: nextTimeMs,
          priority: EVENT_PRIORITY.RACE_CONTROL,
          type: 'SC_RESTART',
          message: `比赛重启恢复绿旗，允许正常超车竞争`,
          payload: { previousPhase: prevPhase, scheduleId: rcEvt.id },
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
      message: `赛会指令：${rcEvt.reason}`,
      payload: {
        phase: state.phase,
        globalFlag: state.globalFlag,
        scheduleId: rcEvt.id,
      },
    });
    emitDiagnostic(state, diagnostics, {
      simulationTimeMs: nextTimeMs,
      category: 'race_control',
      reason: rcEvt.kind,
      summary: `全局阶段 -> ${state.phase} (${rcEvt.reason})`,
    });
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

  if (leader) {
    state.leaderCompletedLaps = Math.max(state.leaderCompletedLaps, leader.completedLaps);
  }

  // Trigger checkered flag once leader completes scheduledLaps or clock expires
  if (
    !state.checkeredTriggered &&
    (state.leaderCompletedLaps >= state.scheduledLaps || state.raceClock.remainingMs <= 0)
  ) {
    state.checkeredTriggered = true;
    state.globalFlag = 'checkered';
    emitEvent(state, events, {
      simulationTimeMs: nextTimeMs,
      priority: EVENT_PRIORITY.FINISH,
      type: 'CHECKERED_FLAG',
      message: `方格旗挥动！领跑者已完成 ${state.scheduledLaps} 圈`,
      payload: { leaderCompletedLaps: state.leaderCompletedLaps },
    });
    emitDiagnostic(state, diagnostics, {
      simulationTimeMs: nextTimeMs,
      category: 'race_control',
      reason: 'CHECKERED_FLAG',
      summary: `触发方格旗（领跑者完成圈数 ${state.leaderCompletedLaps}）`,
    });
  }

  // Check if all cars are finished or retired
  const allDone = state.cars.every((c) => c.status !== 'running');
  if (allDone && state.phase !== 'finished') {
    state.phase = 'finished';
    state.globalFlag = 'checkered';
    const winner = standings[0]?.car;
    emitEvent(state, events, {
      simulationTimeMs: nextTimeMs,
      priority: EVENT_PRIORITY.FINISH,
      type: 'RACE_FINISHED',
      driverId: winner?.driverId,
      message: `比赛结束！冠军：${winner?.driverId ?? '未知'}`,
      payload: { winnerDriverId: winner?.driverId ?? null },
    });
    emitDiagnostic(state, diagnostics, {
      simulationTimeMs: nextTimeMs,
      category: 'race_control',
      driverId: winner?.driverId,
      reason: 'RACE_FINISHED',
      summary: `全员完赛，冠军 ${winner?.driverId ?? '未知'}`,
    });
  }
}
