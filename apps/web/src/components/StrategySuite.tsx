import type {
  DualCarStrategyPrediction,
  GameDifficulty,
  PitRejoinPrediction,
  PitWindowOption,
  PlayerObservation,
  RaceTraceReferenceMode,
  TyreCompound,
  TyreCrossoverSummary,
  TyreStrategyAnalysis,
} from '@pitwall/contracts';
import { useState } from 'react';
import type { CuratedRadioMessage } from '../app/radioFeed.js';
import {
  CLIFF_RISK_META,
  COMPOUND_META,
  formatLapTime,
  formatRaceClock,
  THERMAL_ZONE_META,
} from './format.js';
import { RacePaceChart, RaceTraceChart, StintHistoryChart } from './StrategyCharts.js';

interface StrategySuiteProps {
  observation: PlayerObservation;
  difficulty: GameDifficulty;
  selectedDriverId: string;
  selectedCompounds: Record<string, TyreCompound>;
  dualPrediction: DualCarStrategyPrediction | null;
  isPredictionStale: boolean;
  crossover: TyreCrossoverSummary;
  tyreAnalysis: TyreStrategyAnalysis;
  curatedRadio: CuratedRadioMessage[];
  internalEventCount: number;
  onSelectDriver: (driverId: string) => void;
  mode?: 'full' | 'strategy' | 'radio';
}

type AnalyticsTab = 'degradation' | 'trace' | 'pace' | 'stints' | 'window';

function formatSignedDeltaSec(deltaMs: number): string {
  const sec = deltaMs / 1000;
  return `${sec <= 0 ? '−' : '+'}${Math.abs(sec).toFixed(1)}s`;
}

function DriverPredictionTile({
  slot,
  driverId,
  targetCompound,
  prediction,
  observation,
  isFocused,
  onSelect,
}: {
  slot: 'A' | 'B';
  driverId: string;
  targetCompound: TyreCompound;
  prediction: PitRejoinPrediction | null;
  observation: PlayerObservation;
  isFocused: boolean;
  onSelect: () => void;
}) {
  const car = observation.cars.find((c) => c.driverId === driverId);
  const targetMeta = COMPOUND_META[targetCompound];
  const curMeta = car ? COMPOUND_META[car.tyreCompound] : COMPOUND_META.M;
  const pred = prediction;

  return (
    <button
      type="button"
      data-testid={`pred-card-${slot}`}
      className={`dual-pred-tile ${isFocused ? 'is-focused' : ''} ${
        pred && !pred.valid ? 'is-invalid' : ''
      }`}
      onClick={onSelect}
    >
      <div className="dual-pred-head">
        <span className="dual-pred-who mono">
          <b className="slot-tag">{slot}</b> {car?.driverCode ?? driverId} → {targetCompound}{' '}
          {targetMeta.letterLabel}
        </span>
        <span
          className="tyre-badge-xs"
          style={{ backgroundColor: curMeta.color, color: curMeta.textColor }}
          title={`当前 ${curMeta.shortLabel} (${car?.tyreAgeLaps ?? 0}L)`}
        >
          {car?.tyreCompound}·{Math.round(car?.tyreAgeLaps ?? 0)}L
        </span>
      </div>

      {!pred ? (
        <div className="dual-pred-pending muted-xs">正在后台分支推演...</div>
      ) : !pred.valid ? (
        <div className="dual-pred-body">
          <div className="dual-pred-kpis mono">
            <span>出站 —</span>
            <span>损 —</span>
            <span>
              稳{' '}
              <em className={pred.projectedLapPaceDeltaMs <= 0 ? 'text-ok' : 'text-warn'}>
                {formatSignedDeltaSec(pred.projectedLapPaceDeltaMs)}
              </em>
            </span>
          </div>
          <div className="dual-pred-note text-warn">{pred.invalidReason ?? pred.note}</div>
        </div>
      ) : (
        <div className="dual-pred-body">
          <div className="dual-pred-kpis mono">
            <span>
              出站<strong>P{pred.estimatedRejoinPosition}</strong>
              <small className="muted-xs">
                ({pred.rejoinPositionRange[0]}–{pred.rejoinPositionRange[1]})
              </small>
            </span>
            <span>
              {pred.isRedFlagFreeSwap ? (
                <strong className="text-ok">0.0s 免费</strong>
              ) : (
                <>损{(pred.estimatedPitLossMs / 1000).toFixed(1)}s</>
              )}
            </span>
            <span>
              稳
              <strong className={pred.projectedLapPaceDeltaMs <= 0 ? 'text-ok' : 'text-warn'}>
                {formatSignedDeltaSec(pred.projectedLapPaceDeltaMs)}
              </strong>
            </span>
          </div>
          <div className="dual-pred-note muted-xs">
            {pred.undercutSummary ??
              (pred.nearbyAheadDriverCode
                ? `前车 ${pred.nearbyAheadDriverCode} +${((pred.gapAheadMs ?? 0) / 1000).toFixed(1)}s`
                : '领跑洁净空气')}
          </div>
        </div>
      )}
    </button>
  );
}

