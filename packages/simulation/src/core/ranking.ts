import type { CarState, RaceState } from '@pitwall/contracts';

export interface RankedCar {
  car: CarState;
  position: number;
  lapsBehindLeader: number;
  gapToLeaderMs: number | null;
  intervalToAheadMs: number | null;
}

export function computeStandings(state: RaceState): RankedCar[] {
  const sorted = [...state.cars].sort((a, b) => {
    if (a.status === 'retired' && b.status !== 'retired') return 1;
    if (b.status === 'retired' && a.status !== 'retired') return -1;

    if (a.status === 'finished' && b.status === 'finished') {
      const lapDiff = b.completedLaps - a.completedLaps;
      if (lapDiff !== 0) return lapDiff;
      const timeDiff = (a.finishTimeMs ?? Number.MAX_SAFE_INTEGER) - (b.finishTimeMs ?? Number.MAX_SAFE_INTEGER);
      if (timeDiff !== 0) return timeDiff;
    } else if (a.status === 'finished' || b.status === 'finished') {
      const lapDiff = b.completedLaps - a.completedLaps;
      if (lapDiff !== 0) return lapDiff;
    }

    const distDiff = b.totalDistanceM - a.totalDistanceM;
    if (Math.abs(distDiff) > 1e-6) return distDiff;

    if (a.status === 'finished' && b.status !== 'finished') return -1;
    if (b.status === 'finished' && a.status !== 'finished') return 1;

    return a.driverId.localeCompare(b.driverId);
  });

  const leader = sorted[0];
  if (!leader) return [];

  const circuitLength = state.circuit.lengthM;
  const fallbackSpeed = circuitLength / (state.circuit.baseLapTimeMs / 1000);

  return sorted.map((car, index) => {
    const position = index + 1;
    if (index === 0) {
      return {
        car,
        position,
        lapsBehindLeader: 0,
        gapToLeaderMs: 0,
        intervalToAheadMs: 0,
      };
    }

    const ahead = sorted[index - 1]!;

    if (car.status === 'finished' && leader.status === 'finished') {
      const gap = (car.finishTimeMs ?? 0) - (leader.finishTimeMs ?? 0);
      const interval =
        ahead.status === 'finished' ? (car.finishTimeMs ?? 0) - (ahead.finishTimeMs ?? 0) : null;
      return {
        car,
        position,
        lapsBehindLeader: Math.max(0, leader.completedLaps - car.completedLaps),
        gapToLeaderMs: Math.max(0, Math.round(gap)),
        intervalToAheadMs: interval !== null ? Math.max(0, Math.round(interval)) : null,
      };
    }

    const distGapToLeader = Math.max(0, leader.totalDistanceM - car.totalDistanceM);
    const lapsBehindLeader = Math.floor(distGapToLeader / circuitLength);
    const refSpeedLeader = Math.max(18, car.lastSpeedMps || fallbackSpeed);
    const gapToLeaderMs = Math.round((distGapToLeader / refSpeedLeader) * 1000);

    const distToAhead = Math.max(0, ahead.totalDistanceM - car.totalDistanceM);
    const refSpeedAhead = Math.max(18, car.lastSpeedMps || fallbackSpeed);
    const intervalToAheadMs = Math.round((distToAhead / refSpeedAhead) * 1000);

    return {
      car,
      position,
      lapsBehindLeader,
      gapToLeaderMs,
      intervalToAheadMs,
    };
  });
}
