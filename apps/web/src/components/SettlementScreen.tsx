import { SupportTrigger } from './SupportDialog.js';
import type { GameDifficulty, PlayerObservation, RaceTraceReferenceMode } from '@pitwall/contracts';
import { useMemo, useState } from 'react';
import { buildShareReport, formatSharePosition, rasterizeShareCard } from '../app/resultShare.js';
import { RacePaceChart, RaceTraceChart, StintHistoryChart } from './StrategyCharts.js';
import { COMPOUND_META, formatDelta, formatGap, formatLapTime, formatRaceClock } from './format.js';

interface SettlementScreenProps {
  observation: PlayerObservation;
  seed: number;
  difficulty: GameDifficulty;
  enableShareCard?: boolean;
  isNewBest?: boolean;
  onRestartSameSeed: () => void;
  onRestartNewSeed: () => void;
  onBackToBriefing: () => void;
  onSelectOtherScenario: () => void;
  onBackToHome: () => void;
  onOpenSupport: () => void;
}

function formatLimitPrefix(limitMs: number | null): string {
  if (!limitMs) return '';
  const mins = Math.round(limitMs / 60_000);
  if (mins >= 60 && mins % 60 === 0) {
    return `${mins / 60} 小时`;
  }
  return `${mins} 分钟`;
}

function getFinishReasonLabel(
  reason: string,
  maxRaceTimeMs: number,
  maxTotalElapsedMs: number | null,
): string {
  if (reason === 'scheduled_laps') return '完成计划赛程收车';
  if (reason === 'total_clock_limit') {
    const p = formatLimitPrefix(maxTotalElapsedMs);
    return p ? `${p}总窗口到期收车` : '总窗口到期收车';
  }
  if (reason === 'race_clock_limit') {
    const p = formatLimitPrefix(maxRaceTimeMs);
    return p ? `${p}净赛时到期收车` : '净赛时到期收车';
  }
  return reason;
}

