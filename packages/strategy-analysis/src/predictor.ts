import type {
  CircuitSchema,
  DriverCatalogSchema,
  DualCarConflictOption,
  DualCarStrategyPrediction,
  PitPredictionRequest,
  PitRejoinPrediction,
  PitWindowOption,
  PlayerObservation,
  RaceCommand,
  RulesetSchema,
  ScenarioBundle,
  SeasonSchema,
  TyreCompound,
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
  serviceMs?: number;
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
        reason: '赛车已越过进站锁定点，无法改换目标配方或推迟进站',
      };
    }
    delete branchState.commandRecords[targetCar.activePitCommandId];
    targetCar.activePitCommandId = null;
    if (branchState.ruleset.requiredCapabilities.includes('pit_crew_readiness')) targetCar.pitCallIssuedAtMs = null;
    targetCar.pendingPitCompound = null;
    targetCar.pendingPitSetId = null;
  }

  const startBranchTimeMs = branchState.simulationTimeMs;
  const startCompletedLaps = targetCar.completedLaps;
  const startPitStops = targetCar.pitStops;
  const readinessEnabled = meta.ruleset.requiredCapabilities.includes('pit_crew_readiness');
  const startedInPitExit = readinessEnabled && targetCar.path === 'pit_exit';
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
  let actualServiceMs: number | undefined;
  let actualQueueWaitMs: number | undefined;

  const targetHorizonDistM = options.targetHorizonDistM;
  const maxBudgetMs = targetHorizonDistM ? 560_000 : readinessEnabled ? 260_000 : 120_000;
  let cur = branchState;

  if (!boxQueuedAtInit && targetCar.path === 'track' && !targetCar.activePitCommandId) {
    const triggerRes = advanceBranchUntil(
      cur,
      startBranchTimeMs + 260_000,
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
      if (!pitExited && (car.pitStops > startPitStops || startedInPitExit) && car.path === 'track') {
        pitExited = true;
        pitExitTimeMs = s.simulationTimeMs;
        pitExitStandings = computeStandings(s);
        totalDistanceAtExitM = car.totalDistanceM;
        pitLossAtExitMs = Math.max(0, car.totalPitLossMs - initialPitLoss);
        if (readinessEnabled) {
          const record = [...s.pitStopRecords].reverse().find((r) => r.driverId === car.driverId);
          actualServiceMs = record?.serviceMs;
          actualQueueWaitMs = record?.queueWaitMs;
        }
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
    queueWaitMs: meta.ruleset.requiredCapabilities.includes('pit_crew_readiness')
      ? actualQueueWaitMs ?? queueSteps * FIXED_STEP_MS : queueSteps * FIXED_STEP_MS,
    serviceMs: actualServiceMs,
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
    if (branchState.ruleset.requiredCapabilities.includes('pit_crew_readiness')) targetCar.pitCallIssuedAtMs = null;
    targetCar.pendingPitCompound = null;
    targetCar.pendingPitSetId = null;
  }

  const startMs = branchState.simulationTimeMs;
  let capturedExitDist = false;
  let distAtPitExitM = targetCar.totalDistanceM;

  const res = advanceBranchUntil(
    branchState,
    startMs + 560_000,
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
    observationRevision: observation.revision,
    observedLap: observation.leaderLap,
    horizonLaps: 0,
    valid: false,
    invalidReason,
    estimatedPitLossMs: fallbackLoss,
    pitLossRangeMs: [Math.max(0, fallbackLoss - 1000), fallbackLoss + 1500],
    pitServiceMs: meta.circuit.pitLane.baseServiceMs,
    pitTransitLossMs: Math.max(0, fallbackLoss - meta.circuit.pitLane.baseServiceMs),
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
      '当前车辆已退赛或完赛，无法进行进站预测。',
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
    trackTempC: observation.weather.trackTempC,
  });
  const outLapPaceMs = evaluateCompoundLapTimeMs({
    circuit: meta.circuit,
    season: meta.season,
    compound: request.targetCompound,
    wear: targetWear,
    temperatureNorm: 0.3,
    avgWetness: observation.track.avgWetness,
    gripLevel: observation.track.gripLevel,
    trackTempC: observation.weather.trackTempC,
  });
  const steadyTargetPaceMs = evaluateCompoundLapTimeMs({
    circuit: meta.circuit,
    season: meta.season,
    compound: request.targetCompound,
    wear: targetWear,
    temperatureNorm: 0.98,
    avgWetness: observation.track.avgWetness,
    gripLevel: observation.track.gripLevel,
    trackTempC: observation.weather.trackTempC,
  });
  const outLapPaceDeltaMs = outLapPaceMs - currentPaceMs;
  const projectedLapPaceDeltaMs = steadyTargetPaceMs - currentPaceMs;
  const remainingRaceLaps = Math.max(1, observation.scheduledLaps - carView.completedLaps);

  // Red Flag free swap rule (R03): instant zero-loss tyre swap in place
  if (observation.phase === 'red_flag' && meta.ruleset.allowFreeTyreChangeUnderRedFlag) {
    if (!nextAvailableSet) {
      const label = meta.season.compounds[request.targetCompound]?.label ?? request.targetCompound;
      const altAvail = Array.from(
        new Set(carView.tyreInventory.filter((s) => s.available).map((s) => s.compound)),
      );
      const reasonMsg =
        altAvail.length > 0
          ? `目标胎种 ${label} (${request.targetCompound}) 库存已耗尽；可选 ${altAvail.join(' / ')}`
          : '所有备用轮胎库存已全部耗尽';
      return makeInvalidPrediction(
        observation,
        meta,
        request,
        carView.position,
        outLapPaceDeltaMs,
        projectedLapPaceDeltaMs,
        reasonMsg,
      );
    }

    const freeSwapGain =
      projectedLapPaceDeltaMs < 0
        ? Math.round(-projectedLapPaceDeltaMs * Math.min(3, remainingRaceLaps))
        : 0;
    const compLabel = meta.season.compounds[request.targetCompound]?.label ?? request.targetCompound;
    return {
      driverId: request.driverId,
      targetCompound: request.targetCompound,
      provenance: 'simulated',
      observationRevision: observation.revision,
      observedLap: observation.leaderLap,
      horizonLaps: Math.min(3, remainingRaceLaps),
      valid: true,
      isRedFlagFreeSwap: true,
      usedDistanceApproximation: false,
      estimatedPitLossMs: 0,
      pitLossRangeMs: [0, 0],
      pitServiceMs: 0,
      pitTransitLossMs: 0,
      estimatedRejoinPosition: carView.position,
      rejoinPositionRange: [carView.position, carView.position],
      rejoinTrafficStatus: 'clean_air',
      nearbyAheadDriverCode: null,
      nearbyBehindDriverCode: null,
      gapAheadMs: carView.intervalToAheadMs,
      gapBehindMs: null,
      doubleStackWarning: false,
      expectedQueueWaitMs: 0,
      outLapPaceDeltaMs,
      projectedLapPaceDeltaMs,
      pitWindowComparison: [
        {
          pitInLaps: 0,
          label: '红旗免费换',
          valid: true,
          rejoinPosition: carView.position,
          netGainVsStayOutMs: freeSwapGain,
          horizonLaps: Math.min(3, remainingRaceLaps),
          isRecommended: true,
          queueWaitMs: 0,
          reason: '红旗停赛期原地免费换胎，不损失时间与名次',
        },
        {
          pitInLaps: 1,
          label: '+1圈停',
          valid: false,
          rejoinPosition: null,
          netGainVsStayOutMs: null,
          horizonLaps: 0,
          isRecommended: false,
          reason: '红旗冻结阶段请直接完成免费换胎',
        },
        {
          pitInLaps: 2,
          label: '+2圈停',
          valid: false,
          rejoinPosition: null,
          netGainVsStayOutMs: null,
          horizonLaps: 0,
          isRecommended: false,
          reason: '红旗冻结阶段请直接完成免费换胎',
        },
      ],
      undercutSummary: '红旗停赛免费换胎：重启保留原排名 P' + carView.position,
      note: `红旗停赛窗口：可原地免费换上 ${compLabel}，无工位排队风险。`,
    };
  }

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
        '已过进站锁定点，无法改换目标胎种',
      );
    }
    if (!nextAvailableSet) {
      const label = meta.season.compounds[request.targetCompound]?.label ?? request.targetCompound;
      const altAvail = Array.from(
        new Set(carView.tyreInventory.filter((s) => s.available).map((s) => s.compound)),
      );
      const reasonMsg =
        altAvail.length > 0
          ? `目标胎种 ${label} (${request.targetCompound}) 库存已耗尽；可选 ${altAvail.join(' / ')}`
          : '所有备用轮胎库存已全部耗尽';
      return makeInvalidPrediction(
        observation,
        meta,
        request,
        carView.position,
        outLapPaceDeltaMs,
        projectedLapPaceDeltaMs,
        reasonMsg,
      );
    }
  }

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
    meta.ruleset.requiredCapabilities.includes('pit_crew_readiness')
      ? nominal.pitLossMs
      : stayOut.distAtPitExitM > nominal.totalDistanceAtExitM ? relativeLossMs : nominal.pitLossMs;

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
  if (optimistic.pitCompleted) validLosses.push(meta.ruleset.requiredCapabilities.includes('pit_crew_readiness') ? optimistic.pitLossMs : Math.max(0, netPitLossMs - 700));
  if (conservative.pitCompleted) validLosses.push(meta.ruleset.requiredCapabilities.includes('pit_crew_readiness') ? conservative.pitLossMs : netPitLossMs + 1800);
  const minLoss = Math.min(...validLosses);
  const maxLoss = Math.max(...validLosses);

  // Compare pit timing options: 0 (this lap), +1 lap, +2 laps vs stayOut baseline
  const pitOptionsMeta: Array<{ pitInLaps: 0 | 1 | 2; label: string; branch?: PitBranchOutcome }> = [
    { pitInLaps: 0, label: carView.pitCallReadiness === 'next_lap' ? '下圈停' : '本圈停', branch: nominal },
    { pitInLaps: 1, label: '+1圈停' },
    { pitInLaps: 2, label: '+2圈停' },
  ];

  let anyDistApprox = false;
  const windowOptions: PitWindowOption[] = pitOptionsMeta.map((opt) => {
    if (opt.pitInLaps === 1 && carView.pitCallReadiness === 'next_lap') {
      return {
        pitInLaps: 1, label: opt.label, valid: false, rejoinPosition: null,
        netGainVsStayOutMs: null, horizonLaps: 0, isRecommended: false,
        reason: '立即 BOX 已预约下圈进站',
      };
    }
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
    let usedApprox = false;
    if (stayOut.horizonCompleted && branch.horizonCompleted) {
      gainMs = stayOut.horizonElapsedMs - branch.horizonElapsedMs;
    } else if (branch.horizonDistanceM > 0 && stayOut.horizonDistanceM > 0) {
      usedApprox = true;
      anyDistApprox = true;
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
      queueWaitMs: branch.queueWaitMs,
      usedDistanceApproximation: usedApprox,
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
    noteParts.push(`出站紧贴 ${nominal.aheadCode ?? '前车'} 车尾，易陷入堵车`);
  } else if (trafficStatus === 'dirty_air') {
    noteParts.push(`出站接近 ${nominal.aheadCode ?? '前车'} 脏空气区`);
  } else {
    noteParts.push('出站预期进入干净空气');
  }

  const undercutSummary = nominal.behindCode && nominal.gapBehindMs !== null
    ? `出站压制 ${nominal.behindCode} (${(nominal.gapBehindMs / 1000).toFixed(1)}s 后)`
    : nominal.aheadCode && nominal.gapAheadMs !== null
      ? `距前车 ${nominal.aheadCode} +${(nominal.gapAheadMs / 1000).toFixed(1)}s`
      : '领跑洁净空气';

  const serviceMs = meta.ruleset.requiredCapabilities.includes('pit_crew_readiness')
    ? nominal.serviceMs ?? meta.circuit.pitLane.baseServiceMs
    : meta.circuit.pitLane.baseServiceMs;
  const transitLossMs = Math.max(0, netPitLossMs - serviceMs - nominal.queueWaitMs);

  return {
    driverId: request.driverId,
    targetCompound: request.targetCompound,
    provenance: 'simulated',
    observationRevision: observation.revision,
    observedLap: observation.leaderLap,
    horizonLaps: comparisonHorizonLaps,
    valid: true,
    isRedFlagFreeSwap: false,
    usedDistanceApproximation: anyDistApprox,
    estimatedPitLossMs: netPitLossMs,
    pitLossRangeMs: [minLoss, maxLoss],
    pitServiceMs: serviceMs,
    pitTransitLossMs: transitLossMs,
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
    undercutSummary,
    note: noteParts.join('；'),
  };
}

function runJointDualBranch(
  observation: PlayerObservation,
  meta: StaticScenarioMeta,
  seed: number,
  plan: {
    planId: DualCarConflictOption['planId'];
    label: string;
    carAId: string;
    carBId: string;
    compA: TyreCompound;
    compB: TyreCompound;
    delayA: 0 | 1;
    delayB: 0 | 1;
  },
): DualCarConflictOption & { combinedElapsedMs: number; combinedDistM: number } {
  const state = buildIsolatedBranchStateFromObservation(observation, meta, seed, {
    includePlayerPendingCommands: false,
  });
  const carA = state.cars.find((c) => c.driverId === plan.carAId);
  const carB = state.cars.find((c) => c.driverId === plan.carBId);
  const codeA = state.drivers[plan.carAId]?.code ?? plan.carAId;
  const codeB = state.drivers[plan.carBId]?.code ?? plan.carBId;

  if (!carA || !carB || carA.status !== 'running' || carB.status !== 'running') {
    return {
      planId: plan.planId,
      label: plan.label,
      valid: false,
      firstPitterCode: null,
      queuedDriverCode: null,
      queueWaitMs: 0,
      carARejoinPos: carA ? observation.cars.find((c) => c.driverId === plan.carAId)?.position ?? null : null,
      carBRejoinPos: carB ? observation.cars.find((c) => c.driverId === plan.carBId)?.position ?? null : null,
      combinedTimeDeltaVsSameLapMs: null,
      note: '双车未全部处于运行状态',
      combinedElapsedMs: 0,
      combinedDistM: 0,
    };
  }

  const startMs = state.simulationTimeMs;
  const startStopsA = carA.pitStops;
  const startStopsB = carB.pitStops;
  const targetLapA = carA.completedLaps + plan.delayA;
  const targetLapB = carB.completedLaps + plan.delayB;
  const remainingLaps = Math.max(1, observation.scheduledLaps - Math.min(carA.completedLaps, carB.completedLaps));
  const horizonTargetA = Math.min(
    observation.scheduledLaps * meta.circuit.lengthM - 10,
    carA.totalDistanceM + Math.min(2, remainingLaps) * meta.circuit.lengthM,
  );
  const horizonTargetB = Math.min(
    observation.scheduledLaps * meta.circuit.lengthM - 10,
    carB.totalDistanceM + Math.min(2, remainingLaps) * meta.circuit.lengthM,
  );

  let exitedA = false;
  let exitedB = false;
  let posA: number | null = null;
  let posB: number | null = null;
  let firstPitterCode: string | null = null;
  let queuedDriverCode: string | null = null;
  let queueStepsA = 0;
  let queueStepsB = 0;
  let countedQueueStepRev = -1;

  const inspectStep = (s: typeof state, stepEvents: import('@pitwall/contracts').RaceEvent[]) => {
    for (const evt of stepEvents) {
      if (evt.type === 'PIT_SERVICE_START' && !firstPitterCode && evt.driverId) {
        firstPitterCode = s.drivers[evt.driverId]?.code ?? evt.driverId;
      }
      if (evt.type === 'PIT_QUEUED' && evt.driverId) {
        queuedDriverCode = s.drivers[evt.driverId]?.code ?? evt.driverId;
      }
    }
    const afterA = s.cars.find((c) => c.driverId === plan.carAId);
    const afterB = s.cars.find((c) => c.driverId === plan.carBId);
    if (!afterA || !afterB) return;

    if (s.revision !== countedQueueStepRev) {
      countedQueueStepRev = s.revision;
      if (!exitedA && afterA.path === 'pit_lane') queueStepsA += 1;
      if (!exitedB && afterB.path === 'pit_lane') queueStepsB += 1;
    }

    if (!exitedA && afterA.pitStops > startStopsA && afterA.path === 'track') {
      exitedA = true;
      posA = computeStandings(s).find((x) => x.car.driverId === plan.carAId)?.position ?? null;
    }
    if (!exitedB && afterB.pitStops > startStopsB && afterB.path === 'track') {
      exitedB = true;
      posB = computeStandings(s).find((x) => x.car.driverId === plan.carBId)?.position ?? null;
    }
  };

  let cur = state;
  const maxMs = startMs + 520_000;
  const stage1Cmds: RaceCommand[] = [];
  if (plan.delayA === 0 && carA.path === 'track') {
    stage1Cmds.push({
      id: `joint-a-${plan.planId}`,
      driverId: plan.carAId,
      issuedAtMs: startMs + FIXED_STEP_MS,
      type: 'BOX',
      compound: plan.compA,
      source: 'player',
    });
  }
  if (plan.delayB === 0 && carB.path === 'track') {
    stage1Cmds.push({
      id: `joint-b-${plan.planId}`,
      driverId: plan.carBId,
      issuedAtMs: startMs + FIXED_STEP_MS,
      type: 'BOX',
      compound: plan.compB,
      source: 'player',
    });
  }

  let stage2Cmds: RaceCommand[] = [];
  if (plan.delayA > 0 || plan.delayB > 0) {
    const delayedId = plan.delayA > 0 ? plan.carAId : plan.carBId;
    const delayedComp = plan.delayA > 0 ? plan.compA : plan.compB;
    const delayedTargetLap = plan.delayA > 0 ? targetLapA : targetLapB;

    const triggerRes = advanceBranchUntil(
      cur,
      startMs + 260_000,
      { commands: stage1Cmds },
      (s, stepEvents) => {
        inspectStep(s, stepEvents);
        const cD = s.cars.find((c) => c.driverId === delayedId);
        if (!cD || cD.status !== 'running') return true;
        return (
          cD.completedLaps >= delayedTargetLap &&
          cD.lapDistanceM < meta.circuit.pitLane.commitPointM
        );
      },
    );
    cur = triggerRes.state;
    const delayedCar = cur.cars.find((c) => c.driverId === delayedId);
    if (
      delayedCar &&
      delayedCar.status === 'running' &&
      delayedCar.path === 'track' &&
      cur.phase !== 'finished'
    ) {
      stage2Cmds = [
        {
          id: `joint-delayed-${plan.planId}`,
          driverId: delayedId,
          issuedAtMs: cur.simulationTimeMs + FIXED_STEP_MS,
          type: 'BOX',
          compound: delayedComp,
          source: 'player',
        },
      ];
    }
  } else {
    stage2Cmds = stage1Cmds;
  }

  const finalRes = advanceBranchUntil(cur, maxMs, { commands: stage2Cmds }, (s, stepEvents) => {
    inspectStep(s, stepEvents);
    const cA = s.cars.find((c) => c.driverId === plan.carAId);
    const cB = s.cars.find((c) => c.driverId === plan.carBId);
    if (!cA || !cB || s.phase === 'finished') return true;
    return (
      exitedA &&
      exitedB &&
      cA.totalDistanceM >= horizonTargetA &&
      cB.totalDistanceM >= horizonTargetB
    );
  });
  cur = finalRes.state;

  const finalA = cur.cars.find((c) => c.driverId === plan.carAId)!;
  const finalB = cur.cars.find((c) => c.driverId === plan.carBId)!;
  const valid = exitedA && exitedB;
  const queueWaitMs = (queueStepsA + queueStepsB) * FIXED_STEP_MS;
  const note = !valid
    ? '剩余圈数内双车未能完成联合进站'
    : queueWaitMs > 0 && queuedDriverCode
      ? `${firstPitterCode ?? codeA} 先入 · ${queuedDriverCode} 工位排队约 +${(queueWaitMs / 1000).toFixed(1)}s`
      : `无排队冲突 · 出站 ${codeA} P${posA ?? '-'} / ${codeB} P${posB ?? '-'}`;

  return {
    planId: plan.planId,
    label: plan.label,
    valid,
    firstPitterCode,
    queuedDriverCode,
    queueWaitMs,
    carARejoinPos: posA,
    carBRejoinPos: posB,
    combinedTimeDeltaVsSameLapMs: null,
    note,
    combinedElapsedMs: cur.simulationTimeMs - startMs,
    combinedDistM: finalA.totalDistanceM + finalB.totalDistanceM,
  };
}

export function predictDualCarStrategy(
  observation: PlayerObservation,
  meta: StaticScenarioMeta,
  args: {
    carA: { driverId: string; targetCompound: TyreCompound };
    carB: { driverId: string; targetCompound: TyreCompound };
    sampleSeed?: number;
  },
): DualCarStrategyPrediction {
  const baseSeed = args.sampleSeed ?? ((observation.revision + 1) * 7919 + 1337);
  const predA = predictPitRejoin(observation, meta, {
    driverId: args.carA.driverId,
    targetCompound: args.carA.targetCompound,
    sampleSeed: baseSeed,
    includeTeammatePending: true,
  });
  const predB = predictPitRejoin(observation, meta, {
    driverId: args.carB.driverId,
    targetCompound: args.carB.targetCompound,
    sampleSeed: baseSeed,
    includeTeammatePending: true,
  });

  const viewA = observation.cars.find((c) => c.driverId === args.carA.driverId);
  const viewB = observation.cars.find((c) => c.driverId === args.carB.driverId);
  const codeA = viewA?.driverCode ?? args.carA.driverId;
  const codeB = viewB?.driverCode ?? args.carB.driverId;

  if (observation.phase === 'red_flag' && meta.ruleset.allowFreeTyreChangeUnderRedFlag) {
    return {
      observationRevision: observation.revision,
      observedLap: observation.leaderLap,
      scenarioId: observation.scenarioId,
      seed: baseSeed,
      carA: predA,
      carB: predB,
      conflictStatus: 'none',
      conflictSummary: '红旗停赛期双车均可原地免费换胎，无工位排队冲突，各自选取最优配方即可。',
      recommendedSequence: 'independent',
      jointOptions: [
        {
          planId: 'same_lap',
          label: '双车红旗免费换',
          valid: predA.valid && predB.valid,
          firstPitterCode: null,
          queuedDriverCode: null,
          queueWaitMs: 0,
          carARejoinPos: predA.estimatedRejoinPosition,
          carBRejoinPos: predB.estimatedRejoinPosition,
          combinedTimeDeltaVsSameLapMs: 0,
          note: `重启顺位保持 ${codeA} P${predA.estimatedRejoinPosition} / ${codeB} P${predB.estimatedRejoinPosition}`,
        },
      ],
    };
  }

  const canBoxA =
    Boolean(
      viewA?.tyreInventory.some((s) => s.compound === args.carA.targetCompound && s.available),
    ) || Boolean(viewA?.pendingPitCompound === args.carA.targetCompound);
  const canBoxB =
    Boolean(
      viewB?.tyreInventory.some((s) => s.compound === args.carB.targetCompound && s.available),
    ) || Boolean(viewB?.pendingPitCompound === args.carB.targetCompound);

  if (!predA.valid || !predB.valid || !canBoxA || !canBoxB) {
    const missingParts: string[] = [];
    if (!canBoxA || !predA.valid) {
      missingParts.push(
        `${codeA} (${args.carA.targetCompound}): ${predA.invalidReason ?? '目标配方不可用'}`,
      );
    }
    if (!canBoxB || !predB.valid) {
      missingParts.push(
        `${codeB} (${args.carB.targetCompound}): ${predB.invalidReason ?? '目标配方不可用'}`,
      );
    }
    const basePosA = viewA?.position ?? null;
    const basePosB = viewB?.position ?? null;
    return {
      observationRevision: observation.revision,
      observedLap: observation.leaderLap,
      scenarioId: observation.scenarioId,
      seed: baseSeed,
      carA: predA,
      carB: predB,
      conflictStatus: 'none',
      conflictSummary: `当前无法联合双停（${missingParts.join('；')}），请先调整为可用轮胎配方。`,
      recommendedSequence: 'independent',
      jointOptions: [
        {
          planId: 'same_lap',
          label: '同圈双停',
          valid: false,
          firstPitterCode: null,
          queuedDriverCode: null,
          queueWaitMs: 0,
          carARejoinPos: predA.valid ? predA.estimatedRejoinPosition : basePosA,
          carBRejoinPos: predB.valid ? predB.estimatedRejoinPosition : basePosB,
          combinedTimeDeltaVsSameLapMs: null,
          note: '目标配方库存不足或当前禁止双停',
        },
        {
          planId: 'a_first_b_next',
          label: `${codeA}先停·${codeB}+1圈`,
          valid: false,
          firstPitterCode: null,
          queuedDriverCode: null,
          queueWaitMs: 0,
          carARejoinPos: predA.valid ? predA.estimatedRejoinPosition : basePosA,
          carBRejoinPos: predB.valid ? predB.estimatedRejoinPosition : basePosB,
          combinedTimeDeltaVsSameLapMs: null,
          note: '目标配方库存不足或当前禁止双停',
        },
        {
          planId: 'b_first_a_next',
          label: `${codeB}先停·${codeA}+1圈`,
          valid: false,
          firstPitterCode: null,
          queuedDriverCode: null,
          queueWaitMs: 0,
          carARejoinPos: predA.valid ? predA.estimatedRejoinPosition : basePosA,
          carBRejoinPos: predB.valid ? predB.estimatedRejoinPosition : basePosB,
          combinedTimeDeltaVsSameLapMs: null,
          note: '目标配方库存不足或当前禁止双停',
        },
      ],
    };
  }

  const sameLap = runJointDualBranch(observation, meta, baseSeed, {
    planId: 'same_lap',
    label: '同圈双停',
    carAId: args.carA.driverId,
    carBId: args.carB.driverId,
    compA: args.carA.targetCompound,
    compB: args.carB.targetCompound,
    delayA: 0,
    delayB: 0,
  });
  const aFirst = runJointDualBranch(observation, meta, baseSeed, {
    planId: 'a_first_b_next',
    label: `${codeA}先停·${codeB}+1圈`,
    carAId: args.carA.driverId,
    carBId: args.carB.driverId,
    compA: args.carA.targetCompound,
    compB: args.carB.targetCompound,
    delayA: 0,
    delayB: 1,
  });
  const bFirst = runJointDualBranch(observation, meta, baseSeed, {
    planId: 'b_first_a_next',
    label: `${codeB}先停·${codeA}+1圈`,
    carAId: args.carA.driverId,
    carBId: args.carB.driverId,
    compA: args.carA.targetCompound,
    compB: args.carB.targetCompound,
    delayA: 1,
    delayB: 0,
  });

  const avgSpeedMps = meta.circuit.lengthM / (meta.circuit.baseLapTimeMs / 1000);
  const rawOptions = [sameLap, aFirst, bFirst];
  const jointOptions: DualCarConflictOption[] = rawOptions.map((opt) => {
    let deltaMs: number | null = null;
    if (opt.valid && sameLap.valid) {
      if (opt.planId === 'same_lap') {
        deltaMs = 0;
      } else {
        deltaMs = Math.round(((opt.combinedDistM - sameLap.combinedDistM) / avgSpeedMps) * 1000);
      }
    }
    return {
      planId: opt.planId,
      label: opt.label,
      valid: opt.valid,
      firstPitterCode: opt.firstPitterCode,
      queuedDriverCode: opt.queuedDriverCode,
      queueWaitMs: opt.queueWaitMs,
      carARejoinPos: opt.carARejoinPos,
      carBRejoinPos: opt.carBRejoinPos,
      combinedTimeDeltaVsSameLapMs: deltaMs,
      note: opt.note,
    };
  });

  const bothActivePitSameWindow =
    Boolean(viewA?.activePitCommandId && viewB?.activePitCommandId) &&
    Math.abs((viewA?.completedLaps ?? 0) - (viewB?.completedLaps ?? 0)) === 0;

  let conflictStatus: DualCarStrategyPrediction['conflictStatus'] = 'none';
  if (observation.pitBoxStatus.queueDriverIds.length > 0) {
    conflictStatus = 'active_queue';
  } else if (bothActivePitSameWindow && sameLap.queueWaitMs > 0) {
    conflictStatus = 'order_conflict';
  } else if (sameLap.queueWaitMs > 0) {
    conflictStatus = 'draft_conflict';
  }

  let recommendedSequence: DualCarStrategyPrediction['recommendedSequence'] = 'same_lap';
  if (conflictStatus !== 'none') {
    const validStaggers = jointOptions.filter(
      (o) => o.planId !== 'same_lap' && o.valid,
    );
    validStaggers.sort(
      (x, y) =>
        (y.combinedTimeDeltaVsSameLapMs ?? -Infinity) -
        (x.combinedTimeDeltaVsSameLapMs ?? -Infinity),
    );
    if (validStaggers[0]) {
      recommendedSequence = validStaggers[0].planId;
    }
  }

  let conflictSummary = `当前间距足够，同圈双停无工位排队（出站 ${codeA} P${sameLap.carARejoinPos ?? '-'} / ${codeB} P${sameLap.carBRejoinPos ?? '-'}）。`;
  if (conflictStatus === 'active_queue') {
    conflictSummary = `维修区工位当前正在排队，后车需等待前车完成换胎后方可进位。`;
  } else if (sameLap.queueWaitMs > 0) {
    const recOpt = jointOptions.find((o) => o.planId === recommendedSequence);
    const recDelta =
      recOpt?.combinedTimeDeltaVsSameLapMs !== null && recOpt?.combinedTimeDeltaVsSameLapMs !== undefined
        ? `（较同圈双停${recOpt.combinedTimeDeltaVsSameLapMs >= 0 ? `节省 ${(recOpt.combinedTimeDeltaVsSameLapMs / 1000).toFixed(1)}s` : `净差 ${(recOpt.combinedTimeDeltaVsSameLapMs / 1000).toFixed(1)}s`}）`
        : '';
    conflictSummary = `${conflictStatus === 'order_conflict' ? '已下达同圈双停冲突' : '同圈双停方案冲突'}：${sameLap.firstPitterCode ?? codeA} 先入，${sameLap.queuedDriverCode ?? codeB} 预计工位排队 +${(sameLap.queueWaitMs / 1000).toFixed(1)}s；建议错峰「${recOpt?.label ?? '先后进站'}」${recDelta}。`;
  }

  return {
    observationRevision: observation.revision,
    observedLap: observation.leaderLap,
    scenarioId: observation.scenarioId,
    seed: baseSeed,
    carA: predA,
    carB: predB,
    conflictStatus,
    conflictSummary,
    recommendedSequence,
    jointOptions,
  };
}
