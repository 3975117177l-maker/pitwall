import type { DualCarStrategyPrediction, TyreCompound } from '@pitwall/contracts';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { LaunchWorkerStatus } from '../components/RaceLaunchOverlay.js';
import type { GameController, GameControllerSnapshot } from './gameController.js';
import type { PredictionWorkerMessage, PredictionWorkerResponse } from './predictionWorker.js';
import { getStrategyPredictionView, isPredictionForSelection } from './strategyPredictionView.js';

const PREDICTION_META_TIMEOUT_MS = 2000;
export type PredictMessage = Extract<PredictionWorkerMessage, { type: 'PREDICT' }>;

export interface PredictionSelection {
  raceGeneration: number;
  scenarioId: string;
  seed: number;
  carAId: string;
  compA: TyreCompound;
  carBId: string;
  compB: TyreCompound;
}

export interface PredictionResponseHandlerContext {
  currentRaceGeneration: number;
  latestSelection: PredictionSelection;
  getInFlightJobId: () => number | null;
  setInFlightJobId: (jobId: number | null) => void;
  getLastAppliedJobId: () => number;
  setLastAppliedJobId: (jobId: number) => void;
  takePendingPredictMsg: () => PredictMessage | null;
  perfStats: NonNullable<Window['__pitwallPerf']>;
  onMetaReady: (raceGeneration: number) => void;
  onApplyPrediction: (prediction: DualCarStrategyPrediction) => void;
  onDispatchPending: (msg: PredictMessage) => void;
  onPublishPerfStats: () => void;
}

export function handlePredictionWorkerResponse(
  response: PredictionWorkerResponse,
  ctx: PredictionResponseHandlerContext,
): void {
  const { raceGeneration } = response;
  const validGeneration = raceGeneration === ctx.currentRaceGeneration;
  const curSel = ctx.latestSelection;
  if (response.type === 'META_READY') {
    if (
      validGeneration &&
      raceGeneration === curSel.raceGeneration &&
      response.scenarioId === curSel.scenarioId
    ) {
      ctx.onMetaReady(raceGeneration);
    }
    return;
  }

  if (response.type === 'PREDICTION_SKIPPED') {
    if (response.jobId !== ctx.getInFlightJobId()) return;
    ctx.setInFlightJobId(null);
    ctx.perfStats.inFlight = false;
    ctx.perfStats.droppedStaleResponses += 1;

    const nextPending = ctx.takePendingPredictMsg();
    if (nextPending?.raceGeneration === ctx.currentRaceGeneration) {
      ctx.onDispatchPending(nextPending);
    }
    ctx.onPublishPerfStats();
    return;
  }

  const { jobId, computeMs, prediction } = response;
  if (jobId !== ctx.getInFlightJobId()) return;
  ctx.setInFlightJobId(null);
  ctx.perfStats.inFlight = false;
  ctx.perfStats.lastPredictionComputeMs = computeMs;
  if (
    validGeneration &&
    raceGeneration === curSel.raceGeneration &&
    jobId >= ctx.getLastAppliedJobId() &&
    isPredictionForSelection(prediction, curSel)
  ) {
    ctx.setLastAppliedJobId(jobId);
    ctx.perfStats.completedPredictions += 1;
    ctx.onApplyPrediction(prediction);
  } else {
    ctx.perfStats.droppedStaleResponses += 1;
  }

  const nextPending = ctx.takePendingPredictMsg();
  if (nextPending?.raceGeneration === ctx.currentRaceGeneration) {
    ctx.onDispatchPending(nextPending);
  }
  ctx.onPublishPerfStats();
}

interface PredictionWorkerOptions {
  enabled: boolean;
  isPitwall: boolean;
  mobileTab: string;
  launchGeneration: number | undefined;
  workspacePainted: boolean;
  controllerRef: RefObject<GameController | null>;
  raceGenerationRef: RefObject<number>;
  snapshot: GameControllerSnapshot | null;
  scenarioId: string;
  carAId: string;
  compA: TyreCompound;
  carBId: string;
  compB: TyreCompound;
  perfStatsRef: RefObject<NonNullable<Window['__pitwallPerf']>>;
  publishPerfStats: () => void;
}

