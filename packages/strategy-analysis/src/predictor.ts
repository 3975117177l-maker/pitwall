import type {
  CircuitSchema,
  DriverCatalogSchema,
  PitPredictionRequest,
  PitRejoinPrediction,
  PitWindowOption,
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
  horizonCompleted: boolean;
  horizonElapsedMs: number;
  horizonDistanceM: number;
  gapAheadMs: number | null;
  gapBehindMs: number | null;
  aheadCode: string | null;
  behindCode: string | null;
  doubleStackWarning: boolean;
  queueWaitMs: number;
  reason?: string;
}

function runBranchForPitOption(
  observation: PlayerObservation,
  meta: StaticScenarioMeta,
  request: PitPredictionRequest,
  seed: number,
  options: {
    extraServiceDelayMs?: number;
    pitInLaps?: 0 | 1 | 2;
    targetHorizonDistM?: number;
  } = {},
): PitBranchOutcome {
  const extraServiceDelayMs = options.extraServiceDelayMs ?? 0;
  const pitInLaps = options.pitInLaps ?? 0;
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
      horizonCompleted: false,
      horizonElapsedMs: 0,
      horizonDistanceM: 0,
      gapAheadMs: null,
      gapBehindMs: null,
      aheadCode: null,
      behindCode: null,
      doubleStackWarning: false,
      queueWaitMs: 0,
      reason: '车辆未处于赛道运行状态',
    };
  }

  // Clear pre-commit pending pit order for a different compound when evaluating a candidate switch
  if (
    targetCar.path === 'track' &&
    targetCar.activePitCommandId &&
    (pitInLaps > 0 || targetCar.pendingPitCompound !== request.targetCompound)
  ) {
    const existingRec = branchState.commandRecords[targetCar.activePitCommandId];
    if (existingRec?.status === 'committed') {
      return {
        pitCompleted: false,
        pitExitTimeMs: branchState.simulationTimeMs,
        rejoinPosition: observation.cars.length,
        pitLossMs: 0,
        totalDistanceAtExitM: targetCar.totalDistanceM,
        horizonCompleted: false,
        horizonElapsedMs: 0,
        horizonDistanceM: targetCar.totalDistanceM,
        gapAheadMs: null,
        gapBehindMs: null,
        aheadCode: null,
        behindCode: null,
        doubleStackWarning: false,
        queueWaitMs: 0,
        reason: '赛车已越过维修区承诺点，无法改换目标配方或推迟进站',
      };
    }
    delete branchState.commandRecords[targetCar.activePitCommandId];
    targetCar.activePitCommandId = null;
    targetCar.pendingPitCompound = null;
    targetCar.pendingPitSetId = null;
  }

  const startBranchTimeMs = branchState.simulationTimeMs;
  const startCompletedLaps = targetCar.completedLaps;
  const startPitStops = targetCar.pitStops;
  const initialPitLoss = targetCar.totalPitLossMs;
  const desiredBoxLap = startCompletedLaps + pitInLaps;

  const scheduledCommands: RaceCommand[] = [];
  let previewCmdId: string | null = null;
  let boxQueuedAtInit = false;

  if (pitInLaps === 0 && targetCar.path === 'track' && !targetCar.activePitCommandId) {
    previewCmdId = `pred-box-${request.driverId}-${observation.revision}-l0`;
    scheduledCommands.push({
      id: previewCmdId,
      driverId: request.driverId,
      issuedAtMs: branchState.simulationTimeMs + FIXED_STEP_MS,
      type: 'BOX',
      compound: request.targetCompound,
      source: 'player',
    });
    boxQueuedAtInit = true;
  }

  let queuedDetected = false;
  let queueSteps = 0;
  let pitExited = false;
  let pitExitTimeMs = branchState.simulationTimeMs;
  let pitExitStandings = computeStandings(branchState);
  let totalDistanceAtExitM = targetCar.totalDistanceM;
  let pitLossAtExitMs = 0;

  const targetHorizonDistM = options.targetHorizonDistM;
  const maxBudgetMs = targetHorizonDistM ? 420_000 : 110_000;
  let cur = branchState;

  // Phase 1: run until target BOX lap triggers (if delayed pitInLaps > 0) then until PIT_EXIT
  if (!boxQueuedAtInit && targetCar.path === 'track' && !targetCar.activePitCommandId) {
    const triggerRes = advanceBranchUntil(
      cur,
      startBranchTimeMs + 220_000,
      {},
      (s) => {
        const car = s.cars.find((c) => c.driverId === request.driverId);
        if (!car || car.status !== 'running') return true;
        return (
          car.completedLaps >= desiredBoxLap &&
          car.lapDistanceM < meta.circuit.pitLane.commitPointM
        );
      },
    );
    cur = triggerRes.state;
    const delayedCar = cur.cars.find((c) => c.driverId === request.driverId);
    if (
      delayedCar &&
      delayedCar.status === 'running' &&
      delayedCar.path === 'track' &&
      cur.phase !== 'finished'
    ) {
      previewCmdId = `pred-box-${request.driverId}-${observation.revision}-l${pitInLaps}`;
      scheduledCommands.push({
        id: previewCmdId,
        driverId: request.driverId,
        issuedAtMs: cur.simulationTimeMs + FIXED_STEP_MS,
        type: 'BOX',
        compound: request.targetCompound,
        source: 'player',
      });
    }
  }

  const res = advanceBranchUntil(
    cur,
    startBranchTimeMs + maxBudgetMs,
    { commands: scheduledCommands },
    (s, stepEvents) => {
      if (stepEvents.some((e) => e.type === 'PIT_QUEUED' && e.driverId === request.driverId)) {
        queuedDetected = true;
      }
      const car = s.cars.find((c) => c.driverId === request.driverId);
      if (!car) return true;
      if (!pitExited && car.path === 'pit_lane') {
        queueSteps += 1;
      }
      if (!pitExited && car.pitStops > startPitStops && car.path === 'track') {
        pitExited = true;
        pitExitTimeMs = s.simulationTimeMs;
        pitExitStandings = computeStandings(s);
        totalDistanceAtExitM = car.totalDistanceM;
        pitLossAtExitMs = Math.max(0, car.totalPitLossMs - initialPitLoss);
        if (!targetHorizonDistM) {
          return true;
        }
      }
      if (targetHorizonDistM) {
        if (s.phase === 'finished' || car.status === 'finished') {
          return pitExited;
        }
        if (pitExited && car.totalDistanceM >= targetHorizonDistM) {
          return true;
        }
      }
      return false;
    },
  );

  cur = res.state;
  const finalCar = cur.cars.find((c) => c.driverId === request.driverId);
  const cmdRecord = previewCmdId ? cur.commandRecords[previewCmdId] : undefined;
  const cmdRejected = cmdRecord?.status === 'rejected';
  const pitCompleted = Boolean(pitExited && !cmdRejected);

  if (!pitCompleted) {
    pitExitStandings = computeStandings(cur);
  }

  const targetIdx = pitExitStandings.findIndex((s) => s.car.driverId === request.driverId);
  const targetStanding = pitExitStandings[targetIdx];
  const aheadStanding = targetIdx > 0 ? pitExitStandings[targetIdx - 1] : undefined;
  const behindStanding =
    targetIdx >= 0 && targetIdx < pitExitStandings.length - 1
      ? pitExitStandings[targetIdx + 1]
      : undefined;

  const horizonDist = finalCar?.totalDistanceM ?? 0;
  const horizonCompleted = Boolean(
    pitCompleted &&
      targetHorizonDistM &&
      horizonDist >= targetHorizonDistM,
  );

  return {
    pitCompleted,
    pitExitTimeMs,
    rejoinPosition: targetStanding?.position ?? observation.cars.length,
    pitLossMs: pitLossAtExitMs,
    totalDistanceAtExitM,
    horizonCompleted,
    horizonElapsedMs: cur.simulationTimeMs - startBranchTimeMs,
    horizonDistanceM: horizonDist,
    gapAheadMs: targetStanding?.intervalToAheadMs ?? null,
    gapBehindMs: behindStanding?.intervalToAheadMs ?? null,
    aheadCode: aheadStanding ? cur.drivers[aheadStanding.car.driverId]?.code ?? null : null,
    behindCode: behindStanding ? cur.drivers[behindStanding.car.driverId]?.code ?? null : null,
    doubleStackWarning: queuedDetected || queueSteps > 0,
    queueWaitMs: queueSteps * FIXED_STEP_MS,
    reason: !pitCompleted
      ? (cmdRecord?.reason ?? '当前比赛窗口内无法完成所选进站')
      : undefined,
  };
}

