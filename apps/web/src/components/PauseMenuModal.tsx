import type { GameDifficulty, PlayerObservation } from '@pitwall/contracts';
import { useEffect, useRef, useState } from 'react';
import { raceDisplayTitle } from '../app/raceEntry.js';
import { RaceDialog } from './RaceDialog.js';

interface PauseMenuModalProps {
  open: boolean;
  observation: PlayerObservation;
  playerDriverIds: [string, string];
  seed: number;
  difficulty: GameDifficulty;
  enableSaveLoad: boolean;
  savingBusy: boolean;
  saveFeedback: { kind: 'saved' | 'error'; copy: string } | null;
  onResumePlay: () => void;
  onCloseKeepPaused: () => void;
  onRestartSameSeed: () => void;
  onRestartNewSeed: () => void;
  onSave: () => void;
  onSaveAndExit: () => void;
  onAbandon: () => void;
  onOpenSettings: () => void;
}

type ConfirmAction = 'restart' | 'abandon';

export function PauseMenuModal({
  open,
  observation,
  playerDriverIds,
  seed,
  difficulty,
  enableSaveLoad,
  savingBusy,
  saveFeedback,
  onResumePlay,
  onCloseKeepPaused,
  onRestartSameSeed,
  onRestartNewSeed,
  onSave,
  onSaveAndExit,
  onAbandon,
  onOpenSettings,
}: PauseMenuModalProps) {
  const [confirmMode, setConfirmMode] = useState<ConfirmAction | null>(null);
  const confirmHeadingRef = useRef<HTMLHeadingElement>(null);
  const restartButtonRef = useRef<HTMLButtonElement>(null);
  const abandonButtonRef = useRef<HTMLButtonElement>(null);
  const restoreConfirmFocus = useRef<ConfirmAction | null>(null);

  useEffect(() => {
    if (!open) {
      setConfirmMode(null);
      return;
    }
    if (confirmMode) confirmHeadingRef.current?.focus();
    else if (restoreConfirmFocus.current) {
      const button = restoreConfirmFocus.current === 'restart' ? restartButtonRef : abandonButtonRef;
      button.current?.focus();
      restoreConfirmFocus.current = null;
    }
  }, [confirmMode, open]);

  const close = () => {
    if (!savingBusy) onCloseKeepPaused();
  };
  const cancelConfirm = () => {
    restoreConfirmFocus.current = confirmMode;
    setConfirmMode(null);
  };
  const posSummary = playerDriverIds.map((id) => {
    const car = observation.cars.find((entry) => entry.driverId === id);
    return car ? `${car.driverCode} P${car.position}` : '';
  }).filter(Boolean).join(' · ');

  return (
    <RaceDialog
      open={open}
      testId="pause-menu-modal"
      titleId="pause-menu-title"
      onDismiss={close}
    >
      <header className="race-dialog-header">
        <div>
          <span className="race-entry-label">比赛已暂停</span>
          <h2 id="pause-menu-title">{raceDisplayTitle(observation.scenarioTitle)}</h2>
        </div>
        <button
          type="button"
          className="race-dialog-close"
          data-testid="pause-close-keep-paused-btn"
          disabled={savingBusy}
          onClick={close}
        >
          <span aria-hidden="true">×</span> 留在暂停界面 <kbd>Esc</kbd>
        </button>
      </header>

      <div className="pause-status-strip">
        <strong className="race-entry-number pause-lap">L{observation.leaderLap}<small> / {observation.scheduledLaps}</small></strong>
        <div className="pause-session">
          <strong className="mono">{posSummary}</strong>
          <span>{difficulty === 'pro' ? '专业模式' : '休闲模式'} · 种子 <b className="mono" data-testid="pause-seed">{seed}</b></span>
        </div>
      </div>

      <fieldset className="pause-controls" disabled={savingBusy}>
        {confirmMode === 'restart' ? (
          <section className="pause-confirm-box" data-testid="pause-restart-confirm">
            <h3 ref={confirmHeadingRef} tabIndex={-1}>重新开始本场比赛？</h3>
            <p>比赛会回到接管圈。同种子可复盘相同随机赛况，新种子会改变随机赛况。</p>
            <div className="pause-action-pair">
              <button type="button" className="race-entry-primary" data-testid="pause-confirm-restart-same-btn" onClick={onRestartSameSeed}>
                同种子重开 <span className="mono">#{seed}</span>
              </button>
              <button type="button" className="race-dialog-action" data-testid="pause-confirm-restart-new-btn" onClick={onRestartNewSeed}>
                新种子重开 <span aria-hidden="true">→</span>
              </button>
            </div>
            <button type="button" className="race-entry-quiet" onClick={cancelConfirm}>取消</button>
          </section>
        ) : confirmMode === 'abandon' ? (
          <section className="pause-confirm-box is-danger" data-testid="pause-abandon-confirm">
            <h3 ref={confirmHeadingRef} tabIndex={-1}>放弃本场比赛？</h3>
            <p>本场进度和进行中的自动存档将被清除，返回大厅后无法恢复。</p>
            <div className="pause-action-pair">
              <button type="button" className="race-dialog-action race-action-danger" data-testid="pause-confirm-abandon-home-btn" onClick={onAbandon}>
                确认放弃并返回大厅
              </button>
              <button type="button" className="race-entry-quiet" onClick={cancelConfirm}>取消</button>
            </div>
          </section>
        ) : (
          <>
            <button type="button" className="race-entry-primary pause-resume" data-dialog-focus data-testid="pause-resume-btn" onClick={onResumePlay}>
              <span>继续比赛</span><span aria-hidden="true">▶</span>
            </button>

            {enableSaveLoad && (
              <section className="pause-save-group" aria-label="比赛进度">
                <div className="pause-save-caption">
                  <h3>比赛进度</h3>
                  <span
                    role="status"
                    className="pause-save-feedback"
                    data-kind={savingBusy ? undefined : saveFeedback?.kind}
                    data-testid="pause-save-status"
                  >
                    {savingBusy ? '正在保存…' : saveFeedback?.copy ?? '每圈自动保存'}
                  </span>
                </div>
                <div className="pause-action-pair">
                  <button type="button" className="race-dialog-action" data-testid="pause-save-btn" onClick={onSave}>
                    手动保存进度
                  </button>
                  <button type="button" className="race-dialog-action" data-testid="pause-save-exit-home-btn" onClick={onSaveAndExit}>
                    保存并返回大厅 <span aria-hidden="true">↗</span>
                  </button>
                </div>
              </section>
            )}

            <div className="pause-action-pair">
              <button type="button" className="race-dialog-action" data-testid="pause-restart-btn"
                ref={restartButtonRef}
                onClick={() => setConfirmMode('restart')}
              >
                重新开始 <span aria-hidden="true">↻</span>
              </button>
              <button type="button" className="race-dialog-action" data-testid="pause-settings-btn" onClick={onOpenSettings}>
                游戏设置 <span aria-hidden="true">↗</span>
              </button>
            </div>

            <footer className="pause-danger-area">
              <button type="button" className="race-entry-quiet pause-abandon" data-testid="pause-abandon-btn"
                ref={abandonButtonRef}
                onClick={() => setConfirmMode('abandon')}
              >
                放弃比赛
              </button>
            </footer>
          </>
        )}
      </fieldset>
    </RaceDialog>
  );
}
