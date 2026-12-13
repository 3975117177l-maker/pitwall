import type {
  CarStandingView,
  CarState,
  PlayerObservation,
  Point2D,
  RaceEvent,
  RaceState,
  RaceSummaryView,
  RivalObservation,
} from '@pitwall/contracts';
import { computeStandings } from './ranking.js';
import { isMandatoryDryRuleSatisfied } from '../race-control/rulesEngine.js';

function interpolatePolyline(points: Point2D[], progress01: number, closed: boolean): Point2D {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return { ...points[0]! };

  const wrapped = closed ? ((progress01 % 1) + 1) % 1 : Math.max(0, Math.min(1, progress01));
  const segCount = closed ? points.length : points.length - 1;

  const lengths: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < segCount; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    lengths.push(len);
    totalLen += len;
  }

  if (totalLen <= 1e-6) return { ...points[0]! };

  let target = wrapped * totalLen;
  for (let i = 0; i < segCount; i += 1) {
    const segLen = lengths[i]!;
    if (target <= segLen || i === segCount - 1) {
      const a = points[i]!;
      const b = points[(i + 1) % points.length]!;
      const t = segLen > 1e-6 ? Math.max(0, Math.min(1, target / segLen)) : 0;
      return {
        x: Math.round((a.x + (b.x - a.x) * t) * 10) / 10,
        y: Math.round((a.y + (b.y - a.y) * t) * 10) / 10,
      };
    }
    target -= segLen;
  }

  return { ...points[0]! };
}

function projectCarToMap(state: RaceState, car: CarState): Point2D {
  if (car.path === 'track') {
    const progress = car.lapDistanceM / state.circuit.lengthM;
    return interpolatePolyline(state.circuit.trackPoints, progress, true);
  }
  const { pitLane } = state.circuit;
  const halfTransitMs = pitLane.baseTransitMs / 2;
  let pitNorm = 0.5;
  if (car.path === 'pit_entry' || car.path === 'pit_lane') {
    pitNorm = Math.min(0.45, (car.pitProgressMs / Math.max(1, halfTransitMs)) * 0.45);
  } else if (car.path === 'pit_box') {
    pitNorm = 0.5;
  } else if (car.path === 'pit_exit') {
    pitNorm = 0.55 + Math.min(0.45, (car.pitProgressMs / Math.max(1, halfTransitMs)) * 0.45);
  }
  return interpolatePolyline(state.circuit.pitPoints, pitNorm, false);
}

function buildWeatherTrendLabel(state: RaceState): string {
  const avg =
    (state.track.sectorWetness[0] + state.track.sectorWetness[1] + state.track.sectorWetness[2]) / 3;
  if (state.weather.rainIntensity > 0.25) return '持续降雨 · 路面偏湿';
  if (state.weather.rainIntensity > 0.02) return '小雨零星 · 排水接近平衡';
  if (avg > 0.45) return '雨停排水中 · 全雨/半雨窗口';
  if (avg > 0.16) return '赛道快速变干 · 接近干胎交叉点';
  return '干燥路面 · 干胎最佳窗口';
}

function buildSummary(state: RaceState, standings: ReturnType<typeof computeStandings>): RaceSummaryView | null {
  if (state.phase !== 'finished') return null;

  const pointsTable = state.ruleset.pointsTable;
  const winnerStanding = standings[0];
  const winnerProfile = winnerStanding ? state.drivers[winnerStanding.car.driverId] : undefined;

  const playerResults = standings
    .filter((item) => item.car.isPlayer)
    .map((item) => {
      const profile = state.drivers[item.car.driverId];
      const pts = pointsTable[item.position - 1] ?? 0;
      const dryCompoundRuleMet = isMandatoryDryRuleSatisfied(state, item.car);
      return {
        driverId: item.car.driverId,
        driverCode: profile?.code ?? item.car.driverId,
        driverName: profile?.name ?? item.car.driverId,
        position: item.position,
        points: pts,
        pitStops: item.car.pitStops,
        totalPitLossMs: item.car.totalPitLossMs,
        finishTimeMs: item.car.finishTimeMs,
        dryCompoundRuleMet,
        overtakesCompleted: item.car.overtakesCompleted,
        trafficTimeLostMs: item.car.trafficTimeLostMs,
      };
    });

  const playerPoints = playerResults.reduce((acc, r) => acc + r.points, 0);
  const bestPos = Math.min(...playerResults.map((r) => r.position));
  const worstPos = Math.max(...playerResults.map((r) => r.position));

  const objectivesMet = state.objectives.map((obj) => {
    const isDouble = obj.id.includes('double') || obj.description.includes('两名');
    const met = isDouble ? worstPos <= obj.targetPosition : bestPos <= obj.targetPosition;
    return {
      id: obj.id,
      label: obj.label,
      met,
      detail: isDouble
        ? `双车最终名次 P${playerResults.map((r) => r.position).join(' / P')}`
        : `车队最佳完赛名次 P${bestPos}`,
    };
  });

  return {
    playerPoints,
    winnerDriverId: winnerStanding?.car.driverId ?? '',
    winnerName: winnerProfile?.name ?? winnerStanding?.car.driverId ?? '',
    playerResults,
    objectivesMet,
  };
}

