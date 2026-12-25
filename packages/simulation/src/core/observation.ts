import { estimateCrewReadiness } from '../pit/crewReadiness.js';
import { readSegmentTiming } from './segmentTiming.js';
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
import { evaluateGlobalDrs, getCircuitDrsZones } from '../energy/energyModel.js';
import { computeTyreCliffRisk } from '../tyres/tyreModel.js';

const polylineLengthCache = new WeakMap<
  Point2D[],
  { closedLengths?: { lengths: number[]; totalLen: number }; openLengths?: { lengths: number[]; totalLen: number } }
>();

function getPolylineLengths(points: Point2D[], closed: boolean): { lengths: number[]; totalLen: number } {
  let entry = polylineLengthCache.get(points);
  if (!entry) {
    entry = {};
    polylineLengthCache.set(points, entry);
  }
  const existing = closed ? entry.closedLengths : entry.openLengths;
  if (existing) return existing;

  const segCount = closed ? points.length : points.length - 1;
  const lengths: number[] = new Array(segCount);
  let totalLen = 0;
  for (let i = 0; i < segCount; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    lengths[i] = len;
    totalLen += len;
  }
  const computed = { lengths, totalLen };
  if (closed) entry.closedLengths = computed;
  else entry.openLengths = computed;
  return computed;
}

