import { raceDisplayTitle } from '../app/raceEntry.js';

export type RaceLaunchMode = 'start' | 'resume' | 'restart';
export type LaunchWorkerStatus = 'pending' | 'ready' | 'disabled' | 'fallback';

export function RaceLaunchOverlay({
  active,
  mode,
  title,
  lap,
  totalLaps,
  workerStatus,
  workspacePainted,
}: {
  active: boolean;
  mode: RaceLaunchMode;
  title: string;
  lap: number;
  totalLaps: number;
  workerStatus: LaunchWorkerStatus;
  workspacePainted: boolean;
}) {
  const workerCopy = {
    pending: '同步中',
    ready: '已同步',
    disabled: '已关闭',
    fallback: '本地模式',
  }[workerStatus];

  return (
    <aside
      className="race-launch"
      data-testid="race-launch-handoff"
      data-active={active}
      aria-hidden={!active}
    >
      <section className="race-launch-panel" role="status">
        <div className="race-launch-lights" aria-hidden="true">
          <i /><i data-pending={workerStatus === 'pending'} /><i data-pending={!workspacePainted} />
        </div>
        <header>
          <span className="race-entry-label">维修墙交接</span>
          <h2>{raceDisplayTitle(title)}</h2>
        </header>
        <strong className="race-entry-number race-launch-lap">L{lap}<small> / {totalLaps}</small></strong>
        <dl className="race-launch-status">
          <div><dt>{mode === 'resume' ? '比赛存档' : '比赛引擎'}</dt><dd>{mode === 'resume' ? '已恢复' : '就绪'}</dd></div>
          <div><dt>策略预测</dt><dd data-pending={workerStatus === 'pending'}>{workerCopy}</dd></div>
          <div><dt>比赛工作台</dt><dd data-pending={!workspacePainted}>{workspacePainted ? '已接管' : '接入中'}</dd></div>
        </dl>
      </section>
    </aside>
  );
}
