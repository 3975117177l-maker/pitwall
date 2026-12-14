import type { GameDifficulty, PlayerObservation } from '@pitwall/contracts';
import type { PlaybackSpeed } from '../app/gameController.js';
import { FLAG_LABELS, formatRaceClock } from './format.js';

interface TopControlBarProps {
  observation: PlayerObservation;
  playerDriverIds: [string, string];
  paused: boolean;
  speed: PlaybackSpeed;
  difficulty: GameDifficulty;
  autoPauseOnCritical: boolean;
  enable20xSpeed?: boolean;
  enableSaveLoad?: boolean;
  saveNotice?: string | null;
  onTogglePause: () => void;
  onSetSpeed: (speed: PlaybackSpeed) => void;
  onToggleAutoPause: () => void;
  onToggleDifficulty: () => void;
  onSaveRace?: () => void;
  onOpenMenu: () => void;
}

const ALL_SPEEDS: PlaybackSpeed[] = [1, 2, 5, 10, 20];

export function TopControlBar({
  observation,
  playerDriverIds,
  paused,
  speed,
  difficulty,
  autoPauseOnCritical,
  enable20xSpeed = true,
  enableSaveLoad = true,
  saveNotice,
  onTogglePause,
  onSetSpeed,
  onToggleAutoPause,
  onToggleDifficulty,
  onSaveRace,
  onOpenMenu,
}: TopControlBarProps) {
  const speeds = enable20xSpeed ? ALL_SPEEDS : ALL_SPEEDS.filter((s) => s < 20);
  const flagInfo = FLAG_LABELS[observation.globalFlag] ?? {
    label: observation.globalFlag.toUpperCase(),
    tone: 'info',
  };
  const playerCars = playerDriverIds
    .map((id) => observation.cars.find((c) => c.driverId === id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  return (
    <header className="top-bar">
      <div className="top-bar-main">
        <div className="top-title-group">
          <span
            className={`pill ${
              observation.synthetic
                ? 'pill-synthetic-compact'
                : observation.licenseStatus === 'licensed'
                  ? 'pill-info'
                  : 'pill-warn'
            }`}
          >
            {observation.synthetic
              ? '原创合成赛事'
              : observation.licenseStatus === 'licensed'
                ? '历史经典赛事'
                : '历史赛事原型'}
          </span>
          <strong className="top-scenario-name">{observation.scenarioTitle}</strong>
          <button
            type="button"
            className="btn-ghost-xs"
            data-testid="pitwall-menu-btn"
            onClick={onOpenMenu}
            title="打开比赛暂停菜单（快捷键 Esc）：继续、重开、保存退出或放弃比赛"
          >
            菜单
          </button>
          {enableSaveLoad && onSaveRace && (
            <button
              type="button"
              className={`btn-ghost-xs ${saveNotice ? 'is-saved' : ''}`}
              data-testid="save-race-btn"
              onClick={onSaveRace}
              title="保存当前比赛进度到本地存档（每圈也会自动存档）"
            >
              {saveNotice ?? '存档'}
            </button>
          )}
        </div>

        <div className="top-telemetry-strip">
          <div className="metric-box">
            <span className="metric-label">圈数</span>
            <strong className="mono" data-testid="lap-counter">
              {observation.leaderLap}/{observation.scheduledLaps}
            </strong>
          </div>
          <div className="metric-box">
            <span className="metric-label">净赛时</span>
            <strong className="mono">{formatRaceClock(observation.raceClock.elapsedMs)}</strong>
          </div>
          {observation.raceClock.totalRemainingMs !== null && (
            <div className="metric-box" data-testid="total-clock-countdown">
              <span className="metric-label">总窗口</span>
              <strong
                className={`mono ${
                  observation.raceClock.totalRemainingMs < 1_800_000 ? 'text-warn' : ''
                }`}
              >
                {formatRaceClock(observation.raceClock.totalRemainingMs)}
              </strong>
            </div>
          )}
          <div className={`flag-pill flag-${flagInfo.tone}`} data-testid="flag-badge">
            {flagInfo.label}
          </div>
          <span
            className={`drs-global-pill ${observation.track.drsEnabled ? 'is-enabled' : 'is-disabled'}`}
            data-testid="drs-global-badge"
            title={
              observation.track.drsEnabled
                ? `DRS 已启用（共有 ${observation.track.drsZones.length} 个开启区段，检测点 ≤1.0s 触发）`
                : `DRS 暂未启用：${observation.track.drsDisabledReason ?? '条件未满足'}`
            }
          >
            {observation.track.drsEnabled ? 'DRS 开' : 'DRS 关'}
          </span>
          <div className="player-rank-mini">
            {playerCars.map((c, idx) => (
              <span key={c.driverId} data-testid={`top-slot-${idx === 0 ? 'A' : 'B'}`} className="mono rank-chip">
                {idx === 0 ? 'A' : 'B'} {c.driverCode} P{c.position}
              </span>
            ))}
          </div>
        </div>

        <div className="playback-controls">
          <button
            type="button"
            className={`btn-auto-pause ${difficulty === 'pro' ? 'is-pro' : ''}`}
            data-testid="mode-toggle-btn"
            onClick={onToggleDifficulty}
            title="切换策略辅助模式：专业模式隐藏主观窗口与配方推荐"
          >
            {difficulty === 'pro' ? '专业' : '休闲'}
          </button>
          <button
            type="button"
            className={`btn-auto-pause ${autoPauseOnCritical ? 'active' : ''}`}
            data-testid="auto-pause-toggle"
            onClick={onToggleAutoPause}
            title="遇安全车/红旗/天气变化/进站故障时自动暂停"
          >
            关键暂停:{autoPauseOnCritical ? '开' : '关'}
          </button>
          <button
            type="button"
            className={`btn-control ${paused ? 'btn-resume' : ''}`}
            data-testid="pause-toggle-btn"
            onClick={onTogglePause}
          >
            {paused ? '继续' : '暂停'}
          </button>
          <div className="speed-group" role="group" aria-label="时间倍速">
            {speeds.map((s) => (
              <button
                key={s}
                type="button"
                data-testid={`speed-${s}x`}
                className={`btn-speed ${speed === s ? 'active' : ''}`}
                onClick={() => onSetSpeed(s)}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>
      </div>
    </header>
  );
}