export function buildPlayerObservation(
  state: RaceState,
  recentEvents: RaceEvent[] = [],
): PlayerObservation {
  const standings = computeStandings(state);
  const teamMap = new Map(state.season.teams.map((t) => [t.id, t]));
  const avgWetness =
    (state.track.sectorWetness[0] + state.track.sectorWetness[1] + state.track.sectorWetness[2]) / 3;

  const cars: CarStandingView[] = standings.map((entry) => {
    const { car } = entry;
    const profile = state.drivers[car.driverId]!;
    const team = teamMap.get(car.teamId);
    const activeRecord = car.activePitCommandId ? state.commandRecords[car.activePitCommandId] : undefined;
    const canCancelPit =
      car.isPlayer &&
      car.path === 'track' &&
      car.status === 'running' &&
      Boolean(activeRecord && activeRecord.status === 'accepted');

    return {
      position: entry.position,
      driverId: car.driverId,
      driverCode: profile.code,
      driverName: profile.name,
      driverNumber: profile.number,
      teamId: car.teamId,
      teamName: team?.name ?? car.teamId,
      teamShortName: team?.shortName ?? car.teamId,
      teamColor: team?.color ?? '#E4E7EC',
      isPlayer: car.isPlayer,
      completedLaps: car.completedLaps,
      currentLap: Math.min(state.scheduledLaps, car.completedLaps + 1),
      sectorIndex: car.sectorIndex,
      path: car.path,
      status: car.status,
      gapToLeaderMs: entry.gapToLeaderMs,
      intervalToAheadMs: entry.intervalToAheadMs,
      lapsBehindLeader: entry.lapsBehindLeader,
      lastLapMs: car.lastLapMs,
      bestLapMs: car.bestLapMs,
      currentLapTimeMs: car.currentLapTimeMs,
      sectorTimesMs: [...car.sectorTimesMs] as [number | null, number | null, number | null],
      tyreCompound: car.tyre.compound,
      tyreAgeLaps: Math.round(car.tyre.ageLaps * 10) / 10,
      tyreWearPct: Math.round(car.tyre.wear * 100),
      usedDryCompounds: [...car.usedDryCompounds],
      paceMode: car.paceMode,
      pitStops: car.pitStops,
      totalPitLossMs: car.totalPitLossMs,
      activePitCommandId: car.isPlayer ? car.activePitCommandId : null,
      pendingPitCompound: car.isPlayer ? car.pendingPitCompound : null,
      canCancelPit,
      tyreInventory: car.isPlayer ? car.tyreInventory.map((s) => ({ ...s })) : [],
      mapPosition: projectCarToMap(state, car),
      lapProgressNorm: car.lapDistanceM / state.circuit.lengthM,
      trafficState: car.trafficState,
      blueFlagActive: car.blueFlagActive,
      overtakesCompleted: car.overtakesCompleted,
      trafficTimeLostMs: car.trafficTimeLostMs,
    };
  });

  const pitBoxStatus = state.pitResources.boxes[state.playerTeamId] ?? {
    occupiedByDriverId: null,
    queueDriverIds: [],
  };

  const playerCommands = Object.values(state.commandRecords)
    .filter((rec) => state.playerDriverIds.includes(rec.driverId))
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    .slice(0, 20)
    .map((rec) => ({ ...rec }));

  return {
    schemaVersion: state.schemaVersion,
    revision: state.revision,
    simulationTimeMs: state.simulationTimeMs,
    scenarioId: state.scenarioId,
    scenarioVersion: state.scenarioVersion,
    scenarioTitle: state.scenarioTitle,
    synthetic: state.synthetic,
    phase: state.phase,
    globalFlag: state.globalFlag,
    localFlags: state.localFlags.map((f) => ({ ...f })),
    raceClock: { ...state.raceClock },
    leaderLap: Math.min(state.scheduledLaps, state.leaderCompletedLaps + 1),
    scheduledLaps: state.scheduledLaps,
    mandatoryDryCompounds: state.ruleset.mandatoryDryCompounds,
    weather: {
      rainIntensity: Math.round(state.weather.rainIntensity * 100) / 100,
      airTempC: state.weather.airTempC,
      trackTempC: state.weather.trackTempC,
      trendLabel: buildWeatherTrendLabel(state),
    },
    track: {
      lengthM: state.circuit.lengthM,
      sectorWetness: [...state.track.sectorWetness] as [number, number, number],
      avgWetness: Math.round(avgWetness * 100) / 100,
      gripLevel: Math.round(state.track.gripLevel * 100) / 100,
      pitCommitPointM: state.circuit.pitLane.commitPointM,
      pitEntryM: state.circuit.pitLane.entryM,
      pitExitM: state.circuit.pitLane.exitM,
      trackPoints: state.circuit.trackPoints.map((p) => ({ ...p })),
      pitPoints: state.circuit.pitPoints.map((p) => ({ ...p })),
    },
    compounds: structuredClone(state.season.compounds),
    cars,
    playerCommands,
    recentEvents: recentEvents.slice(-25).map((e) => ({ ...e, payload: { ...e.payload } })),
    pitBoxStatus: {
      occupiedByDriverId: pitBoxStatus.occupiedByDriverId,
      queueDriverIds: [...pitBoxStatus.queueDriverIds],
    },
    objectives: state.objectives.map((o) => ({ ...o })),
    summary: buildSummary(state, standings),
  };
}

