import type { DualCarStrategyPrediction, TyreCompound } from '@pitwall/contracts';

type PredictionSelection = {
  scenarioId: string;
  seed: number;
  carAId: string;
  compA: TyreCompound;
  carBId: string;
  compB: TyreCompound;
};

function isPredictionForRace(prediction: DualCarStrategyPrediction, selection: PredictionSelection) {
  return prediction.scenarioId === selection.scenarioId && prediction.seed === selection.seed &&
    prediction.carA.driverId === selection.carAId && prediction.carB.driverId === selection.carBId;
}

export function isPredictionForSelection(prediction: DualCarStrategyPrediction, selection: PredictionSelection) {
  return isPredictionForRace(prediction, selection) &&
    prediction.carA.targetCompound === selection.compA && prediction.carB.targetCompound === selection.compB;
}

export function getStrategyPredictionView(
  lastPrediction: DualCarStrategyPrediction | null,
  selection: PredictionSelection,
  revision: number,
  enabled: boolean,
) {
  const prediction = enabled && lastPrediction && isPredictionForRace(lastPrediction, selection)
    ? lastPrediction
    : null;
  const candidateChanged = prediction !== null && !isPredictionForSelection(prediction, selection);
  const updating = enabled && (
    !prediction || candidateChanged || Math.abs(revision - prediction.observationRevision) > 28
  );
  const label = !enabled ? '实时预测已关闭'
    : !prediction ? '策略计算中'
      : candidateChanged ? `更新中 · 上次 ${prediction.carA.targetCompound}/${prediction.carB.targetCompound}`
        : updating ? `更新中 · 第${prediction.observedLap}圈`
          : `未来 ${prediction.carA.horizonLaps} 圈净差`;

  return { prediction, updating, label };
}
