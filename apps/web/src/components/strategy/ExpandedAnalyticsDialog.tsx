import type {
  DualCarStrategyPrediction,
  MultiStopStrategySummary,
  PlayerObservation,
  RaceTraceReferenceMode,
  TyreCompound,
  TyreStrategyAnalysis,
} from '@pitwall/contracts';
import type { ReactNode } from 'react';
import { COMPOUND_META } from '../format.js';
import { RaceDialog } from '../RaceDialog.js';
import { RacePaceChart, RaceTraceChart, StintHistoryChart } from '../StrategyCharts.js';
import { DriverFullPredictionColumn } from './PitPredictionPanel.js';

export function ExpandedAnalyticsDialog({
  expandedOpen,
  onDismiss,
  observation,
  dualPrediction,
  predictionUpdating,
  predictionLabel,
  playerCars,
  selectedCar,
  selectedSlot,
  tyreAnalysis,
  multiStopPlans,
  raceGeneration,
  isProMode,
  traceRefMode,
  onChangeReferenceMode,
  onSelectDriver,
  onSelectCompound,
  chart,
}: {
  expandedOpen: boolean;
  onDismiss: () => void;
  observation: PlayerObservation;
  dualPrediction: DualCarStrategyPrediction | null;
  predictionUpdating: boolean;
  predictionLabel: string;
  playerCars: (PlayerObservation['cars'][number] | undefined)[];
  selectedCar: PlayerObservation['cars'][number] | undefined;
  selectedSlot: 'A' | 'B';
  tyreAnalysis: TyreStrategyAnalysis;
  multiStopPlans?: Record<string, MultiStopStrategySummary>;
  raceGeneration?: number;
  isProMode: boolean;
  traceRefMode: RaceTraceReferenceMode;
  onChangeReferenceMode: (mode: RaceTraceReferenceMode) => void;
  onSelectDriver: (driverId: string) => void;
  onSelectCompound: (driverId: string, compound: TyreCompound) => void;
  chart: ReactNode;
}) {
  const selectedCompound = tyreAnalysis.candidateCompound;
  return (
    <RaceDialog
      open={expandedOpen}
      className="analytics-modal"
      testId="expanded-analytics-modal"
      titleId="expanded-analytics-title"
      onDismiss={onDismiss}
    >
      {expandedOpen && (
        <>
          <div className="analytics-modal-toolbar">
            <div className="panel-header">
              <h2 id="expanded-analytics-title">
                策略数据大屏全览 · 第 {observation.leaderLap}/{observation.scheduledLaps} 圈
              </h2>
              <button
                type="button"
                className="btn-control"
                data-testid="close-analytics-btn"
                data-dialog-focus
                onClick={onDismiss}
              >
                关闭
              </button>
            </div>
            <div className="analytics-comparison-controls">
              <div className="radio-filter-row" role="group" aria-label="轮胎分析车手">
                {playerCars.map((car, index) => {
                  if (!car) return null;
                  const slot = index === 0 ? 'A' : 'B';
                  return (
                    <button
                      key={car.driverId}
                      type="button"
                      className={`btn-filter ${selectedSlot === slot ? 'active' : ''}`}
                      aria-pressed={selectedSlot === slot}
                      data-testid={`analytics-driver-${slot}`}
                      onClick={() => onSelectDriver(car.driverId)}
                    >
                      {slot}车 · {car.driverCode}
                    </button>
                  );
                })}
              </div>
              {selectedCar && (
                <label>
                  候选轮胎{' '}
                  <select
                    className="btn-filter"
                    data-testid="analytics-candidate-tyre"
                    value={selectedCompound}
                    onChange={(event) => onSelectCompound(selectedCar.driverId, event.currentTarget.value as TyreCompound)}
                  >
                    {tyreAnalysis.compoundTable.map(({ compound, availableSets }) => (
                      <option key={compound} value={compound} disabled={availableSets === 0}>
                        {COMPOUND_META[compound].shortLabel} · {availableSets}套
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <span className={`pill ${predictionUpdating ? 'pill-warn' : 'pill-info'}`} data-testid="modal-prediction-status">
                {predictionLabel}
              </span>
            </div>
          </div>
          <div className="analytics-modal-grid">
            <div className="strat-card">
              <RaceTraceChart
                observation={observation}
                dualPrediction={dualPrediction}
                referenceMode={traceRefMode}
                onChangeReferenceMode={onChangeReferenceMode}
                compact={false}
                raceGeneration={raceGeneration}
              />
            </div>
            <div className="strat-card">
              <RacePaceChart observation={observation} compact={false} raceGeneration={raceGeneration} />
            </div>
            <div className="strat-card">
              <strong>
                轮胎圈速变化预测（{selectedCar?.driverCode} · 现用 {selectedCar?.tyreCompound} 对比换 {selectedCompound} 胎）
              </strong>
              {chart}
              <div className="curve-legend muted-xs">
                <span>0.0秒 = 现用胎当前圈速（向下更快，向上更慢）</span>
                <span>浅红区 = 磨损超{tyreAnalysis.cliffWearThresholdPct}%性能加速衰减</span>
              </div>
              {selectedCar && (
                <DriverFullPredictionColumn
                  inModal
                  slot={selectedSlot}
                  driverId={selectedCar.driverId}
                  targetCompound={selectedCompound}
                  prediction={(selectedSlot === 'A' ? dualPrediction?.carA : dualPrediction?.carB) ?? null}
                  predictionUpdating={predictionUpdating}
                  tyreAnalysis={tyreAnalysis}
                  observation={observation}
                  isFocused
                  hideRecommendations={isProMode}
                  windowTestId="modal-pit-window-strip"
                  onSelect={() => onSelectDriver(selectedCar.driverId)}
                />
              )}
            </div>
            <div className="strat-card">
              <StintHistoryChart
                observation={observation}
                multiStopPlans={multiStopPlans}
                compact={false}
                raceGeneration={raceGeneration}
              />
            </div>
          </div>
        </>
      )}
    </RaceDialog>
  );
}
