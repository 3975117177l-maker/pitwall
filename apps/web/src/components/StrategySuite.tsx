import type {
  GameDifficulty,
  PitRejoinPrediction,
  PlayerObservation,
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

interface StrategySuiteProps {
  observation: PlayerObservation;
  difficulty: GameDifficulty;
  selectedDriverId: string;
  selectedCompound: TyreCompound;
  pitPrediction: PitRejoinPrediction;
  crossover: TyreCrossoverSummary;
  tyreAnalysis: TyreStrategyAnalysis;
  curatedRadio: CuratedRadioMessage[];
  internalEventCount: number;
  mode?: 'full' | 'strategy' | 'radio';
}

export function StrategySuite({
  observation,
  difficulty,
  selectedDriverId,
  selectedCompound,
  pitPrediction,
  crossover,
  tyreAnalysis,
  curatedRadio,
  internalEventCount,
  mode = 'full',
}: StrategySuiteProps) {
  const [radioFilter, setRadioFilter] = useState<'all' | 'race_control' | 'player' | 'rival'>('all');
  const [tyreViewTab, setTyreViewTab] = useState<'curves' | 'table'>('curves');

  const selectedCar =
    observation.cars.find((c) => c.driverId === selectedDriverId) ??
    observation.cars.find((c) => c.isPlayer);

  const selectedSpec = selectedCar ? observation.compounds[selectedCar.tyreCompound] : undefined;
  const targetMeta = COMPOUND_META[selectedCompound];
  const cliffMeta = selectedCar ? CLIFF_RISK_META[selectedCar.tyreCliffRisk] : CLIFF_RISK_META.low;
  const thermalMeta = THERMAL_ZONE_META[tyreAnalysis.thermalZone];

  // Build dual-curve SVG coordinates around common 0.0s baseline (supports signed negative warmup gain!)
  const { currentCurve, candidateCurve, horizonLaps } = tyreAnalysis;
  const allDeltas = [
    ...currentCurve.map((pt) => pt.deltaVsStartMs),
    ...candidateCurve.map((pt) => pt.deltaVsStartMs),
    0,
  ];
  const minDeltaMs = Math.min(-250, ...allDeltas);
  const maxDeltaMs = Math.max(1200, ...allDeltas);
  const spanMs = Math.max(400, maxDeltaMs - minDeltaMs);

  const svgW = 296;
  const svgH = 74;
  const padX = 22;
  const padY = 10;
  const plotW = svgW - padX * 2;
  const plotH = svgH - padY * 2;

  const toX = (lapOffset: number) =>
    padX + (lapOffset / Math.max(1, horizonLaps)) * plotW;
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

  const firstCliffIdx = currentCurve.findIndex(
    (p) => p.cliffRisk === 'high' || p.cliffRisk === 'cliff',
  );
  const cliffZoneX =
    firstCliffIdx >= 0 ? currentCoords[firstCliffIdx]?.x ?? svgW - padX : null;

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

  return (
    <section className="panel strategy-panel" aria-label="策略分析与赛事电台">
      {showStrategy && (
        <>
          {/* Card 1: Pit Rejoin Prediction + Timing Window Comparison */}
          <div className="strat-card" data-testid="pit-rejoin-card">
            <div className="strat-card-head">
              <strong>
                出站预测 · {selectedCar?.driverCode ?? '--'} → {targetMeta.shortLabel}
              </strong>
              <span className={`pill ${pitPrediction.valid ? 'pill-info' : 'pill-warn'}`}>
                {pitPrediction.valid ? '同源分支预测' : '预测不可用'}
              </span>
            </div>

            <div className="rejoin-kpi-grid">
              <div className="rejoin-kpi">
                <span className="muted-xs">预计出站名次</span>
                <strong className="mono kpi-big">
                  {pitPrediction.valid ? (
                    <>
                      P{pitPrediction.estimatedRejoinPosition}
                      <small className="muted-xs">
                        {' '}
                        (P{pitPrediction.rejoinPositionRange[0]}–P{pitPrediction.rejoinPositionRange[1]})
                      </small>
                    </>
                  ) : (
                    '—'
                  )}
                </strong>
              </div>
              <div className="rejoin-kpi">
                <span className="muted-xs">进站净损失</span>
                <strong className="mono">
                  {pitPrediction.valid
                    ? `${(pitPrediction.estimatedPitLossMs / 1000).toFixed(1)}s`
                    : '—'}
                </strong>
              </div>
              <div className="rejoin-kpi">
                <span className="muted-xs">热稳态 / 出站圈差</span>
                <strong
                  className={`mono ${
                    pitPrediction.projectedLapPaceDeltaMs <= 0 ? 'text-ok' : 'text-warn'
                  }`}
                >
                  {pitPrediction.projectedLapPaceDeltaMs <= 0 ? '' : '+'}
                  {(pitPrediction.projectedLapPaceDeltaMs / 1000).toFixed(2)}s
                  <small className="muted-xs">
                    {' '}
                    / {pitPrediction.outLapPaceDeltaMs <= 0 ? '' : '+'}
                    {(pitPrediction.outLapPaceDeltaMs / 1000).toFixed(1)}s
                  </small>
                </strong>
              </div>
              <div className="rejoin-kpi">
                <span className="muted-xs">出站前车窗</span>
                <strong className="mono">
                  {!pitPrediction.valid
                    ? '—'
                    : pitPrediction.nearbyAheadDriverCode
                      ? `${pitPrediction.nearbyAheadDriverCode} +${((pitPrediction.gapAheadMs ?? 0) / 1000).toFixed(1)}s`
                      : '领跑干净空气'}
                </strong>
              </div>
            </div>

            <div className="pit-window-strip" data-testid="pit-window-strip">
              {pitPrediction.pitWindowComparison.map((opt) => {
                const gainSec =
                  opt.netGainVsStayOutMs !== null
                    ? (opt.netGainVsStayOutMs / 1000).toFixed(1)
                    : null;
                const gainSign =
                  opt.netGainVsStayOutMs !== null && opt.netGainVsStayOutMs > 0 ? '+' : '';
                return (
                  <div
                    key={opt.pitInLaps}
                    className={`pit-win-cell ${opt.isRecommended ? 'is-best' : ''} ${
                      !opt.valid ? 'is-disabled' : ''
                    }`}
                    title={opt.reason ?? `未来 ${opt.horizonLaps} 圈相对留场时间收益`}
                  >
                    <span className="pit-win-label">{opt.label}</span>
                    <strong
                      className={`mono pit-win-val ${
                        opt.netGainVsStayOutMs !== null && opt.netGainVsStayOutMs > 0
                          ? 'text-ok'
                          : 'muted-xs'
                      }`}
                    >
                      {opt.valid && gainSec !== null
                        ? `${gainSign}${gainSec}s · P${opt.rejoinPosition ?? '-'}`
                        : '—'}
                    </strong>
                  </div>
                );
              })}
            </div>

            <div
              className={`rejoin-note ${
                !pitPrediction.valid || pitPrediction.doubleStackWarning ? 'is-warning' : ''
              }`}
            >
              {pitPrediction.invalidReason ?? pitPrediction.note}
            </div>
          </div>

          {/* Card 2: Dual-Curve Tyre Degradation + 5-Compound Table + Crossover */}
          <div className="strat-card" data-testid="tyre-strategy-chart">
            <div className="strat-card-head">
              <strong>
                胎况与策略 · {selectedCar?.driverCode} ({selectedCar?.tyreCompound}) 剩{' '}
                {tyreAnalysis.remainingLifePct}%
              </strong>
              <div className="tyre-head-actions">
                <span className={`pill pill-${thermalMeta.tone}`} title={`当前风险：${cliffMeta.label}`}>
                  {thermalMeta.label}
                  {tyreAnalysis.lapsToCliff !== null ? ` · 崖${tyreAnalysis.lapsToCliff}L` : ''}
                </span>
                <div className="radio-filter-row" role="tablist" aria-label="轮胎分析视图切换">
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
            </div>

            {tyreViewTab === 'curves' ? (
              <>
                <svg
                  viewBox={`0 0 ${svgW} ${svgH}`}
                  className="deg-svg"
                  role="img"
                  aria-label="当前胎与候选胎未来圈速衰减与升温对比曲线"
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
                    x1={padX}
                    y1={padY}
                    x2={padX}
                    y2={svgH - padY}
                    stroke="#343D4B"
                    strokeWidth="1"
                  />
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
                      r={pt.lapOffset === 0 ? 3.2 : 2}
                      fill={
                        pt.cliffRisk === 'cliff' || pt.cliffRisk === 'high' ? '#E53935' : '#E4E7EC'
                      }
                    />
                  ))}
                  <text x={2} y={Math.max(padY + 6, Math.min(svgH - 4, yZero + 3))} fill="#8E9AAE" fontSize="8">
                    0.0
                  </text>
                  <text x={padX} y={svgH - 1} fill="#8E9AAE" fontSize="8">
                    当前
                  </text>
                  <text x={svgW - padX - 20} y={svgH - 1} fill="#8E9AAE" fontSize="8">
                    +{horizonLaps}圈
                  </text>
                  <text x={padX + 4} y={padY + 6} fill="#8E9AAE" fontSize="8">
                    +{(maxDeltaMs / 1000).toFixed(1)}s
                  </text>
                </svg>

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
                    现用 {tyreAnalysis.currentCompound}
                  </span>
                  <span>
                    <i
                      className="legend-swatch is-dashed"
                      style={{ borderColor: targetMeta.color }}
                    />
                    候选 {selectedCompound}（含出站升温）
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
                  title={`当前湿度 ${crossover.currentWetnessPct}%`}
                />
              </div>
              <div className="muted-xs crossover-explain">
                {difficulty === 'casual' ? crossover.explanation : tyreAnalysis.modelNote}
              </div>
            </div>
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
    </section>
  );
}
