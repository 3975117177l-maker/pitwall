import type {
  GameDifficulty,
  PitRejoinPrediction,
  PlayerObservation,
  TyreCompound,
  TyreCrossoverSummary,
  TyreDegCurvePoint,
} from '@pitwall/contracts';
import { useState } from 'react';
import { CLIFF_RISK_META, COMPOUND_META, formatRaceClock } from './format.js';

interface StrategySuiteProps {
  observation: PlayerObservation;
  difficulty: GameDifficulty;
  selectedDriverId: string;
  selectedCompound: TyreCompound;
  pitPrediction: PitRejoinPrediction;
  crossover: TyreCrossoverSummary;
  degCurve: TyreDegCurvePoint[];
  mode?: 'full' | 'strategy' | 'radio';
}

export function StrategySuite({
  observation,
  difficulty,
  selectedDriverId,
  selectedCompound,
  pitPrediction,
  crossover,
  degCurve,
  mode = 'full',
}: StrategySuiteProps) {
  const [radioFilter, setRadioFilter] = useState<'all' | 'race_control' | 'player'>('all');
  const selectedCar =
    observation.cars.find((c) => c.driverId === selectedDriverId) ??
    observation.cars.find((c) => c.isPlayer);

  const selectedSpec = selectedCar ? observation.compounds[selectedCar.tyreCompound] : undefined;
  const targetMeta = COMPOUND_META[selectedCompound];
  const cliffMeta = selectedCar ? CLIFF_RISK_META[selectedCar.tyreCliffRisk] : CLIFF_RISK_META.low;

  // Build SVG coordinates for Tyre Deg Curve (0..8 laps ahead)
  const baseLap = degCurve[0]?.projectedLapTimeMs ?? 80000;
  const maxDeltaMs = Math.max(
    1800,
    ...degCurve.map((pt) => Math.max(0, pt.projectedLapTimeMs - baseLap)),
  );
  const svgW = 296;
  const svgH = 88;
  const padX = 18;
  const padY = 12;
  const plotW = svgW - padX * 2;
  const plotH = svgH - padY * 2;

  const curveCoords = degCurve.map((pt, idx) => {
    const x = padX + (idx / Math.max(1, degCurve.length - 1)) * plotW;
    const delta = Math.max(0, pt.projectedLapTimeMs - baseLap);
    const y = svgH - padY - (delta / maxDeltaMs) * plotH;
    return { x, y, pt };
  });

  const polylineStr = curveCoords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const firstCliffIdx = degCurve.findIndex(
    (p) => p.cliffRisk === 'high' || p.cliffRisk === 'cliff',
  );
  const cliffZoneX =
    firstCliffIdx >= 0 ? curveCoords[firstCliffIdx]?.x ?? svgW - padX : null;

  const playerIds = new Set(observation.cars.filter((c) => c.isPlayer).map((c) => c.driverId));
  const filteredEvents = [...observation.recentEvents]
    .reverse()
    .filter((evt) => {
      if (radioFilter === 'race_control') {
        return (
          evt.type === 'LOCAL_FLAG_CHANGED' ||
          evt.type === 'GLOBAL_PHASE_CHANGED' ||
          evt.type === 'WEATHER_CHANGED' ||
          evt.type === 'SC_RESTART' ||
          evt.type === 'CHECKERED_FLAG'
        );
      }
      if (radioFilter === 'player') {
        return evt.driverId ? playerIds.has(evt.driverId) : false;
      }
      return true;
    })
    .slice(0, 12);

  const showStrategy = mode === 'full' || mode === 'strategy';
  const showRadio = mode === 'full' || mode === 'radio';

  return (
    <section className="panel strategy-panel" aria-label="策略分析与赛事电台">
      {showStrategy && (
        <>
          {/* Card 1: Pit Rejoin Prediction */}
          <div className="strat-card" data-testid="pit-rejoin-card">
            <div className="strat-card-head">
              <strong>
                出站预测 · {selectedCar?.driverCode ?? '--'} → {targetMeta.shortLabel}
              </strong>
              <span className={`pill ${pitPrediction.valid ? 'pill-info' : 'pill-warn'}`}>
                {pitPrediction.valid ? '模型分支估算' : '预测不可用'}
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
                <span className="muted-xs">换胎圈速差</span>
                <strong
                  className={`mono ${
                    pitPrediction.projectedLapPaceDeltaMs <= 0 ? 'text-ok' : 'text-warn'
                  }`}
                >
                  {pitPrediction.projectedLapPaceDeltaMs <= 0 ? '' : '+'}
                  {(pitPrediction.projectedLapPaceDeltaMs / 1000).toFixed(2)}s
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

            <div
              className={`rejoin-note ${
                !pitPrediction.valid || pitPrediction.doubleStackWarning ? 'is-warning' : ''
              }`}
            >
              {pitPrediction.invalidReason ?? pitPrediction.note}
            </div>
          </div>

          {/* Card 2: Tyre Degradation Curve & Crossover */}
          <div className="strat-card" data-testid="tyre-strategy-chart">
            <div className="strat-card-head">
              <strong>
                轮胎衰减与交叉点 · {selectedCar?.driverCode} ({selectedCar?.tyreCompound})
              </strong>
              <span className={`pill pill-${cliffMeta.tone}`}>
                胎温 {Math.round((selectedCar?.tyreTemperatureNorm ?? 1) * 100)}% · {cliffMeta.label}
              </span>
            </div>

            <svg
              viewBox={`0 0 ${svgW} ${svgH}`}
              className="deg-svg"
              role="img"
              aria-label="未来 8 圈轮胎衰减单圈损失曲线"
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
                y1={svgH - padY}
                x2={svgW - padX}
                y2={svgH - padY}
                stroke="#343D4B"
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
              {polylineStr && (
                <polyline
                  fill="none"
                  stroke={selectedSpec ? COMPOUND_META[selectedSpec.code].color : '#4E92DF'}
                  strokeWidth="2.2"
                  points={polylineStr}
                />
              )}
              {curveCoords.map(({ x, y, pt }) => (
                <circle
                  key={pt.lapOffset}
                  cx={x}
                  cy={y}
                  r={pt.lapOffset === 0 ? 3.5 : 2.2}
                  fill={
                    pt.cliffRisk === 'cliff' || pt.cliffRisk === 'high' ? '#E53935' : '#E4E7EC'
                  }
                />
              ))}
              <text x={padX} y={svgH - 2} fill="#8E9AAE" fontSize="8.5">
                当前
              </text>
              <text x={svgW - padX - 18} y={svgH - 2} fill="#8E9AAE" fontSize="8.5">
                +8圈
              </text>
              <text x={padX + 4} y={padY + 7} fill="#8E9AAE" fontSize="8.5">
                +{(maxDeltaMs / 1000).toFixed(1)}s/圈
              </text>
            </svg>

            <div className="crossover-bar-wrap">
              <div className="crossover-labels mono">
                <span>干胎 &lt;{crossover.interToDryThresholdPct}%</span>
                <span>半雨 {crossover.interToDryThresholdPct}–{crossover.wetToInterThresholdPct}%</span>
                <span>全雨 &gt;{crossover.wetToInterThresholdPct}%</span>
              </div>
              <div className="crossover-track">
                <div
                  className="crossover-zone-dry"
                  style={{ width: `${crossover.interToDryThresholdPct}%` }}
                />
                <div
                  className="crossover-zone-inter"
                  style={{
                    width: `${Math.max(0, crossover.wetToInterThresholdPct - crossover.interToDryThresholdPct)}%`,
                  }}
                />
                <div className="crossover-zone-wet" style={{ flex: 1 }} />
                <div
                  className="crossover-needle"
                  style={{ left: `${Math.min(98, Math.max(2, crossover.currentWetnessPct))}%` }}
                  title={`当前湿度 ${crossover.currentWetnessPct}%`}
                />
              </div>
              {difficulty === 'casual' && (
                <div className="muted-xs crossover-explain">{crossover.explanation}</div>
              )}
            </div>
          </div>
        </>
      )}

      {showRadio && (
        <div className="strat-card radio-card">
          <div className="strat-card-head">
            <strong>赛事与车队无线电</strong>
            <div className="radio-filter-row">
              {(
                [
                  ['all', '全部'],
                  ['race_control', '赛控'],
                  ['player', '我方'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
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
            {filteredEvents.map((evt) => (
              <li key={evt.id} className="radio-item">
                <span className="mono radio-time">{formatRaceClock(evt.simulationTimeMs)}</span>
                <span className="radio-msg">{evt.message}</span>
              </li>
            ))}
            {filteredEvents.length === 0 && (
              <li className="radio-item muted-sm">暂无符合筛选条件的无线电回传…</li>
            )}
          </ul>
        </div>
      )}
    </section>
  );
}
