import type {
  DualCarStrategyPrediction,
  PlayerObservation,
  RacePaceData,
  RaceTraceData,
  RaceTraceReferenceMode,
  StintHistoryData,
} from '@pitwall/contracts';
import {
  buildRacePaceData,
  buildRaceTraceData,
  buildStintHistoryData,
} from '@pitwall/strategy-analysis';
import { useState } from 'react';
import { COMPOUND_META } from './format.js';

export function RaceTraceChart({
  observation,
  dualPrediction,
  referenceMode,
  onChangeReferenceMode,
  compact = true,
}: {
  observation: PlayerObservation;
  dualPrediction?: DualCarStrategyPrediction | null;
  referenceMode: RaceTraceReferenceMode;
  onChangeReferenceMode: (mode: RaceTraceReferenceMode) => void;
  compact?: boolean;
}) {
  const [hoverLap, setHoverLap] = useState<number | null>(null);
  const data: RaceTraceData = buildRaceTraceData(observation, referenceMode, dualPrediction);
  const svgW = compact ? 304 : 640;
  const svgH = compact ? 104 : 230;
  const padL = 34;
  const padR = 14;
  const padT = 12;
  const padB = 20;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const allVals = data.series.flatMap((s) => [
    ...s.points.map((p) => p.deltaVsRefSec),
    ...(s.predictedPitPoints ?? []).map((p) => p.deltaVsRefSec),
  ]);
  const minVal = Math.min(-3, ...allVals);
  const maxVal = Math.max(3, ...allVals);
  const spanVal = Math.max(4, maxVal - minVal);
  const lapSpan = Math.max(1, data.maxLap - data.minLap);

  const toX = (lap: number) => padL + ((lap - data.minLap) / lapSpan) * plotW;
  const toY = (val: number) => svgH - padB - ((val - minVal) / spanVal) * plotH;
  const yZero = toY(0);

  const playerIds = observation.cars.filter((c) => c.isPlayer).map((c) => c.driverId);
  const effectiveHoverLap =
    hoverLap !== null && hoverLap >= data.minLap && hoverLap <= data.maxLap ? hoverLap : null;

  return (
    <div className="chart-block" data-testid="race-trace-chart">
      <div className="chart-subhead">
        <span className="muted-xs">
          基准：{data.referenceLabel} · <strong>+领先↑ / −落后↓ (s)</strong>
        </span>
        <div className="radio-filter-row" role="group" aria-label="车距轨迹参照车">
          {(
            [
              ['leader', '领跑'],
              ['carA', 'A车'],
              ['carB', 'B车'],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              data-testid={`trace-ref-${mode}`}
              className={`btn-filter ${referenceMode === mode ? 'active' : ''}`}
              onClick={() => onChangeReferenceMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        className={compact ? 'deg-svg-tall' : 'deg-svg-modal'}
        role="img"
        aria-label="相对参考车圈差与进站轨迹图"
        onMouseLeave={() => setHoverLap(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * svgW;
          const lap = Math.round(data.minLap + ((x - padL) / Math.max(1, plotW)) * lapSpan);
          setHoverLap(Math.max(data.minLap, Math.min(data.maxLap, lap)));
        }}
      >
        {data.flagSpans.map((span, idx) => {
          const x1 = toX(Math.max(data.minLap, span.startLap - 0.5));
          const x2 = toX(Math.min(data.maxLap, span.endLap + 0.5));
          return (
            <rect
              key={`flag-${idx}`}
              x={x1}
              y={padT}
              width={Math.max(3, x2 - x1)}
              height={plotH}
              fill={span.type === 'red_flag' ? 'rgba(229,57,53,0.16)' : 'rgba(244,203,89,0.12)'}
            />
          );
        })}

        <line
          x1={padL}
          y1={yZero}
          x2={svgW - padR}
          y2={yZero}
          stroke="#5A667B"
          strokeDasharray="3 2"
          strokeWidth="1"
        />
        <line
          x1={toX(Math.min(data.maxLap, Math.max(data.minLap, data.observedUpToLap)))}
          y1={padT}
          x2={toX(Math.min(data.maxLap, Math.max(data.minLap, data.observedUpToLap)))}
          y2={svgH - padB}
          stroke="#4E92DF"
          strokeDasharray="2 2"
          strokeWidth="1"
        />

        {data.series.map((s, sIdx) => {
          const stroke =
            s.driverId === playerIds[0]
              ? '#E53935'
              : s.driverId === playerIds[1]
                ? '#F4CB59'
                : s.teamColor || (sIdx % 2 === 0 ? '#5BB7F0' : '#8E9AAE');
          const histPts = s.points.map((p) => `${toX(p.lap).toFixed(1)},${toY(p.deltaVsRefSec).toFixed(1)}`).join(' ');
          const predPts = (s.predictedPitPoints ?? [])
            .map((p) => `${toX(p.lap).toFixed(1)},${toY(p.deltaVsRefSec).toFixed(1)}`)
            .join(' ');
          return (
            <g key={s.driverId}>
              {predPts && (
                <polyline
                  fill="none"
                  stroke={stroke}
                  strokeWidth={1.6}
                  strokeDasharray="3.5 2.5"
                  opacity="0.85"
                  points={predPts}
                />
              )}
              {histPts && (
                <polyline
                  fill="none"
                  stroke={stroke}
                  strokeWidth={s.isPlayer ? 2.2 : 1.2}
                  opacity={s.isPlayer ? 1 : 0.72}
                  points={histPts}
                />
              )}
              {s.points
                .filter((p) => p.isPitLap)
                .map((p) => (
                  <circle
                    key={`${s.driverId}-pit-${p.lap}`}
                    cx={toX(p.lap)}
                    cy={toY(p.deltaVsRefSec)}
                    r={compact ? 3 : 4}
                    fill={stroke}
                    stroke="#0D1016"
                    strokeWidth="1"
                  />
                ))}
            </g>
          );
        })}

        {effectiveHoverLap !== null && (
          <line
            x1={toX(effectiveHoverLap)}
            y1={padT}
            x2={toX(effectiveHoverLap)}
            y2={svgH - padB}
            stroke="#FFFFFF"
            strokeWidth="0.9"
            opacity="0.45"
          />
        )}

        <text x={3} y={padT + 6} fill="#8E9AAE" fontSize="8">
          +{maxVal.toFixed(0)}s
        </text>
        <text x={3} y={Math.max(padT + 14, Math.min(svgH - padB - 2, yZero + 3))} fill="#C2CAD6" fontSize="8">
          0.0
        </text>
        <text x={3} y={svgH - padB} fill="#8E9AAE" fontSize="8">
          {minVal.toFixed(0)}s
        </text>
        <text x={padL} y={svgH - 4} fill="#8E9AAE" fontSize="8">
          L{data.minLap}
        </text>
        <text x={svgW - padR - 22} y={svgH - 4} fill="#8E9AAE" fontSize="8">
          L{data.maxLap}
        </text>
      </svg>

      <div className="curve-legend muted-xs">
        <span>
          实线=已完赛轨迹(截至L{data.observedUpToLap}) · 虚线=进站预测走向
        </span>
        {effectiveHoverLap !== null && (
          <span className="mono">
            L{effectiveHoverLap}:{' '}
            {data.series
              .filter((s) => s.isPlayer)
              .map((s) => {
                const pt =
                  s.points.find((p) => p.lap === effectiveHoverLap) ??
                  s.predictedPitPoints?.find((p) => p.lap === effectiveHoverLap);
                return pt
                  ? `${s.driverCode} ${pt.deltaVsRefSec >= 0 ? '+' : ''}${pt.deltaVsRefSec.toFixed(1)}s`
                  : null;
              })
              .filter(Boolean)
              .join(' · ')}
          </span>
        )}
      </div>
    </div>
  );
}

export function RacePaceChart({
  observation,
  compact = true,
}: {
  observation: PlayerObservation;
  compact?: boolean;
}) {
  const data: RacePaceData = buildRacePaceData(observation);
  const svgW = compact ? 304 : 640;
  const svgH = compact ? 104 : 230;
  const padL = 38;
  const padR = 14;
  const padT = 12;
  const padB = 20;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const allPts = data.series.flatMap((s) => s.points);
  const laps = allPts.map((p) => p.lap);
  const minLap = laps.length > 0 ? Math.min(...laps) : observation.leaderLap;
  const maxLap = laps.length > 0 ? Math.max(...laps) : observation.leaderLap + 1;
  const lapSpan = Math.max(1, maxLap - minLap);

  const times = allPts.map((p) => p.lapTimeSec);
  const medianOrFallback = times.length > 0 ? [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)]! : 80;
  const minSec = times.length > 0 ? Math.max(30, Math.min(...times) - 0.8) : medianOrFallback - 2;
  const maxSec = times.length > 0 ? Math.min(minSec + 22, Math.max(...times) + 0.8) : medianOrFallback + 4;
  const secSpan = Math.max(2, maxSec - minSec);

  const toX = (lap: number) => padL + ((lap - minLap) / lapSpan) * plotW;
  const toY = (sec: number) =>
    svgH - padB - ((Math.min(maxSec, Math.max(minSec, sec)) - minSec) / secSpan) * plotH;

  const playerIds = observation.cars.filter((c) => c.isPlayer).map((c) => c.driverId);

  return (
    <div className="chart-block" data-testid="race-pace-chart">
      <div className="chart-subhead">
        <span className="muted-xs">
          圈速分布与5圈清洁中位数 · <strong>向上更慢 (s/圈)</strong>
        </span>
        <span className="muted-xs mono">
          {data.series
            .filter((s) => s.isPlayer)
            .map(
              (s) =>
                `${s.driverCode} n=${s.cleanSampleCount}${
                  s.latestMedianSec !== null ? ` (${s.latestMedianSec.toFixed(1)}s)` : ''
                }`,
            )
            .join(' · ')}
        </span>
      </div>

      {allPts.length === 0 ? (
        <div className="chart-empty muted-xs">
          等待首圈实模拟过线后绘制比赛节奏散点（接管快照不混入清洁配速统计）。
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className={compact ? 'deg-svg-tall' : 'deg-svg-modal'}
          role="img"
          aria-label="车手单圈圈速与5圈清洁配速中位数图"
        >
          <line x1={padL} y1={padT} x2={padL} y2={svgH - padB} stroke="#343D4B" strokeWidth="1" />
          <line x1={padL} y1={svgH - padB} x2={svgW - padR} y2={svgH - padB} stroke="#343D4B" strokeWidth="1" />

          {data.series.map((s) => {
            const lineStroke =
              s.driverId === playerIds[0]
                ? '#E53935'
                : s.driverId === playerIds[1]
                  ? '#F4CB59'
                  : '#5BB7F0';
            const medPts = s.points
              .filter((p) => p.rollingMedianSec !== null)
              .map((p) => `${toX(p.lap).toFixed(1)},${toY(p.rollingMedianSec!).toFixed(1)}`)
              .join(' ');
            return (
              <g key={s.driverId}>
                {s.points.map((p) => {
                  const compColor = COMPOUND_META[p.compound]?.color ?? '#8E9AAE';
                  return (
                    <circle
                      key={`${s.driverId}-${p.lap}`}
                      cx={toX(p.lap)}
                      cy={toY(p.lapTimeSec)}
                      r={p.isValidCleanLap ? (compact ? 2.4 : 3.2) : (compact ? 2 : 2.6)}
                      fill={p.isValidCleanLap ? compColor : 'transparent'}
                      stroke={compColor}
                      strokeWidth={p.isValidCleanLap ? 0.5 : 1}
                      opacity={p.isValidCleanLap ? 0.9 : 0.45}
                    />
                  );
                })}
                {medPts && (
                  <polyline
                    fill="none"
                    stroke={lineStroke}
                    strokeWidth={s.isPlayer ? 2.0 : 1.3}
                    points={medPts}
                  />
                )}
              </g>
            );
          })}

          <text x={3} y={padT + 6} fill="#8E9AAE" fontSize="8">
            {maxSec.toFixed(1)}s
          </text>
          <text x={3} y={svgH - padB} fill="#8E9AAE" fontSize="8">
            {minSec.toFixed(1)}s
          </text>
          <text x={padL} y={svgH - 4} fill="#8E9AAE" fontSize="8">
            L{minLap}
          </text>
          <text x={svgW - padR - 22} y={svgH - 4} fill="#8E9AAE" fontSize="8">
            L{maxLap}
          </text>
        </svg>
      )}

      <div className="curve-legend muted-xs">
        <span>实心=清洁圈 · 空心=进出站/黄红安全车圈(已剔除中位数)</span>
      </div>
    </div>
  );
}

export function StintHistoryChart({
  observation,
  compact = true,
}: {
  observation: PlayerObservation;
  compact?: boolean;
}) {
  const data: StintHistoryData = buildStintHistoryData(observation);
  const rowsToShow = compact ? data.rows.slice(0, 5) : data.rows;
  const totalLaps = Math.max(1, data.scheduledLaps);

  return (
    <div className="chart-block" data-testid="stint-history-chart">
      <div className="chart-subhead">
        <span className="muted-xs">
          胎段历史 (L1–L{totalLaps}) · 当前 L{data.currentLap}
        </span>
        <span className="muted-xs">条纹=接管前已有胎段 · 虚线=已计划进站</span>
      </div>

      <div className="stint-rows">
        {rowsToShow.map((row) => (
          <div key={row.driverId} className={`stint-row ${row.isPlayer ? 'is-player' : ''}`}>
            <span className="stint-driver mono">
              P{row.position} {row.driverCode}
            </span>
            <div className="stint-track">
              {data.flagSpans.map((span, idx) => (
                <div
                  key={`span-${idx}`}
                  className={`stint-flag-band type-${span.type}`}
                  style={{
                    left: `${((span.startLap - 1) / totalLaps) * 100}%`,
                    width: `${Math.max(2, ((span.endLap - span.startLap + 1) / totalLaps) * 100)}%`,
                  }}
                />
              ))}
              {row.stints.map((stint) => {
                const leftPct = ((Math.max(1, stint.startLap) - 1) / totalLaps) * 100;
                const lapLen = Math.max(1, stint.endLap - Math.max(1, stint.startLap) + 1);
                const widthPct = Math.min(100 - leftPct, (lapLen / totalLaps) * 100);
                const meta = COMPOUND_META[stint.compound];
                return (
                  <div
                    key={`${row.driverId}-s${stint.stintIndex}`}
                    className={`stint-bar ${stint.startedBeforeTakeover ? 'is-pretakeover' : ''}`}
                    style={{
                      left: `${leftPct}%`,
                      width: `${Math.max(4, widthPct)}%`,
                      backgroundColor: meta.color,
                      color: meta.textColor,
                    }}
                    title={`${row.driverCode} ${meta.shortLabel}: L${stint.startLap}–L${stint.endLap}${stint.isRedFlagSwap ? ' (红旗免费换)' : ''}`}
                  >
                    <span>
                      {stint.compound}
                      {stint.isRedFlagSwap ? '·RF' : ''}
                    </span>
                  </div>
                );
              })}
              {row.pendingPitCompound && (
                <div
                  className="stint-bar is-pending-preview"
                  style={{
                    left: `${Math.min(92, (data.currentLap / totalLaps) * 100)}%`,
                    width: '8%',
                    borderColor: COMPOUND_META[row.pendingPitCompound].color,
                    color: COMPOUND_META[row.pendingPitCompound].color,
                  }}
                >
                  <span>→{row.pendingPitCompound}</span>
                </div>
              )}
              <div
                className="stint-now-cursor"
                style={{ left: `${Math.min(99, (data.currentLap / totalLaps) * 100)}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