export function SettlementScreen({
  observation,
  seed,
  difficulty,
  enableShareCard = true,
  isNewBest = false,
  onRestartSameSeed,
  onRestartNewSeed,
  onBackToBriefing,
  onSelectOtherScenario,
  onBackToHome,
  onOpenSupport,
}: SettlementScreenProps) {
  const [traceRefMode, setTraceRefMode] = useState<RaceTraceReferenceMode>('leader');
  const [shareOpen, setShareOpen] = useState(false);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const shareReport = useMemo(
    () => buildShareReport(observation, seed, difficulty),
    [observation, seed, difficulty],
  );

  const handleCopyShareText = async () => {
    setShareOpen(true);
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareReport.plainText);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied && typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea');
        ta.value = shareReport.plainText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    setCopyStatus(copied ? '战报已复制到剪贴板' : '已生成战报，请手动复制下方文本');
  };

  const handleDownloadShareCard = () => {
    setShareOpen(true);
    try {
      const blob = new Blob([shareReport.svgCard], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = shareReport.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setCopyStatus(`已导出战报图卡：${shareReport.fileName}`);
    } catch {
      setCopyStatus('导出失败，请使用文本复制');
    }
  };
  const handleDownloadSharePng = async () => {
    setShareOpen(true);
    setCopyStatus(null);
    try {
      const blob = await rasterizeShareCard(shareReport.svgCard);
      const fileName = shareReport.fileName.replace(/\.svg$/, '.png');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      try {
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
      } finally {
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setCopyStatus(`已导出战报图片：${fileName}`);
    } catch {
      setCopyStatus('PNG 导出失败，请尝试导出 SVG 图卡或复制文本');
    }
  };
  const summary = observation.summary;
  const statusOf = (id: string) => observation.cars.find((c) => c.driverId === id)?.status;
  const codeOf = (id: string) =>
    observation.cars.find((c) => c.driverId === id)?.driverCode ?? id;

  const scenarioBadgeText = observation.synthetic
    ? '原创合成赛事结算'
    : observation.licenseStatus === 'licensed'
      ? '历史赛事结算（模拟策略推演）'
      : '历史赛事参考原型结算（非官方遥测）';

  const lapHistory = summary?.lapHistory ?? [];
  const takeoverLap = observation.liveTelemetry.takeoverLap;
  const totalCars = Math.max(2, observation.cars.length);
  const svgW = 540;
  const svgH = 148;
  const padL = 28;
  const padR = 16;
  const padT = 14;
  const padB = 22;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const minLap = lapHistory[0]?.lap ?? 1;
  const maxLap = lapHistory[lapHistory.length - 1]?.lap ?? Math.max(minLap + 1, observation.leaderLap);
  const lapSpan = Math.max(1, maxLap - minLap);

  const toX = (lap: number) => padL + ((lap - minLap) / lapSpan) * plotW;
  const toY = (pos: number) => padT + ((pos - 1) / Math.max(1, totalCars - 1)) * plotH;

  const playerIds = observation.cars.filter((c) => c.isPlayer).map((c) => c.driverId);
  const rivalContenderIds = observation.cars
    .filter((c) => !c.isPlayer)
    .slice(0, 2)
    .map((c) => c.driverId);

  const seriesMeta = [
    ...(playerIds[0] ? [{ id: playerIds[0], color: '#F04438', dashed: false, label: codeOf(playerIds[0]) }] : []),
    ...(playerIds[1] ? [{ id: playerIds[1], color: '#F5B942', dashed: false, label: codeOf(playerIds[1]) }] : []),
    ...rivalContenderIds.map((id, idx) => ({
      id,
      color: idx === 0 ? '#38BDF8' : '#8B92A1',
      dashed: true,
      label: codeOf(id),
    })),
  ];

  const playerPitStops = (summary?.pitStopRecords ?? []).filter((p) =>
    playerIds.includes(p.driverId),
  );
  const ref = summary?.referenceComparison;

  return (
    <main className="settlement-shell race-settlement" data-testid="settlement-screen">
      <section className="settlement-card">
        <div className="badge-row">
          <SupportTrigger onOpen={onOpenSupport} />
          <span className={`pill ${observation.synthetic ? 'pill-synthetic' : 'pill-warn'}`}>
            {scenarioBadgeText}
          </span>
          {isNewBest && (
            <span className="pill pill-ok" data-testid="new-best-badge">
              个人最佳新纪录
            </span>
          )}
          {summary && (
            <span className="pill pill-info" data-testid="finish-reason-badge">
              {getFinishReasonLabel(
                summary.finishReason,
                observation.raceClock.maxRaceTimeMs,
                observation.raceClock.maxTotalElapsedMs,
              )}
              （第 {summary.completedLeaderLaps}/{summary.scheduledLaps} 圈）
            </span>
          )}
          <span className="pill pill-muted mono">Seed #{seed}</span>
          <span className="pill pill-muted mono">
            净赛时 {formatRaceClock(observation.raceClock.elapsedMs)}
          </span>
          {observation.raceClock.maxTotalElapsedMs !== null && (
            <span className="pill pill-muted mono">
              总窗口 {formatRaceClock(observation.raceClock.totalElapsedMs)}
            </span>
          )}
        </div>

        <h1><span>比赛结束</span> · {observation.scenarioTitle} 策略复盘报告</h1>
        {summary && (
          <p className="briefing-subtitle">
            分站冠军：<strong>{summary.winnerName}</strong> · 我方车队总积分：{' '}
            <strong className="mono">{summary.playerPoints} 分</strong>
            {ref?.playerTeamPoints !== undefined && (
              <>
                {' '}
                （参考对照{' '}
                <strong className="mono">{ref.playerTeamPoints} 分</strong>，差值{' '}
                <strong
                  className={`mono ${
                    summary.playerPoints - ref.playerTeamPoints >= 0 ? 'text-ok' : 'text-warn'
                  }`}
                >
                  {summary.playerPoints - ref.playerTeamPoints >= 0 ? '+' : ''}
                  {summary.playerPoints - ref.playerTeamPoints} 分
                </strong>
                ）
              </>
            )}
          </p>
        )}

        {summary && (
          <div className="settlement-grid">
            <div className="briefing-panel">
              <h2>我方双车成绩</h2>
              <div className="player-briefing-cars">
                {summary.playerResults.map((res) => {
                  const posGain = res.startPosition - res.position;
                  const gainMeta = formatDelta(posGain);
                  return (
                    <div key={res.driverId} className="briefing-car-row">
                      <div>
                        <strong>
                          <span className="finish-position">{formatSharePosition(res.position, statusOf(res.driverId))}</span> · {res.driverName} ({res.driverCode}){' '}
                          <small className={`mono delta-${gainMeta.tone}`}>
                            [接管P{res.startPosition} → P{res.position} {gainMeta.text}]
                          </small>
                        </strong>
                        <div className="muted-sm mono">
                          停站 {res.pitStops} 次 · 损失 {(res.totalPitLossMs / 1000).toFixed(1)}s ·
                          超车 {res.overtakesCompleted} 次 · 交通损失 {(res.trafficTimeLostMs / 1000).toFixed(1)}s
                          {observation.mandatoryDryCompounds > 0 &&
                            ` · 干胎规则 ${res.dryCompoundRuleMet ? '✓' : '✗'}`}
                        </div>
                      </div>
                      <strong className="mono">+{res.points} pts</strong>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="briefing-panel">
              <h2>策略目标评估</h2>
              <div className="player-briefing-cars">
                {summary.objectivesMet.map((obj) => (
                  <div key={obj.id} className="briefing-car-row">
                    <div>
                      <strong>{obj.label}</strong>
                      <div className="muted-sm">{obj.detail}</div>
                    </div>
                    <span className={`pill ${obj.met ? 'pill-ok' : 'pill-warn'}`}>
                      {obj.met ? '已达成' : '未达成'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {summary && (ref || lapHistory.length > 1) && (
          <div className="settlement-grid">
            {ref && (
              <div className="briefing-panel" data-testid="review-reference-card">
                <h2>
                  {ref.kind === 'historical_result'
                    ? '2022 历史成绩对照（仅作客观比较）'
                    : '保守策略基准对照'}
                </h2>
                <p className="muted-sm" style={{ marginTop: 0 }}>
                  {ref.note}
                </p>
                <div className="kv-list">
                  {ref.winnerLabel && (
                    <li>
                      <span className="muted-sm">参考冠军</span>
                      <strong className="mono">{ref.winnerLabel}</strong>
                    </li>
                  )}
                  {summary.playerResults.map((res) => {
                    const refPos = ref.driverFinishPositions?.[res.driverId];
                    const status = statusOf(res.driverId);
                    if (refPos === undefined && status !== 'retired') return null;
                    const diff = refPos === undefined ? null : refPos - res.position;
                    return (
                      <li key={res.driverId}>
                        <span className="muted-sm">{res.driverCode} 名次对比</span>
                        <span className="mono">
                          本局 {formatSharePosition(res.position, status)} vs 参考 {refPos === undefined ? '—' : `P${refPos}`}
                          {diff !== null && (
                            <>（<strong className={diff >= 0 ? 'text-ok' : 'text-warn'}>
                              {diff > 0 ? `+${diff}` : diff}
                            </strong>）</>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </div>
                {ref.keyMoments && ref.keyMoments.length > 0 && (
                  <ul className="review-moments">
                    {ref.keyMoments.map((m, idx) => (
                      <li key={idx} className="muted-sm">
                        {m}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {lapHistory.length > 1 && (
              <div className="briefing-panel" data-testid="review-lap-chart">
                <h2>逐圈名次趋势（圆点 = 进站圈）</h2>
                <svg
                  viewBox={`0 0 ${svgW} ${svgH}`}
                  className="review-lap-svg"
                  role="img"
                  aria-label="接管后逐圈名次变化与进站节点图"
                >
                  {[1, Math.round(totalCars / 2), totalCars].map((p) => (
                    <g key={p}>
                      <line
                        x1={padL}
                        y1={toY(p)}
                        x2={svgW - padR}
                        y2={toY(p)}
                        stroke="#262B36"
                        strokeWidth="1"
                      />
                      <text x={4} y={toY(p) + 3} fill="var(--chart-axis)" fontSize="9.5">
                        P{p}
                      </text>
                    </g>
                  ))}
                  {takeoverLap > minLap && takeoverLap <= maxLap && (
                    <g>
                      <line
                        x1={toX(takeoverLap)}
                        y1={padT}
                        x2={toX(takeoverLap)}
                        y2={svgH - padB}
                        stroke="#F5B942"
                        strokeDasharray="3 2"
                        strokeWidth="1.3"
                        data-testid="settlement-takeover-line"
                      />
                      <text
                        x={Math.min(svgW - padR - 42, toX(takeoverLap) + 3)}
                        y={padT + 9}
                        fill="#F5B942"
                        fontSize="8.5"
                      >
                        L{takeoverLap} 接管
                      </text>
                    </g>
                  )}
                  {seriesMeta.map((s) => {
                    const pts = lapHistory
                      .map((h) => {
                        const pos = h.positions[s.id];
                        return pos !== undefined ? `${toX(h.lap).toFixed(1)},${toY(pos).toFixed(1)}` : null;
                      })
                      .filter(Boolean)
                      .join(' ');
                    return (
                      <g key={s.id}>
                        <polyline
                          fill="none"
                          stroke={s.color}
                          strokeWidth={s.dashed ? 1.4 : 2.3}
                          strokeDasharray={s.dashed ? '4 3' : undefined}
                          points={pts}
                        />
                        {!s.dashed &&
                          playerPitStops
                            .filter((p) => p.driverId === s.id)
                            .map((p, idx) => (
                              <circle
                                key={`${s.id}-pit-${idx}`}
                                cx={toX(Math.min(maxLap, Math.max(minLap, p.lap)))}
                                cy={toY(p.positionAfter)}
                                r="4"
                                fill={s.color}
                                stroke="#080A0E"
                                strokeWidth="1.2"
                              />
                            ))}
                      </g>
                    );
                  })}
                  <text x={padL} y={svgH - 4} fill="var(--chart-axis)" fontSize="9.5">
                    L{minLap}
                  </text>
                  <text x={svgW - padR - 22} y={svgH - 4} fill="var(--chart-axis)" fontSize="9.5">
                    L{maxLap}
                  </text>
                </svg>
                <div className="review-legend muted-xs">
                  {seriesMeta.map((s) => (
                    <span key={s.id}>
                      <i
                        className={`legend-swatch ${s.dashed ? 'is-dashed' : ''}`}
                        style={{
                          background: s.dashed ? 'transparent' : s.color,
                          borderColor: s.color,
                        }}
                      />
                      {s.label}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="settlement-grid" data-testid="review-telemetry-tabs">
          <div className="briefing-panel">
            <h2>全场车距轨迹</h2>
            <RaceTraceChart
              observation={observation}
              referenceMode={traceRefMode}
              onChangeReferenceMode={setTraceRefMode}
              compact={false}
            />
          </div>
          <div className="briefing-panel">
            <h2>单圈节奏与胎段历史</h2>
            <RacePaceChart observation={observation} compact={false} />
            <div style={{ marginTop: 10 }}>
              <StintHistoryChart observation={observation} compact={false} />
            </div>
          </div>
        </div>

        <div className="settlement-grid">
          <div className="briefing-panel" data-testid="review-pit-table">
            <h2>我方每次进站得失记录</h2>
            {playerPitStops.length === 0 ? (
              <p className="muted-sm">本局我方未执行进站或红旗换胎。</p>
            ) : (
              <div className="timing-table-wrap">
                <table className="timing-table mono">
                  <thead>
                    <tr>
                      <th>车手</th>
                      <th>圈数</th>
                      <th>换胎</th>
                      <th>进站耗时</th>
                      <th>名次变化</th>
                    </tr>
                  </thead>
                  <tbody>
                    {playerPitStops.map((stop, idx) => {
                      const fromM = COMPOUND_META[stop.fromCompound];
                      const toM = COMPOUND_META[stop.toCompound];
                      return (
                        <tr key={`${stop.driverId}-${idx}`}>
                          <td>
                            {stop.driverCode}{' '}
                            <span className="pill pill-muted">
                              {stop.source === 'historical_pre_takeover' ? '历史' : '模拟'}
                            </span>
                          </td>
                          <td>L{stop.lap}</td>
                          <td>
                            {stop.fromCompound} → {stop.toCompound}
                            {stop.wasRedFlagSwap && ' (红旗)'}
                          </td>
                          <td>
                            {stop.wasRedFlagSwap
                              ? '0.0s'
                              : `${(stop.pitLossMs / 1000).toFixed(1)}s${
                                  stop.queueWaitMs > 0 ? ` (+排队 ${(stop.queueWaitMs / 1000).toFixed(1)}s)` : ''
                                }${
                                  stop.isSlowStop && stop.serviceMs
                                    ? ` · 慢停 ${(stop.serviceMs / 1000).toFixed(1)}s`
                                    : ''
                                }`}
                          </td>
                          <td>
                            P{stop.positionBefore} → P{stop.positionAfter}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="briefing-panel">
            <h2>关键指令回溯</h2>
            <ul className="radio-list">
              {observation.playerCommands.slice(0, 10).map((cmd) => (
                <li key={cmd.commandId} className="radio-item">
                  <span className="mono radio-time">{formatRaceClock(cmd.updatedAtMs)}</span>
                  <span className="radio-tag">{codeOf(cmd.driverId)}</span>
                  <span className="radio-msg">
                    {cmd.type} ({cmd.status}) — {cmd.reason ?? ''}
                  </span>
                </li>
              ))}
              {observation.playerCommands.length === 0 && (
                <li className="radio-item muted-sm">本局未下达玩家策略指令。</li>
              )}
            </ul>
          </div>
        </div>

        <div className="briefing-panel">
          <h2>最终全场排名（{observation.cars.length} 车）</h2>
          <div className="timing-table-wrap">
            <table className="timing-table">
              <thead>
                <tr>
                  <th>Pos</th>
                  <th>Δ</th>
                  <th>车手</th>
                  <th>车队</th>
                  <th>最终胎种</th>
                  <th>停站</th>
                  <th>最佳圈速</th>
                  <th>总差距</th>
                </tr>
              </thead>
              <tbody>
                {observation.cars.map((car) => {
                  const tyre = COMPOUND_META[car.tyreCompound];
                  const delta = formatDelta(car.startPosition - car.position);
                  return (
                    <tr key={car.driverId} className={car.isPlayer ? 'is-player' : ''}>
                      <td className="mono">{car.position}</td>
                      <td className={`mono delta-${delta.tone}`}>{delta.text}</td>
                      <td>
                        <strong>{car.driverCode}</strong> {car.driverName}
                      </td>
                      <td className="muted-sm">{car.teamShortName}</td>
                      <td>
                        <span
                          className="tyre-badge-sm"
                          style={{ backgroundColor: tyre.color, color: tyre.textColor }}
                        >
                          {tyre.shortLabel}
                        </span>
                      </td>
                      <td className="mono">{car.pitStops}</td>
                      <td className="mono">{formatLapTime(car.bestLapMs)}</td>
                      <td className="mono">
                        {car.status === 'retired'
                          ? 'RET 退赛'
                          : formatGap(car.gapToLeaderMs, car.lapsBehindLeader, car.position === 1)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {enableShareCard && (
          <div className="briefing-panel share-result-panel" data-testid="share-result-panel">
            <div className="share-panel-head">
              <div>
                <h2>成绩分享与策略战报</h2>
                <span className="muted-sm">突出我方策略与历史/参考基准对比（不含未授权原始数据或个人隐私）</span>
              </div>
              <div className="share-btn-row">
                <button
                  type="button"
                  className="btn-control"
                  data-testid="copy-share-text-btn"
                  onClick={handleCopyShareText}
                >
                  复制战报文本
                </button>
                <button
                  type="button"
                  className="btn-control"
                  data-testid="download-share-card-btn"
                  onClick={handleDownloadShareCard}
                >
                  导出战报图卡 (SVG)
                </button>
                <button
                  type="button"
                  className="btn-control"
                  data-testid="share-export-png-btn"
                  onClick={() => void handleDownloadSharePng()}
                >
                  导出战报图片 (PNG)
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  data-testid="toggle-share-preview-btn"
                  onClick={() => setShareOpen((v) => !v)}
                >
                  {shareOpen ? '收起预览' : '预览战报'}
                </button>
              </div>
            </div>
            {copyStatus && (
              <div className="share-status-note" data-testid="share-copy-status">
                {copyStatus}
              </div>
            )}
            {shareOpen && (
              <pre className="share-preview-box mono" data-testid="share-preview-box">
                {shareReport.plainText}
              </pre>
            )}
          </div>
        )}

        <div className="briefing-actions">
          <button
            type="button"
            className="btn-primary"
            data-testid="restart-same-seed-btn"
            onClick={onRestartSameSeed}
          >
            同种子重新挑战
          </button>
          <button
            type="button"
            className="btn-control"
            data-testid="restart-new-seed-btn"
            onClick={onRestartNewSeed}
          >
            新种子重新挑战
          </button>
          <button
            type="button"
            className="btn-control"
            data-testid="settlement-select-scenarios-btn"
            onClick={onSelectOtherScenario}
          >
            选择其他赛事
          </button>
          <button
            type="button"
            className="btn-ghost"
            data-testid="settlement-back-briefing-btn"
            onClick={onBackToBriefing}
          >
            返回简报
          </button>
          <button
            type="button"
            className="btn-ghost"
            data-testid="settlement-back-home-btn"
            onClick={onBackToHome}
          >
            返回大厅
          </button>
        </div>
      </section>
    </main>
  );
}
