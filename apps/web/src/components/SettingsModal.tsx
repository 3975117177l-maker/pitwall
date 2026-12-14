import { ENGINE_VERSION, type GameDifficulty, type SaveSlotSummary } from '@pitwall/contracts';
import type { PlaybackSpeed } from '../app/gameController.js';
import type { ReleaseRuntimeConfig } from '../app/releaseConfig.js';
import type { SaveCompatibilityResult } from '../app/saveManager.js';
import type { UserSettings } from '../app/userSettings.js';

interface SettingsModalProps {
  open: boolean;
  settings: UserSettings;
  releaseConfig: ReleaseRuntimeConfig;
  savedSlot: { summary: SaveSlotSummary; compatibility: SaveCompatibilityResult } | null;
  onUpdateSettings: (next: UserSettings) => void;
  onDeleteSave: () => void;
  onClose: () => void;
}

const SPEED_OPTIONS: PlaybackSpeed[] = [1, 2, 5, 10, 20];

export function SettingsModal({
  open,
  settings,
  releaseConfig,
  savedSlot,
  onUpdateSettings,
  onDeleteSave,
  onClose,
}: SettingsModalProps) {
  if (!open) return null;

  const availableSpeeds = releaseConfig.enable20xSpeed
    ? SPEED_OPTIONS
    : SPEED_OPTIONS.filter((s) => s < 20);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="游戏设置"
      data-testid="settings-modal"
      onClick={onClose}
    >
      <div className="modal-panel settings-modal-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <span className="pill pill-info">系统偏好</span>
            <h2 className="modal-title">游戏设置</h2>
          </div>
          <button
            type="button"
            className="btn-control btn-sm"
            data-testid="settings-close-btn"
            onClick={onClose}
          >
            完成
          </button>
        </header>

        <div className="settings-list">
          <div className="settings-row">
            <div className="settings-row-info">
              <strong>默认策略辅助模式</strong>
              <span className="muted-xs">专业模式隐藏主观进站窗口与轮胎配方推荐，但与休闲模式共享同一物理引擎。</span>
            </div>
            <div className="settings-segmented" role="radiogroup" aria-label="默认辅助模式">
              {(['casual', 'pro'] as GameDifficulty[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  data-testid={`settings-diff-${mode}`}
                  className={`btn-speed ${settings.defaultDifficulty === mode ? 'active' : ''}`}
                  onClick={() => onUpdateSettings({ ...settings, defaultDifficulty: mode })}
                >
                  {mode === 'casual' ? '休闲' : '专业'}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <strong>关键事件自动暂停</strong>
              <span className="muted-xs">遇安全车 / 虚拟安全车 / 红旗 / 天气突变或进站故障时自动暂停等待决策。</span>
            </div>
            <button
              type="button"
              data-testid="settings-autopause-toggle"
              className={`btn-auto-pause ${settings.autoPauseOnCritical ? 'active' : ''}`}
              onClick={() =>
                onUpdateSettings({
                  ...settings,
                  autoPauseOnCritical: !settings.autoPauseOnCritical,
                })
              }
            >
              {settings.autoPauseOnCritical ? '已开启' : '已关闭'}
            </button>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <strong>默认开赛倍速</strong>
              <span className="muted-xs">进入新比赛时的默认播放倍率（比赛中仍可随时调节）。</span>
            </div>
            <div className="settings-segmented" role="group" aria-label="默认开赛倍速">
              {availableSpeeds.map((s) => (
                <button
                  key={s}
                  type="button"
                  data-testid={`settings-speed-${s}x`}
                  className={`btn-speed ${settings.defaultSpeed === s ? 'active' : ''}`}
                  onClick={() => onUpdateSettings({ ...settings, defaultSpeed: s })}
                >
                  {s}x
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <strong>本地存档管理</strong>
              <span className="muted-xs">
                {savedSlot
                  ? `${savedSlot.summary.scenarioTitle} · 第 ${savedSlot.summary.leaderLap}/${savedSlot.summary.scheduledLaps} 圈（${savedSlot.compatibility.compatible ? '兼容' : '不兼容'}）`
                  : '当前无本地进行中存档（所有进度仅保存在本机浏览器）'}
              </span>
            </div>
            <button
              type="button"
              className="btn-control btn-sm"
              data-testid="settings-clear-save-btn"
              disabled={!savedSlot}
              onClick={onDeleteSave}
            >
              清除存档
            </button>
          </div>
        </div>

        <footer className="settings-footer mono muted-xs">
          <span>Pitwall 引擎 v{ENGINE_VERSION}</span>
          <span>
            20x:{releaseConfig.enable20xSpeed ? '开' : '关'} · 预测:{releaseConfig.enableLivePrediction ? '开' : '关'} · 存档:{releaseConfig.enableSaveLoad ? '开' : '关'} · 分享:{releaseConfig.enableShareCard ? '开' : '关'}
          </span>
        </footer>
      </div>
    </div>
  );
}
