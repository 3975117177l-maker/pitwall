import type {
  CarState,
  CircuitSchema,
  DriverProfile,
  LiveTelemetryHistory,
  ObservedLapRecord,
  ObservedStintRecord,
  RacePhase,
  RaceState,
  ScenarioSchema,
  TyreCompound,
} from '@pitwall/contracts';
import { computeStandings } from './ranking.js';

export function createInitialLiveTelemetry(args: {
  scenario: ScenarioSchema;
  circuit: CircuitSchema;
  drivers: Record<string, DriverProfile>;
  cars: CarState[];
}): LiveTelemetryHistory {
  const { scenario, circuit, drivers, cars } = args;
  const sorted = [...cars].sort((a, b) => b.totalDistanceM - a.totalDistanceM);
  const leader = sorted[0];
  const fallbackSpeedMps = circuit.lengthM / Math.max(1, circuit.baseLapTimeMs / 1000);
  const leaderLapCompletedMs = leader
    ? Math.max(0, scenario.takeoverTimeMs - leader.currentLapTimeMs)
    : scenario.takeoverTimeMs;

  const completedLaps: ObservedLapRecord[] = [];
  const stints: ObservedStintRecord[] = [];

  sorted.forEach((car, idx) => {
    const code = drivers[car.driverId]?.code ?? car.driverId;
    if (car.completedLaps >= 1 && car.lastLapMs !== null && leader) {
      const gapMs = Math.round(((leader.totalDistanceM - car.totalDistanceM) / fallbackSpeedMps) * 1000);
      completedLaps.push({
        lap: car.completedLaps,
        driverId: car.driverId,
        driverCode: code,
        lapTimeMs: car.lastLapMs,
        cumulativeTimeMs: leaderLapCompletedMs + Math.max(0, gapMs),
        compound: car.tyre.compound,
        setId: car.tyre.setId,
        tyreAgeLaps: Math.round(car.tyre.ageLaps * 10) / 10,
        position: idx + 1,
        isPitLap: false,
        isOutLap: false,
        hadNeutralization: false,
        isValidCleanLap: false,
        source: 'takeover_snapshot',
      });
    }

    const startLap = Math.max(1, car.completedLaps + 1);
    stints.push({
      driverId: car.driverId,
      driverCode: code,
      stintIndex: car.pitStops + 1,
      setId: car.tyre.setId,
      compound: car.tyre.compound,
      startLap,
      endLap: startLap,
      isActive: true,
      isRedFlagSwap: false,
      startedBeforeTakeover: car.tyre.ageLaps > 0,
      cleanLapCount: 0,
      avgCleanLapMs: null,
    });
  });

  const observedUpToLap = Math.max(0, ...cars.map((c) => c.completedLaps));
  return {
    observedUpToLap,
    referenceBaselineLapMs: circuit.baseLapTimeMs,
    completedLaps,
    stints,
    flagSpans: [],
  };
}

export function recordObservedLapCompletion(
  state: RaceState,
  car: CarState,
  lapNumber: number,
  lapTimeMs: number,
  overflowMs: number,
  flags: { isPitLap: boolean; isOutLap: boolean; hadNeutralization: boolean },
): void {
  const lt = state.liveTelemetry;
  const exists = lt.completedLaps.some(
    (entry) => entry.driverId === car.driverId && entry.lap === lapNumber,
  );
  if (exists) return;

  const standings = computeStandings(state);
  const pos = standings.find((s) => s.car.driverId === car.driverId)?.position ?? 1;
  const code = state.drivers[car.driverId]?.code ?? car.driverId;
  const isValidCleanLap =
    !flags.isPitLap && !flags.isOutLap && !flags.hadNeutralization && !car.lapTimingInvalidated;
  const cumulativeTimeMs = Math.max(0, state.raceClock.elapsedMs - Math.max(0, overflowMs));

  lt.completedLaps.push({
    lap: lapNumber,
    driverId: car.driverId,
    driverCode: code,
    lapTimeMs,
    cumulativeTimeMs,
    compound: car.tyre.compound,
    setId: car.tyre.setId,
    tyreAgeLaps: Math.round(car.tyre.ageLaps * 10) / 10,
    position: pos,
    isPitLap: flags.isPitLap,
    isOutLap: flags.isOutLap,
    hadNeutralization: flags.hadNeutralization,
    isValidCleanLap,
    source: 'simulated',
  });
  lt.observedUpToLap = Math.max(lt.observedUpToLap, lapNumber);

  const activeStint = [...lt.stints]
    .reverse()
    .find((s) => s.driverId === car.driverId && s.isActive);
  if (activeStint) {
    activeStint.endLap = Math.max(activeStint.endLap, lapNumber);
    if (isValidCleanLap) {
      const prevSum = (activeStint.avgCleanLapMs ?? 0) * activeStint.cleanLapCount;
      activeStint.cleanLapCount += 1;
      activeStint.avgCleanLapMs = Math.round((prevSum + lapTimeMs) / activeStint.cleanLapCount);
    }
  }
}

export function recordObservedStintTransition(
  state: RaceState,
  car: CarState,
  args: { newSetId: string; newCompound: TyreCompound; isRedFlagSwap: boolean },
): void {
  const lt = state.liveTelemetry;
  const code = state.drivers[car.driverId]?.code ?? car.driverId;
  const prevStints = lt.stints.filter((s) => s.driverId === car.driverId);
  const active = prevStints.find((s) => s.isActive);
  const closeEndLap = Math.max(1, car.completedLaps);
  if (active) {
    active.isActive = false;
    active.endLap = Math.max(active.startLap, closeEndLap);
  }

  const nextStartLap = Math.max(1, car.completedLaps + 1);
  lt.stints.push({
    driverId: car.driverId,
    driverCode: code,
    stintIndex: prevStints.length + 1,
    setId: args.newSetId,
    compound: args.newCompound,
    startLap: nextStartLap,
    endLap: nextStartLap,
    isActive: true,
    isRedFlagSwap: args.isRedFlagSwap,
    startedBeforeTakeover: false,
    cleanLapCount: 0,
    avgCleanLapMs: null,
  });
}

export function updateObservedFlagSpans(
  state: RaceState,
  prevPhase: RacePhase,
  nextPhase: RacePhase,
): void {
  const currentLap = Math.max(1, state.leaderCompletedLaps + 1);
  const spans = state.liveTelemetry.flagSpans;
  const activeSpan = spans.find((s) => s.isActive);

  if (prevPhase === nextPhase) {
    if (activeSpan) {
      activeSpan.endLap = Math.max(activeSpan.endLap, currentLap);
    }
    return;
  }

  if (activeSpan) {
    activeSpan.endLap = Math.max(activeSpan.startLap, currentLap);
    activeSpan.isActive = false;
  }

  if (nextPhase === 'vsc' || nextPhase === 'safety_car' || nextPhase === 'red_flag') {
    spans.push({
      type: nextPhase === 'safety_car' ? 'sc' : nextPhase,
      startLap: currentLap,
      endLap: currentLap,
      isActive: true,
    });
  }
}
