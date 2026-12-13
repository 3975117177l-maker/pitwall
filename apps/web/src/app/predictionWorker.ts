import type {
  PitPredictionRequest,
  PitRejoinPrediction,
  PlayerObservation,
} from '@pitwall/contracts';
import { predictPitRejoin, type StaticScenarioMeta } from '@pitwall/strategy-analysis';

export interface PredictionWorkerRequest {
  jobId: number;
  observation: PlayerObservation;
  meta: StaticScenarioMeta;
  request: PitPredictionRequest;
}

export interface PredictionWorkerResponse {
  jobId: number;
  prediction: PitRejoinPrediction;
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<PredictionWorkerRequest>) => void) | null;
  postMessage: (msg: PredictionWorkerResponse) => void;
};

workerScope.onmessage = (event: MessageEvent<PredictionWorkerRequest>) => {
  const { jobId, observation, meta, request } = event.data;
  const prediction = predictPitRejoin(observation, meta, request);
  workerScope.postMessage({ jobId, prediction });
};
