import type {
  DualCarStrategyPrediction,
  GameDifficulty,
  MultiStopStrategySummary,
  PitRejoinPrediction,
  PitWindowOption,
  PlayerObservation,
  RaceTraceReferenceMode,
  TyreCompound,
  TyreCrossoverSummary,
  TyreStrategyAnalysis,
} from '@pitwall/contracts';
import { useEffect, useRef, useState } from 'react';
import {
  COMPOUND_META,
  formatLapTime,
  formatThermalImpactShort,
  getCarThermalStatus,
  THERMAL_DISPLAY_META,
} from './format.js';
import { RaceDialog } from './RaceDialog.js';
import { RacePaceChart, RaceTraceChart, StintHistoryChart } from './StrategyCharts.js';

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
  onSelectDriver: (driverId: string) => void;
  onSelectCompound: (driverId: string, compound: TyreCompound) => void;
}

const FALLBACK_WINDOW_OPTIONS: PitWindowOption[] = [
  {
    pitInLaps: 0,
    label: '本圈停',
    valid: false,
    rejoinPosition: null,
    netGainVsStayOutMs: null,
    horizonLaps: 0,
    isRecommended: false,
  },
  {
    pitInLaps: 1,
    label: '+1圈停',
    valid: false,
    rejoinPosition: null,
    netGainVsStayOutMs: null,
    horizonLaps: 0,
    isRecommended: false,
  },
  {
    pitInLaps: 2,
    label: '+2圈停',
    valid: false,
    rejoinPosition: null,
    netGainVsStayOutMs: null,
    horizonLaps: 0,
    isRecommended: false,
  },
];

function formatPaceDeltaText(deltaMs: number): { text: string; toneClass: string } {
  const absSec = Math.abs(deltaMs / 1000).toFixed(1);
  if (Math.abs(deltaMs) < 50) {
    return { text: '配速持平', toneClass: '' };
  }
  if (deltaMs < 0) {
    return { text: `快 ${absSec}s/圈`, toneClass: 'text-ok' };
  }
  return { text: `慢 ${absSec}s/圈`, toneClass: 'text-warn' };
}

function formatPitGainText(gainMs: number | null): { text: string; isPositive: boolean } {
  if (gainMs === null) return { text: '—', isPositive: false };
  const absSec = Math.abs(gainMs / 1000).toFixed(1);
  if (Math.abs(gainMs) < 50) return { text: '0.0s', isPositive: false };
  if (gainMs > 0) return { text: `省${absSec}s`, isPositive: true };
  return { text: `慢${absSec}s`, isPositive: false };
}

