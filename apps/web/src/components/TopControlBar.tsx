import { SupportTrigger } from './SupportDialog.js';
import type { GameDifficulty, PlayerObservation } from '@pitwall/contracts';
import type { Ref } from 'react';
import type { PlaybackSpeed } from '../app/gameController.js';
import { raceDisplayTitle } from '../app/raceEntry.js';
import { FLAG_LABELS, formatRaceClock } from './format.js';

interface TopControlBarProps {
  observation: PlayerObservation;
  paused: boolean;
  speed: PlaybackSpeed;
  difficulty: GameDifficulty;
  autoPauseOnCritical: boolean;
  enable20xSpeed?: boolean;
  menuButtonRef: Ref<HTMLButtonElement>;
  savedAt: string | null;
  onTogglePause: () => void;
  onSetSpeed: (speed: PlaybackSpeed) => void;
  onToggleAutoPause: () => void;
  onToggleDifficulty: () => void;
  onOpenMenu: () => void;
  onOpenSupport: () => void;
}

const ALL_SPEEDS: PlaybackSpeed[] = [1, 2, 5, 10, 20];

export function TopControlBar({
  observation,
  paused,
  speed,
  difficulty,
  autoPauseOnCritical,
  enable20xSpeed = true,
  menuButtonRef,
  savedAt,
  onTogglePause,
  onSetSpeed,
  onToggleAutoPause,
  onToggleDifficulty,
  onOpenMenu,
  onOpenSupport,
}: TopControlBarProps) {
  const speeds = enable20xSpeed ? ALL_SPEEDS : ALL_SPEEDS.filter((s) => s < 20);
  const flagInfo = FLAG_LABELS[observation.globalFlag] ?? {
    label: observation.globalFlag.toUpperCase(),
    tone: 'info',
  };
  const { elapsedMs, totalRemainingMs } = observation.raceClock;
  const progress = observation.phase === 'finished'
    ? 1
    : Math.max(0, Math.min(1, (observation.leaderLap - 1) / Math.max(1, observation.scheduledLaps)));

  return (
    <header className="top-bar">
      <span className="race-distance" aria-hidden="true">
        <span style={{ transform: `scaleX(${progress})` }} />
      </span>
      <div className="top-bar-main">
        <div className="top-title-group">
          <button
            ref={menuButtonRef}
            type="button"
            className="pitwall-menu-btn"
            data-testid="pitwall-menu-btn"
            aria-haspopup="dialog"
            aria-keyshortcuts="Escape"
            onClick={onOpenMenu}
          >
            <span className="pitwall-menu-icon" aria-hidden="true" />
            菜单 <kbd>Esc</kbd>
          </button>
          <SupportTrigger onOpen={onOpenSupport} />
          <div className="top-race-title">
            {savedAt && (
              <time className="top-save-dot" dateTime={savedAt} data-testid="top-saved-indicator"
                title={`已保存 · ${new Date(savedAt).toLocaleTimeString('zh-CN', { hour12: false })}`}
              >
                <span className="sr-only">进度已保存</span>
              </time>
            )}
            <strong>{raceDisplayTitle(observation.scenarioTitle)}</strong>
          </div>
        </div>

        <div className="top-telemetry-strip" aria-label="比赛遥测">
          <div className="top-lap" role="group" aria-label="比赛圈数">
            <span className="top-lap-prefix" aria-hidden="true">L</span>
            <strong className="race-entry-number" data-testid="lap-counter">
              {observation.leaderLap}<small>/{observation.scheduledLaps}</small>
            </strong>
          </div>
          <div className="top-clocks">
            <div>
              <span>净赛时</span>
              <strong className="mono">{formatRaceClock(elapsedMs)}</strong>
            </div>
            {totalRemainingMs !== null && (
              <div data-testid="total-clock-countdown">
                <span>窗口剩余</span>
                <strong className={`mono ${totalRemainingMs < 1_800_000 ? 'text-warn' : ''}`}>
                  {formatRaceClock(totalRemainingMs)}
                </strong>
              </div>
            )}
          </div>
          <div className="top-track-status">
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
          </div>
        </div>

        <div className="playback-controls">
          <div className="top-assists" role="group" aria-label="比赛辅助">
            <button type="button" className="top-toggle" data-testid="mode-toggle-btn"
              aria-label={`策略辅助 · ${difficulty === 'pro' ? '专业' : '休闲'}`}
              onClick={onToggleDifficulty}
              title="切换休闲 / 专业模式"
            >
              {difficulty === 'pro' ? '专业' : '休闲'}
            </button>
            <button type="button" className="top-toggle" data-testid="auto-pause-toggle"
              aria-pressed={autoPauseOnCritical} onClick={onToggleAutoPause}
              title="遇安全车、红旗、天气变化或进站故障时自动暂停"
            >
              <span className="top-switch" aria-hidden="true" />关键暂停
              <span className="top-toggle-state">{autoPauseOnCritical ? '开' : '关'}</span>
            </button>
          </div>
          <div className="top-transport" role="group" aria-label="比赛播放">
            <button type="button" className="top-play-toggle" data-testid="pause-toggle-btn"
              data-paused={paused} onClick={onTogglePause}
            >
              <span className="top-play-icon" aria-hidden="true" />
              {paused ? '继续' : '暂停'}
            </button>
            <div className="speed-group" role="group" aria-label="时间倍速">
              {speeds.map((s) => (
                <button key={s} type="button" data-testid={`speed-${s}x`} className="btn-speed"
                  aria-pressed={speed === s} onClick={() => onSetSpeed(s)}
                >
                  {s}x
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
