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

  const takeoverLap = scenario.takeoverLap ?? Math.max(1, Math.max(0, ...cars.map((c) => c.completedLaps)) + 1);
  const pre = scenario.preTakeoverHistory;

  if (pre && pre.laps.length > 0) {
    const driverLaps = new Map<string, typeof pre.laps>();
    for (const l of pre.laps) {
      const arr = driverLaps.get(l.driverId);
      if (arr) arr.push(l);
      else driverLaps.set(l.driverId, [l]);
    }

    const completedLaps: ObservedLapRecord[] = pre.laps.map((l) => {
      const code = drivers[l.driverId]?.code ?? l.driverId;
      const isPitLap = Boolean(l.isPitLap);
      const isOutLap = Boolean(l.isOutLap);
      const hadNeutralization = Boolean(l.hadNeutralization);
      return {
        lap: l.lap,
        driverId: l.driverId,
        driverCode: code,
        lapTimeMs: l.lapTimeMs,
        cumulativeTimeMs: l.cumulativeTimeMs,
        compound: l.compound,
        setId: l.setId,
        tyreAgeLaps: l.tyreAgeLaps,
        position: l.position,
        isPitLap,
        isOutLap,
        hadNeutralization,
        isValidCleanLap: !isPitLap && !isOutLap && !hadNeutralization,
        source: 'historical_pre_takeover',
      };
    });

    const stints: ObservedStintRecord[] = pre.stints.map((s) => {
      const code = drivers[s.driverId]?.code ?? s.driverId;
      const stintCleanLaps = (driverLaps.get(s.driverId) ?? []).filter(
        (l) =>
          l.lap >= s.startLap &&
          l.lap <= s.endLap &&
          !l.isPitLap &&
          !l.isOutLap &&
          !l.hadNeutralization,
      );
      const avgCleanLapMs =
        stintCleanLaps.length > 0
          ? Math.round(stintCleanLaps.reduce((acc, x) => acc + x.lapTimeMs, 0) / stintCleanLaps.length)
          : null;
      return {
        driverId: s.driverId,
        driverCode: code,
        stintIndex: s.stintIndex,
        setId: s.setId,
        compound: s.compound,
        startLap: s.startLap,
        endLap: s.isActiveAtTakeover ? Math.max(s.endLap, takeoverLap) : s.endLap,
        isActive: Boolean(s.isActiveAtTakeover),
        isRedFlagSwap: false,
        startedBeforeTakeover: true,
        dataSource: 'historical_pre_takeover',
        cleanLapCount: stintCleanLaps.length,
        avgCleanLapMs,
      };
    });

    // Ensure any car pitting right on the takeover lap boundary starts a clean active stint entry
    for (const car of sorted) {
      const hasActive = stints.some((s) => s.driverId === car.driverId && s.isActive);
      if (!hasActive) {
        const prevCount = stints.filter((s) => s.driverId === car.driverId).length;
        const code = drivers[car.driverId]?.code ?? car.driverId;
        stints.push({
          driverId: car.driverId,
          driverCode: code,
          stintIndex: prevCount + 1,
          setId: car.tyre.setId,
          compound: car.tyre.compound,
          startLap: takeoverLap,
          endLap: takeoverLap,
          isActive: true,
          isRedFlagSwap: false,
          startedBeforeTakeover: true,
          dataSource: 'historical_pre_takeover',
          cleanLapCount: 0,
          avgCleanLapMs: null,
        });
      }
    }

    const flagSpans = pre.flagSpans.map((f) => ({
      type: f.type,
      startLap: f.startLap,
      endLap: f.endLap,
      isActive: false,
      label: f.label,
    }));

    return {
      takeoverLap,
      observedUpToLap: pre.upToLap,
      referenceBaselineLapMs: circuit.baseLapTimeMs,
      completedLaps,
      stints,
      flagSpans,
    };
  }

  const observedUpToLap = Math.max(0, ...cars.map((c) => c.completedLaps));
  return {
    takeoverLap,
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
