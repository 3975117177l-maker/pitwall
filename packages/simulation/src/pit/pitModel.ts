import type {
  CarState,
  DiagnosticLogEntry,
  RaceEvent,
  RaceState,
} from '@pitwall/contracts';
import { computeStandings } from '../core/ranking.js';
import {
  recordObservedLapCompletion,
  recordObservedStintTransition,
} from '../core/liveTelemetry.js';
import { emitDiagnostic, emitEvent, EVENT_PRIORITY } from '../core/scheduler.js';

export function getPitBypassSpanM(state: RaceState): number {
  const { lengthM, pitLane } = state.circuit;
  return lengthM - pitLane.entryM + pitLane.exitM;
}

export function advanceCarInPit(
  state: RaceState,
  car: CarState,
  dtMs: number,
  nextTimeMs: number,
  events: RaceEvent[],
  diagnostics: DiagnosticLogEntry[],
): void {
  if (state.phase === 'red_flag') {
    return;
  }

  const { pitLane, lengthM } = state.circuit;
  const halfTransitMs = Math.round(pitLane.baseTransitMs / 2);
  const serviceMs = pitLane.baseServiceMs;
  const teamBox = state.pitResources.boxes[car.teamId] ?? {
    occupiedByDriverId: null,
    queueDriverIds: [],
  };
  state.pitResources.boxes[car.teamId] = teamBox;

  const bypassSpanM = getPitBypassSpanM(state);
  const totalEstimatedPitMs = pitLane.baseTransitMs + serviceMs;

  if (car.path === 'pit_entry' || car.path === 'pit_lane') {
    car.pitProgressMs += dtMs;
    car.pitProgressNorm = Math.min(0.45, (car.pitProgressMs / Math.max(1, halfTransitMs)) * 0.45);

    if (car.pitProgressMs >= halfTransitMs) {
      const isNextInQueue =
        teamBox.queueDriverIds.length === 0 || teamBox.queueDriverIds[0] === car.driverId;
      if (
        (teamBox.occupiedByDriverId === null && isNextInQueue) ||
        teamBox.occupiedByDriverId === car.driverId
      ) {
        teamBox.occupiedByDriverId = car.driverId;
        teamBox.queueDriverIds = teamBox.queueDriverIds.filter((id) => id !== car.driverId);
        car.path = 'pit_box';
        car.pitProgressMs = 0;
        car.pitTargetMs = serviceMs;
        car.pitProgressNorm = 0.48;
        emitEvent(state, events, {
          simulationTimeMs: nextTimeMs,
          priority: EVENT_PRIORITY.PIT,
          type: 'PIT_SERVICE_START',
          driverId: car.driverId,
          commandId: car.activePitCommandId ?? undefined,
          message: `${car.driverId} 进入 ${car.teamId} 工位开始换胎`,
          payload: { teamId: car.teamId, compound: car.pendingPitCompound },
        });
      } else {
        if (car.pitWaitStartedMs === null) {
          car.pitWaitStartedMs = state.raceClock.elapsedMs;
        }
        if (!teamBox.queueDriverIds.includes(car.driverId)) {
          teamBox.queueDriverIds.push(car.driverId);
          emitEvent(state, events, {
            simulationTimeMs: nextTimeMs,
            priority: EVENT_PRIORITY.PIT,
            type: 'PIT_QUEUED',
            driverId: car.driverId,
            commandId: car.activePitCommandId ?? undefined,
            message: `${car.driverId} 在维修区排队等待队友 (${teamBox.occupiedByDriverId}) 完成换胎`,
            payload: { teamId: car.teamId, blockingDriverId: teamBox.occupiedByDriverId },
          });
          emitDiagnostic(state, diagnostics, {
            simulationTimeMs: nextTimeMs,
            category: 'pit',
            commandId: car.activePitCommandId ?? undefined,
            driverId: car.driverId,
            reason: 'PIT_BOX_BUSY',
            summary: `双车维修区排队：${car.driverId} 等待 ${teamBox.occupiedByDriverId}`,
          });
        }
        car.path = 'pit_lane';
        car.pitProgressMs = halfTransitMs;
        car.pitProgressNorm = 0.45;
      }
    }
  } else if (car.path === 'pit_box') {
    car.pitProgressMs += dtMs;
    car.pitProgressNorm = 0.48 + Math.min(0.07, (car.pitProgressMs / Math.max(1, car.pitTargetMs)) * 0.07);
    if (car.pitProgressMs >= car.pitTargetMs) {
      const targetCompound = car.pendingPitCompound ?? car.tyre.compound;
      const targetSet =
        car.tyreInventory.find((s) => s.setId === car.pendingPitSetId && s.available) ??
        car.tyreInventory.find((s) => s.compound === targetCompound && s.available);

      if (targetSet) {
        targetSet.available = false;
        const fromCompound = car.tyre.compound;
        car.tyre = {
          setId: targetSet.setId,
          compound: targetSet.compound,
          ageLaps: targetSet.usedLaps,
          wear: targetSet.wear,
          temperatureNorm: 0.3,
        };
        car.cliffWarnedThisStint = false;
        const spec = state.season.compounds[targetSet.compound];
        if (spec.category === 'dry' && !car.usedDryCompounds.includes(targetSet.compound)) {
          car.usedDryCompounds.push(targetSet.compound);
        }
        car.pitFromCompound = fromCompound;
      }

      const queueWaitMs =
        car.pitWaitStartedMs !== null
          ? Math.max(0, state.raceClock.elapsedMs - serviceMs - car.pitWaitStartedMs)
          : 0;
      car.pitWaitStartedMs = queueWaitMs > 0 ? queueWaitMs : null;

      car.pitStops += 1;
      if (car.activePitCommandId && state.commandRecords[car.activePitCommandId]) {
        state.commandRecords[car.activePitCommandId]!.status = 'completed';
        state.commandRecords[car.activePitCommandId]!.updatedAtMs = nextTimeMs;
        state.commandRecords[car.activePitCommandId]!.reason = `已完成进站换上 ${car.tyre.compound} 胎`;
      }

      if (teamBox.occupiedByDriverId === car.driverId) {
        teamBox.occupiedByDriverId = null;
      }

      emitEvent(state, events, {
        simulationTimeMs: nextTimeMs,
        priority: EVENT_PRIORITY.PIT,
        type: 'PIT_SERVICE_COMPLETE',
        driverId: car.driverId,
        commandId: car.activePitCommandId ?? undefined,
        message: `${car.driverId} 完成换胎（新胎 ${car.tyre.compound}）驶出工位`,
        payload: { compound: car.tyre.compound, pitStops: car.pitStops },
      });
      emitDiagnostic(state, diagnostics, {
        simulationTimeMs: nextTimeMs,
        category: 'pit',
        commandId: car.activePitCommandId ?? undefined,
        driverId: car.driverId,
        reason: 'PIT_SERVICE_COMPLETE',
        summary: `${car.driverId} 换胎完成，新胎 ${car.tyre.compound}`,
      });

      car.path = 'pit_exit';
      car.pitProgressMs = 0;
      car.pitTargetMs = pitLane.baseTransitMs - halfTransitMs;
      car.pitProgressNorm = 0.55;
      car.activePitCommandId = null;
      car.pendingPitCompound = null;
      car.pendingPitSetId = null;
    }
  } else if (car.path === 'pit_exit') {
    car.pitProgressMs += dtMs;
    car.pitProgressNorm = 0.55 + Math.min(0.45, (car.pitProgressMs / Math.max(1, car.pitTargetMs)) * 0.45);
    if (car.pitProgressMs >= car.pitTargetMs) {
      const entryTime = car.pitEntrySimTimeMs ?? state.raceClock.elapsedMs - totalEstimatedPitMs;
      const actualPitDurationMs = Math.max(0, state.raceClock.elapsedMs - entryTime);
      const equivalentTrackSpeed = lengthM / (state.circuit.baseLapTimeMs / 1000);
      const equivalentTrackMs = (bypassSpanM / equivalentTrackSpeed) * 1000;
      const pitLossMs = Math.max(0, Math.round(actualPitDurationMs - equivalentTrackMs));

      car.totalPitLossMs += pitLossMs;
      car.path = 'track';
      car.pitProgressMs = 0;
      car.pitTargetMs = 0;
      car.pitProgressNorm = 0;
      car.pitEntrySimTimeMs = null;
      car.isOutLap = true;

      car.completedLaps += 1;
      car.lapDistanceM = pitLane.exitM;
      car.totalDistanceM = car.completedLaps * lengthM + pitLane.exitM;
      const completedPitLapMs = car.currentLapTimeMs;
      car.lastLapMs = completedPitLapMs;
      if (!car.lapTimingInvalidated) {
        if (car.bestLapMs === null || completedPitLapMs < car.bestLapMs) {
          car.bestLapMs = completedPitLapMs;
        }
        if (state.sessionBestLapMs === null || completedPitLapMs < state.sessionBestLapMs) {
          state.sessionBestLapMs = completedPitLapMs;
        }
      }
      const hadNeutralization = Boolean(car.hadNeutralizationThisLap);
      car.hadNeutralizationThisLap = false;
      recordObservedLapCompletion(state, car, car.completedLaps, completedPitLapMs, 0, {
        isPitLap: true,
        isOutLap: false,
        hadNeutralization,
      });
      recordObservedStintTransition(state, car, {
        newSetId: car.tyre.setId,
        newCompound: car.tyre.compound,
        isRedFlagSwap: false,
      });
      car.lapTimingInvalidated = false;
      car.currentLapTimeMs = Math.round((pitLane.exitM / bypassSpanM) * actualPitDurationMs);
      car.sectorIndex = 1;
      car.currentSectorElapsedMs = car.currentLapTimeMs;
      car.sectorTimesMs = [null, null, null];
      car.sectorStatuses = ['none', 'none', 'none'];
      car.miniSectorStatuses = Array(9).fill('none');
      car.currentMiniSectorIndex = 0;
      car.currentMiniSectorElapsedMs = car.currentLapTimeMs;

      const afterStandings = computeStandings(state);
      const posAfter =
        afterStandings.find((s) => s.car.driverId === car.driverId)?.position ??
        car.pitEntryPosition ??
        1;
      const fromComp = car.pitFromCompound ?? car.tyre.compound;
      const queueWaitMs = car.pitWaitStartedMs ?? 0;
      car.pitWaitStartedMs = null;

      state.pitStopRecords.push({
        driverId: car.driverId,
        driverCode: state.drivers[car.driverId]?.code ?? car.driverId,
        lap: car.completedLaps,
        simulationTimeMs: nextTimeMs,
        fromCompound: fromComp,
        toCompound: car.tyre.compound,
        pitLossMs,
        queueWaitMs,
        positionBefore: car.pitEntryPosition ?? posAfter,
        positionAfter: posAfter,
      });
      car.pitEntryPosition = null;
      car.pitFromCompound = null;
      car.pendingPitSetId = null;

      emitEvent(state, events, {
        simulationTimeMs: nextTimeMs,
        priority: EVENT_PRIORITY.PIT,
        type: 'PIT_EXIT',
        driverId: car.driverId,
        message: `${car.driverId} 驶出维修区重返赛道（损失约 ${(pitLossMs / 1000).toFixed(1)}s）`,
        payload: { pitLossMs, completedLaps: car.completedLaps, compound: car.tyre.compound },
      });

      if (car.completedLaps >= state.scheduledLaps || state.checkeredTriggered) {
        car.status = 'finished';
        car.finishTimeMs = nextTimeMs;
        emitEvent(state, events, {
          simulationTimeMs: nextTimeMs,
          priority: EVENT_PRIORITY.FINISH,
          type: 'CAR_FINISHED',
          driverId: car.driverId,
          message: `${car.driverId} 冲线完赛（完成 ${car.completedLaps} 圈）`,
          payload: { finishTimeMs: car.finishTimeMs, completedLaps: car.completedLaps },
        });
      }
      return;
    }
  }

  const fracStep = (dtMs / Math.max(1, totalEstimatedPitMs)) * bypassSpanM;
  car.totalDistanceM += fracStep;
  car.currentLapTimeMs += dtMs;
  car.currentSectorElapsedMs += dtMs;
  const wrapped = ((car.totalDistanceM % lengthM) + lengthM) % lengthM;
  car.lapDistanceM = wrapped;
}
