import type {
  CircuitSchema,
  DriverCatalogSchema,
  PitPredictionRequest,
  PitRejoinPrediction,
  PlayerObservation,
  RaceCommand,
  RulesetSchema,
  ScenarioBundle,
  SeasonSchema,
} from '@pitwall/contracts';
import {
  advanceBranchUntil,
  buildIsolatedBranchStateFromObservation,
  computeStandings,
  evaluateCompoundLapTimeMs,
  FIXED_STEP_MS,
} from '@pitwall/simulation';

export type StaticScenarioMeta = Pick<
  ScenarioBundle,
  'circuit' | 'season' | 'drivers' | 'ruleset'
>;

interface PitBranchOutcome {
  pitCompleted: boolean;
  pitExitTimeMs: number;
  rejoinPosition: number;
  pitLossMs: number;
  totalDistanceAtExitM: number;
  gapAheadMs: number | null;
  gapBehindMs: number | null;
  aheadCode: string | null;
  behindCode: string | null;
  doubleStackWarning: boolean;
  queueWaitMs: number;
  reason?: string;
}

function runBranchUntilPitExit(
  observation: PlayerObservation,
  meta: StaticScenarioMeta,
  request: PitPredictionRequest,
  seed: number,
  extraServiceDelayMs = 0,
): PitBranchOutcome {
  const modifiedMeta: StaticScenarioMeta =
    extraServiceDelayMs !== 0
      ? {
          ...meta,
          circuit: {
            ...meta.circuit,
            pitLane: {
              ...meta.circuit.pitLane,
              baseServiceMs: Math.max(
                1200,
                meta.circuit.pitLane.baseServiceMs + extraServiceDelayMs,
              ),
            },
          },
        }
      : meta;

  const branchState = buildIsolatedBranchStateFromObservation(
    observation,
    modifiedMeta,
    seed,
    { includePlayerPendingCommands: request.includeTeammatePending ?? true },
  );

  const targetCar = branchState.cars.find((c) => c.driverId === request.driverId);
  if (!targetCar || targetCar.status !== 'running') {
    return {
      pitCompleted: false,
      pitExitTimeMs: branchState.simulationTimeMs,
      rejoinPosition: observation.cars.length,
      pitLossMs: 0,
      totalDistanceAtExitM: 0,
      gapAheadMs: null,
      gapBehindMs: null,
      aheadCode: null,
      behindCode: null,
      doubleStackWarning: false,
      queueWaitMs: 0,
      reason: '车辆未处于赛道运行状态',
    };
  }

  // If the car has a cancellable pending pit stop for a DIFFERENT compound, preview the new target instead
  if (
    targetCar.path === 'track' &&
    targetCar.activePitCommandId &&
    targetCar.pendingPitCompound !== request.targetCompound
  ) {
    const existingRec = branchState.commandRecords[targetCar.activePitCommandId];
    if (existingRec?.status === 'committed') {
      return {
        pitCompleted: false,
        pitExitTimeMs: branchState.simulationTimeMs,
        rejoinPosition: observation.cars.length,
        pitLossMs: 0,
        totalDistanceAtExitM: targetCar.totalDistanceM,
        gapAheadMs: null,
        gapBehindMs: null,
        aheadCode: null,
        behindCode: null,
        doubleStackWarning: false,
        queueWaitMs: 0,
        reason: '赛车已越过维修区承诺点，无法改换目标配方',
      };
    }
    delete branchState.commandRecords[targetCar.activePitCommandId];
    targetCar.activePitCommandId = null;
    targetCar.pendingPitCompound = null;
    targetCar.pendingPitSetId = null;
  }

  const initialPitLoss = targetCar.totalPitLossMs;
  const startPitStops = targetCar.pitStops;
  const commands: RaceCommand[] = [];
  let previewCmdId: string | null = null;

  if (targetCar.path === 'track' && !targetCar.activePitCommandId) {
    previewCmdId = `pred-box-${request.driverId}-${observation.revision}`;
    commands.push({
      id: previewCmdId,
      driverId: request.driverId,
      issuedAtMs: branchState.simulationTimeMs + FIXED_STEP_MS,
      type: 'BOX',
      compound: request.targetCompound,
      source: 'player',
    });
  }

  const maxBudgetMs = 110_000;
  const endTargetMs = branchState.simulationTimeMs + maxBudgetMs;
  let queuedDetected = false;
  let queueSteps = 0;

  const res = advanceBranchUntil(
    branchState,
    endTargetMs,
    { commands },
    (cur, stepEvents) => {
      if (stepEvents.some((e) => e.type === 'PIT_QUEUED' && e.driverId === request.driverId)) {
        queuedDetected = true;
      }
      const car = cur.cars.find((c) => c.driverId === request.driverId);
      if (!car) return true;
      if (car.path === 'pit_lane') {
        queueSteps += 1;
      }
      return car.pitStops > startPitStops && car.path === 'track';
    },
  );

  const cur = res.state;
  const finalCar = cur.cars.find((c) => c.driverId === request.driverId);
  const cmdRecord = previewCmdId ? cur.commandRecords[previewCmdId] : undefined;
  const cmdRejected = cmdRecord?.status === 'rejected';
  const pitCompleted = Boolean(
    finalCar &&
      !cmdRejected &&
      finalCar.pitStops > startPitStops &&
      finalCar.path === 'track',
  );

  const standings = computeStandings(cur);
  const targetIdx = standings.findIndex((s) => s.car.driverId === request.driverId);
  const targetStanding = standings[targetIdx];
  const aheadStanding = targetIdx > 0 ? standings[targetIdx - 1] : undefined;
  const behindStanding =
    targetIdx >= 0 && targetIdx < standings.length - 1 ? standings[targetIdx + 1] : undefined;
  const queueWaitMs = queueSteps * FIXED_STEP_MS;

  return {
    pitCompleted,
    pitExitTimeMs: cur.simulationTimeMs,
    rejoinPosition: targetStanding?.position ?? observation.cars.length,
    pitLossMs: Math.max(0, (targetStanding?.car.totalPitLossMs ?? initialPitLoss) - initialPitLoss),
    totalDistanceAtExitM: finalCar?.totalDistanceM ?? 0,
    gapAheadMs: targetStanding?.intervalToAheadMs ?? null,
    gapBehindMs: behindStanding?.intervalToAheadMs ?? null,
    aheadCode: aheadStanding ? cur.drivers[aheadStanding.car.driverId]?.code ?? null : null,
    behindCode: behindStanding ? cur.drivers[behindStanding.car.driverId]?.code ?? null : null,
    doubleStackWarning: queuedDetected || queueWaitMs > 0,
    queueWaitMs,
    reason: !pitCompleted
      ? (cmdRecord?.reason ?? '在当前推演窗口内未能完成进站出站')
      : undefined,
  };
}

