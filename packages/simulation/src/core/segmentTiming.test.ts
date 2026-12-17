import { getHist2022Hungary01Bundle, getHist2022Monaco01Bundle, getScenarioBundleById } from '@pitwall/scenarios';
import { describe, expect, it } from 'vitest';
import { advanceUntil, initialize } from './engine.js';
import { advanceSegmentTiming, finishSegmentTiming, readSegmentTiming, resetSegmentTiming, upgradeSegmentTiming } from './segmentTiming.js';

describe('Live segment timing', () => {
  it('excludes the incomplete takeover S3 that previously set a 41.7 s record', () => {
    const start = initialize(getHist2022Hungary01Bundle(), 202604);
    const { state } = advanceUntil(start, start.simulationTimeMs + 21_500);
    const car = state.cars.find((entry) => entry.driverId === state.playerDriverIds[0])!;
    expect(car.completedLaps).toBe(38);
    expect(car.lastLapSegments?.sectorTimesMs[2]).toBe(24_700);
    expect(car.bestSectorTimesMs[2]).toBeNull();
    expect(state.sessionBestSectorMs[2]).toBeNull();
    expect(readSegmentTiming(state, car)).toMatchObject({
      sectorTimingLaps: [null, null, null],
      sectorTimesMs: [27_800, 29_400, 24_700],
      sectorStatuses: ['none', 'none', 'none'],
    });
  });

  it.each([getHist2022Hungary01Bundle, getHist2022Monaco01Bundle])(
    'retains each completed split with its own three mini-sectors until that sector is measured again', (getBundle) => {
      const state = initialize(getBundle(), 202604);
      const car = state.cars[0]!;
      resetSegmentTiming(car, state.circuit, 0);
      for (const { startM, endM, index } of state.circuit.sectors) {
        advanceSegmentTiming(state, car, startM, endM, index * 9_000);
      }
      expect(car.sectorTimesMs).toEqual([9_000, 18_000, 27_000]);
      expect(car.miniSectorTimesMs).toEqual([3_000, 3_000, 3_000, 6_000, 6_000, 6_000, 9_000, 9_000, 9_000]);
      finishSegmentTiming(car);
      car.completedLaps += 1;
      resetSegmentTiming(car, state.circuit, 0);
      expect(readSegmentTiming(state, car)).toMatchObject({
        sectorTimingLaps: Array(3).fill(car.completedLaps),
        sectorTimesMs: [9_000, 18_000, 27_000],
        miniSectorStatuses: Array(9).fill('purple'),
      });
      const s1End = state.circuit.sectors[0]!.endM;
      advanceSegmentTiming(state, car, 0, s1End / 2, 6_000);
      expect(readSegmentTiming(state, car)).toMatchObject({
        sectorTimingLaps: Array(3).fill(car.completedLaps),
        sectorTimesMs: [9_000, 18_000, 27_000],
        miniSectorStatuses: Array(9).fill('purple'),
      });
      advanceSegmentTiming(state, car, s1End / 2, s1End, 6_000);
      expect(readSegmentTiming(state, car)).toMatchObject({
        sectorTimingLaps: [car.completedLaps + 1, car.completedLaps, car.completedLaps],
        sectorTimesMs: [12_000, 18_000, 27_000],
        miniSectorStatuses: ['yellow', 'yellow', 'yellow', ...Array(6).fill('purple')],
      });
      // A lap with only S1 measured must leave S2 and S3 intact on the following lap.
      finishSegmentTiming(car);
      car.completedLaps += 1;
      resetSegmentTiming(car, state.circuit, 0);
      expect(readSegmentTiming(state, car)).toMatchObject({
        sectorTimingLaps: [car.completedLaps, car.completedLaps - 1, car.completedLaps - 1],
        sectorTimesMs: [12_000, 18_000, 27_000],
      });
    },
  );

  it('shows only available splits and lights live mini-sectors on a track without takeover references', () => {
    const state = initialize(getScenarioBundleById('hist-2022-silverstone-01'), 202604);
    const car = state.cars[0]!;
    expect(readSegmentTiming(state, car).sectorTimesMs).toEqual([null, null, null]);
    resetSegmentTiming(car, state.circuit, 0);
    advanceSegmentTiming(state, car, 0, state.circuit.sectors[0]!.endM / 2, 6_000);
    expect(readSegmentTiming(state, car)).toMatchObject({
      sectorTimingLaps: Array(3).fill(car.completedLaps + 1),
      sectorTimesMs: [null, null, null],
      miniSectorStatuses: ['purple', ...Array(8).fill('none')],
    });
  });

  it('updates the record holder when a faster split is timed and ignores neutralized laps', () => {
    const state = initialize(getHist2022Hungary01Bundle(), 202604);
    const [first, second] = state.cars;
    const { startM, endM } = state.circuit.sectors[2]!;
    resetSegmentTiming(first!, state.circuit, startM);
    advanceSegmentTiming(state, first!, startM, endM, 41_701);
    expect(readSegmentTiming(state, first!).sectorStatuses[2]).toBe('purple');

    resetSegmentTiming(second!, state.circuit, startM);
    advanceSegmentTiming(state, second!, startM, endM, 24_942);
    expect(readSegmentTiming(state, first!).sectorStatuses[2]).toBe('green');
    expect(readSegmentTiming(state, first!).miniSectorStatuses.slice(6)).toEqual(['green', 'green', 'green']);
    expect(readSegmentTiming(state, second!).sectorStatuses[2]).toBe('purple');

    resetSegmentTiming(second!, state.circuit, startM);
    second!.hadNeutralizationThisLap = true;
    advanceSegmentTiming(state, second!, startM, endM, 24_000);
    expect(state.sessionBestSectorMs[2]).toBe(24_942);
    expect(readSegmentTiming(state, second!).sectorStatuses[2]).toBe('none');
  });

  it('clears obsolete segment data when resuming an older save', () => {
    const state = initialize(getHist2022Hungary01Bundle(), 202604);
    const car = state.cars[0]!;
    const distance = car.lapDistanceM;
    const lap = car.completedLaps;
    const raceClock = structuredClone(state.raceClock);
    delete state.segmentTimingVersion;
    delete car.lastLapSegments;
    car.sectorTimesMs = [27_800, 29_400, 41_701];
    car.sectorStatuses = ['green', 'green', 'purple'];
    state.sessionBestSectorMs[2] = 41_701;
    upgradeSegmentTiming(state);
    expect(state.sessionBestSectorMs).toEqual([null, null, null]);
    expect(car.sectorTimesMs).toEqual([null, null, null]);
    expect(car.completedLaps).toBe(lap);
    expect(car.lapDistanceM).toBe(distance);
    expect(state.raceClock).toEqual(raceClock);
  });

  it('retains measured splits restored from a save that only tracked the previous lap', () => {
    const state = initialize(getHist2022Hungary01Bundle(), 202604);
    const car = state.cars[0]!;
    resetSegmentTiming(car, state.circuit, 0);
    for (const { startM, endM } of state.circuit.sectors) {
      advanceSegmentTiming(state, car, startM, endM, 25_000);
    }
    finishSegmentTiming(car);
    delete car.lastLapSegments!.sectorLaps;
    car.completedLaps += 1;
    resetSegmentTiming(car, state.circuit, 0);
    expect(readSegmentTiming(state, car)).toMatchObject({
      sectorTimingLaps: Array(3).fill(car.completedLaps),
      sectorTimesMs: [25_000, 25_000, 25_000],
    });
  });
});
