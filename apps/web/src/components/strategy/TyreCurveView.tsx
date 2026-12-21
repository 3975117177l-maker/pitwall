import type { PlayerObservation, TyreCrossoverSummary, TyreStrategyAnalysis } from '@pitwall/contracts';
import type { ReactNode, RefObject } from 'react';
import { COMPOUND_META } from '../format.js';

export function TyreCurveView({
  observation,
  selectedCar,
  tyreAnalysis,
  crossover,
  stayColor,
  tyreDetailOpen,
  tyreDetailToggleRef,
  onToggleDetail,
  chart,
}: {
  observation: PlayerObservation;
  selectedCar: PlayerObservation['cars'][number] | undefined;
  tyreAnalysis: TyreStrategyAnalysis;
  crossover: TyreCrossoverSummary;
  stayColor: string;
  tyreDetailOpen: boolean;
  tyreDetailToggleRef: RefObject<HTMLButtonElement | null>;
  onToggleDetail: () => void;
  chart: ReactNode;
}) {
  const selectedCompound = tyreAnalysis.candidateCompound;
  const targetMeta = COMPOUND_META[selectedCompound];
  const { candidateCurve, historicalPoints } = tyreAnalysis;
  const wetCross = crossover.wetToInterThresholdPct;
  const dryCross = crossover.interToDryThresholdPct;

  return (
    <div className="tyre-curve-view">
      <div className="chart-subhead">
        <span className="muted-xs">
          <strong>{selectedCar?.driverCode} 圈速趋势</strong>（向下更快 · 虚线对比换 {selectedCompound} 胎）
        </span>
        <button
          ref={tyreDetailToggleRef}
          type="button"
          className={`btn-filter ${tyreDetailOpen ? 'active' : ''}`}
          data-testid="tyre-detail-toggle"
          aria-expanded={tyreDetailOpen}
          onClick={onToggleDetail}
          title="展开或收起衰减阈值、备胎数量与湿度交叉点等精确数值"
        >
          {tyreDetailOpen ? '收起数值' : '数值详情'}
        </button>
      </div>
      {tyreAnalysis.inventoryWarning && (
        <div className="multi-stop-cold-warn mono" data-testid="tyre-inventory-warning">
          {tyreAnalysis.inventoryWarning}
        </div>
      )}
      {chart}
      <div className="curve-legend muted-xs">
        <span className="legend-inline-series">
          <span>
            <i
              className="legend-swatch"
              style={{
                background: stayColor,
              }}
            />
            现用 {tyreAnalysis.currentCompound}
          </span>
          {candidateCurve.length > 0 ? (
            <span>
              <i className="legend-swatch is-dashed" style={{ borderColor: targetMeta.color }} />
              换 {selectedCompound} 胎
            </span>
          ) : (
            <span className="text-warn">{selectedCompound} 胎耗尽</span>
          )}
          <span className="muted-xs">浅红=衰减区</span>
        </span>
        <span className="muted-xs">悬停/点按看数值</span>
      </div>
      {tyreDetailOpen && (
        <div className="chart-detail-drawer mono" data-testid="tyre-detail-panel">
          <span>
            衰减阈值 {tyreAnalysis.cliffWearThresholdPct}% · {selectedCompound} 胎库存 {tyreAnalysis.candidateAvailableSets}套 · 实测有效圈 {historicalPoints.length}圈 · 赛温 {observation.weather.trackTempC.toFixed(1)}°C
          </span>
          <span>
            干湿交叉：干胎 {dryCross !== null ? `≤${dryCross}%` : '暂不适'} · 半雨 {dryCross !== null ? `${dryCross + 1}` : '0'}–{wetCross ?? 100}% · 全雨 {wetCross !== null ? `>${wetCross}%` : '—'}（当前湿度 {crossover.currentWetnessPct}%）
          </span>
        </div>
      )}
    </div>
  );
}
