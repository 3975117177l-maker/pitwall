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
import { useEffect, useMemo, useState } from 'react';
import { COMPOUND_META, formatLapTime } from './format.js';

export function RaceTraceChart({
  observation,
  dualPrediction,
  referenceMode,
  onChangeReferenceMode,
  compact = true,
  raceGeneration = 0,
}: {
  observation: PlayerObservation;
  dualPrediction?: DualCarStrategyPrediction | null;
  referenceMode: RaceTraceReferenceMode;
  onChangeReferenceMode: (mode: RaceTraceReferenceMode) => void;
  compact?: boolean;
  raceGeneration?: number;
}) {
  const [hoverLap, setHoverLap] = useState<number | null>(null);
  const [pinnedLap, setPinnedLap] = useState<number | null>(null);
  useEffect(() => {
    setHoverLap(null);
    setPinnedLap(null);
  }, [raceGeneration, observation.scenarioId]);

  const completedLaps = observation.liveTelemetry.completedLaps;
  const completedLapCount = completedLaps.length;
  const lastLapSig = completedLaps[completedLaps.length - 1]?.cumulativeTimeMs ?? 0;
  const predRev = dualPrediction?.observationRevision ?? -1;
  const predSeed = dualPrediction?.seed ?? -1;
  const predCompSig = dualPrediction
    ? `${dualPrediction.carA.targetCompound}:${dualPrediction.carB.targetCompound}`
    : '';
  const data: RaceTraceData = useMemo(
    () => buildRaceTraceData(observation, referenceMode, dualPrediction),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      raceGeneration,
      observation.scenarioId,
      observation.phase,
      observation.leaderLap,
      completedLapCount,
      lastLapSig,
      referenceMode,
      predRev,
      predSeed,
      predCompSig,
    ],
  );
  const svgW = compact ? 460 : 640;
  const svgH = compact ? 128 : 225;
  const padL = compact ? 38 : 44;
  const padR = compact ? 10 : 16;
  const padT = compact ? 14 : 16;
  const padB = compact ? 18 : 20;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const axisFont = compact ? 9.5 : 11;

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

  const playerIds =
    observation.playerDriverIds && observation.playerDriverIds.length >= 2
      ? observation.playerDriverIds
      : observation.cars.filter((c) => c.isPlayer).map((c) => c.driverId);
  const activeInspectLap = hoverLap ?? pinnedLap;
  const effectiveHoverLap =
    activeInspectLap !== null && activeInspectLap >= data.minLap && activeInspectLap <= data.maxLap
      ? activeInspectLap
      : null;

  const formatSignedGapSec = (val: number): string => {
    if (Math.abs(val) < 0.05) return '0.0s';
    return val > 0 ? `+${val.toFixed(1)}s` : `−${Math.abs(val).toFixed(1)}s`;
  };

  const getSeriesStroke = (driverId: string, teamColor: string | undefined, idx: number): string =>
    driverId === playerIds[0]
      ? '#F04438'
      : driverId === playerIds[1]
        ? '#F5B942'
        : teamColor || (idx % 2 === 0 ? '#38BDF8' : '#8B92A1');

  const hasTakeoverMarker =
    data.takeoverLap !== undefined &&
    data.takeoverLap > data.minLap &&
    data.takeoverLap <= data.maxLap;
  const takeoverX = hasTakeoverMarker ? toX(data.takeoverLap!) : 0;
  const takeoverLabelW = compact ? 54 : 66;
  const takeoverAnchor: 'start' | 'middle' | 'end' =
    takeoverX + takeoverLabelW / 2 > svgW - padR
      ? 'end'
      : takeoverX - takeoverLabelW / 2 < padL
        ? 'start'
        : 'middle';
  const takeoverTextX =
    takeoverAnchor === 'end'
      ? svgW - padR
      : takeoverAnchor === 'start'
        ? padL
        : takeoverX;
  const takeoverLeft =
    takeoverAnchor === 'end'
      ? takeoverTextX - takeoverLabelW
      : takeoverAnchor === 'start'
        ? takeoverTextX
        : takeoverTextX - takeoverLabelW / 2;
  const takeoverRight = takeoverLeft + takeoverLabelW;
  const edgeLapClearance = compact ? 38 : 48;
  const showMinLapLabel = !hasTakeoverMarker || takeoverLeft > padL + edgeLapClearance;
  const showMaxLapLabel = !hasTakeoverMarker || takeoverRight < svgW - padR - edgeLapClearance;

  const hoverItems =
    effectiveHoverLap !== null
      ? data.series
          .slice(0, 3)
          .map((s, idx) => {
            const pt =
              s.points.find((p) => p.lap === effectiveHoverLap) ??
              s.predictedPitPoints?.find((p) => p.lap === effectiveHoverLap);
            if (!pt) return null;
            return {
              driverId: s.driverId,
              driverCode: s.driverCode,
              stroke: getSeriesStroke(s.driverId, s.teamColor, idx),
              val: pt.deltaVsRefSec,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
      : [];

  return (
    <div className="chart-block" data-testid="race-trace-chart">
      <div className="chart-subhead">
        <span className="muted-xs" title={`0秒基准：${data.referenceLabel}（悬停或点按曲线查看各圈精确秒差）`}>
          <strong>车距轨迹</strong>（向上拉近 / 向下落后）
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
        aria-label="相对参照车累计时间差轨迹图，纵轴为秒差，横轴为圈数，悬停或点按查看精确数值"
        onMouseLeave={() => setHoverLap(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * svgW;
          const lap = Math.round(data.minLap + ((x - padL) / Math.max(1, plotW)) * lapSpan);
          setHoverLap(Math.max(data.minLap, Math.min(data.maxLap, lap)));
        }}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * svgW;
          const lap = Math.round(data.minLap + ((x - padL) / Math.max(1, plotW)) * lapSpan);
          const clamped = Math.max(data.minLap, Math.min(data.maxLap, lap));
          setPinnedLap((prev) => (prev === clamped ? null : clamped));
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
          stroke="var(--chart-grid)"
          strokeDasharray="3 2"
          strokeWidth="1"
          data-testid="trace-plot-baseline"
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
        {hasTakeoverMarker && (
          <g>
            <line
              x1={takeoverX}
              y1={padT}
              x2={takeoverX}
              y2={svgH - padB + 2}
              stroke="#F5B942"
              strokeDasharray="3 2"
              strokeWidth="1.2"
              data-testid="takeover-boundary-trace"
            />
            <text
              x={takeoverTextX}
              y={svgH - 4}
              textAnchor={takeoverAnchor}
              fill="#F5B942"
              fontSize={axisFont}
              fontWeight="600"
              data-testid="trace-takeover-axis-label"
            >
              第{data.takeoverLap}圈接管
            </text>
          </g>
        )}

        {data.series.map((s, sIdx) => {
          const stroke = getSeriesStroke(s.driverId, s.teamColor, sIdx);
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
          const lastSeriesPt =
            s.predictedPitPoints?.[s.predictedPitPoints.length - 1] ??
            s.points[s.points.length - 1];
          return (
            <g key={s.driverId}>
              <title>
                {s.driverCode}
                {lastSeriesPt ? ` ${formatSignedGapSec(lastSeriesPt.deltaVsRefSec)}` : ''}
              </title>
              {predPts && (
                <polyline
                  fill="none"
                  stroke={stroke}
                  strokeWidth={2.1}
                  strokeDasharray="4 2.5"
                  opacity="0.9"
                  points={predPts}
                />
              )}
              {prePts && (
                <polyline
                  fill="none"
                  stroke={stroke}
                  strokeWidth={s.isPlayer ? 2.2 : 1.5}
                  opacity={s.isPlayer ? 0.74 : 0.56}
                  points={prePts}
                />
              )}
              {simPts && (
                <polyline
                  fill="none"
                  stroke={stroke}
                  strokeWidth={s.isPlayer ? 2.8 : 1.9}
                  opacity={s.isPlayer ? 1 : 0.86}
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
                    r={compact ? 3.4 : 4.2}
                    fill={stroke}
                    stroke="#080A0E"
                    strokeWidth="1.1"
                  />
                ))}
            </g>
          );
        })}

        {(() => {
          const yMin = padT + 10;
          const yMax = svgH - padB - 3;
          const minGap = compact ? 12 : 14;
          const endMarkers = data.series
            .slice(0, 3)
            .map((s, sIdx) => {
              const stroke = getSeriesStroke(s.driverId, s.teamColor, sIdx);
              const lastPt =
                s.predictedPitPoints?.[s.predictedPitPoints.length - 1] ??
                s.points[s.points.length - 1];
              if (!lastPt) return null;
              return {
                driverId: s.driverId,
                driverCode: s.driverCode,
                stroke,
                val: lastPt.deltaVsRefSec,
                y: Math.max(yMin, Math.min(yMax, toY(lastPt.deltaVsRefSec))),
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)
            .sort((a, b) => a.y - b.y);

          for (let i = 1; i < endMarkers.length; i += 1) {
            if (endMarkers[i]!.y - endMarkers[i - 1]!.y < minGap) {
              endMarkers[i]!.y = endMarkers[i - 1]!.y + minGap;
            }
          }
          if (endMarkers.length > 0 && endMarkers[endMarkers.length - 1]!.y > yMax) {
            endMarkers[endMarkers.length - 1]!.y = yMax;
            for (let i = endMarkers.length - 2; i >= 0; i -= 1) {
              if (endMarkers[i + 1]!.y - endMarkers[i]!.y < minGap) {
                endMarkers[i]!.y = endMarkers[i + 1]!.y - minGap;
              }
            }
          }
          for (const m of endMarkers) {
            m.y = Math.max(yMin, Math.min(yMax, m.y));
          }

          return endMarkers.map((m) => (
            <g key={`end-lbl-${m.driverId}`}>
              <title>
                {m.driverCode} {formatSignedGapSec(m.val)}
              </title>
              <text
                x={svgW - padR - 2}
                y={m.y}
                textAnchor="end"
                fill={m.stroke}
                fontSize={axisFont}
                fontWeight="700"
                stroke="#0A0C11"
                strokeWidth="3"
                paintOrder="stroke"
                data-testid="trace-end-label"
              >
                {formatSignedGapSec(m.val)}
              </text>
            </g>
          ));
        })()}

        {effectiveHoverLap !== null && (
          <g pointerEvents="none">
            <line
              x1={toX(effectiveHoverLap)}
              y1={padT}
              x2={toX(effectiveHoverLap)}
              y2={svgH - padB}
              stroke="var(--chart-cursor)"
              strokeWidth="0.9"
              opacity="0.45"
            />
            {hoverItems.length > 0 &&
              (() => {
                const hoverX = toX(effectiveHoverLap);
                const tipW = compact ? 76 : 96;
                const rowH = compact ? 11.5 : 13.5;
                const tipH = (compact ? 14 : 16) + hoverItems.length * rowH;
                const placeLeft = hoverX + 8 + tipW > svgW - padR;
                const tipX = placeLeft
                  ? Math.max(padL + 2, hoverX - 8 - tipW)
                  : Math.min(svgW - padR - tipW - 2, hoverX + 8);
                const tipY = padT + 2;
                return (
                  <g data-testid="trace-hover-tooltip">
                    <rect
                      x={tipX}
                      y={tipY}
                      width={tipW}
                      height={tipH}
                      rx="3"
                      fill="rgba(10, 12, 17, 0.92)"
                      stroke="rgba(148, 163, 184, 0.35)"
                      strokeWidth="0.8"
                    />
                    <text
                      x={tipX + 5}
                      y={tipY + (compact ? 10 : 12)}
                      fill="#CBD5E1"
                      fontSize={compact ? 8.5 : 10}
                      fontWeight="700"
                    >
                      第{effectiveHoverLap}圈
                    </text>
                    {hoverItems.map((item, idx) => (
                      <text
                        key={`tip-${item.driverId}`}
                        x={tipX + 5}
                        y={tipY + (compact ? 21 : 25) + idx * rowH}
                        fill={item.stroke}
                        fontSize={compact ? 8.5 : 10}
                        fontWeight="700"
                      >
                        {item.driverCode} {formatSignedGapSec(item.val)}
                      </text>
                    ))}
                  </g>
                );
              })()}
          </g>
        )}

        <text x={3} y={padT + 6} fill="var(--chart-axis)" fontSize={axisFont}>
          +{maxVal.toFixed(0)}s
        </text>
        <text
          x={3}
          y={Math.max(padT + 15, Math.min(svgH - padB - 2, yZero + 3))}
          fill="#D1D5DB"
          fontSize={axisFont}
        >
          0.0s
        </text>
        <text x={3} y={svgH - padB} fill="var(--chart-axis)" fontSize={axisFont}>
          {minVal.toFixed(0)}s
        </text>
        {showMinLapLabel && (
          <text x={padL} y={svgH - 4} fill="var(--chart-axis)" fontSize={axisFont}>
            第{data.minLap}圈
          </text>
        )}
        {showMaxLapLabel && (
          <text x={svgW - padR} y={svgH - 4} textAnchor="end" fill="var(--chart-axis)" fontSize={axisFont}>
            第{data.maxLap}圈
          </text>
        )}
      </svg>

      <div className="curve-legend muted-xs">
        <span className="legend-inline-series">
          {data.series.slice(0, 3).map((s, idx) => {
            const color = getSeriesStroke(s.driverId, s.teamColor, idx);
            return (
              <span key={s.driverId}>
                <i className="legend-swatch" style={{ background: color }} />
                {s.driverCode}
              </span>
            );
          })}
          {hoverItems.length > 0 ? (
            <span className="mono" data-testid="trace-hover-readout">
              L{effectiveHoverLap}:{' '}
              {hoverItems
                .map((item) => `${item.driverCode} ${formatSignedGapSec(item.val)}`)
                .join(' · ')}
            </span>
          ) : (
            <span className="muted-xs">实线=历史与实测 · 虚线=进站预测</span>
          )}
        </span>
      </div>
    </div>
  );
}

export function RacePaceChart({
  observation,
  compact = true,
  raceGeneration = 0,
}: {
  observation: PlayerObservation;
  compact?: boolean;
  raceGeneration?: number;
}) {
  const [hoverLap, setHoverLap] = useState<number | null>(null);
  const [pinnedLap, setPinnedLap] = useState<number | null>(null);
  useEffect(() => {
    setHoverLap(null);
    setPinnedLap(null);
  }, [raceGeneration, observation.scenarioId]);

  const completedLaps = observation.liveTelemetry.completedLaps;
  const completedLapCount = completedLaps.length;
  const lastLapSig = completedLaps[completedLaps.length - 1]?.cumulativeTimeMs ?? 0;
  const data: RacePaceData = useMemo(
    () => buildRacePaceData(observation),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [raceGeneration, observation.scenarioId, observation.phase, observation.leaderLap, completedLapCount, lastLapSig],
  );
  const svgW = compact ? 460 : 640;
  const svgH = compact ? 128 : 225;
  const padL = compact ? 42 : 48;
  const padR = compact ? 10 : 16;
  const padT = compact ? 14 : 16;
  const padB = compact ? 18 : 20;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const axisFont = compact ? 9.5 : 11;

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

  const playerIds =
    observation.playerDriverIds && observation.playerDriverIds.length >= 2
      ? observation.playerDriverIds
      : observation.cars.filter((c) => c.isPlayer).map((c) => c.driverId);
  const inspectLap = hoverLap ?? pinnedLap;
  const effectivePaceLap =
    inspectLap !== null && inspectLap >= minLap && inspectLap <= maxLap ? inspectLap : null;
  const paceHoverItems =
    effectivePaceLap !== null
      ? data.series
          .slice(0, 3)
          .map((s) => {
            const pt = s.points.find((p) => p.lap === effectivePaceLap);
            if (!pt) return null;
            const stroke =
              s.driverId === playerIds[0]
                ? '#F04438'
                : s.driverId === playerIds[1]
                  ? '#F5B942'
                  : '#38BDF8';
            return { driverId: s.driverId, driverCode: s.driverCode, stroke, sec: pt.lapTimeSec };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
      : [];

  return (
    <div className="chart-block" data-testid="race-pace-chart">
      <div className="chart-subhead">
        <span className="muted-xs">
          <strong>单圈节奏趋势</strong>（向下更快 · 折线=5圈中位数）
        </span>
        <span className="muted-xs">悬停/点按看单圈秒数</span>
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
          aria-label="车手单圈圈速与近5圈中位数变化图，纵轴为单圈秒数，横轴为圈数，悬停或点按查看精确数值"
          onMouseLeave={() => setHoverLap(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * svgW;
            const lap = Math.round(minLap + ((x - padL) / Math.max(1, plotW)) * lapSpan);
            setHoverLap(Math.max(minLap, Math.min(maxLap, lap)));
          }}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * svgW;
            const lap = Math.round(minLap + ((x - padL) / Math.max(1, plotW)) * lapSpan);
            const clamped = Math.max(minLap, Math.min(maxLap, lap));
            setPinnedLap((prev) => (prev === clamped ? null : clamped));
          }}
        >
          <line x1={padL} y1={padT} x2={padL} y2={svgH - padB} stroke="var(--chart-grid)" strokeWidth="1" />
          <line
            x1={padL}
            y1={svgH - padB}
            x2={svgW - padR}
            y2={svgH - padB}
            stroke="var(--chart-grid)"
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
                    strokeWidth={s.isPlayer ? 2.0 : 1.4}
                    opacity="0.72"
                    points={preMedPts}
                  />
                )}
                {simMedPts && (
                  <polyline
                    fill="none"
                    stroke={lineStroke}
                    strokeWidth={s.isPlayer ? 2.5 : 1.8}
                    points={simMedPts}
                  />
                )}
              </g>
            );
          })}

          {effectivePaceLap !== null && (
            <g pointerEvents="none">
              <line
                x1={toX(effectivePaceLap)}
                y1={padT}
                x2={toX(effectivePaceLap)}
                y2={svgH - padB}
                stroke="var(--chart-cursor)"
                strokeWidth="0.9"
                opacity="0.45"
              />
              {paceHoverItems.length > 0 &&
                (() => {
                  const hx = toX(effectivePaceLap);
                  const tipW = compact ? 86 : 108;
                  const rowH = compact ? 11.5 : 13.5;
                  const tipH = (compact ? 14 : 16) + paceHoverItems.length * rowH;
                  const placeLeft = hx + 8 + tipW > svgW - padR;
                  const tipX = placeLeft
                    ? Math.max(padL + 2, hx - 8 - tipW)
                    : Math.min(svgW - padR - tipW - 2, hx + 8);
                  const tipY = padT + 2;
                  return (
                    <g data-testid="pace-hover-tooltip">
                      <rect
                        x={tipX}
                        y={tipY}
                        width={tipW}
                        height={tipH}
                        rx="3"
                        fill="rgba(10, 12, 17, 0.92)"
                        stroke="rgba(148, 163, 184, 0.35)"
                        strokeWidth="0.8"
                      />
                      <text
                        x={tipX + 5}
                        y={tipY + (compact ? 10 : 12)}
                        fill="#CBD5E1"
                        fontSize={compact ? 8.5 : 10}
                        fontWeight="700"
                      >
                        第{effectivePaceLap}圈
                      </text>
                      {paceHoverItems.map((item, idx) => (
                        <text
                          key={`pace-tip-${item.driverId}`}
                          x={tipX + 5}
                          y={tipY + (compact ? 21 : 25) + idx * rowH}
                          fill={item.stroke}
                          fontSize={compact ? 8.5 : 10}
                          fontWeight="700"
                        >
                          {item.driverCode} {formatLapTime(item.sec * 1000)}
                        </text>
                      ))}
                    </g>
                  );
                })()}
            </g>
          )}

          <text x={3} y={padT + 6} fill="var(--chart-axis)" fontSize={axisFont}>
            {maxSec.toFixed(1)}s
          </text>
          <text x={3} y={svgH - padB} fill="var(--chart-axis)" fontSize={axisFont}>
            {minSec.toFixed(1)}s
          </text>
          <text x={padL} y={svgH - 4} fill="var(--chart-axis)" fontSize={axisFont}>
            第{minLap}圈
          </text>
          <text x={svgW - padR} y={svgH - 4} textAnchor="end" fill="var(--chart-axis)" fontSize={axisFont}>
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
  raceGeneration = 0,
}: {
  observation: PlayerObservation;
  multiStopPlans?: Record<string, MultiStopStrategySummary>;
  compact?: boolean;
  raceGeneration?: number;
}) {
  type StintSelection = { id: string; snapshot: string };
  const [hoveredStint, setHoveredStint] = useState<StintSelection | null>(null);
  const [pinnedStint, setPinnedStint] = useState<StintSelection | null>(null);
  useEffect(() => {
    setHoveredStint(null);
    setPinnedStint(null);
  }, [raceGeneration, observation.scenarioId]);

  const completedLaps = observation.liveTelemetry.completedLaps;
  const lastLapSig = completedLaps[completedLaps.length - 1]?.cumulativeTimeMs ?? 0;
  const stintCount = observation.liveTelemetry.stints.length;
  const pendingPitSig = observation.cars
    .filter((c) => c.isPlayer)
    .map((c) => `${c.driverId}:${c.pendingPitCompound ?? ''}:${c.pitStops}`)
    .join('|');
  const multiStopSig = multiStopPlans
    ? Object.entries(multiStopPlans)
        .map(([k, v]) => `${k}:${v.plans.find((p) => p.isRecommended)?.planId ?? ''}:${v.plans[0]?.deltaVsBestMs ?? 0}`)
        .join('|')
    : '';
  const data: StintHistoryData = useMemo(
    () => buildStintHistoryData(observation, multiStopPlans),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      raceGeneration,
      observation.scenarioId,
      observation.leaderLap,
      observation.phase,
      lastLapSig,
      stintCount,
      pendingPitSig,
      multiStopSig,
    ],
  );
  const rowsToShow = data.rows;
  const totalLaps = Math.max(1, data.scheduledLaps);
  const takeoverBoundary = data.takeoverLap && data.takeoverLap > 1 ? data.takeoverLap : null;
  const detailsById = new Map<string, string>();
  const inspectStint = (id: string, snapshot: string) => {
    detailsById.set(id, snapshot);
    return {
      title: snapshot,
      onMouseEnter: () => setHoveredStint({ id, snapshot }),
      onClick: () => setPinnedStint((previous) => previous?.id === id ? null : { id, snapshot }),
    };
  };
  const stintRows = (
      <div className="stint-rows" data-testid="stint-rows-scroll">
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
                const avgText = stint.avgCleanLapMs ? ` · 均速 ${formatLapTime(stint.avgCleanLapMs)}` : '';
                const straddlesTakeover =
                  takeoverBoundary !== null && start < takeoverBoundary && end >= takeoverBoundary;

                if (straddlesTakeover) {
                  const preEnd = takeoverBoundary - 1;
                  const preLen = Math.max(1, preEnd - start + 1);
                  const preLeft = ((start - 1) / totalLaps) * 100;
                  const preWidth = Math.min(100 - preLeft, (preLen / totalLaps) * 100);
                  const preDetail = `${row.driverCode} ${meta.shortLabel} 接管前 L${start}–${preEnd} (${preLen}圈)`;

                  const simStart = takeoverBoundary;
                  const simLen = Math.max(1, end - simStart + 1);
                  const simLeft = ((simStart - 1) / totalLaps) * 100;
                  const simWidth = Math.min(100 - simLeft, (simLen / totalLaps) * 100);
                  const simDetail = `${row.driverCode} ${meta.shortLabel} 模拟 L${simStart}–${end} (${simLen}圈${avgText})`;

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
                      {...inspectStint(`${row.driverId}-s${stint.stintIndex}-pre`, preDetail)}
                    >
                      <span>
                        {stint.compound}
                        {preLen >= 2 && preWidth >= 6 ? `·${preLen}` : ''}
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
                      {...inspectStint(`${row.driverId}-s${stint.stintIndex}-sim`, simDetail)}
                    >
                      <span>{simLen >= 2 && simWidth >= 6 ? `${stint.compound}·${simLen}` : ''}</span>
                    </div>,
                  ];
                }

                const isPre = Boolean(stint.dataSource === 'historical_pre_takeover' && !stint.isActive);
                const leftPct = ((start - 1) / totalLaps) * 100;
                const lapLen = Math.max(1, end - start + 1);
                const widthPct = Math.min(100 - leftPct, (lapLen / totalLaps) * 100);
                const stintDetail = `${row.driverCode} ${meta.shortLabel} L${start}–${end} (${lapLen}圈${avgText})${stint.isRedFlagSwap ? ' [红旗换]' : ''}`;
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
                    {...inspectStint(`${row.driverId}-s${stint.stintIndex}`, stintDetail)}
                  >
                    <span>
                      {stint.compound}
                      {lapLen >= 2 && widthPct >= 6 ? `·${lapLen}` : ''}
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
                const futDetail = `${row.driverCode} ${fut.label} L${start}–${end} (${fut.kind === 'planned' ? '已排计划' : '策略预测'})`;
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
                    {...inspectStint(`${row.driverId}-fut-${fIdx}`, futDetail)}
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
  );
  const activeStint = hoveredStint ?? pinnedStint;
  const activeDetail = activeStint && (detailsById.get(activeStint.id) ?? `上次 · ${activeStint.snapshot}`);

  return (
    <div
      className={`chart-block ${compact ? 'stint-chart-block' : ''}`}
      data-testid="stint-history-chart"
      onMouseLeave={() => setHoveredStint(null)}
    >
      <div className="chart-subhead">
        <span className="muted-xs">
          <strong>胎段趋势</strong>（全部 {rowsToShow.length} 车 · 第1–{totalLaps}圈 · {takeoverBoundary ? `L${takeoverBoundary}接管` : `当前第${data.currentLap}圈`}）
        </span>
        <span className="muted-xs">
          {activeDetail ? (
            <span className="mono stint-detail-inline" data-testid="stint-detail-readout">
              {activeDetail}
            </span>
          ) : (
            '可滚动 · 悬停/点按看详情'
          )}
        </span>
      </div>
      {stintRows}
    </div>
  );
}
