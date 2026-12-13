import type {
  DualCarStrategyPrediction,
  MultiStopStrategySummary,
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
  const svgW = compact ? 360 : 640;
  const svgH = compact ? 92 : 220;
  const padL = 36;
  const padR = 14;
  const padT = 12;
  const padB = 18;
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
          <strong>车距轨迹</strong> · 0秒={data.referenceLabel}（向上=拉近领先 / 向下=落后，秒）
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
        className={compact ? 'deg-svg-trace' : 'deg-svg-modal'}
        role="img"
        aria-label="相对参照车累计时间差轨迹图，纵轴为秒差，横轴为圈数"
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
              fill={span.type === 'red_flag' ? 'rgba(225,29,46,0.16)' : 'rgba(234,179,8,0.12)'}
            />
          );
        })}

        <line
          x1={padL}
          y1={yZero}
          x2={svgW - padR}
          y2={yZero}
          stroke="#4B5263"
          strokeDasharray="3 2"
          strokeWidth="1"
        />
        <line
          x1={toX(Math.min(data.maxLap, Math.max(data.minLap, data.observedUpToLap)))}
          y1={padT}
          x2={toX(Math.min(data.maxLap, Math.max(data.minLap, data.observedUpToLap)))}
          y2={svgH - padB}
          stroke="#38BDF8"
          strokeDasharray="2 2"
          strokeWidth="1"
        />
        {data.takeoverLap !== undefined &&
          data.takeoverLap > data.minLap &&
          data.takeoverLap <= data.maxLap && (
            <g>
              <line
                x1={toX(data.takeoverLap)}
                y1={padT}
                x2={toX(data.takeoverLap)}
                y2={svgH - padB}
                stroke="#F5B942"
                strokeDasharray="3 2"
                strokeWidth="1.2"
                data-testid="takeover-boundary-trace"
              />
              <text
                x={Math.min(svgW - padR - 36, toX(data.takeoverLap) + 3)}
                y={padT + 9}
                fill="#F5B942"
                fontSize="7.5"
              >
                L{data.takeoverLap}接管
              </text>
            </g>
          )}

        {data.series.map((s, sIdx) => {
          const stroke =
            s.driverId === playerIds[0]
              ? '#F04438'
              : s.driverId === playerIds[1]
                ? '#F5B942'
                : s.teamColor || (sIdx % 2 === 0 ? '#38BDF8' : '#8B92A1');
          const preRaw = s.points.filter((p) => p.source === 'historical_pre_takeover');
          const simRaw = s.points.filter((p) => p.source !== 'historical_pre_takeover');
          const bridgePre =
            preRaw.length > 0 && simRaw.length > 0 ? [preRaw[preRaw.length - 1]!, ...simRaw] : simRaw;
          const prePts = preRaw
            .map((p) => `${toX(p.lap).toFixed(1)},${toY(p.deltaVsRefSec).toFixed(1)}`)
            .join(' ');
          const simPts = bridgePre
            .map((p) => `${toX(p.lap).toFixed(1)},${toY(p.deltaVsRefSec).toFixed(1)}`)
            .join(' ');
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
                  opacity="0.88"
                  points={predPts}
                />
              )}
              {prePts && (
                <polyline
                  fill="none"
                  stroke={stroke}
                  strokeWidth={s.isPlayer ? 1.8 : 1.1}
                  opacity={s.isPlayer ? 0.68 : 0.45}
                  points={prePts}
                />
              )}
              {simPts && (
                <polyline
                  fill="none"
                  stroke={stroke}
                  strokeWidth={s.isPlayer ? 2.2 : 1.2}
                  opacity={s.isPlayer ? 1 : 0.72}
                  points={simPts}
                />
              )}
              {s.points
                .filter((p) => p.isPitLap)
                .map((p) => (
                  <circle
                    key={`${s.driverId}-pit-${p.lap}`}
                    cx={toX(p.lap)}
                    cy={toY(p.deltaVsRefSec)}
                    r={compact ? 2.8 : 4}
                    fill={stroke}
                    stroke="#080A0E"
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

        <text x={3} y={padT + 5} fill="#8B92A1" fontSize="8">
          +{maxVal.toFixed(0)}s
        </text>
        <text
          x={3}
          y={Math.max(padT + 13, Math.min(svgH - padB - 2, yZero + 3))}
          fill="#D1D5DB"
          fontSize="8"
        >
          0.0s
        </text>
        <text x={3} y={svgH - padB} fill="#8B92A1" fontSize="8">
          {minVal.toFixed(0)}s
        </text>
        <text x={padL} y={svgH - 4} fill="#8B92A1" fontSize="8">
          第{data.minLap}圈
        </text>
        <text x={svgW - padR - 30} y={svgH - 4} fill="#8B92A1" fontSize="8">
          第{data.maxLap}圈
        </text>
      </svg>

      <div className="curve-legend muted-xs">
        <span className="legend-inline-series">
          {data.series.slice(0, 3).map((s, idx) => {
            const color =
              s.driverId === playerIds[0]
                ? '#F04438'
                : s.driverId === playerIds[1]
                  ? '#F5B942'
                  : s.teamColor || (idx % 2 === 0 ? '#38BDF8' : '#8B92A1');
            return (
              <span key={s.driverId}>
                <i className="legend-swatch" style={{ background: color }} />
                {s.driverCode}
              </span>
            );
          })}
          <span className="muted-xs">实线=历史与实测 · 琥珀线=接管界线 · 虚线=进站预测</span>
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
  const svgW = compact ? 360 : 640;
  const svgH = compact ? 92 : 220;
  const padL = 40;
  const padR = 14;
  const padT = 12;
  const padB = 18;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const allPts = data.series.flatMap((s) => s.points);
  const laps = allPts.map((p) => p.lap);
  const minLap = laps.length > 0 ? Math.min(...laps) : observation.leaderLap;
  const maxLap = laps.length > 0 ? Math.max(...laps) : observation.leaderLap + 1;
  const lapSpan = Math.max(1, maxLap - minLap);

  const times = allPts.map((p) => p.lapTimeSec);
  const medianOrFallback =
    times.length > 0 ? [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)]! : 80;
  const minSec = times.length > 0 ? Math.max(30, Math.min(...times) - 0.8) : medianOrFallback - 2;
  const maxSec =
    times.length > 0 ? Math.min(minSec + 22, Math.max(...times) + 0.8) : medianOrFallback + 4;
  const secSpan = Math.max(2, maxSec - minSec);

  const toX = (lap: number) => padL + ((lap - minLap) / lapSpan) * plotW;
  const toY = (sec: number) =>
    svgH - padB - ((Math.min(maxSec, Math.max(minSec, sec)) - minSec) / secSpan) * plotH;

  const playerIds = observation.cars.filter((c) => c.isPlayer).map((c) => c.driverId);

  return (
    <div className="chart-block" data-testid="race-pace-chart">
      <div className="chart-subhead">
        <span className="muted-xs">
          <strong>单圈节奏与5圈中位数</strong>（纵轴向下=更快，单位：秒/圈）
        </span>
        <span className="muted-xs mono">
          {data.series
            .filter((s) => s.isPlayer)
            .map(
              (s) =>
                `${s.driverCode} ${s.cleanSampleCount}圈${
                  s.latestMedianSec !== null ? ` (${s.latestMedianSec.toFixed(1)}s)` : ''
                }`,
            )
            .join(' · ')}
        </span>
      </div>

      {allPts.length === 0 ? (
        <div className="chart-empty muted-xs">
          等待首圈完赛过线后绘制单圈圈速与节奏趋势。
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className={compact ? 'deg-svg-trace' : 'deg-svg-modal'}
          role="img"
          aria-label="车手单圈圈速与近5圈中位数变化图，纵轴为单圈秒数，横轴为圈数"
        >
          <line x1={padL} y1={padT} x2={padL} y2={svgH - padB} stroke="#2B303B" strokeWidth="1" />
          <line
            x1={padL}
            y1={svgH - padB}
            x2={svgW - padR}
            y2={svgH - padB}
            stroke="#2B303B"
            strokeWidth="1"
          />
          {data.takeoverLap !== undefined &&
            data.takeoverLap > minLap &&
            data.takeoverLap <= maxLap && (
              <line
                x1={toX(data.takeoverLap)}
                y1={padT}
                x2={toX(data.takeoverLap)}
                y2={svgH - padB}
                stroke="#F5B942"
                strokeDasharray="3 2"
                strokeWidth="1.2"
                data-testid="takeover-boundary-pace"
              />
            )}

          {data.series.map((s) => {
            const lineStroke =
              s.driverId === playerIds[0]
                ? '#F04438'
                : s.driverId === playerIds[1]
                  ? '#F5B942'
                  : '#38BDF8';
            const preMedPts = s.points
              .filter((p) => p.rollingMedianSec !== null && p.source === 'historical_pre_takeover')
              .map((p) => `${toX(p.lap).toFixed(1)},${toY(p.rollingMedianSec!).toFixed(1)}`)
              .join(' ');
            const simMedPts = s.points
              .filter((p) => p.rollingMedianSec !== null && p.source !== 'historical_pre_takeover')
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
                      r={p.isValidCleanLap ? (compact ? 2.4 : 3.2) : compact ? 2 : 2.6}
                      fill={p.isValidCleanLap ? compColor : 'transparent'}
                      stroke={compColor}
                      strokeWidth={p.isValidCleanLap ? 0.5 : 1}
                      opacity={p.isValidCleanLap ? (p.source === 'historical_pre_takeover' ? 0.65 : 0.92) : 0.45}
                    />
                  );
                })}
                {preMedPts && (
                  <polyline
                    fill="none"
                    stroke={lineStroke}
                    strokeWidth={s.isPlayer ? 1.6 : 1.1}
                    opacity="0.68"
                    points={preMedPts}
                  />
                )}
                {simMedPts && (
                  <polyline
                    fill="none"
                    stroke={lineStroke}
                    strokeWidth={s.isPlayer ? 2.0 : 1.3}
                    points={simMedPts}
                  />
                )}
              </g>
            );
          })}

          <text x={3} y={padT + 5} fill="#8B92A1" fontSize="8">
            {maxSec.toFixed(1)}s
          </text>
          <text x={3} y={svgH - padB} fill="#8B92A1" fontSize="8">
            {minSec.toFixed(1)}s
          </text>
          <text x={padL} y={svgH - 4} fill="#8B92A1" fontSize="8">
            第{minLap}圈
          </text>
          <text x={svgW - padR - 30} y={svgH - 4} fill="#8B92A1" fontSize="8">
            第{maxLap}圈
          </text>
        </svg>
      )}

      <div className="curve-legend muted-xs">
        <span>实心点=有效飞驰圈 · 空心点=进出站或安全车圈（不计入中位数）· 折线=近5圈中位数</span>
      </div>
    </div>
  );
}

