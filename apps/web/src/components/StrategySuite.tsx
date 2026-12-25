import type {
  DualCarStrategyPrediction,
  GameDifficulty,
  MultiStopStrategySummary,
  PlayerObservation,
  RaceTraceReferenceMode,
  TyreCompound,
  TyreCrossoverSummary,
  TyreStrategyAnalysis,
} from '@pitwall/contracts';
import { useEffect, useRef, useState } from 'react';
import { COMPOUND_META } from './format.js';
import { PitPredictionPanel } from './strategy/PitPredictionPanel.js';
import { TyreDegradationChart } from './strategy/TyreDegradationChart.js';
import { TyreHealthCards } from './strategy/TyreHealthCards.js';
import { TyreCurveView } from './strategy/TyreCurveView.js';
import { CompoundComparisonTable } from './strategy/CompoundComparisonTable.js';
import { MultiStopPlans } from './strategy/MultiStopPlans.js';
import { WetnessCrossoverBar } from './strategy/WetnessCrossoverBar.js';
import { RaceTrendPanel } from './strategy/RaceTrendPanel.js';
import { ExpandedAnalyticsDialog } from './strategy/ExpandedAnalyticsDialog.js';

interface StrategySuiteProps {
  observation: PlayerObservation;
  difficulty: GameDifficulty;
  selectedDriverId: string;
  selectedCompounds: Record<string, TyreCompound>;
  dualPrediction: DualCarStrategyPrediction | null;
  predictionUpdating: boolean;
  predictionLabel: string;
  crossover: TyreCrossoverSummary;
  tyreAnalysis: TyreStrategyAnalysis;
  tyreAnalyses?: Record<string, TyreStrategyAnalysis>;
  multiStopPlans?: Record<string, MultiStopStrategySummary>;
  raceGeneration?: number;
  onSelectDriver: (driverId: string) => void;
  onSelectCompound: (driverId: string, compound: TyreCompound) => void;
}

