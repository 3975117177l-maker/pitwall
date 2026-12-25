import { unpreparedPenaltyMs } from './crewReadiness.js';
import { finishSegmentTiming, resetSegmentTiming } from '../core/segmentTiming.js';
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
import { nextStreamFloat } from '../core/rng.js';
import { emitDiagnostic, emitEvent, EVENT_PRIORITY } from '../core/scheduler.js';

function sampleTriangular(u: number, minVal: number, modeVal: number, maxVal: number): number {
  const c = (modeVal - minVal) / Math.max(1e-6, maxVal - minVal);
  if (u < c) {
    return minVal + Math.sqrt(u * (maxVal - minVal) * (modeVal - minVal));
  }
  return maxVal - Math.sqrt((1 - u) * (maxVal - minVal) * (maxVal - modeVal));
}

export function drawStochasticPitServiceMs(state: RaceState, car: CarState): {
  serviceMs: number;
  isSlowStop: boolean;
  issueType: 'normal' | 'slow' | 'wheel_gun';
} {
  const pitLane = state.circuit.pitLane;
  const baseMs = pitLane.baseServiceMs;
  const severeProb = pitLane.severeStopProb ?? 0.008;
  const slowProb = pitLane.slowStopProb ?? 0.10;
  const normalSigma = pitLane.normalSigmaMs ?? 220;
  const key = `pit:${car.driverId}:stop${car.pitStops + 1}`;
  const { value: r1, nextState: s1 } = nextStreamFloat(state.rngState, `${key}:roll`);
  const { value: r2, nextState: s2 } = nextStreamFloat(s1, `${key}:mag`);
  const { value: r3, nextState: s3 } = nextStreamFloat(s2, `${key}:aux`);
  state.rngState = s3;

  // P01 DHL-calibrated 2022-2024 execution distribution (overridable per circuit):
  if (r1 < severeProb) {
    const severeTargetMs =
      r3 < 0.95 ? 8000 + r2 * 8000 : 16000 + Math.pow(r2, 2) * 39000;
    const baseOffset = Math.max(0, baseMs - 2600);
    return {
      serviceMs: Math.round(severeTargetMs + baseOffset),
      isSlowStop: true,
      issueType: 'wheel_gun',
    };
  }
  if (r1 < severeProb + slowProb) {
    const deltaMs = sampleTriangular(r2, 900, 1600, 3400);
    return {
      serviceMs: Math.round(baseMs + deltaMs),
      isSlowStop: true,
      issueType: 'slow',
    };
  }
  const u1 = Math.max(1e-6, Math.min(1 - 1e-6, r2));
  const u2 = Math.max(1e-6, Math.min(1 - 1e-6, r3));
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  const normalOffsetMs = Math.max(-550, Math.min(550, Math.round(z * normalSigma)));
  return {
    serviceMs: Math.max(1850, baseMs + normalOffsetMs),
    isSlowStop: false,
    issueType: 'normal',
  };
}

export function getPitBypassSpanM(state: RaceState): number {
  const { lengthM, pitLane } = state.circuit;
  return lengthM - pitLane.entryM + pitLane.exitM;
}