export function StrategySuite({
  observation,
  difficulty,
  selectedDriverId,
  selectedCompounds,
  dualPrediction,
  isPredictionStale,
  crossover,
  tyreAnalysis,
  curatedRadio,
  internalEventCount,
  onSelectDriver,
  mode = 'full',
}: StrategySuiteProps) {
  const [radioFilter, setRadioFilter] = useState<'all' | 'race_control' | 'player' | 'rival'>('all');
  const [analyticsTab, setAnalyticsTab] = useState<AnalyticsTab>('degradation');
  const [tyreViewTab, setTyreViewTab] = useState<'curves' | 'table'>('curves');
  const [traceRefMode, setTraceRefMode] = useState<RaceTraceReferenceMode>('leader');
  const [expandedOpen, setExpandedOpen] = useState(false);

  const playerCars = observation.cars.filter((c) => c.isPlayer);
  const carAId = dualPrediction?.carA.driverId ?? playerCars[0]?.driverId ?? selectedDriverId;
  const carBId = dualPrediction?.carB.driverId ?? playerCars[1]?.driverId ?? selectedDriverId;
  const compA = selectedCompounds[carAId] ?? 'M';
  const compB = selectedCompounds[carBId] ?? 'M';

  const selectedCar =
    observation.cars.find((c) => c.driverId === selectedDriverId) ??
    playerCars[0];
  const focusedPred =
    dualPrediction && selectedDriverId === dualPrediction.carB.driverId
      ? dualPrediction.carB
      : dualPrediction?.carA ?? null;

  const selectedCompound = selectedCompounds[selectedCar?.driverId ?? carAId] ?? 'M';
  const selectedSpec = selectedCar ? observation.compounds[selectedCar.tyreCompound] : undefined;
  const targetMeta = COMPOUND_META[selectedCompound];
  const cliffMeta = selectedCar ? CLIFF_RISK_META[selectedCar.tyreCliffRisk] : CLIFF_RISK_META.low;
  const thermalMeta = THERMAL_ZONE_META[tyreAnalysis.thermalZone];

  // Unified Tyre Degradation chart: Historical clean laps | Now | Future prediction curves
  const { currentCurve, candidateCurve, historicalPoints, horizonLaps } = tyreAnalysis;
  const minHistOffset = historicalPoints.length > 0
    ? -Math.min(6, historicalPoints.length)
    : 0;
  const histAligned = historicalPoints.slice(-6).map((pt, idx, arr) => ({
    offset: idx - arr.length,
    deltaMs: pt.deltaVsCurrentModelMs,
    lap: pt.lap,
  }));

  const allDeltas = [
    ...histAligned.map((h) => h.deltaMs),
    ...currentCurve.map((pt) => pt.deltaVsStartMs),
    ...candidateCurve.map((pt) => pt.deltaVsStartMs),
    0,
  ];
  const minDeltaMs = Math.min(-350, ...allDeltas);
  const maxDeltaMs = Math.max(1200, ...allDeltas);
  const spanMs = Math.max(450, maxDeltaMs - minDeltaMs);
  const totalSpanOffsets = Math.max(1, horizonLaps - minHistOffset);

  const renderTyreSvg = (compact: boolean) => {
    const svgW = compact ? 304 : 640;
    const svgH = compact ? 86 : 210;
    const padX = compact ? 28 : 42;
    const padY = 12;
    const plotW = svgW - padX * 2;
    const plotH = svgH - padY * 2;

    const toX = (offset: number) =>
      padX + ((offset - minHistOffset) / totalSpanOffsets) * plotW;
    const toY = (deltaMs: number) =>
      svgH - padY - ((deltaMs - minDeltaMs) / spanMs) * plotH;

    const currentCoords = currentCurve.map((pt) => ({
      x: toX(pt.lapOffset),
      y: toY(pt.deltaVsStartMs),
      pt,
    }));
    const candidateCoords = candidateCurve.map((pt) => ({
      x: toX(pt.lapOffset),
      y: toY(pt.deltaVsStartMs),
      pt,
    }));
    const currentPolyline = currentCoords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const candidatePolyline = candidateCoords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const yZero = toY(0);
    const xNow = toX(0);
    const firstCliffIdx = currentCurve.findIndex(
      (p) => p.cliffRisk === 'high' || p.cliffRisk === 'cliff',
    );
    const cliffZoneX =
      firstCliffIdx >= 0 ? currentCoords[firstCliffIdx]?.x ?? svgW - padX : null;

    return (
      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        className={compact ? 'deg-svg' : 'deg-svg-modal'}
        role="img"
        aria-label="轮胎历史清洁圈与未来留场换胎预测对比曲线"
      >
        {cliffZoneX !== null && (
          <rect
            x={cliffZoneX}
            y={padY}
            width={Math.max(4, svgW - padX - cliffZoneX)}
            height={plotH}
            fill="rgba(229, 57, 53, 0.16)"
          />
        )}
        <line
          x1={padX}
          y1={yZero}
          x2={svgW - padX}
          y2={yZero}
          stroke="#4B5668"
          strokeDasharray="3 2"
          strokeWidth="1"
        />
        <line
          x1={xNow}
          y1={padY}
          x2={xNow}
          y2={svgH - padY}
          stroke="#4E92DF"
          strokeDasharray="2 2"
          strokeWidth="1"
        />
        {histAligned.map((h) => (
          <circle
            key={`hist-${h.lap}`}
            cx={toX(h.offset)}
            cy={toY(h.deltaMs)}
            r={compact ? 2.2 : 3}
            fill={selectedSpec ? COMPOUND_META[selectedSpec.code].color : '#4E92DF'}
            opacity="0.72"
          />
        ))}
        {candidatePolyline && (
          <polyline
            fill="none"
            stroke={targetMeta.color}
            strokeWidth="1.9"
            strokeDasharray="4 2.5"
            points={candidatePolyline}
          />
        )}
        {currentPolyline && (
          <polyline
            fill="none"
            stroke={selectedSpec ? COMPOUND_META[selectedSpec.code].color : '#4E92DF'}
            strokeWidth="2.2"
            points={currentPolyline}
          />
        )}
        {currentCoords.map(({ x, y, pt }) => (
          <circle
            key={`cur-${pt.lapOffset}`}
            cx={x}
            cy={y}
            r={pt.lapOffset === 0 ? 3.4 : 2}
            fill={
              pt.cliffRisk === 'cliff' || pt.cliffRisk === 'high' ? '#E53935' : '#E4E7EC'
            }
          />
        ))}
        <text x={2} y={Math.max(padY + 6, Math.min(svgH - 4, yZero + 3))} fill="#8E9AAE" fontSize="8">
          0.0
        </text>
        <text x={2} y={padY + 6} fill="#8E9AAE" fontSize="8">
          +{(maxDeltaMs / 1000).toFixed(1)}s
        </text>
        <text x={2} y={svgH - padY} fill="#8E9AAE" fontSize="8">
          {(minDeltaMs / 1000).toFixed(1)}s
        </text>
        <text x={Math.max(padX, xNow - 9)} y={svgH - 1} fill="#82B8F5" fontSize="8">
          现在
        </text>
        <text x={svgW - padX - 24} y={svgH - 1} fill="#8E9AAE" fontSize="8">
          预测+{horizonLaps}L
        </text>
      </svg>
    );
  };

  const filteredRadio = [...curatedRadio]
    .reverse()
    .filter((msg) => radioFilter === 'all' || msg.category === radioFilter)
    .slice(0, 14);

  const showStrategy = mode === 'full' || mode === 'strategy';
  const showRadio = mode === 'full' || mode === 'radio';

  const wetCross = crossover.wetToInterThresholdPct;
  const dryCross = crossover.interToDryThresholdPct;
  const dryWidthPct = dryCross ?? 0;
  const interWidthPct =
    wetCross !== null ? Math.max(0, wetCross - dryWidthPct) : Math.max(0, 100 - dryWidthPct);

  const conflictPillMeta =
    dualPrediction?.conflictStatus === 'active_queue'
      ? { label: '工位排队中', tone: 'warn' }
      : dualPrediction?.conflictStatus === 'order_conflict'
        ? { label: '已排同圈冲突', tone: 'warn' }
        : dualPrediction?.conflictStatus === 'draft_conflict'
          ? { label: '草案同圈冲突', tone: 'warn' }
          : { label: '无工位冲突', tone: 'ok' };

  const fallbackOptions: PitWindowOption[] = [
    { pitInLaps: 0, label: '本圈停', valid: false, rejoinPosition: null, netGainVsStayOutMs: null, horizonLaps: 0, isRecommended: false },
    { pitInLaps: 1, label: '+1圈停', valid: false, rejoinPosition: null, netGainVsStayOutMs: null, horizonLaps: 0, isRecommended: false },
    { pitInLaps: 2, label: '+2圈停', valid: false, rejoinPosition: null, netGainVsStayOutMs: null, horizonLaps: 0, isRecommended: false },
  ];

  return (
    <section className="panel strategy-panel" aria-label="双车策略预测与图表分析">
      {showStrategy && (
        <>
          {/* Card 1: Dual-Car Prediction + Pit Window Strip + Shared Pit-Box Conflict */}
          <div className="strat-card" data-testid="pit-rejoin-card">
            <div className="strat-card-head" data-testid="dual-car-prediction-card">
              <strong>
                双车策略预测 · L{dualPrediction?.observedLap ?? observation.leaderLap}
              </strong>
              <span className={`pill ${isPredictionStale || !dualPrediction ? 'pill-warn' : 'pill-info'}`}>
                {!dualPrediction
                  ? '分支初始化中'
                  : isPredictionStale
                    ? `重算中 · 旧L${dualPrediction.observedLap}`
                    : `同源分支 · 视野${focusedPred?.horizonLaps ?? 5}L`}
              </span>
            </div>

            <div className="dual-pred-grid">
              <DriverPredictionTile
                slot="A"
                driverId={carAId}
                targetCompound={compA}
                prediction={dualPrediction?.carA ?? null}
                observation={observation}
                isFocused={selectedDriverId === carAId}
                onSelect={() => onSelectDriver(carAId)}
              />
              <DriverPredictionTile
                slot="B"
                driverId={carBId}
                targetCompound={compB}
                prediction={dualPrediction?.carB ?? null}
                observation={observation}
                isFocused={selectedDriverId === carBId}
                onSelect={() => onSelectDriver(carBId)}
              />
            </div>

            <div className="pit-window-strip" data-testid="pit-window-strip">
              {(focusedPred?.pitWindowComparison ?? fallbackOptions).map((opt) => {
                const gainSec =
                  opt.netGainVsStayOutMs !== null
                    ? (opt.netGainVsStayOutMs / 1000).toFixed(1)
                    : null;
                const gainSign =
                  opt.netGainVsStayOutMs !== null && opt.netGainVsStayOutMs > 0
                    ? '+'
                    : opt.netGainVsStayOutMs !== null && opt.netGainVsStayOutMs < 0
                      ? '−'
                      : '';
                const absGain =
                  opt.netGainVsStayOutMs !== null
                    ? Math.abs(opt.netGainVsStayOutMs / 1000).toFixed(1)
                    : null;
                return (
                  <div
                    key={opt.pitInLaps}
                    className={`pit-win-cell ${opt.isRecommended ? 'is-best' : ''} ${
                      !opt.valid ? 'is-disabled' : ''
                    }`}
                    title={
                      opt.reason ??
                      `${selectedCar?.driverCode ?? ''} 未来 ${opt.horizonLaps} 圈相对留场：+省时 / −耗时${
                        opt.usedDistanceApproximation ? '（含距离近似折算）' : ''
                      }`
                    }
                  >
                    <span className="pit-win-label">
                      {selectedCar?.driverCode} · {opt.label}
                    </span>
                    <strong
                      className={`mono pit-win-val ${
                        opt.netGainVsStayOutMs !== null && opt.netGainVsStayOutMs > 0
                          ? 'text-ok'
                          : 'muted-xs'
                      }`}
                    >
                      {opt.valid && absGain !== null && gainSec !== null
                        ? `${gainSign}${absGain}s · P${opt.rejoinPosition ?? '-'}`
                        : '—'}
                    </strong>
                  </div>
                );
              })}
            </div>

            <div
              className={`dual-conflict-bar ${
                conflictPillMeta.tone === 'warn' ? 'is-warning' : ''
              }`}
              data-testid="dual-conflict-bar"
            >
              <span className={`pill pill-${conflictPillMeta.tone}`}>
                {conflictPillMeta.label}
              </span>
              <span className="dual-conflict-text">
                {dualPrediction?.conflictSummary ?? '正在评估同圈进站排队与错峰方案...'}
              </span>
            </div>
          </div>

          {/* Card 2: Multi-Tab Analytics Suite */}
          <div className="strat-card" data-testid="tyre-strategy-chart">
            <div className="strat-card-head" data-testid="strategy-analytics-suite">
              <div className="radio-filter-row" role="tablist" aria-label="策略图表分析视图">
                {(
                  [
                    ['degradation', '胎耗预测'],
                    ['trace', '车距轨迹'],
                    ['pace', '比赛节奏'],
                    ['stints', '胎段历史'],
                    ['window', '进站窗口'],
                  ] as const
                ).map(([tabKey, tabLabel]) => (
                  <button
                    key={tabKey}
                    type="button"
                    role="tab"
                    aria-selected={analyticsTab === tabKey}
                    data-testid={`analytics-tab-${tabKey}`}
                    className={`btn-filter ${analyticsTab === tabKey ? 'active' : ''}`}
                    onClick={() => setAnalyticsTab(tabKey)}
                  >
                    {tabLabel}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn-filter"
                data-testid="expand-analytics-btn"
                onClick={() => setExpandedOpen(true)}
                title="打开高分辨率扩展分析面板"
              >
                放大台
              </button>
            </div>

            {analyticsTab === 'degradation' && (
              <>
                <div className="chart-subhead">
                  <span className="muted-xs">
                    {selectedCar?.driverCode} ({selectedCar?.tyreCompound}) 剩 {tyreAnalysis.remainingLifePct}% ·{' '}
                    <span className={`text-${thermalMeta.tone === 'info' ? 'ok' : thermalMeta.tone}`}>
                      {thermalMeta.label}
                    </span>
                    {tyreAnalysis.lapsToCliff !== null ? ` · 断崖${tyreAnalysis.lapsToCliff}L` : ''}
                  </span>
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
                      胎种表
                    </button>
                  </div>
                </div>

                {tyreViewTab === 'curves' ? (
                  <>
                    {renderTyreSvg(true)}
                    <div className="curve-legend muted-xs">
                      <span>
                        <i
                          className="legend-swatch"
                          style={{
                            background: selectedSpec
                              ? COMPOUND_META[selectedSpec.code].color
                              : '#4E92DF',
                          }}
                        />
                        实线=现用 {tyreAnalysis.currentCompound} (点=已发生清洁圈 n={historicalPoints.length})
                      </span>
                      <span>
                        <i
                          className="legend-swatch is-dashed"
                          style={{ borderColor: targetMeta.color }}
                        />
                        预测→{selectedCompound} (−更快/+更慢)
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="compound-table-wrap" data-testid="compound-strategy-table">
                    <table className="compound-table mono">
                      <thead>
                        <tr>
                          <th>胎</th>
                          <th>存</th>
                          <th>出站圈</th>
                          <th>稳态圈</th>
                          <th>寿命</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tyreAnalysis.compoundTable.map((row) => {
                          const meta = COMPOUND_META[row.compound];
                          return (
                            <tr
                              key={row.compound}
                              className={`${row.isOptimalNow ? 'is-optimal-comp' : ''} ${
                                row.compound === selectedCompound ? 'is-target-comp' : ''
                              }`}
                            >
                              <td>
                                <span
                                  className="tyre-badge-xs"
                                  style={{ backgroundColor: meta.color, color: meta.textColor }}
                                >
                                  {row.compound}
                                </span>
                              </td>
                              <td>{row.availableSets}</td>
                              <td>{formatLapTime(row.outLapTimeMs)}</td>
                              <td>{formatLapTime(row.steadyLapTimeMs)}</td>
                              <td>~{row.estimatedUsefulLaps}L</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="crossover-bar-wrap">
                  <div className="crossover-labels mono">
                    <span>干胎 {dryCross !== null ? `<${dryCross}%` : '无优'}</span>
                    <span>
                      半雨 {dryCross !== null ? `${dryCross}` : '0'}–{wetCross !== null ? `${wetCross}%` : '100%'}
                    </span>
                    <span>全雨 {wetCross !== null ? `>${wetCross}%` : '—'}</span>
                  </div>
                  <div className="crossover-track">
                    {dryWidthPct > 0 && (
                      <div className="crossover-zone-dry" style={{ width: `${dryWidthPct}%` }} />
                    )}
                    {interWidthPct > 0 && (
                      <div className="crossover-zone-inter" style={{ width: `${interWidthPct}%` }} />
                    )}
                    <div className="crossover-zone-wet" style={{ flex: 1 }} />
                    <div
                      className="crossover-needle"
                      style={{ left: `${Math.min(98, Math.max(2, crossover.currentWetnessPct))}%` }}
                      title={`当前湿度 ${crossover.currentWetnessPct}% · ${cliffMeta.label}`}
                    />
                  </div>
                  <div className="muted-xs crossover-explain">
                    {difficulty === 'casual' ? crossover.explanation : tyreAnalysis.modelNote}
                  </div>
                </div>
              </>
            )}

            {analyticsTab === 'trace' && (
              <RaceTraceChart
                observation={observation}
                dualPrediction={dualPrediction}
                referenceMode={traceRefMode}
                onChangeReferenceMode={setTraceRefMode}
                compact
              />
            )}

            {analyticsTab === 'pace' && <RacePaceChart observation={observation} compact />}

            {analyticsTab === 'stints' && <StintHistoryChart observation={observation} compact />}

            {analyticsTab === 'window' && (
              <div className="chart-block" data-testid="pit-window-matrix">
                <div className="chart-subhead">
                  <span className="muted-xs">
                    联合进站顺序与工位冲突（+省时 / −耗时）
                  </span>
                  <span className="muted-xs mono">
                    工位 {((focusedPred?.pitServiceMs ?? 2500) / 1000).toFixed(1)}s · 通道{' '}
                    {((focusedPred?.pitTransitLossMs ?? 8000) / 1000).toFixed(1)}s
                  </span>
                </div>
                <div className="compound-table-wrap">
                  <table className="compound-table mono">
                    <thead>
                      <tr>
                        <th>协同方案</th>
                        <th>出站 A / B</th>
                        <th>排队</th>
                        <th>净差</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(dualPrediction?.jointOptions ?? []).map((opt) => (
                        <tr
                          key={opt.planId}
                          className={
                            opt.planId === dualPrediction?.recommendedSequence
                              ? 'is-optimal-comp'
                              : ''
                          }
                        >
                          <td>{opt.label}</td>
                          <td>
                            P{opt.carARejoinPos ?? '-'} / P{opt.carBRejoinPos ?? '-'}
                          </td>
                          <td>{opt.queueWaitMs > 0 ? `+${(opt.queueWaitMs / 1000).toFixed(1)}s` : '0.0s'}</td>
                          <td
                            className={
                              opt.combinedTimeDeltaVsSameLapMs !== null &&
                              opt.combinedTimeDeltaVsSameLapMs > 0
                                ? 'text-ok'
                                : ''
                            }
                          >
                            {opt.combinedTimeDeltaVsSameLapMs !== null
                              ? `${opt.combinedTimeDeltaVsSameLapMs > 0 ? '+' : opt.combinedTimeDeltaVsSameLapMs < 0 ? '−' : ''}${Math.abs(opt.combinedTimeDeltaVsSameLapMs / 1000).toFixed(1)}s`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="muted-xs crossover-explain">
                  {dualPrediction?.conflictSummary ?? '暂无联合分析数据'}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {showRadio && (
        <div className="strat-card radio-card">
          <div className="strat-card-head">
            <strong>
              关键电台 <small className="muted-xs">({internalEventCount}内部日志)</small>
            </strong>
            <div className="radio-filter-row">
              {(
                [
                  ['all', '全部'],
                  ['race_control', '赛控'],
                  ['player', '我方'],
                  ['rival', '对手'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  data-testid={`radio-filter-${key}`}
                  className={`btn-filter ${radioFilter === key ? 'active' : ''}`}
                  onClick={() => setRadioFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="pit-box-inline mono">
            <span>
              工位：
              {observation.pitBoxStatus.occupiedByDriverId
                ? `占用 (${observation.pitBoxStatus.occupiedByDriverId})`
                : '空闲'}
            </span>
            <span>
              降雨 {Math.round(observation.weather.rainIntensity * 100)}% · 赛温{' '}
              {observation.weather.trackTempC.toFixed(1)}°C
            </span>
          </div>

          <ul className="radio-list" data-testid="radio-list">
            {filteredRadio.length === 0 ? (
              <li className="radio-empty muted-xs">
                当前无高优策略事件（常规过段计时已静默归档）。
              </li>
            ) : (
              filteredRadio.map((evt) => (
                <li key={evt.id} className={`radio-item sev-${evt.severity}`}>
                  <span className="mono radio-time">{formatRaceClock(evt.simulationTimeMs)}</span>
                  <span className={`radio-tag tag-${evt.category}`}>{evt.tag}</span>
                  <span className="radio-msg">{evt.message}</span>
                </li>
              ))
            )}
          </ul>
        </div>
      )}

      {expandedOpen && (
        <div
          className="analytics-modal-backdrop"
          data-testid="expanded-analytics-modal"
          onClick={() => setExpandedOpen(false)}
        >
          <div className="analytics-modal" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <h2>
                放大策略分析台 · L{observation.leaderLap}/{observation.scheduledLaps}
              </h2>
              <button
                type="button"
                className="btn-control"
                data-testid="close-analytics-btn"
                onClick={() => setExpandedOpen(false)}
              >
                关闭
              </button>
            </div>
            <div className="analytics-modal-grid">
              <div className="strat-card">
                <strong>车距轨迹（相对 {traceRefMode === 'leader' ? '领跑' : traceRefMode}）</strong>
                <RaceTraceChart
                  observation={observation}
                  dualPrediction={dualPrediction}
                  referenceMode={traceRefMode}
                  onChangeReferenceMode={setTraceRefMode}
                  compact={false}
                />
              </div>
              <div className="strat-card">
                <strong>比赛节奏（5 圈清洁圈中位数）</strong>
                <RacePaceChart observation={observation} compact={false} />
              </div>
              <div className="strat-card">
                <strong>轮胎衰减与候选胎预测（{selectedCar?.driverCode} → {selectedCompound}）</strong>
                {renderTyreSvg(false)}
              </div>
              <div className="strat-card">
                <strong>全场前列胎段历史</strong>
                <StintHistoryChart observation={observation} compact={false} />
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