function runStayOutBaseline(
  observation: PlayerObservation,
  meta: StaticScenarioMeta,
  driverId: string,
  seed: number,
  pitExitTimeMs: number,
  targetHorizonDistM: number,
): {
  distAtPitExitM: number;
  horizonCompleted: boolean;
  horizonElapsedMs: number;
  horizonDistanceM: number;
} {
  const branchState = buildIsolatedBranchStateFromObservation(observation, meta, seed, {
    includePlayerPendingCommands: true,
  });
  const targetCar = branchState.cars.find((c) => c.driverId === driverId);
  if (!targetCar) {
    return {
      distAtPitExitM: 0,
      horizonCompleted: false,
      horizonElapsedMs: 0,
      horizonDistanceM: 0,
    };
  }

  if (targetCar.activePitCommandId) {
    delete branchState.commandRecords[targetCar.activePitCommandId];
    targetCar.activePitCommandId = null;
    targetCar.pendingPitCompound = null;
    targetCar.pendingPitSetId = null;
  }

  const startMs = branchState.simulationTimeMs;
  let capturedExitDist = false;
  let distAtPitExitM = targetCar.totalDistanceM;

  const res = advanceBranchUntil(
    branchState,
    startMs + 420_000,
    {},
    (s) => {
      const car = s.cars.find((c) => c.driverId === driverId);
      if (!car) return true;
      if (!capturedExitDist && s.simulationTimeMs >= pitExitTimeMs) {
        capturedExitDist = true;
        distAtPitExitM = car.totalDistanceM;
      }
      if (s.phase === 'finished' || car.status === 'finished') {
        return true;
      }
      return car.totalDistanceM >= targetHorizonDistM;
    },
  );

  const finalCar = res.state.cars.find((c) => c.driverId === driverId);
  const horizonDistanceM = finalCar?.totalDistanceM ?? targetCar.totalDistanceM;
  if (!capturedExitDist) {
    distAtPitExitM = horizonDistanceM;
  }

  return {
    distAtPitExitM,
    horizonCompleted: horizonDistanceM >= targetHorizonDistM,
    horizonElapsedMs: res.state.simulationTimeMs - startMs,
    horizonDistanceM,
  };
}

