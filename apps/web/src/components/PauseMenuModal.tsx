import type { GameDifficulty, PlayerObservation } from '@pitwall/contracts';
import { useState } from 'react';

interface PauseMenuModalProps {
  open: boolean;
  observation: PlayerObservation;
  playerDriverIds: [string, string];
  seed: number;
  difficulty: GameDifficulty;
  enableSaveLoad: boolean;
  savingBusy?: boolean;
  onResumePlay: () => void;
  onCloseKeepPaused: () => void;
  onRestartSameSeed: () => void;
  onRestartNewSeed: () => void;
  onSaveAndExitHome: () => void;
  onSaveAndExitScenarios: () => void;
  onAbandonToHome: () => void;
  onAbandonToScenarios: () => void;
  onOpenSettings: () => void;
}

type ConfirmAction = null | 'restart' | 'abandon';

export function PauseMenuModal({
  open,
  observation,
  playerDriverIds,
  seed,
  difficulty,
  enableSaveLoad,
  savingBusy = false,
  onResumePlay,
  onCloseKeepPaused,
  onRestartSameSeed,
  onRestartNewSeed,
  onSaveAndExitHome,
  onSaveAndExitScenarios,
  onAbandonToHome,
  onAbandonToScenarios,
  onOpenSettings,
}: PauseMenuModalProps) {
  const [confirmMode, setConfirmMode] = useState<ConfirmAction>(null);

  if (!open) return null;

  const playerCars = playerDriverIds
    .map((id) => observation.cars.find((c) => c.driverId === id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  const posSummary = playerCars.map((c) => `${c.driverCode} P${c.position}`).join(' / ');

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="比赛暂停菜单"
      data-testid="pause-menu-modal"
      onClick={onCloseKeepPaused}
    >
      <div className="modal-panel pause-menu-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <span className="pill pill-warn">比赛已暂停</span>
            <h2 className="modal-title">{observation.scenarioTitle}</h2>
          </div>
          <button
            type="button"
            className="btn-ghost-xs"
            data-testid="pause-close-keep-paused-btn"
            onClick={onCloseKeepPaused}
            title="关闭菜单并停留在暂停状态查看数据"
          >
            留在暂停界面
          </button>
        </header>

        <div className="pause-status-strip mono">
          <span>
            进度：第 {observation.leaderLap}/{observation.scheduledLaps} 圈
          </span>
          <span>我方：{posSummary}</span>
          <span>
            {difficulty === 'pro' ? '专业模式' : '休闲模式'} · Seed #{seed}
          </span>
        </div>

        {confirmMode === 'restart' ? (
          <div className="pause-confirm-box" data-testid="pause-restart-confirm">
            <h3>确认重新开始本场赛事？</h3>
            <p className="muted-sm">当前场上进度将被重置。你可以保留同种子确定性复盘，或切换新种子体验不同随机赛况。</p>
            <div className="pause-confirm-actions">
              <button
                type="button"
                className="btn-primary"
                data-testid="pause-confirm-restart-same-btn"
                onClick={() => {
                  setConfirmMode(null);
                  onRestartSameSeed();
                }}
              >
                同种子重开 (#{seed})
              </button>
              <button
                type="button"
                className="btn-control"
                data-testid="pause-confirm-restart-new-btn"
                onClick={() => {
                  setConfirmMode(null);
                  onRestartNewSeed();
                }}
              >
                新种子重开
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setConfirmMode(null)}
              >
                取消
              </button>
            </div>
          </div>
        ) : confirmMode === 'abandon' ? (
          <div className="pause-confirm-box is-danger" data-testid="pause-abandon-confirm">
            <h3>确认放弃当前比赛？</h3>
            <p className="muted-sm">
              放弃比赛将不保存当前进度，并清除本场进行中的自动存档，退出后无法恢复本局。
            </p>
            <div className="pause-confirm-actions">
              <button
                type="button"
                className="btn-danger"
                data-testid="pause-confirm-abandon-home-btn"
                onClick={() => {
                  setConfirmMode(null);
                  onAbandonToHome();
                }}
              >
                确认放弃并返回首页
              </button>
              <button
                type="button"
                className="btn-control"
                data-testid="pause-confirm-abandon-scenarios-btn"
                onClick={() => {
                  setConfirmMode(null);
                  onAbandonToScenarios();
                }}
              >
                确认放弃并切换关卡
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setConfirmMode(null)}
              >
                取消
              </button>
            </div>
          </div>
        ) : (
          <div className="pause-action-list">
            <button
              type="button"
              className="btn-primary pause-action-btn"
              data-testid="pause-resume-btn"
              onClick={onResumePlay}
            >
              继续比赛
            </button>

            <button
              type="button"
              className="btn-control pause-action-btn"
              data-testid="pause-restart-btn"
              onClick={() => setConfirmMode('restart')}
            >
              重新开始（同种子 / 新种子）
            </button>

            {enableSaveLoad && (
              <div className="pause-action-pair">
                <button
                  type="button"
                  className="btn-control pause-action-btn"
                  data-testid="pause-save-exit-home-btn"
                  disabled={savingBusy}
                  onClick={onSaveAndExitHome}
                >
                  {savingBusy ? '保存中…' : '保存并返回首页'}
                </button>
                <button
                  type="button"
                  className="btn-control pause-action-btn"
                  data-testid="pause-save-exit-scenarios-btn"
                  disabled={savingBusy}
                  onClick={onSaveAndExitScenarios}
                >
                  {savingBusy ? '保存中…' : '保存并选择其他关卡'}
                </button>
              </div>
            )}

            <button
              type="button"
              className="btn-control pause-action-btn"
              data-testid="pause-settings-btn"
              onClick={onOpenSettings}
            >
              游戏设置
            </button>

            <button
              type="button"
              className="btn-danger-ghost pause-action-btn"
              data-testid="pause-abandon-btn"
              onClick={() => setConfirmMode('abandon')}
            >
              放弃比赛（不保存并退出）
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