export function buildRivalObservation(state: RaceState, driverId: string): RivalObservation {
  const standings = computeStandings(state);
  const ownStanding = standings.find((s) => s.car.driverId === driverId);
  if (!ownStanding) {
    throw new Error(`Driver "${driverId}" not found in race state`);
  }

  const avgWetness =
    (state.track.sectorWetness[0] + state.track.sectorWetness[1] + state.track.sectorWetness[2]) / 3;
  const ownCar = ownStanding.car;

  return {
    revision: state.revision,
    simulationTimeMs: state.simulationTimeMs,
    driverId,
    phase: state.phase,
    globalFlag: state.globalFlag,
    localFlags: state.localFlags.map((f) => ({ ...f })),
    leaderLap: Math.min(state.scheduledLaps, state.leaderCompletedLaps + 1),
    scheduledLaps: state.scheduledLaps,
    mandatoryDryCompounds: state.ruleset.mandatoryDryCompounds,
    weather: {
      rainIntensity: Math.round(state.weather.rainIntensity * 100) / 100,
      trackTempC: state.weather.trackTempC,
      avgWetness: Math.round(avgWetness * 100) / 100,
    },
    ownCar: {
      position: ownStanding.position,
      completedLaps: ownCar.completedLaps,
      lapDistanceM: ownCar.lapDistanceM,
      path: ownCar.path,
      tyreCompound: ownCar.tyre.compound,
      tyreWearPct: Math.round(ownCar.tyre.wear * 100),
      usedDryCompounds: [...ownCar.usedDryCompounds],
      tyreInventory: ownCar.tyreInventory.map((s) => ({ ...s })),
      pitStops: ownCar.pitStops,
    },
    publicStandings: standings.map((entry) => ({
      position: entry.position,
      driverId: entry.car.driverId,
      teamId: entry.car.teamId,
      completedLaps: entry.car.completedLaps,
      tyreCompound: entry.car.tyre.compound,
      pitStops: entry.car.pitStops,
      path: entry.car.path,
      gapToLeaderMs: entry.gapToLeaderMs,
    })),
  };
}
