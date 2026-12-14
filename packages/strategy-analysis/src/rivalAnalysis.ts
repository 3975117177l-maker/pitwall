import type {
  CarStandingView,
  CircuitSchema,
  PlayerObservation,
  RivalGapTrend,
  RivalStrategyAnalysis,
  SeasonSchema,
  TyreCompound,
} from '@pitwall/contracts';
import { advanceTyreState, evaluateTyreThermalStatus } from '@pitwall/simulation';

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

function getRecentPaceMs(
  observation: PlayerObservation,
  car: CarStandingView,
): { lapMs: number | null; sampleCount: number; basis: string } {
  const allClean = observation.liveTelemetry.completedLaps
    .filter((r) => r.driverId === car.driverId && r.isValidCleanLap && r.lapTimeMs > 0)
    .sort((a, b) => a.lap - b.lap);
  const simClean = allClean.filter((r) => r.source === 'simulated');
  const pool = simClean.length >= 2 ? simClean.slice(-5) : allClean.slice(-5);

  if (pool.length >= 2) {
    return {
      lapMs: median(pool.map((r) => r.lapTimeMs)),
      sampleCount: pool.length,
      basis: `近${pool.length}圈有效中位`,
    };
  }
  if (pool.length === 1) {
    return {
      lapMs: pool[0]!.lapTimeMs,
      sampleCount: 1,
      basis: '最近1圈有效圈',
    };
  }
  if (car.lastLapMs && car.lastLapMs > 0) {
    return {
      lapMs: car.lastLapMs,
      sampleCount: 1,
      basis: '上圈实测',
    };
  }
  return { lapMs: null, sampleCount: 0, basis: '待首圈样本' };
}

function estimateRivalOptimalWindowLaps(
  car: CarStandingView,
  observation: PlayerObservation,
  season: SeasonSchema,
): number | null {
  const spec = season.compounds[car.tyreCompound];
  const startWear = car.tyreWearPct / 100;
  if (startWear >= spec.cliffWearThreshold) return 0;

  let wear = startWear;
  let temp = car.tyreTemperatureNorm;
  for (let lap = 1; lap <= 60; lap += 1) {
    const next = advanceTyreState({
      wear,
      temperatureNorm: temp,
      spec,
      driverTyreManagement: 0.85,
      paceMode: car.paceMode,
      lapFraction: 1,
      avgWetness: observation.track.avgWetness,
      trackTempC: observation.weather.trackTempC,
      racePhase: observation.phase,
    });
    wear = next.wear;
    temp = next.temperatureNorm;
    if (wear >= spec.cliffWearThreshold) return lap;
  }
  return null;
}

function carGapDistanceMs(a: CarStandingView, b: CarStandingView): number {
  const lapDiff = Math.abs(a.lapsBehindLeader - b.lapsBehindLeader);
  const gapA = a.gapToLeaderMs ?? 0;
  const gapB = b.gapToLeaderMs ?? 0;
  return lapDiff * 90_000 + Math.abs(gapA - gapB);
}

export function pickNearbyRivalIds(
  observation: PlayerObservation,
  referencePlayerId: string,
  maxCount = 3,
): string[] {
  const refCar =
    observation.cars.find((c) => c.driverId === referencePlayerId) ??
    observation.cars.find((c) => c.isPlayer) ??
    observation.cars[0];
  if (!refCar) return [];

  const candidates = observation.cars
    .filter((c) => !c.isPlayer && c.status !== 'retired')
    .sort((a, b) => {
      const distDiff = carGapDistanceMs(refCar, a) - carGapDistanceMs(refCar, b);
      if (Math.abs(distDiff) > 100) return distDiff;
      return Math.abs(a.position - refCar.position) - Math.abs(b.position - refCar.position);
    });

  return candidates.slice(0, maxCount).map((c) => c.driverId);
}

export function pickDefaultRivalDriverId(
  observation: PlayerObservation,
  referencePlayerId: string,
): string | null {
  const nearby = pickNearbyRivalIds(observation, referencePlayerId, 1);
  if (nearby[0]) return nearby[0];
  const fallback = observation.cars.find((c) => c.driverId !== referencePlayerId);
  return fallback?.driverId ?? null;
}

