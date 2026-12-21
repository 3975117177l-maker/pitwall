import type { TyreStrategyAnalysis } from '@pitwall/contracts';
import { COMPOUND_META } from '../format.js';

function formatSignedDeltaMs(ms: number): string {
  const s = ms / 1000;
  if (Math.abs(s) < 0.05) return '0.0s';
  return s > 0 ? `+${s.toFixed(1)}s` : `−${Math.abs(s).toFixed(1)}s`;
}

export function TyreDegradationChart({
  compact,
  tyreAnalysis,
  leaderLap,
  stayColor,
  activeOffsetRaw,
  onHoverOffsetChange,
  onTogglePin,
}: {
  compact: boolean;
  tyreAnalysis: TyreStrategyAnalysis;
  leaderLap: number;
  stayColor: string;
  activeOffsetRaw: number | null;
  onHoverOffsetChange: (offset: number | null) => void;
  onTogglePin: (offset: number) => void;
}) {
  const selectedCompound = tyreAnalysis.candidateCompound;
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
  const currentLapAnchorX = Math.min(svgW - padR - 46, Math.max(padL + 3, xNow + 4));
  const activeOffset =
    activeOffsetRaw !== null && activeOffsetRaw >= 0 && activeOffsetRaw <= horizonLaps
      ? activeOffsetRaw
      : null;
  const hoveredCurPt =
    activeOffset !== null ? currentCurve.find((p) => p.lapOffset === activeOffset) : undefined;
  const hoveredCandPt =
    activeOffset !== null ? candidateCurve.find((p) => p.lapOffset === activeOffset) : undefined;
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
      onMouseLeave={() => onHoverOffsetChange(null)}
      onMouseMove={(e) => {
        onHoverOffsetChange(pickOffsetFromClientX(e.clientX, e.currentTarget.getBoundingClientRect()));
      }}
      onClick={(e) => {
        const picked = pickOffsetFromClientX(e.clientX, e.currentTarget.getBoundingClientRect());
        onTogglePin(picked);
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
        当前圈 L{leaderLap}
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
}
