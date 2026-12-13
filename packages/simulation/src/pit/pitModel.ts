import type {
  CarState,
  DiagnosticLogEntry,
  RaceEvent,
  RaceState,
} from '@pitwall/contracts';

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

  const pushEvent = (
    type: RaceEvent['type'],
    message: string,
    payload: Record<string, unknown>,
    commandId?: string,
  ): void => {
    state.eventSeq += 1;
    events.push({
      id: `evt-${state.eventSeq}`,
      simulationTimeMs: nextTimeMs,
      revision: state.revision,
      type,
      driverId: car.driverId,
      commandId,
      message,
      payload,
    });
  };

  const pushDiag = (reason: string, summary: string, commandId?: string): void => {
    state.logSeq += 1;
    diagnostics.push({
      id: `diag-${state.logSeq}`,
      simulationTimeMs: nextTimeMs,
      revision: state.revision,
      category: 'pit',
      commandId,
      driverId: car.driverId,
      reason,
      summary,
    });
  };

  if (car.path === 'pit_entry' || car.path === 'pit_lane') {
    car.pitProgressMs += dtMs;

    if (car.pitProgressMs >= halfTransitMs) {
      // Arrived at team pit box (enforce FIFO queue order when waiting)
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
        pushEvent(
          'PIT_SERVICE_START',
          `${car.driverId} 进入 ${car.teamId} 工位开始换胎`,
          { teamId: car.teamId, compound: car.pendingPitCompound },
          car.activePitCommandId ?? undefined,
        );
      } else {
        // Queued behind teammate in shared pit box
        if (!teamBox.queueDriverIds.includes(car.driverId)) {
          teamBox.queueDriverIds.push(car.driverId);
          pushEvent(
            'PIT_QUEUED',
            `${car.driverId} 在维修区排队等待队友 (${teamBox.occupiedByDriverId}) 完成换胎`,
            { teamId: car.teamId, blockingDriverId: teamBox.occupiedByDriverId },
            car.activePitCommandId ?? undefined,
          );
          pushDiag(
            'PIT_BOX_BUSY',
            `双车维修区排队：${car.driverId} 等待 ${teamBox.occupiedByDriverId}`,
            car.activePitCommandId ?? undefined,
          );
        }
        car.path = 'pit_lane';
        car.pitProgressMs = halfTransitMs;
      }
    }
  } else if (car.path === 'pit_box') {
    car.pitProgressMs += dtMs;
    if (car.pitProgressMs >= car.pitTargetMs) {
      // Complete tyre swap & consume chosen inventory set ONLY here
      const targetCompound = car.pendingPitCompound ?? car.tyre.compound;
      const targetSet =
        car.tyreInventory.find((s) => s.setId === car.pendingPitSetId && s.available) ??
        car.tyreInventory.find((s) => s.compound === targetCompound && s.available);

      if (targetSet) {
        targetSet.available = false;
        car.tyre = {
          setId: targetSet.setId,
          compound: targetSet.compound,
          ageLaps: targetSet.usedLaps,
          wear: targetSet.wear,
          temperatureNorm: 0.35,
        };
        const spec = state.season.compounds[targetSet.compound];
        if (spec.category === 'dry' && !car.usedDryCompounds.includes(targetSet.compound)) {
          car.usedDryCompounds.push(targetSet.compound);
        }
      }

      car.pitStops += 1;
      if (car.activePitCommandId && state.commandRecords[car.activePitCommandId]) {
        state.commandRecords[car.activePitCommandId]!.status = 'completed';
        state.commandRecords[car.activePitCommandId]!.updatedAtMs = nextTimeMs;
        state.commandRecords[car.activePitCommandId]!.reason = `已完成进站换上 ${car.tyre.compound} 胎`;
      }

      // Free pit box for any waiting teammate
      if (teamBox.occupiedByDriverId === car.driverId) {
        teamBox.occupiedByDriverId = null;
      }

      pushEvent(
        'PIT_SERVICE_COMPLETE',
        `${car.driverId} 完成换胎（新胎 ${car.tyre.compound}）驶出工位`,
        { compound: car.tyre.compound, pitStops: car.pitStops },
        car.activePitCommandId ?? undefined,
      );
      pushDiag(
        'PIT_SERVICE_COMPLETE',
        `${car.driverId} 换胎完成，新胎 ${car.tyre.compound}`,
        car.activePitCommandId ?? undefined,
      );

      car.path = 'pit_exit';
      car.pitProgressMs = 0;
      car.pitTargetMs = pitLane.baseTransitMs - halfTransitMs;
      car.activePitCommandId = null;
      car.pendingPitCompound = null;
      car.pendingPitSetId = null;
    }
  } else if (car.path === 'pit_exit') {
    car.pitProgressMs += dtMs;
    if (car.pitProgressMs >= car.pitTargetMs) {
      // Rejoin track at pit exit
      const entryTime = car.pitEntrySimTimeMs ?? nextTimeMs - totalEstimatedPitMs;
      const actualPitDurationMs = Math.max(0, nextTimeMs - entryTime);
      const equivalentTrackSpeed = lengthM / (state.circuit.baseLapTimeMs / 1000);
      const equivalentTrackMs = (bypassSpanM / equivalentTrackSpeed) * 1000;
      const pitLossMs = Math.max(0, Math.round(actualPitDurationMs - equivalentTrackMs));

      car.totalPitLossMs += pitLossMs;
      car.path = 'track';
      car.pitProgressMs = 0;
      car.pitTargetMs = 0;
      car.pitEntrySimTimeMs = null;

      // Crossed start/finish line inside pit lane
      car.completedLaps += 1;
      car.lapDistanceM = pitLane.exitM;
      car.totalDistanceM = car.completedLaps * lengthM + pitLane.exitM;
      car.lastLapMs = car.currentLapTimeMs;
      if (car.bestLapMs === null || car.currentLapTimeMs < car.bestLapMs) {
        car.bestLapMs = car.currentLapTimeMs;
      }
      car.currentLapTimeMs = Math.round((pitLane.exitM / bypassSpanM) * actualPitDurationMs);
      car.sectorIndex = 1;
      car.currentSectorElapsedMs = car.currentLapTimeMs;
      car.sectorTimesMs = [null, null, null];

      pushEvent('PIT_EXIT', `${car.driverId} 驶出维修区重返赛道（损失约 ${(pitLossMs / 1000).toFixed(1)}s）`, {
        pitLossMs,
        completedLaps: car.completedLaps,
      });

      if (car.completedLaps >= state.scheduledLaps || state.checkeredTriggered) {
        car.status = 'finished';
        car.finishTimeMs = nextTimeMs;
        pushEvent('CAR_FINISHED', `${car.driverId} 冲线完赛（完成 ${car.completedLaps} 圈）`, {
          finishTimeMs: car.finishTimeMs,
          completedLaps: car.completedLaps,
        });
      }
      return;
    }
  }

  // Smoothly advance totalDistanceM during pit lane transit without double counting
  const fracStep = (dtMs / Math.max(1, totalEstimatedPitMs)) * bypassSpanM;
  car.totalDistanceM += fracStep;
  car.currentLapTimeMs += dtMs;
  car.currentSectorElapsedMs += dtMs;
  const wrapped = ((car.totalDistanceM % lengthM) + lengthM) % lengthM;
  car.lapDistanceM = wrapped;
}