export function usePredictionWorker({
  enabled, isPitwall, mobileTab, launchGeneration, workspacePainted,
  controllerRef, raceGenerationRef, snapshot, scenarioId, carAId, compA, carBId, compB,
  perfStatsRef, publishPerfStats,
}: PredictionWorkerOptions) {
  const [compactWorkspace, setCompactWorkspace] = useState(() => window.matchMedia('(max-width: 1239px)').matches);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1239px)');
    const update = () => setCompactWorkspace(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const [dualPredictionState, setDualPredictionState] = useState<DualCarStrategyPrediction | null>(null);
  const [workerReadyGeneration, setWorkerReadyGeneration] = useState(0);
  const [workerFailed, setWorkerFailed] = useState(false);
  const workerStatus: LaunchWorkerStatus = !enabled ? 'disabled'
    : workerFailed || typeof Worker === 'undefined' ? 'fallback'
      : workerReadyGeneration === launchGeneration ? 'ready' : 'pending';
  const isLaunching = launchGeneration !== undefined && (!workspacePainted || workerStatus === 'pending');

  const workerRef = useRef<Worker | null>(null);
  const inFlightJobRef = useRef<number | null>(null);
  const pendingPredictMsgRef = useRef<PredictMessage | null>(null);
  const jobIdRef = useRef(0);
  const lastAppliedJobRef = useRef(0);
  const lastReqKeyRef = useRef('');
  const metaTimeoutRef = useRef<number | undefined>(undefined);
  const generation = raceGenerationRef.current;
  const snapshotSeed = snapshot?.seed ?? 0;
  const snapshotSpeed = snapshot?.speed ?? 1;
  const snapshotRevision = snapshot?.observation.revision ?? 0;
  const snapshotPhase = snapshot?.observation.phase ?? null;
  const selection = { raceGeneration: generation, scenarioId, seed: snapshotSeed, carAId, compA, carBId, compB };
  const latestSelectionRef = useRef(selection);
  useLayoutEffect(() => {
    latestSelectionRef.current = selection;
  });

  const resetPrediction = useCallback(() => {
    pendingPredictMsgRef.current = null;
    lastReqKeyRef.current = '';
    lastAppliedJobRef.current = 0;
    setDualPredictionState(null);
    // The old job still occupies the worker until its response arrives.
  }, []);

  const stopWorker = useCallback(() => {
    window.clearTimeout(metaTimeoutRef.current);
    workerRef.current?.terminate();
    workerRef.current = null;
    inFlightJobRef.current = null;
    pendingPredictMsgRef.current = null;
    lastReqKeyRef.current = '';
    perfStatsRef.current.inFlight = false;
    publishPerfStats();
  }, [perfStatsRef, publishPerfStats]);

  const failPredictionWorker = useCallback(() => {
    stopWorker();
    setWorkerFailed(true);
  }, [stopWorker]);

  const dispatchPrediction = useCallback((worker: Worker, msg: PredictMessage) => {
    try {
      worker.postMessage(msg);
      inFlightJobRef.current = msg.jobId;
      perfStatsRef.current.inFlight = true;
    } catch {
      failPredictionWorker();
    }
  }, [perfStatsRef, failPredictionWorker]);

  // Keep the worker across races. Only one computation and one replaceable pending job exist.
  useEffect(() => {
    if (!enabled || typeof Worker === 'undefined') return;
    let worker: Worker;
    try {
      worker = new Worker(new URL('./predictionWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      failPredictionWorker();
      return;
    }
    workerRef.current = worker;
    setWorkerFailed(false);
    worker.onerror = (event) => {
      event.preventDefault();
      if (workerRef.current === worker) failPredictionWorker();
    };
    worker.onmessageerror = () => {
      if (workerRef.current === worker) failPredictionWorker();
    };
    worker.onmessage = (event: MessageEvent<PredictionWorkerResponse>) => {
      if (workerRef.current !== worker) return;
      handlePredictionWorkerResponse(event.data, {
        currentRaceGeneration: raceGenerationRef.current,
        latestSelection: latestSelectionRef.current,
        getInFlightJobId: () => inFlightJobRef.current,
        setInFlightJobId: (jobId) => {
          inFlightJobRef.current = jobId;
        },
        getLastAppliedJobId: () => lastAppliedJobRef.current,
        setLastAppliedJobId: (jobId) => {
          lastAppliedJobRef.current = jobId;
        },
        takePendingPredictMsg: () => {
          const next = pendingPredictMsgRef.current;
          pendingPredictMsgRef.current = null;
          return next;
        },
        perfStats: perfStatsRef.current,
        onMetaReady: (readyGen) => {
          window.clearTimeout(metaTimeoutRef.current);
          setWorkerReadyGeneration(readyGen);
        },
        onApplyPrediction: (prediction) => {
          setDualPredictionState(prediction);
        },
        onDispatchPending: (nextPending) => {
          dispatchPrediction(worker, nextPending);
        },
        onPublishPerfStats: publishPerfStats,
      });
    };

    return () => {
      if (workerRef.current === worker) stopWorker();
    };
  }, [enabled, raceGenerationRef, perfStatsRef, publishPerfStats, dispatchPrediction, failPredictionWorker, stopWorker]);

  useEffect(() => {
    const worker = workerRef.current;
    if (!isPitwall || launchGeneration === undefined || !worker || launchGeneration !== raceGenerationRef.current) return;
    try {
      worker.postMessage({
        type: 'INIT_META',
        scenarioId,
        raceGeneration: launchGeneration,
        meta: controllerRef.current!.getBundleMeta(),
      } satisfies PredictionWorkerMessage);
    } catch {
      failPredictionWorker();
      return;
    }
    // A healthy launch waits only for the matching ACK, otherwise fall back after two seconds.
    const timeout = window.setTimeout(() => {
      if (workerRef.current === worker && launchGeneration === raceGenerationRef.current) failPredictionWorker();
    }, PREDICTION_META_TIMEOUT_MS);
    metaTimeoutRef.current = timeout;
    return () => window.clearTimeout(timeout);
  }, [enabled, isPitwall, launchGeneration, scenarioId, controllerRef, raceGenerationRef, failPredictionWorker]);

  useEffect(() => {
    if (!enabled || !isPitwall || isLaunching || !snapshot || snapshotPhase === 'finished') return;
    if (generation !== raceGenerationRef.current || (compactWorkspace && mobileTab !== 'strategy')) return;
    const obs = snapshot.observation;
    const revStride = snapshotSpeed >= 10 ? 24 : 12;
    const bucket = Math.floor(obs.revision / revStride);
    const cmdSig = obs.playerCommands.slice(0, 4).map((c) => `${c.commandId}:${c.status}`).join('|');
    const readinessSig = obs.cars.filter((car) => car.isPlayer && car.pitCallReadiness !== undefined)
      .map((car) => `${car.driverId}:${car.pitCallReadiness}`).join('|');
    const reqKey = `${generation}:${scenarioId}:${snapshotSeed}:${bucket}:${carAId}:${compA}:${carBId}:${compB}:${cmdSig}:${obs.phase}${readinessSig ? `:${readinessSig}` : ''}`;
    if (lastReqKeyRef.current === reqKey) return;
    lastReqKeyRef.current = reqKey;
    jobIdRef.current += 1;
    const carA = { driverId: carAId, targetCompound: compA };
    const carB = { driverId: carBId, targetCompound: compB };
    const worker = workerRef.current;
    if (worker) {
      const msg: PredictMessage = {
        type: 'PREDICT', jobId: jobIdRef.current, raceGeneration: generation, requestKey: reqKey,
        observation: obs, carA, carB, sampleSeed: snapshotSeed,
      };
      if (inFlightJobRef.current !== null) {
        pendingPredictMsgRef.current = msg;
        perfStatsRef.current.maxQueueDepth = Math.max(perfStatsRef.current.maxQueueDepth, 1);
      } else {
        dispatchPrediction(worker, msg);
      }
      publishPerfStats();
      return;
    }

    const controller = controllerRef.current;
    const timer = window.setTimeout(() => {
      if (!controller || controller !== controllerRef.current || generation !== raceGenerationRef.current) return;
      const prediction = controller.getDualCarPrediction(obs, carA, carB);
      setDualPredictionState(prediction);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    enabled, isPitwall, mobileTab, compactWorkspace, scenarioId, isLaunching, workerFailed,
    generation, snapshot, snapshotSeed, snapshotSpeed, snapshotRevision, snapshotPhase,
    carAId, compA, carBId, compB, controllerRef, raceGenerationRef, perfStatsRef, publishPerfStats, dispatchPrediction,
  ]);

  const predictionView = getStrategyPredictionView(dualPredictionState, selection, snapshotRevision, enabled);
  return { workerStatus, isLaunching, predictionView, resetPrediction };
}
