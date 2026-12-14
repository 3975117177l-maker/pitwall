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
      meta: StaticScenarioMeta;
    }
  | {
      type: 'PREDICT';
      jobId: number;
      raceGeneration: number;
      requestKey: string;
      observation: PlayerObservation;
      meta?: StaticScenarioMeta;
      carA: { driverId: string; targetCompound: TyreCompound };
      carB: { driverId: string; targetCompound: TyreCompound };
      sampleSeed: number;
    };

export interface PredictionWorkerResponse {
  jobId: number;
  raceGeneration: number;
  requestKey: string;
  computeMs: number;
  prediction: DualCarStrategyPrediction;
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<PredictionWorkerMessage>) => void) | null;
  postMessage: (msg: PredictionWorkerResponse) => void;
};

let cachedScenarioId: string | null = null;
let cachedMeta: StaticScenarioMeta | null = null;

workerScope.onmessage = (event: MessageEvent<PredictionWorkerMessage>) => {
  const payload = event.data;
  if (payload.type === 'INIT_META') {
    cachedScenarioId = payload.scenarioId;
    cachedMeta = payload.meta;
    return;
  }

  const { jobId, raceGeneration, requestKey, observation, meta, carA, carB, sampleSeed } = payload;
  const activeMeta =
    meta ?? (cachedScenarioId === observation.scenarioId ? cachedMeta : null);
  if (!activeMeta) return;

  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const prediction = predictDualCarStrategy(observation, activeMeta, {
    carA,
    carB,
    sampleSeed,
  });
  const computeMs =
    typeof performance !== 'undefined' ? Math.round((performance.now() - t0) * 10) / 10 : 0;
  workerScope.postMessage({ jobId, raceGeneration, requestKey, computeMs, prediction });
};
