import type {
  DualCarStrategyPrediction,
  PitRejoinPrediction,
  PitWindowOption,
  PlayerObservation,
  TyreCompound,
  TyreStrategyAnalysis,
} from '@pitwall/contracts';
import { COMPOUND_META } from '../format.js';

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

export function DriverFullPredictionColumn({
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

export function PitPredictionPanel({
  observation,
  selectedDriverId,
  selectedCompounds,
  dualPrediction,
  predictionUpdating,
  predictionLabel,
  tyreAnalyses,
  isProMode,
  onSelectDriver,
}: {
  observation: PlayerObservation;
  selectedDriverId: string;
  selectedCompounds: Record<string, TyreCompound>;
  dualPrediction: DualCarStrategyPrediction | null;
  predictionUpdating: boolean;
  predictionLabel: string;
  tyreAnalyses?: Record<string, TyreStrategyAnalysis>;
  isProMode: boolean;
  onSelectDriver: (driverId: string) => void;
}) {
  const [carAId, carBId] = observation.playerDriverIds;
  const compA = tyreAnalyses?.[carAId]?.candidateCompound ?? selectedCompounds[carAId] ?? 'M';
  const compB = tyreAnalyses?.[carBId]?.candidateCompound ?? selectedCompounds[carBId] ?? 'M';

  const conflictPillMeta =
    dualPrediction?.conflictStatus === 'active_queue'
      ? { label: '工位排队中', tone: 'warn' }
      : dualPrediction?.conflictStatus === 'order_conflict'
        ? { label: '已排同圈冲突', tone: 'warn' }
        : dualPrediction?.conflictStatus === 'draft_conflict'
          ? { label: '候选同圈冲突', tone: 'warn' }
          : { label: '工位无冲突', tone: 'ok' };

  return (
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
  );
}
