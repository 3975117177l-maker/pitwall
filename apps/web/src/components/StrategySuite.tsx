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
import { useState } from 'react';
import {
  CLIFF_RISK_META,
  COMPOUND_META,
  formatLapTime,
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
  tyreAnalyses?: Record<string, TyreStrategyAnalysis>;
  multiStopPlans?: Record<string, MultiStopStrategySummary>;
  onSelectDriver: (driverId: string) => void;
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
  observation,
  isFocused,
  hideRecommendations,
  windowTestId,
  onSelect,
}: {
  slot: 'A' | 'B';
  driverId: string;
  targetCompound: TyreCompound;
  prediction: PitRejoinPrediction | null;
  observation: PlayerObservation;
  isFocused: boolean;
  hideRecommendations: boolean;
  windowTestId: string;
  onSelect: () => void;
}) {
  const car = observation.cars.find((c) => c.driverId === driverId);
  const targetMeta = COMPOUND_META[targetCompound];
  const curMeta = car ? COMPOUND_META[car.tyreCompound] : COMPOUND_META.M;
  const pred = prediction;
  const driverCode = car?.driverCode ?? driverId;
  const paceFmt = pred ? formatPaceDeltaText(pred.projectedLapPaceDeltaMs) : null;
  const windowOpts = pred?.pitWindowComparison ?? FALLBACK_WINDOW_OPTIONS;

  return (
    <div
      role="button"
      tabIndex={0}
      data-testid={`pred-card-${slot}`}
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

      {!pred ? (
        <div className="dual-pred-pending muted-xs">策略计算中...</div>
      ) : !pred.valid ? (
        <div className="dual-pred-body">
          <div className="dual-pred-kpis mono">
            <span>出站 —</span>
            <span>进站 —</span>
            <span className={paceFmt?.toneClass}>{paceFmt?.text}</span>
          </div>
          <div className="dual-pred-note text-warn">{pred.invalidReason ?? pred.note}</div>
        </div>
      ) : (
        <div className="dual-pred-body">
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
          <div className="dual-pred-note muted-xs">
            {pred.undercutSummary ??
              (pred.nearbyAheadDriverCode
                ? `出站前方 ${pred.nearbyAheadDriverCode} +${((pred.gapAheadMs ?? 0) / 1000).toFixed(1)}s`
                : '出站前方洁净空气')}
          </div>
        </div>
      )}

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
                `${driverCode} ${opt.label} 相比继续不进站（未来 ${opt.horizonLaps} 圈累计净差：省时=正收益，慢=负收益）`
              }
            >
              <span className="pit-win-label">{opt.label}</span>
              <strong className={`mono pit-win-val ${gainFmt.isPositive ? 'text-ok' : 'muted-xs'}`}>
                {opt.valid && opt.rejoinPosition !== null
                  ? `${gainFmt.text}·P${opt.rejoinPosition}`
                  : '—'}
              </strong>
            </div>
          );
        })}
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
  isPredictionStale,
  crossover,
  tyreAnalysis,
  tyreAnalyses,
  multiStopPlans,
  onSelectDriver,
}: StrategySuiteProps) {
  const [tyreViewTab, setTyreViewTab] = useState<'curves' | 'table' | 'plans'>('curves');
  const [trendTab, setTrendTab] = useState<'trace' | 'pace'>('trace');
  const isProMode = difficulty === 'pro';
  const [traceRefMode, setTraceRefMode] = useState<RaceTraceReferenceMode>('leader');
  const [expandedOpen, setExpandedOpen] = useState(false);

  const playerCars = observation.cars.filter((c) => c.isPlayer);
  const carA = playerCars[0];
  const carB = playerCars[1];
  const carAId = dualPrediction?.carA.driverId ?? carA?.driverId ?? selectedDriverId;
  const carBId = dualPrediction?.carB.driverId ?? carB?.driverId ?? selectedDriverId;
  const compA = selectedCompounds[carAId] ?? 'M';
  const compB = selectedCompounds[carBId] ?? 'M';

  const selectedCar =
    observation.cars.find((c) => c.driverId === selectedDriverId) ?? carA;
  const selectedCompound = selectedCompounds[selectedCar?.driverId ?? carAId] ?? 'M';
  const selectedSpec = selectedCar ? observation.compounds[selectedCar.tyreCompound] : undefined;
  const targetMeta = COMPOUND_META[selectedCompound];
  const cliffMeta = selectedCar ? CLIFF_RISK_META[selectedCar.tyreCliffRisk] : CLIFF_RISK_META.low;
  const thermalMeta = THERMAL_ZONE_META[tyreAnalysis.thermalZone];

  const horizonLapsPred = dualPrediction?.carA.horizonLaps ?? dualPrediction?.carB.horizonLaps ?? 3;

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

    return (
      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        className={compact ? 'deg-svg' : 'deg-svg-modal'}
        role="img"
        aria-label="轮胎圈速变化趋势图：纵轴为相对现用胎当前圈速的秒差，横轴为距今圈数"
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
          stroke="#4B5263"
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

        <text x={3} y={padT + 6} fill="#8B92A1" fontSize={axisFont}>
          +{(maxDeltaMs / 1000).toFixed(1)}s
        </text>
        <text
          x={3}
          y={Math.max(padT + 15, Math.min(svgH - padB - 2, yZero + 3))}
          fill="#D1D5DB"
          fontSize={axisFont}
        >
          0.0s
        </text>
        <text x={3} y={svgH - padB} fill="#8B92A1" fontSize={axisFont}>
          {(minDeltaMs / 1000).toFixed(1)}s
        </text>
        {minHistOffset < 0 && (
          <text x={padL} y={svgH - 4} fill="#8B92A1" fontSize={axisFont}>
            {minHistOffset}圈
          </text>
        )}
        <text x={Math.max(padL + 22, xNow - 10)} y={svgH - 4} fill="#7DD3FC" fontSize={axisFont}>
          当前
        </text>
        <text x={svgW - padR} y={svgH - 4} textAnchor="end" fill="#8B92A1" fontSize={axisFont}>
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
      {/* Panel 1: Simultaneous Dual-Car Strategy Predictions + Both Pit Windows + Joint Conflict */}
      <div className="strat-card" data-testid="pit-rejoin-card">
        <div className="strat-card-head" data-testid="dual-car-prediction-card">
          <strong>双车进站策略预测（第 {dualPrediction?.observedLap ?? observation.leaderLap} 圈基准）</strong>
          <span className={`pill ${isPredictionStale || !dualPrediction ? 'pill-warn' : 'pill-info'}`}>
            {!dualPrediction
              ? '策略计算中'
              : isPredictionStale
                ? `更新中 · 第${dualPrediction.observedLap}圈`
                : `未来 ${horizonLapsPred} 圈对比`}
          </span>
        </div>

        <div className="dual-pred-grid">
          <DriverFullPredictionColumn
            slot="A"
            driverId={carAId}
            targetCompound={compA}
            prediction={dualPrediction?.carA ?? null}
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
            observation={observation}
            isFocused={selectedDriverId === carBId}
            hideRecommendations={isProMode}
            windowTestId="pit-window-strip-B"
            onSelect={() => onSelectDriver(carBId)}
          />
        </div>

        <div
          className={`dual-conflict-bar ${conflictPillMeta.tone === 'warn' ? 'is-warning' : ''}`}
          data-testid="dual-conflict-bar"
        >
          <span className={`pill pill-${conflictPillMeta.tone}`}>{conflictPillMeta.label}</span>
          <span className="dual-conflict-text">
            {dualPrediction?.conflictSummary ?? '正在评估双车同圈进站排队与错峰收益...'}
          </span>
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
              return (
                <div
                  key={opt.planId}
                  className={`joint-seq-chip mono ${isBest ? 'is-best' : ''}`}
                  title={`方案 ${opt.label}：出站 P${opt.carARejoinPos ?? '-'} / P${opt.carBRejoinPos ?? '-'}，排队等待 ${(opt.queueWaitMs / 1000).toFixed(1)} 秒`}
                >
                  <span>{opt.label}</span>
                  <strong>
                    P{opt.carARejoinPos ?? '-'}/P{opt.carBRejoinPos ?? '-'} · {deltaFmt}
                  </strong>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Panel 2: Dual-Car Tyre Health + Tyre Performance Curve + Compound Table + Wet/Dry Crossover */}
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

        {/* Both player cars' tyre health visible side-by-side */}
        <div className="dual-tyre-health-row">
          {playerCars.map((car, idx) => {
            const slot = idx === 0 ? 'A' : 'B';
            const carAnalysis = tyreAnalyses?.[car.driverId];
            const remainingPct = carAnalysis?.remainingLifePct ?? Math.max(0, 100 - car.tyreWearPct);
            const optLaps = carAnalysis?.optimalWindowLaps ?? carAnalysis?.lapsToCliff ?? null;
            const active = car.driverId === selectedCar?.driverId;
            return (
              <button
                key={car.driverId}
                type="button"
                className={`tyre-health-pill mono ${active ? 'active' : ''}`}
                onClick={() => onSelectDriver(car.driverId)}
                title={`点击下方查看 ${car.driverCode} 的详细圈速预测与性能衰减阈值（${carAnalysis?.cliffWearThresholdPct ?? 80}%磨损）`}
              >
                <span>
                  {slot} {car.driverCode} ({car.tyreCompound})
                </span>
                <span>
                  余{remainingPct}%
                  {optLaps !== null
                    ? optLaps === 0
                      ? ' · 已入衰减区'
                      : ` · 最佳窗余${optLaps}圈`
                    : ''}
                </span>
              </button>
            );
          })}
        </div>

        {tyreViewTab === 'curves' ? (
          <>
            <div className="chart-subhead">
              <span className="muted-xs">
                <strong>{selectedCar?.driverCode} 圈速变化</strong>（0.0秒=现用胎当前圈速 · 向下更快 · 衰减阈值 {tyreAnalysis.cliffWearThresholdPct}%）
              </span>
              <span className={`muted-xs text-${thermalMeta.tone === 'info' ? 'ok' : thermalMeta.tone}`}>
                {thermalMeta.label}
              </span>
            </div>
            {tyreAnalysis.inventoryWarning && (
              <div className="multi-stop-cold-warn mono" data-testid="tyre-inventory-warning">
                {tyreAnalysis.inventoryWarning}
              </div>
            )}
            {renderTyreSvg(true)}
            <div className="curve-legend muted-xs">
              <span>
                <i
                  className="legend-swatch"
                  style={{
                    background: selectedSpec ? COMPOUND_META[selectedSpec.code].color : '#38BDF8',
                  }}
                />
                实线=现用 {tyreAnalysis.currentCompound} (点=实测有效圈 {historicalPoints.length}圈)
              </span>
              {candidateCurve.length > 0 ? (
                <span>
                  <i className="legend-swatch is-dashed" style={{ borderColor: targetMeta.color }} />
                  虚线=换 {selectedCompound} 胎预测 (剩{tyreAnalysis.candidateAvailableSets}套 · 升温约{tyreAnalysis.warmupLapsEstimate}圈)
                </span>
              ) : (
                <span className="text-warn">目标 {selectedCompound} 胎库存已耗尽（0 套可用）</span>
              )}
            </div>
          </>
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
                      <div className="text-warn mono" style={{ fontSize: '10px' }}>
                        {summary.inventoryWarning}
                      </div>
                    )}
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
                );
              })}
            </div>
          </div>
        )}

        <div className="crossover-bar-wrap">
          <div className="crossover-labels mono">
            <span>干胎 {dryCross !== null ? `<${dryCross}%` : '暂不适'}</span>
            <span>
              半雨 {dryCross !== null ? `${dryCross}` : '0'}–{wetCross !== null ? `${wetCross}%` : '100%'}
            </span>
            <span>全雨 {wetCross !== null ? `>${wetCross}%` : '—'}</span>
          </div>
          <div className="crossover-track">
            {dryWidthPct > 0 && <div className="crossover-zone-dry" style={{ width: `${dryWidthPct}%` }} />}
            {interWidthPct > 0 && <div className="crossover-zone-inter" style={{ width: `${interWidthPct}%` }} />}
            <div className="crossover-zone-wet" style={{ flex: 1 }} />
            <div
              className="crossover-needle"
              style={{ left: `${Math.min(98, Math.max(2, crossover.currentWetnessPct))}%` }}
              title={`当前赛道湿度 ${crossover.currentWetnessPct}% · ${cliffMeta.label}`}
            />
          </div>
          <div className="muted-xs crossover-explain">
            {isProMode
              ? `实测赛温 ${observation.weather.trackTempC.toFixed(1)}°C · 路面湿度 ${crossover.currentWetnessPct}% · 磨损仅统计模拟实跑圈`
              : crossover.explanation}
          </div>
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

      {expandedOpen && (
        <div
          className="analytics-modal-backdrop"
          data-testid="expanded-analytics-modal"
          onClick={() => setExpandedOpen(false)}
        >
          <div className="analytics-modal" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <h2>
                策略数据大屏全览 · 第 {observation.leaderLap}/{observation.scheduledLaps} 圈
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
              </div>
              <div className="strat-card">
                <StintHistoryChart observation={observation} multiStopPlans={multiStopPlans} compact={false} />
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