function runStayOutBaseline(
  observation: PlayerObservation,
  meta: StaticScenarioMeta,
  driverId: string,
  seed: number,
  targetTimeMs: number,
): number {
  const branchState = buildIsolatedBranchStateFromObservation(observation, meta, seed, {
    includePlayerPendingCommands: true,
  });
  const targetCar = branchState.cars.find((c) => c.driverId === driverId);
  if (!targetCar) return 0;

  if (targetCar.activePitCommandId) {
    delete branchState.commandRecords[targetCar.activePitCommandId];
    targetCar.activePitCommandId = null;
    targetCar.pendingPitCompound = null;
    targetCar.pendingPitSetId = null;
  }

  const res = advanceBranchUntil(branchState, targetTimeMs, {}, (s) => s.phase === 'finished');
  return res.state.cars.find((c) => c.driverId === driverId)?.totalDistanceM ?? targetCar.totalDistanceM;
}

function makeInvalidPrediction(
  observation: PlayerObservation,
  meta: StaticScenarioMeta,
  request: PitPredictionRequest,
  carPosition: number,
  projectedLapPaceDeltaMs: number,
  invalidReason: string,
): PitRejoinPrediction {
  const fallbackLoss = meta.circuit.pitLane.baseTransitMs + meta.circuit.pitLane.baseServiceMs - 8000;
  return {
    driverId: request.driverId,
    targetCompound: request.targetCompound,
    provenance: 'simulated',
    valid: false,
    invalidReason,
    estimatedPitLossMs: fallbackLoss,
    pitLossRangeMs: [Math.max(0, fallbackLoss - 1000), fallbackLoss + 1500],
    estimatedRejoinPosition: carPosition,
    rejoinPositionRange: [carPosition, carPosition],
    rejoinTrafficStatus: 'clean_air',
    nearbyAheadDriverCode: null,
    nearbyBehindDriverCode: null,
    gapAheadMs: null,
    gapBehindMs: null,
    doubleStackWarning: false,
    expectedQueueWaitMs: 0,
    projectedLapPaceDeltaMs,
    note: invalidReason,
  };
}

