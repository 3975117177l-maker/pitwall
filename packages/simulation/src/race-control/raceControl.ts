import type { DiagnosticLogEntry, RaceEvent, RaceState } from '@pitwall/contracts';
import { computeStandings } from '../core/ranking.js';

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

  // Trigger checkered flag once leader completes scheduledLaps
  if (
    !state.checkeredTriggered &&
    (state.leaderCompletedLaps >= state.scheduledLaps || state.raceClock.remainingMs <= 0)
  ) {
    state.checkeredTriggered = true;
    state.globalFlag = 'checkered';
    state.eventSeq += 1;
    events.push({
      id: `evt-${state.eventSeq}`,
      simulationTimeMs: nextTimeMs,
      revision: state.revision,
      type: 'CHECKERED_FLAG',
      message: `方格旗挥动！领跑者已完成 ${state.scheduledLaps} 圈`,
      payload: { leaderCompletedLaps: state.leaderCompletedLaps },
    });
    state.logSeq += 1;
    diagnostics.push({
      id: `diag-${state.logSeq}`,
      simulationTimeMs: nextTimeMs,
      revision: state.revision,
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
    state.eventSeq += 1;
    events.push({
      id: `evt-${state.eventSeq}`,
      simulationTimeMs: nextTimeMs,
      revision: state.revision,
      type: 'RACE_FINISHED',
      driverId: winner?.driverId,
      message: `比赛结束！冠军：${winner?.driverId ?? '未知'}`,
      payload: { winnerDriverId: winner?.driverId ?? null },
    });
    state.logSeq += 1;
    diagnostics.push({
      id: `diag-${state.logSeq}`,
      simulationTimeMs: nextTimeMs,
      revision: state.revision,
      category: 'race_control',
      driverId: winner?.driverId,
      reason: 'RACE_FINISHED',
      summary: `全员完赛，冠军 ${winner?.driverId ?? '未知'}`,
    });
  }
}
