import type {
  DualCarStrategyPrediction,
  PlayerObservation,
  TyreCompound,
} from '@pitwall/contracts';
import { predictDualCarStrategy, type StaticScenarioMeta } from '@pitwall/strategy-analysis';

export type PredictionWorkerMessage =
  | {
      type: 'INIT_META';
      scenarioId: string;
      raceGeneration: number;
      meta: StaticScenarioMeta;
    }
  | {
      type: 'PREDICT';
      jobId: number;
      raceGeneration: number;
      requestKey: string;
      observation: PlayerObservation;
      carA: { driverId: string; targetCompound: TyreCompound };
      carB: { driverId: string; targetCompound: TyreCompound };
      sampleSeed: number;
    };

interface PredictionResult {
  type: 'PREDICTION';
  jobId: number;
  raceGeneration: number;
  requestKey: string;
  computeMs: number;
  prediction: DualCarStrategyPrediction;
}

interface PredictionSkipped {
  type: 'PREDICTION_SKIPPED';
  jobId: number;
  raceGeneration: number;
  requestKey: string;
  reason: 'META_MISMATCH' | 'COMPUTE_ERROR';
}

export type PredictionWorkerResponse =
  | PredictionResult
  | PredictionSkipped
  | { type: 'META_READY'; scenarioId: string; raceGeneration: number };

export function createPredictionWorkerHandler(
  postMessage: (msg: PredictionWorkerResponse) => void,
): (event: MessageEvent<PredictionWorkerMessage>) => void {
  let cachedScenarioId: string | null = null;
  let cachedGeneration: number | null = null;
  let cachedMeta: StaticScenarioMeta | null = null;

  return (event: MessageEvent<PredictionWorkerMessage>) => {
    const payload = event.data;
    if (payload.type === 'INIT_META') {
      cachedScenarioId = payload.scenarioId;
      cachedGeneration = payload.raceGeneration;
      cachedMeta = payload.meta;
      postMessage({
        type: 'META_READY',
        scenarioId: payload.scenarioId,
        raceGeneration: payload.raceGeneration,
      });
      return;
    }

    const { jobId, raceGeneration, requestKey, observation, carA, carB, sampleSeed } = payload;
    const activeMeta =
      cachedScenarioId === observation.scenarioId && cachedGeneration === raceGeneration ? cachedMeta : null;
    if (!activeMeta) {
      postMessage({
        type: 'PREDICTION_SKIPPED',
        jobId,
        raceGeneration,
        requestKey,
        reason: 'META_MISMATCH',
      });
      return;
    }

    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    try {
      const prediction = predictDualCarStrategy(observation, activeMeta, {
        carA,
        carB,
        sampleSeed,
      });
      const computeMs =
        typeof performance !== 'undefined' ? Math.round((performance.now() - t0) * 10) / 10 : 0;
      postMessage({ type: 'PREDICTION', jobId, raceGeneration, requestKey, computeMs, prediction });
    } catch {
      postMessage({
        type: 'PREDICTION_SKIPPED',
        jobId,
        raceGeneration,
        requestKey,
        reason: 'COMPUTE_ERROR',
      });
    }
  };
}

if (typeof self !== 'undefined') {
  const workerScope = self as unknown as {
    onmessage: ((ev: MessageEvent<PredictionWorkerMessage>) => void) | null;
    postMessage: (msg: PredictionWorkerResponse) => void;
  };
  workerScope.onmessage = createPredictionWorkerHandler((msg) => workerScope.postMessage(msg));
}
