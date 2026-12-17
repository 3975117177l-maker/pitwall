import type { Point2D, SaveSlotSummary } from '@pitwall/contracts';
import type { ReactNode } from 'react';
import { raceDisplayTitle } from '../app/raceEntry.js';
import type { SaveCompatibilityResult } from '../app/saveManager.js';

export interface RaceEntrySave {
  summary: SaveSlotSummary;
  compatibility: SaveCompatibilityResult;
}

export function RaceTrackArtwork({ points }: { points: Point2D[] }) {
  const line = points.map(({ x, y }) => `${x},${y}`).join(' ');
  const start = points[0];
  return (
    <svg className="race-track-artwork" viewBox="0 0 600 360" aria-hidden="true">
      <polygon points={line} className="race-track-artwork-outline" />
      <polygon points={line} className="race-track-artwork-line" />
      {start && <circle cx={start.x} cy={start.y} r="5" />}
    </svg>
  );
}

export function RaceEntryHeader({
  onBack,
  onOpenSettings,
  extraAction,
}: {
  onBack?: () => void;
  onOpenSettings: () => void;
  extraAction?: ReactNode;
}) {
  return (
    <header className="race-entry-header">
      <div className="race-entry-brand" aria-label="Pitwall">
        <span className="race-entry-mark" aria-hidden="true" />
        PITWALL
      </div>
      <div className="race-entry-nav">
        {onBack && (
          <button type="button" data-testid="briefing-back-lobby-btn" onClick={onBack}>
            <span aria-hidden="true">←</span> 返回大厅
          </button>
        )}
        {extraAction}
        <button
          type="button"
          data-testid={onBack ? 'briefing-settings-btn' : 'home-settings-btn'}
          onClick={onOpenSettings}
        >
          <span aria-hidden="true" className="race-entry-settings-glyph">⚙</span> 设置
        </button>
      </div>
    </header>
  );
}

export function RaceEntrySaveBar({
  slot,
  onResume,
  onDelete,
}: {
  slot: RaceEntrySave;
  onResume: () => void;
  onDelete: () => void;
}) {
  const { summary, compatibility } = slot;
  return (
    <section
      className="race-save-bar"
      aria-label="上次比赛"
      data-testid={compatibility.compatible ? 'home-save-card' : 'home-save-incompatible'}
    >
      <div className="race-save-copy">
        <span className="race-entry-label">{compatibility.compatible ? '上次比赛' : '旧档无法恢复'}</span>
        <strong>{raceDisplayTitle(summary.scenarioTitle)}</strong>
        {compatibility.compatible ? (
          <span className="race-save-detail">
            第 {summary.leaderLap}/{summary.scheduledLaps} 圈 · {summary.playerPosSummary}
          </span>
        ) : (
          <span className="race-save-detail" data-testid="save-incompatible-notice">
            存档与当前赛事版本不兼容。你可以清除旧档或直接开始新比赛。
          </span>
        )}
      </div>
      <div className="race-save-actions">
        {compatibility.compatible && (
          <button type="button" className="race-entry-primary" data-testid="home-continue-btn" onClick={onResume}>
            继续比赛 <span aria-hidden="true">→</span>
          </button>
        )}
        <button type="button" className="race-entry-quiet" data-testid="delete-save-btn" onClick={onDelete}>
          {compatibility.compatible ? '删除存档' : '清除旧档'}
        </button>
      </div>
    </section>
  );
}