export function computeRivalStrategyAnalysis(
  observation: PlayerObservation,
  circuit: CircuitSchema,
  season: SeasonSchema,
  referencePlayerId: string,
  requestedRivalId?: string | null,
): RivalStrategyAnalysis | null {
  const playerCar =
    observation.cars.find((c) => c.driverId === referencePlayerId && c.isPlayer) ??
    observation.cars.find((c) => c.isPlayer);
  if (!playerCar) return null;

  const nearbyRivalIds = pickNearbyRivalIds(observation, playerCar.driverId, 3);
  const resolvedRivalId =
    requestedRivalId &&
    requestedRivalId !== playerCar.driverId &&
    observation.cars.some((c) => c.driverId === requestedRivalId)
      ? requestedRivalId
      : nearbyRivalIds[0] ?? pickDefaultRivalDriverId(observation, playerCar.driverId);

  const rivalCar = resolvedRivalId
    ? observation.cars.find((c) => c.driverId === resolvedRivalId)
    : undefined;
  if (!rivalCar) return null;

  const isRivalAhead = rivalCar.position < playerCar.position;
  const lapsDifference = rivalCar.lapsBehindLeader - playerCar.lapsBehindLeader;
  const currentGapMs =
    lapsDifference === 0
      ? Math.abs((rivalCar.gapToLeaderMs ?? 0) - (playerCar.gapToLeaderMs ?? 0))
      : null;

  let currentGapLabel = '并驾齐驱';
  if (lapsDifference !== 0) {
    currentGapLabel =
      lapsDifference > 0
        ? `我方领先 ${lapsDifference} 圈`
        : `对手领先 ${Math.abs(lapsDifference)} 圈`;
  } else if (currentGapMs !== null) {
    const sec = (currentGapMs / 1000).toFixed(1);
    currentGapLabel = isRivalAhead
      ? `落后 ${rivalCar.driverCode} ${sec}s`
      : `领先 ${rivalCar.driverCode} ${sec}s`;
  }

  const playerPace = getRecentPaceMs(observation, playerCar);
  const rivalPace = getRecentPaceMs(observation, rivalCar);
  const relativePaceMsPerLap =
    playerPace.lapMs !== null && rivalPace.lapMs !== null
      ? rivalPace.lapMs - playerPace.lapMs
      : null;
  const paceSampleLaps = Math.min(playerPace.sampleCount, rivalPace.sampleCount);
  const paceBasisLabel =
    paceSampleLaps >= 2
      ? `近${paceSampleLaps}圈有效中位`
      : relativePaceMsPerLap !== null
        ? '上圈实测对比'
        : '等待有效圈样本';

  let relativePaceLabel = '样本不足';
  if (relativePaceMsPerLap !== null) {
    const absSec = Math.abs(relativePaceMsPerLap / 1000).toFixed(2);
    if (Math.abs(relativePaceMsPerLap) < 50) {
      relativePaceLabel = '配速持平';
    } else if (relativePaceMsPerLap > 0) {
      relativePaceLabel = `我方快 ${absSec}s/圈`;
    } else {
      relativePaceLabel = `对手快 ${absSec}s/圈`;
    }
  }

  let gapTrend: RivalGapTrend = 'stable';
  let gapTrendLabel = '差距稳定';
  if (relativePaceMsPerLap !== null && Math.abs(relativePaceMsPerLap) >= 50) {
    if (isRivalAhead) {
      if (relativePaceMsPerLap > 0) {
        gapTrend = 'closing_on_rival';
        gapTrendLabel = '我方追近';
      } else {
        gapTrend = 'falling_behind';
        gapTrendLabel = '对手拉开';
      }
    } else {
      if (relativePaceMsPerLap < 0) {
        gapTrend = 'rival_closing';
        gapTrendLabel = '对手追近';
      } else {
        gapTrend = 'pulling_away';
        gapTrendLabel = '我方拉开';
      }
    }
  }

  const remainingLaps = Math.max(0, observation.scheduledLaps - observation.leaderLap);
  let estimatedCatchLaps: number | null = null;
  let estimatedCatchLapNumber: number | null = null;
  let catchWithinRace = false;
  let catchSummary = '差距稳定';

  if (lapsDifference !== 0) {
    catchSummary = '存在套圈差距';
  } else if (
    (gapTrend === 'closing_on_rival' || gapTrend === 'rival_closing') &&
    currentGapMs !== null &&
    relativePaceMsPerLap !== null
  ) {
    const rateMs = Math.abs(relativePaceMsPerLap);
    if (currentGapMs < 250) {
      estimatedCatchLaps = 1;
      estimatedCatchLapNumber = Math.min(observation.scheduledLaps, observation.leaderLap + 1);
      catchWithinRace = remainingLaps >= 1;
      catchSummary = gapTrend === 'closing_on_rival' ? '已入攻击距离 (<1圈)' : '对手已贴近 (<1圈)';
    } else if (rateMs >= 50) {
      estimatedCatchLaps = Math.ceil(currentGapMs / rateMs);
      catchWithinRace = estimatedCatchLaps <= remainingLaps;
      if (catchWithinRace) {
        estimatedCatchLapNumber = observation.leaderLap + estimatedCatchLaps;
        catchSummary =
          gapTrend === 'closing_on_rival'
            ? `约 ${estimatedCatchLaps} 圈追上 (L${estimatedCatchLapNumber})`
            : `约 ${estimatedCatchLaps} 圈被追 (L${estimatedCatchLapNumber})`;
      } else {
        catchSummary = `需约 ${estimatedCatchLaps} 圈（完赛前难追上）`;
      }
    }
  } else if (gapTrend === 'pulling_away') {
    catchSummary = '差距扩大（安全）';
  } else if (gapTrend === 'falling_behind') {
    catchSummary = '差距被拉开';
  } else if (relativePaceMsPerLap === null) {
    catchSummary = '等待圈速样本';
  }

  const rivalSpec = season.compounds[rivalCar.tyreCompound];
  const cliffWearThresholdPct = Math.round(rivalSpec.cliffWearThreshold * 100);
  const optimalWindowLaps = estimateRivalOptimalWindowLaps(rivalCar, observation, season);
  const thermalStatus = evaluateTyreThermalStatus({
    temperatureNorm: rivalCar.tyreTemperatureNorm,
    tyreAgeLaps: rivalCar.tyreAgeLaps,
    isOutLap: rivalCar.isOutLap,
    spec: rivalSpec,
    paceMode: rivalCar.paceMode,
    avgWetness: observation.track.avgWetness,
    trackTempC: observation.weather.trackTempC,
    racePhase: observation.phase,
  });

  const dryRuleSatisfied =
    observation.mandatoryDryCompounds === 0 ||
    rivalCar.usedDryCompounds.length >= observation.mandatoryDryCompounds;

  const stintSequence = observation.liveTelemetry.stints
    .filter((s) => s.driverId === rivalCar.driverId)
    .sort((a, b) => a.stintIndex - b.stintIndex)
    .map((s) => {
      const end = s.isActive ? Math.max(s.endLap, observation.leaderLap) : s.endLap;
      const len = Math.max(1, end - s.startLap + 1);
      return `${s.compound}·${len}`;
    });

  const availableDrySets: Partial<Record<TyreCompound, number>> = {};
  if (rivalCar.tyreInventory.length > 0) {
    for (const comp of ['S', 'M', 'H', 'I', 'W'] as const) {
      const cnt = rivalCar.tyreInventory.filter((s) => s.compound === comp && s.available).length;
      if (cnt > 0 || comp === 'S' || comp === 'M' || comp === 'H') {
        availableDrySets[comp] = cnt;
      }
    }
  }

  const avgTrackSpeedMps = circuit.lengthM / Math.max(1, circuit.baseLapTimeMs / 1000);
  const trackSegmentMs = (circuit.pitLane.laneLengthM / Math.max(10, avgTrackSpeedMps)) * 1000;
  const pitLossRefMs = Math.max(
    8000,
    Math.round(circuit.pitLane.baseTransitMs + circuit.pitLane.baseServiceMs - trackSegmentMs),
  );
  let strategyNote = '轮胎状态平稳，按常规窗口关注其进站时机';
  if (rivalCar.path !== 'track') {
    strategyNote = '对手正在维修区作业，密切关注其出站落位与新胎配速';
  } else if (rivalCar.isOutLap) {
    strategyNote = '对手刚完成换胎处于出站升温期，当前是推进防守或超车窗口';
  } else if (!dryRuleSatisfied) {
    strategyNote = `对手仅用过 ${rivalCar.usedDryCompounds.length}/${observation.mandatoryDryCompounds} 种干胎，后续仍需强制进站`;
  } else if (optimalWindowLaps !== null && optimalWindowLaps <= 3) {
    strategyNote =
      optimalWindowLaps === 0
        ? '对手当前胎已入高磨损衰减区，随时可能进站或圈速大幅下滑'
        : `对手轮胎最佳窗仅剩约 ${optimalWindowLaps} 圈，即将进入换胎窗口`;
  } else if (currentGapMs !== null && currentGapMs <= 3500) {
    strategyNote = isRivalAhead
      ? '差距在 3.5s 内，具备提前进站 Undercut 翻超条件'
      : '对手在 3.5s 威胁圈内，需防备其提前进站 Undercut';
  } else if (currentGapMs !== null && currentGapMs >= pitLossRefMs) {
    strategyNote = isRivalAhead
      ? '差距已超过一次停站耗时，需靠策略窗口或安全车缩距'
      : `领先超一次停站耗时（约 ${(pitLossRefMs / 1000).toFixed(0)}s），具备安全进站缓冲`;
  }

  const drsEnabled = observation.track.drsEnabled;
  const drsDisabledReason = observation.track.drsDisabledReason;
  const playerDrsEligible = playerCar.drsEligible;
  const playerDrsActive = playerCar.drsActive;
  const rivalDrsEligible = rivalCar.drsEligible;
  const rivalDrsActive = rivalCar.drsActive;

  let estimatedLapsToDrs: number | null = null;
  if (
    gapTrend === 'closing_on_rival' &&
    currentGapMs !== null &&
    currentGapMs > 1000 &&
    relativePaceMsPerLap !== null &&
    relativePaceMsPerLap >= 50
  ) {
    const lapsToDrs = Math.ceil((currentGapMs - 1000) / relativePaceMsPerLap);
    if (lapsToDrs <= remainingLaps) {
      estimatedLapsToDrs = lapsToDrs;
    }
  }

  let drsBattleLabel = '超 1.0s 无DRS';
  if (!drsEnabled) {
    drsBattleLabel = drsDisabledReason ? `DRS关闭(${drsDisabledReason})` : 'DRS关闭';
  } else if (playerDrsActive) {
    drsBattleLabel = '我方DRS开启中';
  } else if (rivalDrsActive) {
    drsBattleLabel = '对手DRS开启进攻';
  } else if (playerDrsEligible) {
    drsBattleLabel = '我方获DRS资格';
  } else if (rivalDrsEligible) {
    drsBattleLabel = '对手获DRS资格';
  } else if (currentGapMs !== null && currentGapMs <= 1000) {
    drsBattleLabel = isRivalAhead ? '距<1s(待过检测点)' : '仅差<1s(受DRS威胁)';
  } else if (estimatedLapsToDrs !== null) {
    drsBattleLabel = `约${estimatedLapsToDrs}圈进DRS窗`;
  } else if (!isRivalAhead && currentGapMs !== null && currentGapMs > 1000) {
    drsBattleLabel = `领先>${(currentGapMs / 1000).toFixed(1)}s 脱离DRS`;
  }

  return {
    observedLap: observation.leaderLap,
    remainingLaps,
    referenceDriverId: playerCar.driverId,
    referenceDriverCode: playerCar.driverCode,
    referencePosition: playerCar.position,
    rivalDriverId: rivalCar.driverId,
    rivalDriverCode: rivalCar.driverCode,
    rivalDriverName: rivalCar.driverName,
    rivalTeamColor: rivalCar.teamColor,
    rivalPosition: rivalCar.position,
    rivalIsPlayer: rivalCar.isPlayer,
    isRivalAhead,
    currentGapMs,
    lapsDifference,
    currentGapLabel,
    playerRecentLapMs: playerPace.lapMs,
    rivalRecentLapMs: rivalPace.lapMs,
    paceSampleLaps,
    paceBasisLabel,
    relativePaceMsPerLap,
    relativePaceLabel,
    gapTrend,
    gapTrendLabel,
    estimatedCatchLaps,
    estimatedCatchLapNumber,
    catchWithinRace,
    catchSummary,
    tyreCompound: rivalCar.tyreCompound,
    tyreAgeLaps: Math.round(rivalCar.tyreAgeLaps),
    tyreWearPct: rivalCar.tyreWearPct,
    remainingLifePct: Math.max(0, 100 - rivalCar.tyreWearPct),
    optimalWindowLaps,
    cliffWearThresholdPct,
    thermalStatus,
    pitStops: rivalCar.pitStops,
    usedDryCompounds: rivalCar.usedDryCompounds,
    mandatoryDryCompounds: observation.mandatoryDryCompounds,
    dryRuleSatisfied,
    stintSequence,
    availableDrySets,
    strategyNote,
    nearbyRivalIds,
    drsEnabled,
    drsDisabledReason,
    playerDrsEligible,
    playerDrsActive,
    rivalDrsEligible,
    rivalDrsActive,
    drsBattleLabel,
    estimatedLapsToDrs,
  };
}