function DriverFullPredictionColumn({
  slot,
  driverId,
  targetCompound,
  prediction,
  tyreAnalysis,
  observation,
  isFocused,
  hideRecommendations,
  windowTestId,
  predictionUpdating,
  inModal = false,
  onSelect,
}: {
  slot: 'A' | 'B';
  driverId: string;
  targetCompound: TyreCompound;
  prediction: PitRejoinPrediction | null;
  tyreAnalysis?: TyreStrategyAnalysis;
  observation: PlayerObservation;
  isFocused: boolean;
  hideRecommendations: boolean;
  windowTestId: string;
  predictionUpdating: boolean;
  inModal?: boolean;
  onSelect: () => void;
}) {
  const car = observation.cars.find((c) => c.driverId === driverId);
  const targetMeta = COMPOUND_META[targetCompound];
  const curMeta = car ? COMPOUND_META[car.tyreCompound] : COMPOUND_META.M;
  const pred = prediction;
  const matchingCandidate = pred?.targetCompound === targetCompound;
  const driverCode = car?.driverCode ?? driverId;
  const paceFmt = pred ? formatPaceDeltaText(pred.projectedLapPaceDeltaMs) : null;
  const windowOpts = pred?.pitWindowComparison ?? FALLBACK_WINDOW_OPTIONS;

  const targetAvailSets =
    tyreAnalysis?.candidateAvailableSets ??
    (car ? car.tyreInventory.filter((s) => s.compound === targetCompound && s.available).length : 0);
  const warmupLaps = tyreAnalysis?.warmupLapsEstimate ?? observation.compounds[targetCompound]?.warmupLaps ?? 0.5;
  const coldWarnActive = Boolean(tyreAnalysis?.candidateColdTrackPenaltyActive);
  const outLapPenaltySec =
    tyreAnalysis?.candidateOutLapThermalPenaltyMs !== undefined
      ? (tyreAnalysis.candidateOutLapThermalPenaltyMs / 1000).toFixed(1)
      : null;

  const trafficShort = matchingCandidate && pred.valid
    ? pred.nearbyAheadDriverCode
      ? `前${pred.nearbyAheadDriverCode} +${((pred.gapAheadMs ?? 0) / 1000).toFixed(1)}s`
      : '洁净空气'
    : null;

  let candidateWarmupText = `换${targetCompound}出站升温约${warmupLaps.toFixed(1)}圈`;
  let candidateWarmupWarn = false;
  if (targetAvailSets === 0) {
    candidateWarmupText = `候选 ${targetCompound} 胎库存耗尽（0套）`;
    candidateWarmupWarn = true;
  } else if (coldWarnActive && outLapPenaltySec) {
    candidateWarmupText = `换${targetCompound}冷胎升温慢(约${warmupLaps.toFixed(1)}圈，首圈+${outLapPenaltySec}s)`;
    candidateWarmupWarn = true;
  } else if (trafficShort) {
    candidateWarmupText = `换${targetCompound}升温约${warmupLaps.toFixed(1)}圈 · ${trafficShort}`;
  }

  return (
    <div
      role="button"
      tabIndex={0}
      data-testid={`${inModal ? 'modal-' : ''}pred-card-${slot}`}
      data-candidate-compound={targetCompound}
      data-predicted-compound={pred?.targetCompound}
      className={`dual-pred-tile ${isFocused ? 'is-focused' : ''} ${
        pred && !pred.valid ? 'is-invalid' : ''
      }`}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      <div className="dual-pred-head">
        <span className="dual-pred-who mono">
          <b className="slot-tag">{slot}</b> {driverCode} → {targetCompound}{' '}
          {targetMeta.letterLabel}
        </span>
        <span
          className="tyre-badge-xs"
          style={{ backgroundColor: curMeta.color, color: curMeta.textColor }}
          title={`当前使用 ${curMeta.shortLabel}（已跑 ${Math.round(car?.tyreAgeLaps ?? 0)} 圈）`}
        >
          {car?.tyreCompound}·{Math.round(car?.tyreAgeLaps ?? 0)}圈
        </span>
      </div>

      {/* Primary Hero Row: Pit Window Options (Net Time Delta + Rejoin Position FIRST) */}
      <div className="pit-window-strip" data-testid={windowTestId}>
        {windowOpts.map((opt) => {
          const gainFmt = formatPitGainText(opt.netGainVsStayOutMs);
          return (
            <div
              key={opt.pitInLaps}
              className={`pit-win-cell ${!hideRecommendations && opt.isRecommended ? 'is-best' : ''} ${
                !opt.valid ? 'is-disabled' : ''
              }`}
              title={
                opt.reason ??
                `${driverCode} ${opt.label} 相比继续不进站（未来 ${opt.horizonLaps} 圈累计净差：省时=正收益，慢=负收益；预计出站 P${opt.rejoinPosition ?? '-'}）`
              }
            >
              <div className="pit-win-top">
                <span className="pit-win-label">{opt.label}</span>
                <span className="pit-win-pos mono">
                  {opt.valid && opt.rejoinPosition !== null ? `P${opt.rejoinPosition}` : '—'}
                </span>
              </div>
              <strong className={`mono pit-win-val ${gainFmt.isPositive ? 'text-ok' : 'muted-xs'}`}>
                {opt.valid && opt.rejoinPosition !== null ? gainFmt.text : '—'}
              </strong>
            </div>
          );
        })}
      </div>

      {/* Secondary Detail Row: Rejoin Position Range, Pit Loss & Steady Pace */}
      {!pred ? (
        <div className="dual-pred-pending muted-xs">{predictionUpdating ? '策略计算中...' : '实时预测已关闭'}</div>
      ) : !pred.valid ? (
        <div className="dual-pred-note text-warn">{pred.invalidReason ?? pred.note}</div>
      ) : (
        <div className="dual-pred-kpis mono">
          <span title="进站换胎后预计重返赛道的实时排名及波动区间">
            出站<strong>P{pred.estimatedRejoinPosition}</strong>
            <small className="muted-xs">
              ({pred.rejoinPositionRange[0]}–{pred.rejoinPositionRange[1]})
            </small>
          </span>
          <span title="维修区通道通行与停站换胎预计总耗时">
            {pred.isRedFlagFreeSwap ? (
              <strong className="text-ok">0.0s 免费</strong>
            ) : (
              <>进站{(pred.estimatedPitLossMs / 1000).toFixed(1)}s</>
            )}
          </span>
          <span title="换上目标轮胎达到工作温度后，相对当前旧胎的单圈速度变化">
            <strong className={paceFmt?.toneClass}>{paceFmt?.text}</strong>
          </span>
        </div>
      )}

      {/* Candidate Tyre Out-Lap Warmup Hint */}
      <div
        className={`dual-pred-warmup ${candidateWarmupWarn ? 'is-warn' : 'muted-xs'}`}
        data-testid={`${inModal ? 'modal-' : ''}candidate-warmup-hint-${slot}`}
        title={
          matchingCandidate && pred.undercutSummary
            ? `${candidateWarmupText} · ${pred.undercutSummary}`
            : candidateWarmupText
        }
      >
        {candidateWarmupText}
      </div>
    </div>
  );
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

  const [carAId, carBId] = observation.playerDriverIds;
  const playerCars = observation.playerDriverIds.map((id) => observation.cars.find((car) => car.driverId === id));
  const compA = tyreAnalyses?.[carAId]?.candidateCompound ?? selectedCompounds[carAId] ?? 'M';
  const compB = tyreAnalyses?.[carBId]?.candidateCompound ?? selectedCompounds[carBId] ?? 'M';

  const selectedSlot = selectedDriverId === carBId ? 'B' : 'A';
  const selectedCar = playerCars[selectedSlot === 'B' ? 1 : 0];
  const selectedCompound = tyreAnalysis.candidateCompound;
  const selectedSpec = selectedCar ? observation.compounds[selectedCar.tyreCompound] : undefined;
  const targetMeta = COMPOUND_META[selectedCompound];

  // Tyre degradation chart data
  const { currentCurve, candidateCurve, historicalPoints, horizonLaps } = tyreAnalysis;
  const minHistOffset = historicalPoints.length > 0 ? -Math.min(6, historicalPoints.length) : 0;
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
    const svgW = compact ? 460 : 640;
    const svgH = compact ? 100 : 210;
    const padL = compact ? 40 : 48;
    const padR = compact ? 10 : 16;
    const padT = compact ? 15 : 18;
    const padB = compact ? 18 : 22;
    const plotW = svgW - padL - padR;
    const plotH = svgH - padT - padB;
    const axisFont = compact ? 9.5 : 11;
    const labelFont = compact ? 9.5 : 11.5;

    const toX = (offset: number) => padL + ((offset - minHistOffset) / totalSpanOffsets) * plotW;
    const toY = (deltaMs: number) => svgH - padB - ((deltaMs - minDeltaMs) / spanMs) * plotH;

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
    const currentPolyline = currentCoords
      .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');
    const candidatePolyline = candidateCoords
      .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');
    const yZero = toY(0);
    const xNow = toX(0);
    const firstCliffIdx = currentCurve.findIndex(
      (p) => p.cliffRisk === 'high' || p.cliffRisk === 'cliff',
    );
    const cliffZoneX = firstCliffIdx >= 0 ? currentCoords[firstCliffIdx]?.x ?? svgW - padR : null;

    const endStayYRaw = currentCoords[currentCoords.length - 1]?.y ?? yZero;
    const endPitYRaw = candidateCoords[candidateCoords.length - 1]?.y ?? Math.max(padT + 14, yZero + 18);
    let stayLabelY = Math.max(padT + 12, Math.min(svgH - padB - 4, endStayYRaw - 4));
    let pitLabelY = Math.max(padT + 12, Math.min(svgH - padB - 4, endPitYRaw + 9));
    if (Math.abs(stayLabelY - pitLabelY) < (compact ? 14 : 17)) {
      if (endStayYRaw <= endPitYRaw) {
        stayLabelY = Math.max(padT + 11, stayLabelY - 7);
        pitLabelY = Math.min(svgH - padB - 3, stayLabelY + (compact ? 14 : 17));
      } else {
        pitLabelY = Math.max(padT + 11, pitLabelY - 7);
        stayLabelY = Math.min(svgH - padB - 3, pitLabelY + (compact ? 14 : 17));
      }
    }
    const stayColor = selectedSpec ? COMPOUND_META[selectedSpec.code].color : '#38BDF8';
    const currentLapAnchorX = Math.min(svgW - padR - 46, Math.max(padL + 3, xNow + 4));
    const activeOffsetRaw = tyreHoverOffset ?? tyrePinnedOffset;
    const activeOffset =
      activeOffsetRaw !== null && activeOffsetRaw >= 0 && activeOffsetRaw <= horizonLaps
        ? activeOffsetRaw
        : null;
    const hoveredCurPt =
      activeOffset !== null ? currentCurve.find((p) => p.lapOffset === activeOffset) : undefined;
    const hoveredCandPt =
      activeOffset !== null ? candidateCurve.find((p) => p.lapOffset === activeOffset) : undefined;
    const formatSignedDeltaMs = (ms: number) => {
      const s = ms / 1000;
      if (Math.abs(s) < 0.05) return '0.0s';
      return s > 0 ? `+${s.toFixed(1)}s` : `−${Math.abs(s).toFixed(1)}s`;
    };
    const pickOffsetFromClientX = (clientX: number, rect: DOMRect) => {
      const x = ((clientX - rect.left) / Math.max(1, rect.width)) * svgW;
      const rawOffset = Math.round(minHistOffset + ((x - padL) / Math.max(1, plotW)) * totalSpanOffsets);
      return Math.max(0, Math.min(horizonLaps, rawOffset));
    };

    return (
      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        className={compact ? 'deg-svg' : 'deg-svg-modal'}
        role="img"
        aria-label="轮胎圈速变化趋势图：纵轴为相对现用胎当前圈速的秒差，横轴为距今圈数，悬停或点按查看精确数值"
        onMouseLeave={() => setTyreHoverOffset(null)}
        onMouseMove={(e) => {
          setTyreHoverOffset(pickOffsetFromClientX(e.clientX, e.currentTarget.getBoundingClientRect()));
        }}
        onClick={(e) => {
          const picked = pickOffsetFromClientX(e.clientX, e.currentTarget.getBoundingClientRect());
          setTyrePinnedOffset((prev) => (prev === picked ? null : picked));
        }}
      >
        {cliffZoneX !== null && (
          <rect
            x={cliffZoneX}
            y={padT}
            width={Math.max(4, svgW - padR - cliffZoneX)}
            height={plotH}
            fill="rgba(225, 29, 46, 0.14)"
          />
        )}
        <line
          x1={padL}
          y1={yZero}
          x2={svgW - padR}
          y2={yZero}
          stroke="var(--chart-grid)"
          strokeDasharray="3 2"
          strokeWidth="1"
          data-testid="tyre-plot-baseline"
        />
        <line
          x1={xNow}
          y1={padT}
          x2={xNow}
          y2={svgH - padB}
          stroke="#38BDF8"
          strokeDasharray="2 2"
          strokeWidth="1.2"
        />
        {histAligned.map((h) => (
          <circle
            key={`hist-${h.lap}`}
            cx={toX(h.offset)}
            cy={toY(h.deltaMs)}
            r={compact ? 2.6 : 3.4}
            fill={stayColor}
            opacity="0.82"
          />
        ))}
        {candidatePolyline && (
          <polyline
            fill="none"
            stroke={targetMeta.color}
            strokeWidth="2.1"
            strokeDasharray="4 2.5"
            points={candidatePolyline}
          />
        )}
        {currentPolyline && (
          <polyline
            fill="none"
            stroke={stayColor}
            strokeWidth="2.3"
            points={currentPolyline}
          />
        )}
        {currentCoords.map(({ x, y, pt }) => (
          <circle
            key={`cur-${pt.lapOffset}`}
            cx={x}
            cy={y}
            r={pt.lapOffset === 0 ? 3.5 : 2.0}
            fill={pt.cliffRisk === 'cliff' || pt.cliffRisk === 'high' ? '#EF4444' : '#F3F4F6'}
          />
        ))}

        {/* Direct on-chart comparison labels for instant default-screen readability */}
        <text
          x={currentLapAnchorX}
          y={padT + 9}
          fill="#7DD3FC"
          fontSize={labelFont}
          fontWeight="600"
          stroke="#0A0C11"
          strokeWidth="3.2"
          paintOrder="stroke"
          data-testid="tyre-label-current-lap"
        >
          当前圈 L{observation.leaderLap}
        </text>
        <text
          x={svgW - padR - 4}
          y={stayLabelY}
          textAnchor="end"
          fill={stayColor}
          fontSize={labelFont}
          fontWeight="700"
          stroke="#0A0C11"
          strokeWidth="3.4"
          paintOrder="stroke"
          data-testid="tyre-label-stay"
        >
          继续用当前胎({tyreAnalysis.currentCompound})
        </text>
        <text
          x={svgW - padR - 4}
          y={pitLabelY}
          textAnchor="end"
          fill={candidateCoords.length > 0 ? targetMeta.color : '#F59E0B'}
          fontSize={labelFont}
          fontWeight="700"
          stroke="#0A0C11"
          strokeWidth="3.4"
          paintOrder="stroke"
          data-testid="tyre-label-pit"
        >
          {candidateCoords.length > 0
            ? `现在换胎(${selectedCompound})`
            : `现在换胎(${selectedCompound}耗尽)`}
        </text>

        {activeOffset !== null && hoveredCurPt && (
          <g pointerEvents="none" data-testid="tyre-hover-tooltip">
            <line
              x1={toX(activeOffset)}
              y1={padT}
              x2={toX(activeOffset)}
              y2={svgH - padB}
              stroke="var(--chart-cursor)"
              strokeWidth="0.9"
              opacity="0.45"
            />
            {(() => {
              const hx = toX(activeOffset);
              const tipW = compact ? 128 : 158;
              const tipH = compact ? 42 : 52;
              const placeLeft = hx + 8 + tipW > svgW - padR;
              const tipX = placeLeft
                ? Math.max(padL + 2, hx - 8 - tipW)
                : Math.min(svgW - padR - tipW - 2, hx + 8);
              const tipY = padT + 2;
              const tipFont = compact ? 8.5 : 10;
              return (
                <g>
                  <rect
                    x={tipX}
                    y={tipY}
                    width={tipW}
                    height={tipH}
                    rx="3"
                    fill="rgba(10, 12, 17, 0.94)"
                    stroke="rgba(148, 163, 184, 0.4)"
                    strokeWidth="0.8"
                  />
                  <text x={tipX + 5} y={tipY + (compact ? 10 : 12)} fill="#CBD5E1" fontSize={tipFont} fontWeight="700">
                    +{activeOffset}圈 · 衰减阈值 {tyreAnalysis.cliffWearThresholdPct}%
                  </text>
                  <text x={tipX + 5} y={tipY + (compact ? 22 : 27)} fill={stayColor} fontSize={tipFont} fontWeight="700">
                    现用{tyreAnalysis.currentCompound}: {formatSignedDeltaMs(hoveredCurPt.deltaVsStartMs)} (磨{hoveredCurPt.projectedWearPct}%)
                  </text>
                  <text
                    x={tipX + 5}
                    y={tipY + (compact ? 34 : 42)}
                    fill={hoveredCandPt ? targetMeta.color : '#F59E0B'}
                    fontSize={tipFont}
                    fontWeight="700"
                  >
                    {hoveredCandPt
                      ? `换${selectedCompound}: ${formatSignedDeltaMs(hoveredCandPt.deltaVsStartMs)} (磨${hoveredCandPt.projectedWearPct}%)`
                      : `换${selectedCompound}: 库存耗尽`}
                  </text>
                </g>
              );
            })()}
          </g>
        )}

        {(() => {
          const topTickY = padT + 6;
          const botTickY = svgH - padB;
          const zeroTickY = Math.max(padT + 9, Math.min(svgH - padB - 2, yZero + 3));
          const showTopTick = zeroTickY - topTickY >= 12;
          const showBotTick = botTickY - zeroTickY >= 12;
          return (
            <>
              {showTopTick && (
                <text x={3} y={topTickY} fill="var(--chart-axis)" fontSize={axisFont}>
                  +{(maxDeltaMs / 1000).toFixed(1)}s
                </text>
              )}
              <text x={3} y={zeroTickY} fill="#D1D5DB" fontSize={axisFont} fontWeight="600">
                0.0s
              </text>
              {showBotTick && (
                <text x={3} y={botTickY} fill="var(--chart-axis)" fontSize={axisFont}>
                  {formatSignedDeltaMs(minDeltaMs)}
                </text>
              )}
            </>
          );
        })()}
        {minHistOffset < 0 && (
          <text x={padL} y={svgH - 4} fill="var(--chart-axis)" fontSize={axisFont}>
            {minHistOffset}圈
          </text>
        )}
        <text
          x={minHistOffset < 0 ? Math.max(padL + 26, xNow - 10) : padL}
          y={svgH - 4}
          fill="#7DD3FC"
          fontSize={axisFont}
        >
          当前
        </text>
        <text x={svgW - padR} y={svgH - 4} textAnchor="end" fill="var(--chart-axis)" fontSize={axisFont}>
          +{horizonLaps}圈
        </text>
      </svg>
    );
  };

  const wetCross = crossover.wetToInterThresholdPct;
  const dryCross = crossover.interToDryThresholdPct;
  const dryWidthPct = dryCross ?? 0;
  const interWidthPct =
    wetCross !== null ? Math.max(0, wetCross - dryWidthPct) : Math.max(0, 100 - dryWidthPct);
  const wetWidthPct = Math.max(0, 100 - dryWidthPct - interWidthPct);
  const activeWetZone: 'dry' | 'inter' | 'wet' =
    wetCross !== null && crossover.currentWetnessPct > wetCross
      ? 'wet'
      : dryCross !== null && crossover.currentWetnessPct <= dryCross
        ? 'dry'
        : 'inter';
  const activeWetZoneLabel =
    activeWetZone === 'dry' ? '干胎区' : activeWetZone === 'inter' ? '半雨区' : '全雨区';
  const recWetCompMeta = COMPOUND_META[crossover.recommendedCompound];

  const conflictPillMeta =
    dualPrediction?.conflictStatus === 'active_queue'
      ? { label: '工位排队中', tone: 'warn' }
      : dualPrediction?.conflictStatus === 'order_conflict'
        ? { label: '已排同圈冲突', tone: 'warn' }
        : dualPrediction?.conflictStatus === 'draft_conflict'
          ? { label: '候选同圈冲突', tone: 'warn' }
          : { label: '工位无冲突', tone: 'ok' };

  return (
    <section
      className="panel strategy-panel"
      aria-label="双车策略预测与图表分析"
      data-pro-mode={isProMode ? 'true' : 'false'}
    >
      {/* Panel 1: Top Priority — Pit Plan Net Time Deltas & Rejoin Positions + Candidate Warmup Hints */}
      <div className="strat-card" data-testid="pit-rejoin-card">
        <div className="strat-card-head" data-testid="dual-car-prediction-card">
          <strong>进站方案净差与出站位置（第 {dualPrediction?.observedLap ?? observation.leaderLap} 圈）</strong>
          <span className={`pill ${predictionUpdating ? 'pill-warn' : 'pill-info'}`} data-testid="strategy-prediction-status">
            {predictionLabel}
          </span>
        </div>

        <div className="dual-pred-grid">
          <DriverFullPredictionColumn
            slot="A"
            driverId={carAId}
            targetCompound={compA}
            prediction={dualPrediction?.carA ?? null}
            predictionUpdating={predictionUpdating}
            tyreAnalysis={tyreAnalyses?.[carAId]}
            observation={observation}
            isFocused={selectedDriverId === carAId}
            hideRecommendations={isProMode}
            windowTestId="pit-window-strip"
            onSelect={() => onSelectDriver(carAId)}
          />
          <DriverFullPredictionColumn
            slot="B"
            driverId={carBId}
            targetCompound={compB}
            prediction={dualPrediction?.carB ?? null}
            predictionUpdating={predictionUpdating}
            tyreAnalysis={tyreAnalyses?.[carBId]}
            observation={observation}
            isFocused={selectedDriverId === carBId}
            hideRecommendations={isProMode}
            windowTestId="pit-window-strip-B"
            onSelect={() => onSelectDriver(carBId)}
          />
        </div>

        {dualPrediction && dualPrediction.jointOptions.length > 0 && (
          <div className="joint-seq-strip" aria-label="双车进站顺序方案对比">
            {dualPrediction.jointOptions.map((opt) => {
              const isBest = !isProMode && opt.planId === dualPrediction.recommendedSequence;
              const deltaFmt =
                opt.combinedTimeDeltaVsSameLapMs === null
                  ? '—'
                  : Math.abs(opt.combinedTimeDeltaVsSameLapMs) < 50
                    ? '基准'
                    : opt.combinedTimeDeltaVsSameLapMs > 0
                      ? `省${(opt.combinedTimeDeltaVsSameLapMs / 1000).toFixed(1)}s`
                      : `慢${(Math.abs(opt.combinedTimeDeltaVsSameLapMs) / 1000).toFixed(1)}s`;
              const isPositive =
                opt.combinedTimeDeltaVsSameLapMs !== null && opt.combinedTimeDeltaVsSameLapMs >= 50;
              return (
                <div
                  key={opt.planId}
                  className={`joint-seq-chip mono ${isBest ? 'is-best' : ''}`}
                  title={`方案 ${opt.label}：出站 P${opt.carARejoinPos ?? '-'} / P${opt.carBRejoinPos ?? '-'}，排队等待 ${(opt.queueWaitMs / 1000).toFixed(1)} 秒`}
                >
                  <div className="joint-seq-top">
                    <span>{opt.label}</span>
                    <strong className={isPositive ? 'text-ok' : ''}>{deltaFmt}</strong>
                  </div>
                  <span className="joint-seq-pos">
                    出站 P{opt.carARejoinPos ?? '-'}/P{opt.carBRejoinPos ?? '-'}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        <div
          className={`dual-conflict-bar ${conflictPillMeta.tone === 'warn' ? 'is-warning' : ''}`}
          data-testid="dual-conflict-bar"
        >
          <span className={`pill pill-${conflictPillMeta.tone}`}>{conflictPillMeta.label}</span>
          <span className="dual-conflict-text">
            {dualPrediction?.conflictSummary ?? '正在评估双车同圈进站排队与错峰收益...'}
          </span>
        </div>
      </div>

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
        <div className="dual-tyre-health-row">
          {playerCars.map((car, idx) => {
            if (!car) return null;
            const slot = idx === 0 ? 'A' : 'B';
            const carAnalysis = tyreAnalyses?.[car.driverId];
            const optLaps = carAnalysis?.optimalWindowLaps ?? carAnalysis?.lapsToCliff ?? null;
            const active = car.driverId === selectedCar?.driverId;
            const thermalStatus = carAnalysis?.thermalStatus ?? getCarThermalStatus(car, observation);
            const thermalMeta = THERMAL_DISPLAY_META[thermalStatus.state];
            const impactText = formatThermalImpactShort(thermalStatus);
            const curCompMeta = COMPOUND_META[car.tyreCompound];

            let statusSubText =
              optLaps === 0
                ? '已入衰减区 · 建议换胎'
                : optLaps !== null
                  ? `工作窗内 · 窗余${optLaps}圈`
                  : '工作窗内 · 状态正常';
            if (thermalStatus.state === 'cold' && impactText) {
              statusSubText = `偏冷：${impactText}`;
            } else if (thermalStatus.state === 'hot' && impactText) {
              statusSubText = `过热：${impactText}`;
            } else if (thermalStatus.state === 'warming' && impactText) {
              statusSubText = `升温中：${impactText}`;
            }

            return (
              <button
                key={car.driverId}
                type="button"
                data-testid={`tyre-card-${slot}`}
                data-thermal-state={thermalStatus.state}
                className={`tyre-car-card mono is-thermal-${thermalMeta.tone} ${active ? 'active' : ''}`}
                onClick={() => onSelectDriver(car.driverId)}
                title={`${car.driverCode} 当前胎 ${car.tyreCompound}（已跑 ${Math.round(car.tyreAgeLaps)} 圈 · 磨损 ${car.tyreWearPct}% · 温标 ${Math.round(thermalStatus.temperatureNorm * 100)}% / 平衡 ${Math.round(thermalStatus.equilibriumTempNorm * 100)}% · 衰减阈值 ${carAnalysis?.cliffWearThresholdPct ?? 80}%）`}
              >
                <div className="tyre-car-card-top">
                  <span className="tyre-car-id">
                    <b className="slot-tag">{slot}</b>
                    <strong>{car.driverCode}</strong>
                    <span
                      className="tyre-badge-mini"
                      style={{ backgroundColor: curCompMeta.color, color: curCompMeta.textColor }}
                    >
                      {car.tyreCompound}
                    </span>
                    <span className="muted-xs">磨损{car.tyreWearPct}%</span>
                  </span>
                  <span
                    className={`thermal-corner-badge is-${thermalMeta.tone}`}
                    data-testid={`tyre-thermal-badge-${slot}`}
                  >
                    {thermalMeta.badge}
                  </span>
                </div>
                <div
                  className={`tyre-impact-line is-${thermalMeta.tone}`}
                  data-testid={`tyre-thermal-impact-${slot}`}
                >
                  {statusSubText}
                </div>
              </button>
            );
          })}
        </div>

        <div
          className="tyre-tab-stage"
          data-testid="tyre-tab-stage"
          data-active-tab={tyreViewTab}
        >
          {tyreViewTab === 'curves' ? (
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
                  onClick={() => setTyreDetailOpen((v) => !v)}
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
              {renderTyreSvg(true)}
              <div className="curve-legend muted-xs">
                <span className="legend-inline-series">
                  <span>
                    <i
                      className="legend-swatch"
                      style={{
                        background: selectedSpec ? COMPOUND_META[selectedSpec.code].color : '#38BDF8',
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
          ) : tyreViewTab === 'table' ? (
            <div className="compound-table-wrap" data-testid="compound-strategy-table">
              <table className="compound-table mono">
                <thead>
                  <tr>
                    <th>配方</th>
                    <th>库存</th>
                    <th>出站首圈</th>
                    <th>稳态圈速</th>
                    <th>最佳窗口</th>
                  </tr>
                </thead>
                <tbody>
                  {tyreAnalysis.compoundTable.map((row) => {
                    const meta = COMPOUND_META[row.compound];
                    const isExhausted = Boolean(row.exhausted) || row.availableSets === 0;
                    return (
                      <tr
                        key={row.compound}
                        className={`${!isProMode && row.isOptimalNow ? 'is-optimal-comp' : ''} ${
                          row.compound === selectedCompound ? 'is-target-comp' : ''
                        } ${isExhausted ? 'is-exhausted-comp' : ''}`}
                      >
                        <td>
                          <span
                            className="tyre-badge-xs"
                            style={{ backgroundColor: meta.color, color: meta.textColor }}
                          >
                            {row.compound}
                          </span>
                        </td>
                        <td className={isExhausted ? 'text-warn' : ''}>
                          {isExhausted ? '0 套(耗尽)' : `${row.availableSets} 套`}
                        </td>
                        <td>{isExhausted ? '—' : formatLapTime(row.outLapTimeMs)}</td>
                        <td>{isExhausted ? '—' : formatLapTime(row.steadyLapTimeMs)}</td>
                        <td>
                          {isExhausted
                            ? '无可用胎'
                            : `约${row.estimatedUsefulLaps}圈 (${row.cliffWearThresholdPct ?? 80}%)`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="multi-stop-panel" data-testid="multi-stop-plans">
              {observation.weather.trackTempC <= (observation.compounds.H?.coldTrackThresholdC ?? 27) && (
                <div className="multi-stop-cold-warn mono">
                  赛温 {observation.weather.trackTempC.toFixed(1)}°C 偏低：硬胎 (H) 出站升温较慢，前两圈损失明显
                </div>
              )}
              <div className="multi-stop-grid">
                {[carAId, carBId].map((cid) => {
                  const summary = multiStopPlans?.[cid];
                  const topPlans = (summary?.plans ?? []).slice(0, 3);
                  return (
                    <div key={cid} className="multi-stop-car-col">
                      <div className="multi-stop-car-head mono">
                        <strong>{summary?.driverCode ?? cid}</strong>
                        <span className="muted-xs">
                          余 {summary?.remainingLaps ?? '--'} 圈 · 备胎 {summary?.totalAvailableSets ?? 0} 套
                        </span>
                      </div>
                      {summary?.inventoryWarning && (
                        <div className="text-warn mono multi-stop-inv-warn">
                          {summary.inventoryWarning}
                        </div>
                      )}
                      <div className="multi-stop-rows">
                        {topPlans.map((plan) => (
                          <div
                            key={plan.planId}
                            className={`multi-stop-row mono ${
                              !isProMode && plan.isRecommended ? 'is-best' : ''
                            }`}
                            title={plan.note}
                          >
                            <span className="multi-stop-label">
                              {plan.label}
                              {!plan.satisfiesDryRule && ' · 缺干胎种'}
                            </span>
                            <span className={plan.deltaVsBestMs === 0 ? 'text-ok' : 'muted-xs'}>
                              {plan.deltaVsBestMs === 0
                                ? '基准'
                                : `+${(plan.deltaVsBestMs / 1000).toFixed(1)}s`}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div
          className="wetness-fold-wrap"
          data-testid="wetness-crossover-bar"
        >
          <button
            ref={wetnessToggleRef}
            type="button"
            className={`wetness-fold-trigger ${wetnessPopoverOpen ? 'open' : ''}`}
            data-testid="wetness-crossover-toggle"
            aria-expanded={wetnessPopoverOpen}
            onClick={() => setWetnessPopoverOpen((v) => !v)}
          >
            <span className="wetness-trigger-left">
              <span className={`wetness-zone-dot is-${activeWetZone}`} aria-hidden="true" />
              <span className="mono">
                湿度 {crossover.currentWetnessPct}% · {activeWetZoneLabel}
              </span>
            </span>
            <span className="wetness-trigger-caret" aria-hidden="true">
              {wetnessPopoverOpen ? '▴' : '▾'}
            </span>
          </button>

          {wetnessPopoverOpen && (
            <div
              className="wetness-popover"
              role="region"
              aria-label="路面湿度适胎色带与阈值"
              data-testid="wetness-crossover-popover"
            >
              <div className="crossover-head muted-xs">
                <strong>路面湿度适胎</strong>
                <span className="mono">
                  湿度 {crossover.currentWetnessPct}% ·{' '}
                  <strong style={{ color: recWetCompMeta.color }}>{recWetCompMeta.shortLabel}最优</strong>
                </span>
              </div>
              <div className="crossover-track">
                {dryWidthPct > 0 && (
                  <div
                    className={`crossover-zone crossover-zone-dry ${activeWetZone === 'dry' ? 'is-active' : ''}`}
                    style={{ width: `${dryWidthPct}%` }}
                  >
                    <span>干胎</span>
                  </div>
                )}
                {interWidthPct > 0 && (
                  <div
                    className={`crossover-zone crossover-zone-inter ${activeWetZone === 'inter' ? 'is-active' : ''}`}
                    style={{ width: `${interWidthPct}%` }}
                  >
                    <span>半雨胎</span>
                  </div>
                )}
                {wetWidthPct > 0 && (
                  <div
                    className={`crossover-zone crossover-zone-wet ${activeWetZone === 'wet' ? 'is-active' : ''}`}
                    style={{ width: `${wetWidthPct}%` }}
                  >
                    <span>全雨胎</span>
                  </div>
                )}
                <div
                  className="crossover-needle"
                  style={{ left: `${Math.min(98.5, Math.max(1.5, crossover.currentWetnessPct))}%` }}
                />
              </div>
              <div className="wetness-thresholds mono">
                <span>
                  <i className="wetness-zone-dot is-dry" />
                  干胎 {dryCross !== null ? `≤${dryCross}%` : '暂不适'}
                </span>
                <span>
                  <i className="wetness-zone-dot is-inter" />
                  半雨胎 {dryCross !== null ? `${dryCross + 1}` : '0'}–{wetCross ?? 100}%
                </span>
                <span>
                  <i className="wetness-zone-dot is-wet" />
                  全雨胎 {wetCross !== null ? `>${wetCross}%` : '—'}
                </span>
              </div>
              <div className="crossover-explain muted-xs">{crossover.explanation}</div>
            </div>
          )}
        </div>
      </div>

      {/* Panel 3: Split Race Trend (Trace / Pace) + Always-Visible Stint History */}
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
              onClick={() => setTrendTab('trace')}
            >
              车距轨迹
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={trendTab === 'pace'}
              data-testid="analytics-tab-pace"
              className={`btn-filter ${trendTab === 'pace' ? 'active' : ''}`}
              onClick={() => setTrendTab('pace')}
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
            onChangeReferenceMode={setTraceRefMode}
            compact
          />
        ) : (
          <RacePaceChart observation={observation} compact />
        )}

        <div className="stint-divider" />
        <StintHistoryChart observation={observation} multiStopPlans={multiStopPlans} compact />
      </div>

      <RaceDialog
        open={expandedOpen}
        className="analytics-modal"
        testId="expanded-analytics-modal"
        titleId="expanded-analytics-title"
        onDismiss={() => setExpandedOpen(false)}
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
                  onClick={() => setExpandedOpen(false)}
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
                  onChangeReferenceMode={setTraceRefMode}
                  compact={false}
                />
              </div>
              <div className="strat-card">
                <RacePaceChart observation={observation} compact={false} />
              </div>
              <div className="strat-card">
                <strong>
                  轮胎圈速变化预测（{selectedCar?.driverCode} · 现用 {selectedCar?.tyreCompound} 对比换 {selectedCompound} 胎）
                </strong>
                {renderTyreSvg(false)}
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
                <StintHistoryChart observation={observation} multiStopPlans={multiStopPlans} compact={false} />
              </div>
            </div>
          </>
        )}
      </RaceDialog>
    </section>
  );
}
