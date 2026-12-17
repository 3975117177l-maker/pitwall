import {
  MINI_SECTOR_COUNT,
  MINI_SECTORS_PER_SECTOR,
  type CarState,
  type RaceEvent,
  type RaceState,
  type SegmentPerfStatus,
} from '@pitwall/contracts';
import { emitEvent, EVENT_PRIORITY } from './scheduler.js';

const boundariesByCircuit = new WeakMap<RaceState['circuit'], number[]>();

function getMiniSectorBoundaries(circuit: RaceState['circuit']): number[] {
  const existing = boundariesByCircuit.get(circuit);
  if (existing) return existing;
  const boundaries = [...circuit.sectors].sort((a, b) => a.index - b.index).flatMap(({ startM, endM }) =>
    Array.from({ length: MINI_SECTORS_PER_SECTOR }, (_, index) =>
      index === MINI_SECTORS_PER_SECTOR - 1 ? endM : startM + (endM - startM) * (index + 1) / MINI_SECTORS_PER_SECTOR,
    ),
  );
  boundariesByCircuit.set(circuit, boundaries);
  return boundaries;
}

export function resetSegmentTiming(car: CarState, circuit: RaceState['circuit'], startM: number, elapsedMs = 0): void {
  const miniIndex = getMiniSectorBoundaries(circuit).findIndex((endM) => startM < endM);
  car.currentMiniSectorIndex = miniIndex < 0 ? MINI_SECTOR_COUNT - 1 : miniIndex;
  car.sectorIndex = (Math.floor(car.currentMiniSectorIndex / MINI_SECTORS_PER_SECTOR) + 1) as CarState['sectorIndex'];
  car.segmentTimingStartM = startM;
  car.currentSectorElapsedMs = elapsedMs;
  car.currentMiniSectorElapsedMs = elapsedMs;
  car.sectorTimesMs = [null, null, null];
  car.sectorStatuses = ['none', 'none', 'none'];
  car.miniSectorTimesMs = Array(MINI_SECTOR_COUNT).fill(null);
  car.miniSectorStatuses = Array(MINI_SECTOR_COUNT).fill('none');
}

export function upgradeSegmentTiming(state: RaceState): void {
  if (state.segmentTimingVersion === 1) return;
  state.segmentTimingVersion = 1;
  state.sessionBestSectorMs = [null, null, null];
  state.sessionBestMiniSectorMs = Array(MINI_SECTOR_COUNT).fill(null);
  for (const car of state.cars) {
    car.bestSectorTimesMs = [null, null, null];
    car.bestMiniSectorMs = Array(MINI_SECTOR_COUNT).fill(null);
    resetSegmentTiming(car, state.circuit, car.lapDistanceM);
  }
}

function classifyTime(time: number, personal: number | null, session: number | null): SegmentPerfStatus {
  if (session === null || time <= session) return 'purple';
  return personal === null || time <= personal ? 'green' : 'yellow';
}

function recordTime(time: number, personal: Array<number | null>, session: Array<number | null>, index: number) {
  const status = classifyTime(time, personal[index] ?? null, session[index] ?? null);
  personal[index] = Math.min(time, personal[index] ?? time);
  session[index] = Math.min(time, session[index] ?? time);
  return status;
}