function makeInvalidPrediction(
  observation: PlayerObservation,
  meta: StaticScenarioMeta,
  request: PitPredictionRequest,
  carPosition: number,
  outLapPaceDeltaMs: number,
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
    outLapPaceDeltaMs,
    projectedLapPaceDeltaMs,
    pitWindowComparison: [
      { pitInLaps: 0, label: '本圈停', valid: false, rejoinPosition: null, netGainVsStayOutMs: null, horizonLaps: 0, isRecommended: false, reason: invalidReason },
      { pitInLaps: 1, label: '+1圈停', valid: false, rejoinPosition: null, netGainVsStayOutMs: null, horizonLaps: 0, isRecommended: false, reason: invalidReason },
      { pitInLaps: 2, label: '+2圈停', valid: false, rejoinPosition: null, netGainVsStayOutMs: null, horizonLaps: 0, isRecommended: false, reason: invalidReason },
    ],
    note: invalidReason,
  };
}

export function predictPitRejoin(
  observation: PlayerObservation,
  meta: {
    circuit: CircuitSchema;
    season: SeasonSchema;
    drivers: DriverCatalogSchema;
    ruleset: RulesetSchema;
  },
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
      0,
      '当前车辆已停赛或完赛，无法进行出站分支预测。',
    );
  }

  const nextAvailableSet = carView.tyreInventory.find(
    (s) => s.compound === request.targetCompound && s.available,
  );
  const targetWear = nextAvailableSet?.wear ?? 0;

  const currentPaceMs = evaluateCompoundLapTimeMs({
    circuit: meta.circuit,
    season: meta.season,
    compound: carView.tyreCompound,
    wear: carView.tyreWearPct / 100,
    temperatureNorm: carView.tyreTemperatureNorm,
    avgWetness: observation.track.avgWetness,
    gripLevel: observation.track.gripLevel,
  });
  const outLapPaceMs = evaluateCompoundLapTimeMs({
    circuit: meta.circuit,
    season: meta.season,
    compound: request.targetCompound,
    wear: targetWear,
    temperatureNorm: 0.3,
    avgWetness: observation.track.avgWetness,
    gripLevel: observation.track.gripLevel,
  });
  const steadyTargetPaceMs = evaluateCompoundLapTimeMs({
    circuit: meta.circuit,
    season: meta.season,
    compound: request.targetCompound,
    wear: targetWear,
    temperatureNorm: 0.98,
    avgWetness: observation.track.avgWetness,
    gripLevel: observation.track.gripLevel,
  });
  const outLapPaceDeltaMs = outLapPaceMs - currentPaceMs;
  const projectedLapPaceDeltaMs = steadyTargetPaceMs - currentPaceMs;

  if (!meta.ruleset.allowPitUnderFlags[observation.globalFlag]) {
    return makeInvalidPrediction(
      observation,
      meta,
      request,
      carView.position,
      outLapPaceDeltaMs,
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
        outLapPaceDeltaMs,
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
        outLapPaceDeltaMs,
        projectedLapPaceDeltaMs,
        '已过维修区承诺点，无法改换目标胎种',
      );
    }
    if (!nextAvailableSet) {
      const label = meta.season.compounds[request.targetCompound]?.label ?? request.targetCompound;
      return makeInvalidPrediction(
        observation,
        meta,
        request,
        carView.position,
        outLapPaceDeltaMs,
        projectedLapPaceDeltaMs,
        `目标胎种 ${label} (${request.targetCompound}) 库存已耗尽`,
      );
    }
  }

  const remainingRaceLaps = Math.max(1, observation.scheduledLaps - carView.completedLaps);
  const comparisonHorizonLaps = Math.min(3, remainingRaceLaps);
  const carStartDistM =
    carView.completedLaps * meta.circuit.lengthM +
    (carView.path === 'track' ? carView.lapProgressNorm * meta.circuit.lengthM : meta.circuit.pitLane.entryM);
  const maxFinishDistM = observation.scheduledLaps * meta.circuit.lengthM - 10;
  const targetHorizonDistM = Math.min(
    maxFinishDistM,
    carStartDistM + comparisonHorizonLaps * meta.circuit.lengthM,
  );

  // Same `baseSeed` across all branches for zero seed-jitter sensitivity
  const nominal = runBranchForPitOption(observation, meta, request, baseSeed, {
    extraServiceDelayMs: 0,
    pitInLaps: 0,
    targetHorizonDistM,
  });
  if (!nominal.pitCompleted) {
    return makeInvalidPrediction(
      observation,
      meta,
      request,
      carView.position,
      outLapPaceDeltaMs,
      projectedLapPaceDeltaMs,
      nominal.reason ?? '当前窗口内无法完成进站并重返赛道',
    );
  }

  const stayOut = runStayOutBaseline(
    observation,
    meta,
    request.driverId,
    baseSeed,
    nominal.pitExitTimeMs,
    targetHorizonDistM,
  );

  const greenRefSpeedMps = meta.circuit.lengthM / (Math.max(30_000, currentPaceMs) / 1000);
  const relativeLossMs = Math.max(
    0,
    Math.round(((stayOut.distAtPitExitM - nominal.totalDistanceAtExitM) / greenRefSpeedMps) * 1000),
  );
  const netPitLossMs =
    stayOut.distAtPitExitM > nominal.totalDistanceAtExitM ? relativeLossMs : nominal.pitLossMs;

  const optimistic = runBranchForPitOption(observation, meta, request, baseSeed, {
    extraServiceDelayMs: -700,
    pitInLaps: 0,
  });
  const conservative = runBranchForPitOption(observation, meta, request, baseSeed, {
    extraServiceDelayMs: 1800,
    pitInLaps: 0,
  });

  const validPositions = [
    nominal.rejoinPosition,
    ...(optimistic.pitCompleted ? [optimistic.rejoinPosition] : []),
    ...(conservative.pitCompleted ? [conservative.rejoinPosition] : []),
  ];
  const minPos = Math.min(...validPositions);
  const maxPos = Math.max(...validPositions);

  const validLosses = [netPitLossMs];
  if (optimistic.pitCompleted) validLosses.push(Math.max(0, netPitLossMs - 700));
  if (conservative.pitCompleted) validLosses.push(netPitLossMs + 1800);
  const minLoss = Math.min(...validLosses);
  const maxLoss = Math.max(...validLosses);

  // Compare pit timing options: 0 (this lap), +1 lap, +2 laps vs stayOut baseline
  const pitOptionsMeta: Array<{ pitInLaps: 0 | 1 | 2; label: string; branch?: PitBranchOutcome }> = [
    { pitInLaps: 0, label: '本圈停', branch: nominal },
    { pitInLaps: 1, label: '+1圈停' },
    { pitInLaps: 2, label: '+2圈停' },
  ];

  const windowOptions: PitWindowOption[] = pitOptionsMeta.map((opt) => {
    if (opt.pitInLaps > 0 && (carView.path !== 'track' || remainingRaceLaps <= opt.pitInLaps + 1)) {
      return {
        pitInLaps: opt.pitInLaps,
        label: opt.label,
        valid: false,
        rejoinPosition: null,
        netGainVsStayOutMs: null,
        horizonLaps: comparisonHorizonLaps,
        isRecommended: false,
        reason: '剩余圈数不足',
      };
    }

    const branch =
      opt.branch ??
      runBranchForPitOption(observation, meta, request, baseSeed, {
        extraServiceDelayMs: 0,
        pitInLaps: opt.pitInLaps,
        targetHorizonDistM,
      });

    if (!branch.pitCompleted) {
      return {
        pitInLaps: opt.pitInLaps,
        label: opt.label,
        valid: false,
        rejoinPosition: null,
        netGainVsStayOutMs: null,
        horizonLaps: comparisonHorizonLaps,
        isRecommended: false,
        reason: branch.reason,
      };
    }

    let gainMs: number | null = null;
    if (stayOut.horizonCompleted && branch.horizonCompleted) {
      gainMs = stayOut.horizonElapsedMs - branch.horizonElapsedMs;
    } else if (branch.horizonDistanceM > 0 && stayOut.horizonDistanceM > 0) {
      gainMs = Math.round(((branch.horizonDistanceM - stayOut.horizonDistanceM) / greenRefSpeedMps) * 1000);
    }

    return {
      pitInLaps: opt.pitInLaps,
      label: opt.label,
      valid: true,
      rejoinPosition: branch.rejoinPosition,
      netGainVsStayOutMs: gainMs,
      horizonLaps: comparisonHorizonLaps,
      isRecommended: false,
    };
  });

  const bestPositiveGain = Math.max(
    -Infinity,
    ...windowOptions
      .filter((w) => w.valid && w.netGainVsStayOutMs !== null && w.netGainVsStayOutMs > 0)
      .map((w) => w.netGainVsStayOutMs!),
  );
  if (Number.isFinite(bestPositiveGain)) {
    for (const opt of windowOptions) {
      if (
        opt.valid &&
        opt.netGainVsStayOutMs !== null &&
        opt.netGainVsStayOutMs > 0 &&
        bestPositiveGain - opt.netGainVsStayOutMs <= 1000
      ) {
        opt.isRecommended = true;
      }
    }
  }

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
    outLapPaceDeltaMs,
    projectedLapPaceDeltaMs,
    pitWindowComparison: windowOptions,
    note: noteParts.join('；'),
  };
}