export function StintHistoryChart({
  observation,
  multiStopPlans,
  compact = true,
}: {
  observation: PlayerObservation;
  multiStopPlans?: Record<string, MultiStopStrategySummary>;
  compact?: boolean;
}) {
  const data: StintHistoryData = buildStintHistoryData(observation, multiStopPlans);
  const rowsToShow = compact ? data.rows.slice(0, 4) : data.rows;
  const totalLaps = Math.max(1, data.scheduledLaps);
  const takeoverBoundary = data.takeoverLap && data.takeoverLap > 1 ? data.takeoverLap : null;

  return (
    <div className="chart-block" data-testid="stint-history-chart">
      <div className="chart-subhead">
        <span className="muted-xs">
          <strong>胎段历史</strong>（第1–{totalLaps}圈 · 当前第{data.currentLap}圈）
        </span>
        <span className="muted-xs">
          {takeoverBoundary
            ? `斜纹=接管前 · 实色=模拟 · 黄线=L${takeoverBoundary}接管 · 虚线=计划/预测`
            : '实色=模拟已跑 · 虚线=计划/预测'}
        </span>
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
              {row.stints.flatMap((stint) => {
                const start = Math.max(1, stint.startLap);
                const end = Math.max(start, stint.endLap);
                const meta = COMPOUND_META[stint.compound];
                const straddlesTakeover =
                  takeoverBoundary !== null && start < takeoverBoundary && end >= takeoverBoundary;

                if (straddlesTakeover) {
                  const preEnd = takeoverBoundary - 1;
                  const preLen = Math.max(1, preEnd - start + 1);
                  const preLeft = ((start - 1) / totalLaps) * 100;
                  const preWidth = Math.min(100 - preLeft, (preLen / totalLaps) * 100);

                  const simStart = takeoverBoundary;
                  const simLen = Math.max(1, end - simStart + 1);
                  const simLeft = ((simStart - 1) / totalLaps) * 100;
                  const simWidth = Math.min(100 - simLeft, (simLen / totalLaps) * 100);

                  return [
                    <div
                      key={`${row.driverId}-s${stint.stintIndex}-pre`}
                      className="stint-bar is-pretakeover"
                      style={{
                        left: `${preLeft}%`,
                        width: `${Math.max(2, preWidth)}%`,
                        backgroundColor: meta.color,
                        color: meta.textColor,
                      }}
                      title={`${row.driverCode} ${meta.shortLabel} [接管前]: 第${start}–${preEnd}圈（共${preLen}圈）`}
                    >
                      <span>
                        {stint.compound}
                        {preLen >= 3 ? `·${preLen}` : ''}
                      </span>
                    </div>,
                    <div
                      key={`${row.driverId}-s${stint.stintIndex}-sim`}
                      className="stint-bar"
                      style={{
                        left: `${simLeft}%`,
                        width: `${Math.max(2, simWidth)}%`,
                        backgroundColor: meta.color,
                        color: meta.textColor,
                      }}
                      title={`${row.driverCode} ${meta.shortLabel} [接管后模拟]: 第${simStart}–${end}圈（共${simLen}圈）`}
                    >
                      <span>{simLen >= 3 ? `${stint.compound}·${simLen}` : ''}</span>
                    </div>,
                  ];
                }

                const isPre = Boolean(stint.dataSource === 'historical_pre_takeover' && !stint.isActive);
                const leftPct = ((start - 1) / totalLaps) * 100;
                const lapLen = Math.max(1, end - start + 1);
                const widthPct = Math.min(100 - leftPct, (lapLen / totalLaps) * 100);
                return [
                  <div
                    key={`${row.driverId}-s${stint.stintIndex}`}
                    className={`stint-bar ${isPre || (stint.startedBeforeTakeover && end < (takeoverBoundary ?? 999)) ? 'is-pretakeover' : ''}`}
                    style={{
                      left: `${leftPct}%`,
                      width: `${Math.max(4, widthPct)}%`,
                      backgroundColor: meta.color,
                      color: meta.textColor,
                    }}
                    title={`${row.driverCode} ${meta.shortLabel}: 第${start}–${end}圈（共${lapLen}圈）${stint.isRedFlagSwap ? ' [红旗免费换]' : ''}`}
                  >
                    <span>
                      {stint.compound}
                      {lapLen >= 3 ? `·${lapLen}` : ''}
                      {stint.isRedFlagSwap ? 'RF' : ''}
                    </span>
                  </div>,
                ];
              })}
              {(row.futureStints ?? []).map((fut, fIdx) => {
                const start = Math.max(data.currentLap + 1, fut.startLap);
                const end = Math.max(start, Math.min(totalLaps, fut.endLap));
                const leftPct = Math.min(96, ((start - 1) / totalLaps) * 100);
                const lapLen = Math.max(1, end - start + 1);
                const widthPct = Math.max(4, Math.min(100 - leftPct, (lapLen / totalLaps) * 100));
                const meta = COMPOUND_META[fut.compound];
                return (
                  <div
                    key={`${row.driverId}-fut-${fIdx}`}
                    data-testid="stint-future-bar"
                    className={`stint-bar ${fut.kind === 'planned' ? 'is-planned-future' : 'is-predicted-future'}`}
                    style={{
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      borderColor: meta.color,
                      color: meta.color,
                    }}
                    title={`${row.driverCode} ${fut.label}（第${start}–${end}圈，${fut.kind === 'planned' ? '已排定计划' : '策略预测'}）`}
                  >
                    <span>
                      {fut.kind === 'planned' ? '计划 ' : '预测 '}
                      {fut.compound}
                    </span>
                  </div>
                );
              })}
              {takeoverBoundary !== null && (
                <div
                  className="stint-takeover-cursor"
                  data-testid="takeover-boundary-stints"
                  style={{ left: `${Math.min(98, ((takeoverBoundary - 1) / totalLaps) * 100)}%` }}
                  title={`第 ${takeoverBoundary} 圈接管边界（左侧为接管前历史，右侧为玩家接管后模拟）`}
                />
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
