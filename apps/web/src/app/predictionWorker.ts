import type {
  DualCarStrategyPrediction,
  PlayerObservation,
  TyreCompound,
} from '@pitwall/contracts';
import { predictDualCarStrategy, type StaticScenarioMeta } from '@pitwall/strategy-analysis';

export interface PredictionWorkerRequest {
  jobId: number;
  requestKey: string;
  observation: PlayerObservation;
  meta: StaticScenarioMeta;
  carA: { driverId: string; targetCompound: TyreCompound };
  carB: { driverId: string; targetCompound: TyreCompound };
  sampleSeed: number;
}

export interface PredictionWorkerResponse {
  jobId: number;
  requestKey: string;
  prediction: DualCarStrategyPrediction;
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<PredictionWorkerRequest>) => void) | null;
  postMessage: (msg: PredictionWorkerResponse) => void;
};

workerScope.onmessage = (event: MessageEvent<PredictionWorkerRequest>) => {
  const { jobId, requestKey, observation, meta, carA, carB, sampleSeed } = event.data;
  const prediction = predictDualCarStrategy(observation, meta, {
    carA,
    carB,
    sampleSeed,
  });
  workerScope.postMessage({ jobId, requestKey, prediction });
};
