import type { CarState, RaceState } from '@pitwall/contracts';

export function unpreparedPenaltyMs(state: RaceState, elapsedPrepMs: number): number {
  const lead = state.circuit.pitLane.crewPrepLeadMs ?? 14_000;
  const maxPenalty = state.circuit.pitLane.unpreparedStopMaxPenaltyMs ?? 18_000;
  if (lead === 0) return 0;
  return Math.round(Math.max(0, Math.min(1, (lead - elapsedPrepMs) / lead)) * maxPenalty);
}

/** Uses only current pace and geometry; the actual penalty is determined at service start. */
export function estimateCrewReadiness(state: RaceState, car: CarState): {
  pitCallReadiness: 'ready' | 'hurried' | 'next_lap';
  pitCrewEstimatedPenaltyMs: number;
} {
  const { pitLane, lengthM } = state.circuit;
  const record = car.activePitCommandId ? state.commandRecords[car.activePitCommandId] : undefined;
  const elapsed = Math.max(0, state.raceClock.elapsedMs - (car.pitCallIssuedAtMs ?? state.raceClock.elapsedMs));
  const nextLap = car.path === 'track' && car.lapDistanceM >= pitLane.commitPointM &&
    record?.status !== 'committed';
  const halfTransit = Math.round(pitLane.baseTransitMs / 2);
  const untilBox = car.path === 'track'
    ? ((pitLane.entryM - car.lapDistanceM + (nextLap ? lengthM : 0)) / Math.max(1, car.lastSpeedMps)) * 1000 + halfTransit
    : Math.max(0, halfTransit - car.pitProgressMs);
  const penalty = car.path === 'pit_box' || car.path === 'pit_exit' ||
    (state.phase === 'red_flag' && state.ruleset.allowFreeTyreChangeUnderRedFlag)
    ? 0 : unpreparedPenaltyMs(state, elapsed + untilBox);
  return {
    pitCallReadiness: nextLap ? 'next_lap' : penalty > 0 ? 'hurried' : 'ready',
    pitCrewEstimatedPenaltyMs: penalty,
  };
}