export function predictPitRejoin(
  observation: PlayerObservation,
  meta: StaticScenarioMeta,
  request: PitPredictionRequest,
): PitRejoinPrediction {
  const carView = observation.cars.find((c) => c.driverId === request.driverId);
  const baseSeed = request.sampleSeed ?? ((observation.revision + 1) * 7919 + 1337);

  if (!carView || carView.status !== 'running') {
    return makeInvalidPrediction(
      observation,
      meta,
      request,
      carView?.position ?? observation.cars.length,
      0,
      '当前车辆已停赛或完赛，无法进行出站分支预测。',
    );
  }

  const currentPaceMs = evaluateCompoundLapTimeMs({
    circuit: meta.circuit,
    season: meta.season,
    compound: carView.tyreCompound,
    wear: carView.tyreWearPct / 100,
    temperatureNorm: carView.tyreTemperatureNorm,
    avgWetness: observation.track.avgWetness,
    gripLevel: observation.track.gripLevel,
  });
  const targetPaceMs = evaluateCompoundLapTimeMs({
    circuit: meta.circuit,
    season: meta.season,
    compound: request.targetCompound,
    wear: 0.03,
    temperatureNorm: 0.72,
    avgWetness: observation.track.avgWetness,
    gripLevel: observation.track.gripLevel,
  });
  const projectedLapPaceDeltaMs = targetPaceMs - currentPaceMs;

  if (!meta.ruleset.allowPitUnderFlags[observation.globalFlag]) {
    return makeInvalidPrediction(
      observation,
      meta,
      request,
      carView.position,
      projectedLapPaceDeltaMs,
      `当前旗帜 (${observation.globalFlag.toUpperCase()}) 禁止进站`,
    );
  }

  const alreadyPittingOntoTarget =
    (carView.activePitCommandId !== null && carView.pendingPitCompound === request.targetCompound) ||
    (carView.path !== 'track' && carView.pendingPitCompound === request.targetCompound);

  if (!alreadyPittingOntoTarget) {
    if (carView.path !== 'track') {
      return makeInvalidPrediction(
        observation,
        meta,
        request,
        carView.position,
        projectedLapPaceDeltaMs,
        '赛车已在维修区，无法切换目标胎种',
      );
    }
    if (carView.activePitCommandId && !carView.canCancelPit) {
      return makeInvalidPrediction(
        observation,
        meta,
        request,
        carView.position,
        projectedLapPaceDeltaMs,
        '已过维修区承诺点，无法改换目标胎种',
      );
    }
    const hasSet = carView.tyreInventory.some(
      (s) => s.compound === request.targetCompound && s.available,
    );
    if (!hasSet) {
      const label = meta.season.compounds[request.targetCompound]?.label ?? request.targetCompound;
      return makeInvalidPrediction(
        observation,
        meta,
        request,
        carView.position,
        projectedLapPaceDeltaMs,
        `目标胎种 ${label} (${request.targetCompound}) 库存已耗尽`,
      );
    }
  }

  const nominal = runBranchUntilPitExit(observation, meta, request, baseSeed, 0);
  if (!nominal.pitCompleted) {
    return makeInvalidPrediction(
      observation,
      meta,
      request,
      carView.position,
      projectedLapPaceDeltaMs,
      nominal.reason ?? '当前窗口内无法完成进站并重返赛道',
    );
  }

  // Stay-out baseline compares distance lost vs staying on track under identical flag/traffic conditions
  const stayOutDistM = runStayOutBaseline(
    observation,
    meta,
    request.driverId,
    baseSeed,
    nominal.pitExitTimeMs,
  );
  const greenRefSpeedMps = meta.circuit.lengthM / (Math.max(30_000, currentPaceMs) / 1000);
  const relativeLossMs = Math.max(
    0,
    Math.round(((stayOutDistM - nominal.totalDistanceAtExitM) / greenRefSpeedMps) * 1000),
  );
  const netPitLossMs = stayOutDistM > nominal.totalDistanceAtExitM ? relativeLossMs : nominal.pitLossMs;

  // Optimistic (-700ms pit variance) and conservative (+1800ms pit variance) isolated branches
  const optimistic = runBranchUntilPitExit(observation, meta, request, baseSeed + 17, -700);
  const conservative = runBranchUntilPitExit(observation, meta, request, baseSeed + 31, 1800);

  const validPositions = [
    nominal.rejoinPosition,
    ...(optimistic.pitCompleted ? [optimistic.rejoinPosition] : []),
    ...(conservative.pitCompleted ? [conservative.rejoinPosition] : []),
  ];
  const minPos = Math.min(...validPositions);
  const maxPos = Math.max(...validPositions);
  const minLoss = Math.max(0, netPitLossMs - 700);
  const maxLoss = netPitLossMs + 1800;

  let trafficStatus: PitRejoinPrediction['rejoinTrafficStatus'] = 'clean_air';
  if (nominal.gapAheadMs !== null && nominal.gapAheadMs < 900) {
    trafficStatus = 'traffic_pack';
  } else if (nominal.gapAheadMs !== null && nominal.gapAheadMs < 2200) {
    trafficStatus = 'dirty_air';
  }

  const noteParts: string[] = [];
  if (nominal.doubleStackWarning) {
    noteParts.push(`存在双车排队风险（约 +${(nominal.queueWaitMs / 1000).toFixed(1)}s）`);
  }
  if (trafficStatus === 'traffic_pack') {
    noteParts.push(`出站可能陷入 ${nominal.aheadCode ?? '前车'} 尾流堵车`);
  } else if (trafficStatus === 'dirty_air') {
    noteParts.push(`出站接近 ${nominal.aheadCode ?? '前车'} 脏空气区`);
  } else {
    noteParts.push('出站预期进入干净空气');
  }

  return {
    driverId: request.driverId,
    targetCompound: request.targetCompound,
    provenance: 'simulated',
    valid: true,
    estimatedPitLossMs: netPitLossMs,
    pitLossRangeMs: [minLoss, maxLoss],
    estimatedRejoinPosition: nominal.rejoinPosition,
    rejoinPositionRange: [minPos, maxPos],
    rejoinTrafficStatus: trafficStatus,
    nearbyAheadDriverCode: nominal.aheadCode,
    nearbyBehindDriverCode: nominal.behindCode,
    gapAheadMs: nominal.gapAheadMs,
    gapBehindMs: nominal.gapBehindMs,
    doubleStackWarning: nominal.doubleStackWarning,
    expectedQueueWaitMs: nominal.queueWaitMs,
    projectedLapPaceDeltaMs,
    note: noteParts.join('；'),
  };
}