export function calculatePitLossMs(state: RaceState, laneDurationMs: number): number {
  const phaseFactor = Math.max(0.42, state.ruleset.speedLimitFactorByPhase[state.phase] ?? 1);
  const equivalentTrackMs =
    (getPitBypassSpanM(state) / state.circuit.lengthM) * state.circuit.baseLapTimeMs / phaseFactor;
  return Math.max(1200, Math.round(laneDurationMs - equivalentTrackMs));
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
  const readinessEnabled = state.ruleset.requiredCapabilities.includes('pit_crew_readiness');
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
      const boxReady = teamBox.boxReadyAtMs === undefined || nextTimeMs >= teamBox.boxReadyAtMs;
      if (
        (teamBox.occupiedByDriverId === null && isNextInQueue && boxReady) ||
        teamBox.occupiedByDriverId === car.driverId
      ) {
        teamBox.occupiedByDriverId = car.driverId;
        teamBox.queueDriverIds = teamBox.queueDriverIds.filter((id) => id !== car.driverId);
        let sampledService: {
          serviceMs: number;
          isSlowStop: boolean;
          issueType: 'normal' | 'slow' | 'wheel_gun';
        };
        let crewUnprepared = false;
        if (car.manualPitServiceMs !== undefined) {
          const manualMs = car.manualPitServiceMs;
          const isSlow = manualMs >= pitLane.baseServiceMs + 900;
          sampledService = {
            serviceMs: manualMs,
            isSlowStop: isSlow,
            issueType: isSlow ? 'slow' : 'normal',
          };
        } else {
          sampledService = drawStochasticPitServiceMs(state, car);
          if (readinessEnabled) {
            const elapsedPrepMs = car.pitCallIssuedAtMs == null
              ? (pitLane.crewPrepLeadMs ?? 14_000)
              : Math.max(0, state.raceClock.elapsedMs - car.pitCallIssuedAtMs);
            const penaltyMs = unpreparedPenaltyMs(state, elapsedPrepMs);
            if (penaltyMs > 0) {
              crewUnprepared = true;
              sampledService.serviceMs += penaltyMs;
              const message = `${state.drivers[car.driverId]?.code ?? car.driverId} 备胎仓促，额外等待 ${(penaltyMs / 1000).toFixed(1)} 秒，预计工位停留 ${(sampledService.serviceMs / 1000).toFixed(1)} 秒`;
              emitEvent(state, events, {
                simulationTimeMs: nextTimeMs, priority: EVENT_PRIORITY.PIT,
                type: 'PIT_STOP_ISSUE', driverId: car.driverId,
                commandId: car.activePitCommandId ?? undefined, message,
                payload: { issueType: 'unprepared', serviceMs: sampledService.serviceMs, unpreparedPenaltyMs: penaltyMs, elapsedPrepMs },
              });
              emitDiagnostic(state, diagnostics, {
                simulationTimeMs: nextTimeMs, category: 'pit', driverId: car.driverId,
                reason: 'PIT_CREW_UNPREPARED', summary: message,
              });
            }
          }
        }
        car.path = 'pit_box';
        car.pitProgressMs = 0;
        car.pitTargetMs = sampledService.serviceMs;
        car.pitBoxServiceMs = sampledService.serviceMs;
        car.pitBoxIsSlow = sampledService.isSlowStop || crewUnprepared;
        car.pitProgressNorm = 0.48;
        emitEvent(state, events, {
          simulationTimeMs: nextTimeMs,
          priority: EVENT_PRIORITY.PIT,
          type: 'PIT_SERVICE_START',
          driverId: car.driverId,
          commandId: car.activePitCommandId ?? undefined,
          message: `${car.driverId} 进入 ${car.teamId} 工位开始换胎`,
          payload: {
            teamId: car.teamId,
            compound: car.pendingPitCompound,
            serviceMs: sampledService.serviceMs,
          },
        });
        if (sampledService.isSlowStop) {
          const driverCode = state.drivers[car.driverId]?.code ?? car.driverId;
          emitEvent(state, events, {
            simulationTimeMs: nextTimeMs,
            priority: EVENT_PRIORITY.PIT,
            type: 'PIT_STOP_ISSUE',
            driverId: car.driverId,
            commandId: car.activePitCommandId ?? undefined,
            message:
              sampledService.issueType === 'wheel_gun'
                ? `进站故障：${driverCode} 换胎螺母卡滞，工位停留约 ${(sampledService.serviceMs / 1000).toFixed(1)} 秒`
                : `进站偏慢：${driverCode} 换胎耗时约 ${(sampledService.serviceMs / 1000).toFixed(1)} 秒`,
            payload: {
              serviceMs: sampledService.serviceMs,
              issueType: sampledService.issueType,
            },
          });
          emitDiagnostic(state, diagnostics, {
            simulationTimeMs: nextTimeMs,
            category: 'pit',
            driverId: car.driverId,
            reason: 'PIT_STOP_SLOW',
            summary: `${driverCode} 停站异常 (${sampledService.issueType}, ${sampledService.serviceMs}ms)`,
          });
        }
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

      const recordedServiceMs = car.pitBoxServiceMs ?? serviceMs;
      const recordedIsSlowStop = Boolean(car.pitBoxIsSlow);
      const queueWaitMs =
        car.pitWaitStartedMs !== null
          ? Math.max(0, state.raceClock.elapsedMs - (readinessEnabled ? car.pitProgressMs : recordedServiceMs) - car.pitWaitStartedMs)
          : 0;
      car.pitWaitStartedMs = queueWaitMs > 0 ? queueWaitMs : null;
      car.pitBoxServiceMs = recordedServiceMs;
      car.pitBoxIsSlow = recordedIsSlowStop;

      car.pitStops += 1;
      if (car.activePitCommandId && state.commandRecords[car.activePitCommandId]) {
        state.commandRecords[car.activePitCommandId]!.status = 'completed';
        state.commandRecords[car.activePitCommandId]!.updatedAtMs = nextTimeMs;
        state.commandRecords[car.activePitCommandId]!.reason = `已完成进站换上 ${car.tyre.compound} 胎`;
      }

      if (teamBox.occupiedByDriverId === car.driverId) {
        teamBox.occupiedByDriverId = null;
        teamBox.boxReadyAtMs = nextTimeMs + (pitLane.doubleStackResetMs ?? 500);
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
      if (readinessEnabled) car.pitCallIssuedAtMs = null;
      car.pendingPitCompound = null;
      car.pendingPitSetId = null;
    }
  } else if (car.path === 'pit_exit') {
    car.pitProgressMs += dtMs;
    car.pitProgressNorm = 0.55 + Math.min(0.45, (car.pitProgressMs / Math.max(1, car.pitTargetMs)) * 0.45);
    if (car.pitProgressMs >= car.pitTargetMs) {
      const estimatedDuration = readinessEnabled
        ? pitLane.baseTransitMs + (car.pitBoxServiceMs ?? serviceMs)
        : totalEstimatedPitMs;
      const entryTime = car.pitEntrySimTimeMs ?? state.raceClock.elapsedMs - estimatedDuration;
      const actualPitDurationMs = Math.max(0, state.raceClock.elapsedMs - entryTime);
      const pitLossMs = calculatePitLossMs(state, actualPitDurationMs);

      car.totalPitLossMs += pitLossMs;
      car.path = 'track';
      car.pitProgressMs = 0;
      car.pitTargetMs = 0;
      car.pitProgressNorm = 0;
      car.pitEntrySimTimeMs = null;
      car.isOutLap = true;

      finishSegmentTiming(car);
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
      resetSegmentTiming(car, state.circuit, pitLane.exitM);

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
        serviceMs: car.pitBoxServiceMs ?? serviceMs,
        isSlowStop: Boolean(car.pitBoxIsSlow),
        ...(car.manualPitUnsafeRelease && {
          unsafeRelease: true,
          penaltyMs: 5000,
        }),
        queueWaitMs,
        positionBefore: car.pitEntryPosition ?? posAfter,
        positionAfter: posAfter,
        source: 'simulated',
      });
      car.pitEntryPosition = null;
      car.pitFromCompound = null;
      car.pendingPitSetId = null;
      car.pitBoxServiceMs = null;
      car.pitBoxIsSlow = false;
      delete car.manualPitServiceMs;
      delete car.manualPitUnsafeRelease;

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
        car.finishTimeMs = nextTimeMs + (car.timePenaltyMs ?? 0);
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

  if (readinessEnabled) {
    // Phase progress uses actual service target; queuing cannot advance past the box.
    const entryTotal = car.completedLaps * lengthM + pitLane.entryM;
    car.totalDistanceM = Math.max(car.totalDistanceM, entryTotal + car.pitProgressNorm * bypassSpanM);
  } else {
    car.totalDistanceM += (dtMs / Math.max(1, totalEstimatedPitMs)) * bypassSpanM;
  }
  car.currentLapTimeMs += dtMs;
  car.currentSectorElapsedMs += dtMs;
  const wrapped = ((car.totalDistanceM % lengthM) + lengthM) % lengthM;
  car.lapDistanceM = wrapped;
}
