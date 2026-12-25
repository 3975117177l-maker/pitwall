import type { DualCarStrategyPrediction, MultiStopStrategySummary, PlayerObservation, RaceTraceReferenceMode } from '@pitwall/contracts';
import { RacePaceChart, RaceTraceChart, StintHistoryChart } from '../StrategyCharts.js';

export function RaceTrendPanel({
  observation,
  dualPrediction,
  multiStopPlans,
  raceGeneration,
  trendTab,
  onChangeTrendTab,
  traceRefMode,
  onChangeReferenceMode,
}: {
  observation: PlayerObservation;
  dualPrediction: DualCarStrategyPrediction | null;
  multiStopPlans?: Record<string, MultiStopStrategySummary>;
  raceGeneration?: number;
  trendTab: 'trace' | 'pace';
  onChangeTrendTab: (tab: 'trace' | 'pace') => void;
  traceRefMode: RaceTraceReferenceMode;
  onChangeReferenceMode: (mode: RaceTraceReferenceMode) => void;
}) {
  return (
    <div className="strat-card analytics-split-card" data-testid="strategy-analytics-suite">
      <div className="strat-card-head">
        <strong>赛况趋势与胎段</strong>
        <div className="radio-filter-row" role="tablist" aria-label="赛况曲线切换">
          <button
            type="button"
            role="tab"
            aria-selected={trendTab === 'trace'}
            data-testid="analytics-tab-trace"
            className={`btn-filter ${trendTab === 'trace' ? 'active' : ''}`}
            onClick={() => onChangeTrendTab('trace')}
          >
            车距轨迹
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={trendTab === 'pace'}
            data-testid="analytics-tab-pace"
            className={`btn-filter ${trendTab === 'pace' ? 'active' : ''}`}
            onClick={() => onChangeTrendTab('pace')}
          >
            单圈节奏
          </button>
        </div>
      </div>

      {trendTab === 'trace' ? (
        <RaceTraceChart
          observation={observation}
          dualPrediction={dualPrediction}
          referenceMode={traceRefMode}
          onChangeReferenceMode={onChangeReferenceMode}
          compact
          raceGeneration={raceGeneration}
        />
      ) : (
        <RacePaceChart observation={observation} compact raceGeneration={raceGeneration} />
      )}

      <div className="stint-divider" />
      <StintHistoryChart
        observation={observation}
        multiStopPlans={multiStopPlans}
        compact
        raceGeneration={raceGeneration}
      />
    </div>
  );
}
