import { type GameDifficulty, type SaveSlotSummary } from '@pitwall/contracts';
import type { PlaybackSpeed } from '../app/gameController.js';
import type { ReleaseRuntimeConfig } from '../app/releaseConfig.js';
import type { SaveCompatibilityResult } from '../app/saveManager.js';
import type { UserSettings } from '../app/userSettings.js';
import { raceDisplayTitle } from '../app/raceEntry.js';
import { RaceDialog } from './RaceDialog.js';

interface SettingsModalProps {
  open: boolean;
  settings: UserSettings;
  releaseConfig: ReleaseRuntimeConfig;
  savedSlots: Array<{ summary: SaveSlotSummary; compatibility: SaveCompatibilityResult }>;
  onUpdateSettings: (next: UserSettings) => void;
  onDeleteSave: () => void;
  onClose: () => void;
}

const SPEED_OPTIONS: PlaybackSpeed[] = [1, 2, 5, 10, 20];

export function SettingsModal({
  open,
  settings,
  releaseConfig,
  savedSlots,
  onUpdateSettings,
  onDeleteSave,
  onClose,
}: SettingsModalProps) {
  const latestSavedSlot = savedSlots[0] ?? null;
  const availableSpeeds = releaseConfig.enable20xSpeed
    ? SPEED_OPTIONS
    : SPEED_OPTIONS.filter((s) => s < 20);

  return (
    <RaceDialog open={open} testId="settings-modal" titleId="game-settings-title" onDismiss={onClose}>
      <header className="race-dialog-header">
        <h2 id="game-settings-title">游戏设置</h2>
        <button type="button" className="race-dialog-close" data-dialog-focus data-testid="settings-close-btn" onClick={onClose}>
          完成 <kbd>Esc</kbd>
        </button>
      </header>

      <div className="settings-list">
        <div className="settings-row">
          <div className="settings-row-info">
            <strong>默认策略辅助模式</strong>
            <span className="settings-description">专业模式由你判断进站窗口与轮胎配方。</span>
          </div>
          <div className="settings-segmented" role="group" aria-label="默认辅助模式">
            {(['casual', 'pro'] as GameDifficulty[]).map((mode) => (
              <button
                key={mode}
                type="button"
                data-testid={`settings-diff-${mode}`}
                aria-pressed={settings.defaultDifficulty === mode}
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
            <span className="settings-description">安全车、红旗、天气突变或进站故障时暂停。</span>
          </div>
          <button
            type="button"
            data-testid="settings-autopause-toggle"
            className="race-dialog-action"
            aria-pressed={settings.autoPauseOnCritical}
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
            <span className="settings-description">新比赛从此倍速开始，赛中可随时调节。</span>
          </div>
          <div className="settings-segmented" role="group" aria-label="默认开赛倍速">
            {availableSpeeds.map((s) => (
              <button
                key={s}
                type="button"
                data-testid={`settings-speed-${s}x`}
                aria-pressed={settings.defaultSpeed === s}
                onClick={() => onUpdateSettings({ ...settings, defaultSpeed: s })}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-row-info">
            <strong>赛场音效</strong>
            <span className="settings-description">无线电、关键告警、进站确认与冲线提示。</span>
          </div>
          <button
            type="button"
            className="race-dialog-action"
            data-testid="settings-sound-toggle"
            aria-pressed={settings.soundEnabled}
            onClick={() => onUpdateSettings({ ...settings, soundEnabled: !settings.soundEnabled })}
          >
            {settings.soundEnabled ? '已开启' : '已关闭'}
          </button>
        </div>

        {releaseConfig.enableSaveLoad && (
          <div className="settings-row">
            <div className="settings-row-info">
              <strong>本地存档管理</strong>
              <span className="settings-description">
                {latestSavedSlot
                  ? savedSlots.length > 1
                    ? `共 ${savedSlots.length} 场独立存档 · 最近：${raceDisplayTitle(latestSavedSlot.summary.scenarioTitle)} 第 ${latestSavedSlot.summary.leaderLap}/${latestSavedSlot.summary.scheduledLaps} 圈`
                    : `${raceDisplayTitle(latestSavedSlot.summary.scenarioTitle)} · 第 ${latestSavedSlot.summary.leaderLap}/${latestSavedSlot.summary.scheduledLaps} 圈（${latestSavedSlot.compatibility.compatible ? '兼容' : '不兼容'}）`
                  : '当前无进行中的存档。'}
              </span>
            </div>
            <button
              type="button"
              className="race-dialog-action"
              data-testid="settings-clear-save-btn"
              disabled={savedSlots.length === 0}
              onClick={onDeleteSave}
            >
              {savedSlots.length > 1 ? '清除全部存档' : '清除存档'}
            </button>
          </div>
        )}
      </div>
    </RaceDialog>
  );
}
