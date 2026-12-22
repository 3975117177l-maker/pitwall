import { SupportTrigger } from './SupportDialog.js';
import type { GameDifficulty, ScenarioBundle } from '@pitwall/contracts';
import type { ScenarioBestRecord } from '../app/bestRecords.js';
import { getBriefingMetrics, getRaceCoverUrl, getRacePresentation, raceDisplayTitle } from '../app/raceEntry.js';
import { COMPOUND_META } from './format.js';
import { RaceEntryHeader, RaceEntrySaveBar, RaceTrackArtwork, type RaceEntrySave } from './RaceEntryShared.js';

interface BriefingScreenProps {
  loadWarning: string | null;
  bundle: ScenarioBundle;
  difficulty: GameDifficulty;
  savedSlot: RaceEntrySave | null;
  bestRecord: ScenarioBestRecord | null;
  onSelectDifficulty: (mode: GameDifficulty) => void;
  onStartRace: () => void;
  onBackToLobby: () => void;
  onOpenSettings: () => void;
  onOpenSupport: () => void;
  onResumeSave: () => void;
  onDeleteSave: () => void;
}

const modes = [
  { id: 'casual', label: '休闲', detail: '提供换胎与进站建议' },
  { id: 'pro', label: '专业', detail: '由你判断进站窗口' },
] as const;

export function BriefingScreen({
  loadWarning,
  bundle,
  difficulty,
  savedSlot,
  bestRecord,
  onSelectDifficulty,
  onStartRace,
  onBackToLobby,
  onOpenSettings,
  onOpenSupport,
  onResumeSave,
  onDeleteSave,
}: BriefingScreenProps) {
  const { scenario, circuit, drivers, ruleset } = bundle;
  const presentation = getRacePresentation(scenario.id);
  const coverUrl = getRaceCoverUrl(scenario.id);
  const metrics = getBriefingMetrics(bundle);

  return (
    <main className="race-entry race-briefing" data-testid="briefing-screen">
      <div className="race-entry-wrap">
        <RaceEntryHeader onBack={onBackToLobby} onOpenSettings={onOpenSettings} extraAction={<SupportTrigger onOpen={onOpenSupport} />} />
        {loadWarning && <p className="race-entry-notice" role="alert">{loadWarning}</p>}

        <div className="race-briefing-layout">
          <section className="race-briefing-story">
            <div className="race-briefing-hero">
              <div className="race-entry-visual">
                {coverUrl
                  ? <img src={coverUrl} alt="" />
                  : <RaceTrackArtwork points={circuit.trackPoints} />}
              </div>
              <div className="race-briefing-headline">
                <span className="race-entry-label">赛前简报 <span aria-hidden="true">/</span> {circuit.name}</span>
                <h1>{raceDisplayTitle(scenario.title)}</h1>
                {bestRecord && (
                  <span className="race-briefing-best" data-testid="briefing-best-record">
                    历史最佳 · <b className="race-entry-number">{bestRecord.playerPoints} 分</b>（{bestRecord.playerFinishSummary} · {bestRecord.difficulty === 'pro' ? '专业' : '休闲'}）
                  </span>
                )}
              </div>
            </div>
            <div className="race-briefing-turn">
              <h2>{presentation?.turningPoint ?? '接管局势'}</h2>
              <p>{presentation?.briefing ?? scenario.briefing}</p>
            </div>
            <dl className="race-briefing-metrics" aria-label="接管赛况">
              <div>
                <dt>接管圈</dt>
                <dd className="race-entry-number">
                  L{metrics.takeoverLap}<small> / {scenario.scheduledLaps}</small>
                </dd>
                <span>原定剩余 {metrics.remainingLaps} 圈</span>
              </div>
              <div>
                <dt>赛道温度</dt>
                <dd className="race-entry-number">{metrics.trackTempC}<small>°C</small></dd>
                <span>
                  {metrics.wetness > 0
                    ? `${metrics.raining ? '湿地' : '赛道渐干'} · 积水 ${metrics.wetness}%`
                    : '干地'}
                </span>
              </div>
              <div>
                <dt>预计维修区用时</dt>
                <dd className="race-entry-number">{metrics.pitLossSec.toFixed(1)}<small> 秒</small></dd>
                <span>通行 + 换胎</span>
              </div>
            </dl>
          </section>

          <section className="race-briefing-command" aria-label="接管准备">
            <div className="race-command-section">
              <h2>挑战目标</h2>
              <ul className="race-objectives">
                {scenario.objectives.map((objective) => (
                  <li key={objective.id}>
                    <span aria-hidden="true" />
                    {objective.id === 'obj-double-podium'
                      ? `双车均以前 ${objective.targetPosition} 名完赛`
                      : objective.label}
                  </li>
                ))}
              </ul>
              {ruleset.mandatoryDryCompounds > 0 && (
                <p className="race-rule" data-testid="mandatory-dry-badge">
                  干地规则 · 至少使用 {ruleset.mandatoryDryCompounds} 种干地胎
                </p>
              )}
            </div>

            <div className="race-command-section">
              <h2>我方双车</h2>
              <div className="race-grid-snapshot">
                {scenario.playerDriverIds.map((id) => {
                  const car = scenario.initialCars.find((spec) => spec.driverId === id);
                  const driver = drivers.drivers.find((profile) => profile.id === id);
                  if (!car || !driver) return null;
                  const tyre = COMPOUND_META[car.currentTyre.compound];
                  return (
                    <div className="race-grid-car" key={id}>
                      <div className="race-driver">
                        <strong className="race-entry-number">{driver.code}</strong>
                        <span>#{driver.number}</span>
                      </div>
                      <div className="race-driver-tyres">
                        <span style={{ color: tyre.color }}>{tyre.shortLabel}</span>
                        <span>磨损 {Math.round(car.currentTyre.wear * 100)}%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <fieldset className="race-mode-select">
              <legend>策略辅助</legend>
              <div className="race-mode-options">
                {modes.map((mode) => (
                  <label key={mode.id}>
                    <input
                      type="radio"
                      name="race-difficulty"
                      value={mode.id}
                      checked={difficulty === mode.id}
                      onChange={() => onSelectDifficulty(mode.id)}
                    />
                    <strong>{mode.label}</strong>
                    <span>{mode.detail}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <button type="button" className="race-entry-primary race-takeover-btn" data-testid="start-race-btn" onClick={onStartRace}>
              接管策略组 <span aria-hidden="true">→</span>
            </button>
          </section>
        </div>

        {savedSlot && <RaceEntrySaveBar slot={savedSlot} onResume={onResumeSave} onDelete={onDeleteSave} />}
      </div>
    </main>
  );
}