export function advanceSegmentTiming(
  state: RaceState, car: CarState, fromM: number, toM: number, dtMs: number,
  events?: RaceEvent[],
): void {
  car.currentMiniSectorElapsedMs += dtMs;
  car.currentSectorElapsedMs += dtMs;
  const boundaries = getMiniSectorBoundaries(state.circuit);
  const earliestM = car.segmentTimingStartM ?? fromM;
  const ranked = !car.lapTimingInvalidated && !car.hadNeutralizationThisLap && !car.isOutLap;
  while (car.currentMiniSectorIndex < MINI_SECTOR_COUNT) {
    const index = car.currentMiniSectorIndex;
    const endM = boundaries[index]!;
    if (toM < endM) break;
    const overflowMs = Math.round(dtMs * (toM - endM) / (toM - fromM));
    const startM = boundaries[index - 1] ?? 0;
    const microMs = car.currentMiniSectorElapsedMs - overflowMs;
    if (startM >= earliestM && !car.lapTimingInvalidated && microMs > 0) {
      car.miniSectorTimesMs![index] = microMs;
      if (ranked) car.miniSectorStatuses[index] = recordTime(microMs, car.bestMiniSectorMs, state.sessionBestMiniSectorMs, index);
    }
    car.currentMiniSectorIndex += 1;
    car.currentMiniSectorElapsedMs = overflowMs;

    if (car.currentMiniSectorIndex % MINI_SECTORS_PER_SECTOR !== 0) continue;
    const sector = car.currentMiniSectorIndex / MINI_SECTORS_PER_SECTOR - 1;
    const sectorStart = boundaries[sector * MINI_SECTORS_PER_SECTOR - 1] ?? 0;
    const sectorMs = car.currentSectorElapsedMs - overflowMs;
    if (sectorStart >= earliestM && !car.lapTimingInvalidated && sectorMs > 0) {
      car.sectorTimesMs[sector] = sectorMs;
      const status = ranked ? recordTime(sectorMs, car.bestSectorTimesMs, state.sessionBestSectorMs, sector) : 'none';
      car.sectorStatuses[sector] = status;
      if (events && sector < 2) {
        emitEvent(state, events, {
          simulationTimeMs: state.simulationTimeMs,
          priority: EVENT_PRIORITY.TIMING,
          type: 'SECTOR_COMPLETED',
          driverId: car.driverId,
          message: `${car.driverId} 完成 S${sector + 1}`,
          payload: { sectorIndex: sector + 1, sectorTimeMs: sectorMs, status },
        });
      }
    }
    car.currentSectorElapsedMs = overflowMs;
  }
}

export function finishSegmentTiming(car: CarState): void {
  car.lastLapSegments = {
    sectorTimesMs: car.sectorTimesMs,
    sectorStatuses: car.sectorStatuses,
    miniSectorTimesMs: car.miniSectorTimesMs!,
    miniSectorStatuses: car.miniSectorStatuses,
  };
}

export function readSegmentTiming(state: RaceState, car: CarState) {
  if (state.segmentTimingVersion !== 1) {
    return {
      sectorTimesMs: [null, null, null] as CarState['sectorTimesMs'],
      sectorStatuses: ['none', 'none', 'none'] as CarState['sectorStatuses'],
      miniSectorStatuses: Array<SegmentPerfStatus>(MINI_SECTOR_COUNT).fill('none'),
      segmentTimingLap: car.completedLaps + 1,
    };
  }
  const current = car.miniSectorTimesMs ?? [];
  const previous = current.some((time) => time !== null) ? undefined : car.lastLapSegments;
  const shown = previous ?? car;
  const statusFor = (status: SegmentPerfStatus, time: number | null | undefined, personal: number | null, session: number | null) =>
    time == null || status === 'none' || session === null ? 'none' : classifyTime(time, personal, session);
  return {
    sectorTimesMs: [...shown.sectorTimesMs] as CarState['sectorTimesMs'],
    sectorStatuses: shown.sectorStatuses.map((status, index) => statusFor(
      status, shown.sectorTimesMs[index], car.bestSectorTimesMs[index] ?? null, state.sessionBestSectorMs[index] ?? null,
    )) as CarState['sectorStatuses'],
    miniSectorStatuses: shown.miniSectorStatuses.map((status, index) => statusFor(
      status, shown.miniSectorTimesMs?.[index], car.bestMiniSectorMs[index] ?? null, state.sessionBestMiniSectorMs[index] ?? null,
    )),
    segmentTimingLap: previous ? car.completedLaps : car.completedLaps + 1,
  };
}