function interpolatePolyline(points: Point2D[], progress01: number, closed: boolean): Point2D {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return { ...points[0]! };

  const wrapped = closed ? ((progress01 % 1) + 1) % 1 : Math.max(0, Math.min(1, progress01));
  const segCount = closed ? points.length : points.length - 1;
  const { lengths, totalLen } = getPolylineLengths(points, closed);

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
  return interpolatePolyline(state.circuit.pitPoints, car.pitProgressNorm, false);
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

function buildCausalWeatherForecast(state: RaceState): PlayerObservation['weatherForecast'] {
  const avgWet =
    (state.track.sectorWetness[0] + state.track.sectorWetness[1] + state.track.sectorWetness[2]) / 3;
  const rainPct = Math.round(state.weather.rainIntensity * 100);
  if (state.weather.rainIntensity <= 0.05 && avgWet > 0.1) {
    return {
      horizonMin: 5,
      rainTrend: 'drying',
      rainRangePct: [0, Math.min(15, rainPct + 5)],
      note: '短时无强降水信号，赛道按排水速率逐步变干（预测区间，存在误差）',
      provenance: 'forecast',
    };
  }
  if (state.weather.rainIntensity > 0.25) {
    return {
      horizonMin: 5,
      rainTrend: 'wetting',
      rainRangePct: [Math.max(15, rainPct - 15), Math.min(100, rainPct + 20)],
      note: '云团仍在赛道上空，积水可能维持或小幅增加（预测区间）',
      provenance: 'forecast',
    };
  }
  return {
    horizonMin: 5,
    rainTrend: 'steady',
    rainRangePct: [Math.max(0, rainPct - 5), Math.min(20, rainPct + 10)],
    note: '未来 5 分钟天气总体平稳，重点关注轮胎衰减与温度窗口（预测区间）',
    provenance: 'forecast',
  };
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
        startPosition: item.car.startPosition,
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
    if (obj.targetTeamPoints !== undefined) {
      return {
        id: obj.id,
        label: obj.label,
        met: playerPoints >= obj.targetTeamPoints,
        detail: `车队 ${playerPoints} 分 / 目标 ${obj.targetTeamPoints} 分`,
      };
    }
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

  const maxDoneLap = Math.max(...state.cars.map((c) => c.completedLaps), state.leaderCompletedLaps);

  return {
    playerPoints,
    winnerDriverId: winnerStanding?.car.driverId ?? '',
    winnerName: winnerProfile?.name ?? winnerStanding?.car.driverId ?? '',
    finishReason: state.finishReason ?? 'scheduled_laps',
    completedLeaderLaps: maxDoneLap,
    scheduledLaps: state.scheduledLaps,
    playerResults,
    objectivesMet,
    lapHistory: state.lapHistory.map((h) => ({
      lap: h.lap,
      positions: { ...h.positions },
      compounds: { ...h.compounds },
    })),
    pitStopRecords: state.pitStopRecords.map((r) => ({ ...r })),
    referenceComparison: state.postRaceReference
      ? structuredClone(state.postRaceReference)
      : undefined,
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
    const spec = state.season.compounds[car.tyre.compound];
    const activeRecord = car.activePitCommandId ? state.commandRecords[car.activePitCommandId] : undefined;
    const canCancelPit =
      car.isPlayer &&
      car.path === 'track' &&
      car.status === 'running' &&
      Boolean(activeRecord && activeRecord.status === 'accepted');

    return {
      position: entry.position,
      startPosition: car.startPosition,
      positionDelta: car.startPosition - entry.position,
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
      retirementReason: car.retirementReason ?? null,
      gapToLeaderMs: entry.gapToLeaderMs,
      intervalToAheadMs: entry.intervalToAheadMs,
      lapsBehindLeader: entry.lapsBehindLeader,
      lapsDownDisplay: entry.lapsBehindLeader > 0 ? `+${entry.lapsBehindLeader}L` : null,
      lastLapMs: car.lastLapMs,
      bestLapMs: car.bestLapMs,
      currentLapTimeMs: car.currentLapTimeMs,
      ...readSegmentTiming(state, car),
      tyreCompound: car.tyre.compound,
      tyreAgeLaps: Math.round(car.tyre.ageLaps * 10) / 10,
      tyreWearPct: Math.round(car.tyre.wear * 100),
      tyreTemperatureNorm: Math.round(car.tyre.temperatureNorm * 100) / 100,
      tyreCliffRisk: computeTyreCliffRisk(car.tyre.wear, spec),
      isOutLap: car.isOutLap,
      usedDryCompounds: [...car.usedDryCompounds],
      paceMode: car.paceMode,
      ...(car.damagePaceLossMs !== undefined && { damagePaceLossMs: car.damagePaceLossMs }),
      ...(car.timePenaltyMs !== undefined && { timePenaltyMs: car.timePenaltyMs }),
      ersMode: car.ersMode,
      ersEnergyPct: Math.round(car.ersEnergyPct),
      ersLapDeployPct: Math.round(car.ersLapDeployPct),
      ersDeploying: car.ersDeploying,
      drsEligible: car.drsEligible,
      drsActive: car.drsActive,
      fuelMode: car.fuelMode,
      fuelRemainingKg: Math.round(car.fuelRemainingKg * 100) / 100,
      fuelBurnPerLapKg: car.fuelBurnPerLapKg,
      fuelDeltaLaps: car.fuelDeltaLaps,
      teamOrder: car.teamOrder,
      pitStops: car.pitStops,
      totalPitLossMs: car.totalPitLossMs,
      pitProgressNorm: car.pitProgressNorm,
      ...(state.ruleset.requiredCapabilities.includes('pit_crew_readiness') && {
        ...(car.isPlayer && {
          pitCallIssuedAtMs: car.pitCallIssuedAtMs ?? null,
          ...estimateCrewReadiness(state, car),
        }),
        ...(car.path !== 'track' && {
          pitProgressMs: car.pitProgressMs,
          pitTargetMs: car.pitTargetMs,
          pitBoxServiceMs: car.pitBoxServiceMs,
          pitBoxIsSlow: car.pitBoxIsSlow,
          pitFromCompound: car.pitFromCompound,
          pitEntryPosition: car.pitEntryPosition,
          pitEntrySimTimeMs: car.pitEntrySimTimeMs,
          pitWaitStartedMs: car.pitWaitStartedMs,
        }),
      }),
      ...(state.ruleset.requiredCapabilities.includes('wet_slick_aquaplaning') && {
        aquaplaningRemainingMs: car.aquaplaningRemainingMs,
        aquaplaningCheckedKey: car.aquaplaningCheckedKey,
      }),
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
  const globalDrs = evaluateGlobalDrs(state);
  const drsZones = getCircuitDrsZones(state.circuit);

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
    playerDriverIds: [state.playerDriverIds[0], state.playerDriverIds[1]],
    synthetic: state.synthetic,
    licenseStatus: state.licenseStatus,
    provenanceNote: state.provenanceNote,
    phase: state.phase,
    globalFlag: state.globalFlag,
    localFlags: state.localFlags.map((f) => ({ ...f })),
    raceClock: { ...state.raceClock },
    leaderLap: Math.min(state.scheduledLaps, state.leaderCompletedLaps + 1),
    scheduledLaps: state.scheduledLaps,
    mandatoryDryCompounds: state.ruleset.mandatoryDryCompounds,
    allowFreeTyreChangeUnderRedFlag: Boolean(state.ruleset.allowFreeTyreChangeUnderRedFlag),
    weather: {
      rainIntensity: Math.round(state.weather.rainIntensity * 100) / 100,
      airTempC: state.weather.airTempC,
      trackTempC: state.weather.trackTempC,
      trendLabel: buildWeatherTrendLabel(state),
    },
    weatherForecast: buildCausalWeatherForecast(state),
    track: {
      lengthM: state.circuit.lengthM,
      sectorWetness: [...state.track.sectorWetness] as [number, number, number],
      avgWetness: Math.round(avgWetness * 100) / 100,
      gripLevel: Math.round(state.track.gripLevel * 100) / 100,
      rubberLevel: Math.round(state.track.rubberLevel * 100) / 100,
      pitCommitPointM: state.circuit.pitLane.commitPointM,
      pitEntryM: state.circuit.pitLane.entryM,
      pitExitM: state.circuit.pitLane.exitM,
      trackPoints: state.circuit.trackPoints.map((p) => ({ ...p })),
      pitPoints: state.circuit.pitPoints.map((p) => ({ ...p })),
      corners: (state.circuit.corners ?? []).map((c) => ({ ...c })),
      drsEnabled: globalDrs.enabled,
      drsDisabledReason: globalDrs.reason,
      drsZones,
    },
    compounds: structuredClone(state.season.compounds),
    cars,
    playerCommands,
    recentEvents: recentEvents.slice(-25).map((e) => ({ ...e, payload: { ...e.payload } })),
    pitBoxStatus: {
      occupiedByDriverId: pitBoxStatus.occupiedByDriverId,
      queueDriverIds: [...pitBoxStatus.queueDriverIds],
      ...(state.ruleset.requiredCapabilities.includes('pit_crew_readiness') && {
        boxReadyAtMs: pitBoxStatus.boxReadyAtMs,
      }),
    },
    objectives: state.objectives.map((o) => ({ ...o })),
    liveTelemetry: structuredClone(state.liveTelemetry),
    summary: buildSummary(state, standings),
  };
}

export function buildRivalObservation(
  state: RaceState,
  driverId: string,
  precomputedStandings?: ReturnType<typeof computeStandings>,
): RivalObservation {
  const standings = precomputedStandings ?? computeStandings(state);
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
    allowFreeTyreChangeUnderRedFlag: Boolean(state.ruleset.allowFreeTyreChangeUnderRedFlag),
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
      tyreTemperatureNorm: Math.round(ownCar.tyre.temperatureNorm * 100) / 100,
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