export function StrategySuite({
  observation,
  difficulty,
  selectedDriverId,
  selectedCompounds,
  dualPrediction,
  predictionUpdating,
  predictionLabel,
  crossover,
  tyreAnalysis,
  tyreAnalyses,
  multiStopPlans,
  raceGeneration,
  onSelectDriver,
  onSelectCompound,
}: StrategySuiteProps) {
  const [tyreViewTab, setTyreViewTab] = useState<'curves' | 'table' | 'plans'>('curves');
  const [trendTab, setTrendTab] = useState<'trace' | 'pace'>('trace');
  const isProMode = difficulty === 'pro';
  const [traceRefMode, setTraceRefMode] = useState<RaceTraceReferenceMode>('leader');
  const [expandedOpen, setExpandedOpen] = useState(false);
  const [tyreHoverOffset, setTyreHoverOffset] = useState<number | null>(null);
  const [tyrePinnedOffset, setTyrePinnedOffset] = useState<number | null>(null);
  const [tyreDetailOpen, setTyreDetailOpen] = useState(false);
  const [wetnessPopoverOpen, setWetnessPopoverOpen] = useState(false);
  const wetnessToggleRef = useRef<HTMLButtonElement>(null);
  const tyreDetailToggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!wetnessPopoverOpen && !tyreDetailOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.repeat || document.querySelector('dialog[open]')) return;
      const wetnessTrigger = wetnessToggleRef.current;
      const detailTrigger = tyreDetailToggleRef.current;
      if (wetnessPopoverOpen && wetnessTrigger?.offsetParent) {
        e.preventDefault();
        setWetnessPopoverOpen(false);
        wetnessTrigger.focus({ preventScroll: true });
      } else if (tyreDetailOpen && detailTrigger?.offsetParent) {
        e.preventDefault();
        setTyreDetailOpen(false);
        detailTrigger.focus({ preventScroll: true });
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [tyreDetailOpen, wetnessPopoverOpen]);

  const [, carBId] = observation.playerDriverIds;
  const playerCars = observation.playerDriverIds.map((id) => observation.cars.find((car) => car.driverId === id));

  const selectedSlot = selectedDriverId === carBId ? 'B' : 'A';
  const selectedCar = playerCars[selectedSlot === 'B' ? 1 : 0];
  const selectedSpec = selectedCar ? observation.compounds[selectedCar.tyreCompound] : undefined;
  const stayColor = selectedSpec ? COMPOUND_META[selectedSpec.code].color : '#38BDF8';
  const tyreChartProps = {
    tyreAnalysis,
    leaderLap: observation.leaderLap,
    stayColor,
    activeOffsetRaw: tyreHoverOffset ?? tyrePinnedOffset,
    onHoverOffsetChange: setTyreHoverOffset,
    onTogglePin: (picked: number) => setTyrePinnedOffset((prev) => (prev === picked ? null : picked)),
  };

  return (
    <section
      className="panel strategy-panel"
      aria-label="双车策略预测与图表分析"
      data-pro-mode={isProMode ? 'true' : 'false'}
    >
      {/* Panel 1: Top Priority — Pit Plan Net Time Deltas & Rejoin Positions + Candidate Warmup Hints */}
      <PitPredictionPanel
        observation={observation}
        selectedDriverId={selectedDriverId}
        selectedCompounds={selectedCompounds}
        dualPrediction={dualPrediction}
        predictionUpdating={predictionUpdating}
        predictionLabel={predictionLabel}
        tyreAnalyses={tyreAnalyses}
        isProMode={isProMode}
        onSelectDriver={onSelectDriver}
      />

      {/* Panel 2: Dual-Car Tyre Status Cards (Live Thermal Badges) + Trend Curve + Hover/Tap Detail */}
      <div className="strat-card" data-testid="tyre-strategy-chart">
        <div className="strat-card-head">
          <strong>轮胎性能与换胎窗口</strong>
          <div className="tyre-head-actions">
            <div className="radio-filter-row" role="tablist" aria-label="轮胎视图切换">
              <button
                type="button"
                role="tab"
                aria-selected={tyreViewTab === 'curves'}
                data-testid="tyre-tab-curves"
                className={`btn-filter ${tyreViewTab === 'curves' ? 'active' : ''}`}
                onClick={() => setTyreViewTab('curves')}
              >
                曲线
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tyreViewTab === 'table'}
                data-testid="tyre-tab-table"
                className={`btn-filter ${tyreViewTab === 'table' ? 'active' : ''}`}
                onClick={() => setTyreViewTab('table')}
              >
                五胎对比
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tyreViewTab === 'plans'}
                data-testid="tyre-tab-plans"
                className={`btn-filter ${tyreViewTab === 'plans' ? 'active' : ''}`}
                onClick={() => setTyreViewTab('plans')}
              >
                多停规划
              </button>
            </div>
            <button
              type="button"
              className="btn-filter"
              data-testid="expand-analytics-btn"
              onClick={() => setExpandedOpen(true)}
              title="打开全屏高清策略图表"
            >
              大屏全览
            </button>
          </div>
        </div>

        {/* A & B Driver Tyre Status Cards with Live Thermal Corner Badges & Lap-Time Impact */}
        <TyreHealthCards
          observation={observation}
          playerCars={playerCars}
          selectedCar={selectedCar}
          tyreAnalyses={tyreAnalyses}
          onSelectDriver={onSelectDriver}
        />

        <div
          className="tyre-tab-stage"
          data-testid="tyre-tab-stage"
          data-active-tab={tyreViewTab}
        >
          {tyreViewTab === 'curves' ? (
            <TyreCurveView
              observation={observation}
              selectedCar={selectedCar}
              tyreAnalysis={tyreAnalysis}
              crossover={crossover}
              stayColor={stayColor}
              tyreDetailOpen={tyreDetailOpen}
              tyreDetailToggleRef={tyreDetailToggleRef}
              onToggleDetail={() => setTyreDetailOpen((v) => !v)}
              chart={<TyreDegradationChart {...tyreChartProps} compact />}
            />
          ) : tyreViewTab === 'table' ? (
            <CompoundComparisonTable tyreAnalysis={tyreAnalysis} isProMode={isProMode} />
          ) : (
            <MultiStopPlans observation={observation} multiStopPlans={multiStopPlans} isProMode={isProMode} />
          )}
        </div>

        <WetnessCrossoverBar
          crossover={crossover}
          wetnessPopoverOpen={wetnessPopoverOpen}
          wetnessToggleRef={wetnessToggleRef}
          onToggleWetness={() => setWetnessPopoverOpen((v) => !v)}
        />
      </div>

      {/* Panel 3: Split Race Trend (Trace / Pace) + Always-Visible Stint History */}
      <RaceTrendPanel
        observation={observation}
        dualPrediction={dualPrediction}
        multiStopPlans={multiStopPlans}
        raceGeneration={raceGeneration}
        trendTab={trendTab}
        onChangeTrendTab={setTrendTab}
        traceRefMode={traceRefMode}
        onChangeReferenceMode={setTraceRefMode}
      />

      <ExpandedAnalyticsDialog
        expandedOpen={expandedOpen}
        onDismiss={() => setExpandedOpen(false)}
        observation={observation}
        dualPrediction={dualPrediction}
        predictionUpdating={predictionUpdating}
        predictionLabel={predictionLabel}
        playerCars={playerCars}
        selectedCar={selectedCar}
        selectedSlot={selectedSlot}
        tyreAnalysis={tyreAnalysis}
        multiStopPlans={multiStopPlans}
        raceGeneration={raceGeneration}
        isProMode={isProMode}
        traceRefMode={traceRefMode}
        onChangeReferenceMode={setTraceRefMode}
        onSelectDriver={onSelectDriver}
        onSelectCompound={onSelectCompound}
        chart={<TyreDegradationChart {...tyreChartProps} compact={false} />}
      />
    </section>
  );
}
