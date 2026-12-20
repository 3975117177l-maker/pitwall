import type { ScenarioCatalogEntry } from '@pitwall/contracts';
import { getRaceCoverUrl, getRacePresentation, raceDisplayTitle } from '../app/raceEntry.js';
import { SupportTrigger } from './SupportDialog.js';
import { RaceEntryHeader, RaceEntrySaveBar, RaceTrackArtwork, type RaceEntrySave } from './RaceEntryShared.js';

interface RaceLobbyProps {
  scenarios: ScenarioCatalogEntry[];
  savedSlot: RaceEntrySave | null;
  loadWarning: string | null;
  onContinueGame: () => void;
  onDeleteSave: () => void;
  onOpenSettings: () => void;
  onOpenSupport: () => void;
  onSelectScenario: (scenarioId: string) => void;
}

export function RaceLobby({
  scenarios,
  savedSlot,
  loadWarning,
  onContinueGame,
  onDeleteSave,
  onOpenSettings,
  onOpenSupport,
  onSelectScenario,
}: RaceLobbyProps) {
  return (
    <main className="race-entry race-lobby" data-testid="race-lobby">
      <div className="race-entry-wrap">
        <RaceEntryHeader onOpenSettings={onOpenSettings} extraAction={<SupportTrigger onOpen={onOpenSupport} lobby />} />

        <div className="race-lobby-intro">
          <h1>接管<span>策略组</span></h1>
          <p>选一场比赛。在胜负转折的一圈，指挥你的双车。</p>
        </div>

        {loadWarning && <p className="race-entry-notice" role="alert">{loadWarning}</p>}
        {savedSlot && <RaceEntrySaveBar slot={savedSlot} onResume={onContinueGame} onDelete={onDeleteSave} />}

        <section className="race-lobby-grid" data-card-count={scenarios.length} aria-label="选择赛事">
          {scenarios.map((scenario) => {
            const presentation = getRacePresentation(scenario.id);
            const coverUrl = getRaceCoverUrl(scenario.id);
            return (
              <button
                type="button"
                key={scenario.id}
                className="race-lobby-card"
                data-testid={`select-scenario-${scenario.id}`}
                onClick={() => onSelectScenario(scenario.id)}
              >
                <span className="race-entry-visual">
                  {coverUrl
                    ? <img src={coverUrl} alt="" />
                    : <RaceTrackArtwork points={scenario.trackPoints} />}
                </span>
                <span className="race-card-session">
                  <b className="race-entry-number">L{scenario.takeoverLap}</b> 接管
                </span>
                <span className="race-card-copy">
                  <span className="race-card-category">{presentation?.category ?? scenario.circuitName}</span>
                  <strong>{raceDisplayTitle(scenario.title)}</strong>
                  <span className="race-card-question">{presentation?.turningPoint ?? scenario.subtitle}</span>
                </span>
                <span className="race-card-action">
                  进入简报 <span aria-hidden="true">↗</span>
                </span>
              </button>
            );
          })}
        </section>
      </div>
    </main>
  );
}
