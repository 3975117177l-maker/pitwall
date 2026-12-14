import { getHist2022Hungary01Bundle, getHist2022Monaco01Bundle } from '@pitwall/scenarios';
import { describe, expect, it } from 'vitest';
import { GameController } from './gameController.js';
import { getStrategyPredictionView, isPredictionForSelection } from './strategyPredictionView.js';

describe.each([
  getHist2022Hungary01Bundle(),
  getHist2022Monaco01Bundle(),
])('strategy comparison in $scenario.id', (bundle) => {
  const seed = 202604;
  const controller = new GameController(bundle, seed, 'casual');
  const { observation } = controller.getSnapshot();
  const [carAId, carBId] = observation.playerDriverIds;
  const selection = { scenarioId: observation.scenarioId, seed, carAId, carBId, compA: 'S', compB: 'I' } as const;
  const previous = controller.getDualCarPrediction(observation,
    { driverId: carAId, targetCompound: 'S' }, { driverId: carBId, targetCompound: 'I' });

  it('keeps the last result labelled by its own compounds until the new selection resolves', () => {
    const target = { ...selection, compA: 'H' } as const;
    const next = controller.getDualCarPrediction(observation,
      { driverId: carAId, targetCompound: 'H' }, { driverId: carBId, targetCompound: 'I' });
    expect(isPredictionForSelection(previous, target)).toBe(false);
    expect(getStrategyPredictionView(previous, target, observation.revision, true)).toEqual({
      prediction: previous, updating: true, label: '更新中 · 上次 S/I',
    });
    expect(isPredictionForSelection(next, target)).toBe(true);
    expect(getStrategyPredictionView(next, target, observation.revision, true)).toMatchObject({
      prediction: next, updating: false,
    });
  });

  it('retains within-race data across ticks and scopes fallbacks to the same race and car slots', () => {
    expect(getStrategyPredictionView(previous, selection, observation.revision + 29, true)).toEqual({
      prediction: previous, updating: true, label: `更新中 · 第${previous.observedLap}圈`,
    });
    for (const other of [
      { ...selection, seed: seed + 1 },
      { ...selection, scenarioId: 'another-race' },
      { ...selection, carAId: carBId, carBId: carAId },
    ]) {
      expect(getStrategyPredictionView(previous, other, observation.revision, true)).toEqual({
        prediction: null, updating: true, label: '策略计算中',
      });
    }
    expect(getStrategyPredictionView(previous, selection, observation.revision, false)).toEqual({
      prediction: null, updating: false, label: '实时预测已关闭',
    });
  });
});
