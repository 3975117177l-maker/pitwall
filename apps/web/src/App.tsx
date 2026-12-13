import type { GameDifficulty, PaceMode, TyreCompound } from '@pitwall/contracts';
import { getScenarioBundleById, listScenarios, SCENARIO_IDS } from '@pitwall/scenarios';
import { useEffect, useMemo, useRef, useState } from 'react';
import { GameController, type GameControllerSnapshot, type PlaybackSpeed } from './app/gameController.js';
import { BriefingScreen } from './components/BriefingScreen.js';
import { DualCarCommands } from './components/DualCarCommands.js';
import { SettlementScreen } from './components/SettlementScreen.js';
import { TimingTower } from './components/TimingTower.js';
import { TopControlBar } from './components/TopControlBar.js';
import { TrackMap } from './components/TrackMap.js';
import { WeatherAndRadio } from './components/WeatherAndRadio.js';

type ScreenMode = 'briefing' | 'pitwall';
type MobileTab = 'map' | 'timing' | 'intel';

function readInitialScenarioSelection(): { id: string; warning: string | null } {
  const params = new URLSearchParams(window.location.search);
  const requested = params.get('scenario');
  if (!requested) {
    return { id: SCENARIO_IDS[0] ?? 'syn-wet-street-01', warning: null };
  }
  if (SCENARIO_IDS.includes(requested)) {
    return { id: requested, warning: null };
  }
  return {
    id: SCENARIO_IDS[0] ?? 'syn-wet-street-01',
    warning: `未找到关卡 "${requested}"，已自动回退到默认验证场景。`,
  };
}

export function App() {
  const scenarios = useMemo(() => listScenarios(), []);
  const initialSelection = useMemo(() => readInitialScenarioSelection(), []);
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>(initialSelection.id);
  const [loadWarning, setLoadWarning] = useState<string | null>(initialSelection.warning);

  const bundle = useMemo(() => getScenarioBundleById(selectedScenarioId), [selectedScenarioId]);

  const controllerRef = useRef<GameController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new GameController(bundle, 202604, 'casual');
  }

  const [screen, setScreen] = useState<ScreenMode>('briefing');
  const [difficulty, setDifficulty] = useState<GameDifficulty>('casual');
  const [snapshot, setSnapshot] = useState<GameControllerSnapshot>(() =>
    controllerRef.current!.getSnapshot(),
  );
  const [selectedDriverId, setSelectedDriverId] = useState<string>(
    bundle.scenario.playerDriverIds[0],
  );
  const [mobileTab, setMobileTab] = useState<MobileTab>('map');

  useEffect(() => {
    if (screen !== 'pitwall') return;
    if (snapshot.paused || snapshot.observation.phase === 'finished') return;

    const timer = window.setInterval(() => {
      if (controllerRef.current) {
        setSnapshot(controllerRef.current.tick());
      }
    }, 250);

    return () => window.clearInterval(timer);
  }, [screen, snapshot.paused, snapshot.observation.phase]);

  const handleSelectScenario = (nextId: string) => {
    if (!SCENARIO_IDS.includes(nextId)) return;
    const nextBundle = getScenarioBundleById(nextId);
    setSelectedScenarioId(nextId);
    setLoadWarning(null);
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('scenario', nextId);
    window.history.replaceState({}, '', nextUrl);
    controllerRef.current = new GameController(nextBundle, 202604, difficulty);
    setSnapshot(controllerRef.current.getSnapshot());
    setSelectedDriverId(nextBundle.scenario.playerDriverIds[0]);
  };

  const handleStartRace = () => {
    const next = controllerRef.current!.startNew(bundle, 202604, difficulty);
    setSnapshot(next);
    setSelectedDriverId(bundle.scenario.playerDriverIds[0]);
    setScreen('pitwall');
  };

  const handleRestartSameSeed = () => {
    setSnapshot(controllerRef.current!.restartSameSeed());
    setScreen('pitwall');
  };

  const handleBackToBriefing = () => {
    controllerRef.current!.setPaused(true);
    setScreen('briefing');
  };

  const handleTogglePause = () => {
    setSnapshot(controllerRef.current!.togglePause());
  };

  const handleSetSpeed = (speed: PlaybackSpeed) => {
    setSnapshot(controllerRef.current!.setSpeed(speed));
  };

  const handleBox = (driverId: string, compound: TyreCompound) => {
    setSnapshot(controllerRef.current!.boxDriver(driverId, compound));
  };

  const handleCancelPit = (driverId: string) => {
    setSnapshot(controllerRef.current!.cancelPit(driverId));
  };

  const handleSetPace = (driverId: string, paceMode: PaceMode) => {
    setSnapshot(controllerRef.current!.setPace(driverId, paceMode));
  };

  if (screen === 'briefing') {
    return (
      <BriefingScreen
        scenarios={scenarios}
        selectedScenarioId={selectedScenarioId}
        loadWarning={loadWarning}
        bundle={bundle}
        difficulty={difficulty}
        onSelectScenario={handleSelectScenario}
        onSelectDifficulty={setDifficulty}
        onStartRace={handleStartRace}
      />
    );
  }

  if (snapshot.observation.phase === 'finished') {
    return (
      <SettlementScreen
        observation={snapshot.observation}
        seed={snapshot.seed}
        onRestartSameSeed={handleRestartSameSeed}
        onBackToBriefing={handleBackToBriefing}
      />
    );
  }

  return (
    <div className="pitwall-shell">
      <TopControlBar
        observation={snapshot.observation}
        paused={snapshot.paused}
        speed={snapshot.speed}
        alertBanner={snapshot.alertBanner}
        onTogglePause={handleTogglePause}
        onSetSpeed={handleSetSpeed}
        onBackToBriefing={handleBackToBriefing}
      />

      <nav className="mobile-tab-bar" aria-label="手机端视图切换">
        <button
          type="button"
          className={`mobile-tab-btn ${mobileTab === 'map' ? 'active' : ''}`}
          data-testid="mobile-tab-map"
          onClick={() => setMobileTab('map')}
        >
          赛道地图
        </button>
        <button
          type="button"
          className={`mobile-tab-btn ${mobileTab === 'timing' ? 'active' : ''}`}
          data-testid="mobile-tab-timing"
          onClick={() => setMobileTab('timing')}
        >
          实时计时
        </button>
        <button
          type="button"
          className={`mobile-tab-btn ${mobileTab === 'intel' ? 'active' : ''}`}
          data-testid="mobile-tab-intel"
          onClick={() => setMobileTab('intel')}
        >
          天气与电台
        </button>
      </nav>

      <main className="pitwall-workspace">
        <div className={`workspace-col col-timing ${mobileTab === 'timing' ? 'mobile-visible' : ''}`}>
          <TimingTower
            cars={snapshot.observation.cars}
            selectedDriverId={selectedDriverId}
            onSelectDriver={setSelectedDriverId}
          />
        </div>

        <div className={`workspace-col col-map ${mobileTab === 'map' ? 'mobile-visible' : ''}`}>
          <TrackMap observation={snapshot.observation} selectedDriverId={selectedDriverId} />
        </div>

        <div className={`workspace-col col-intel ${mobileTab === 'intel' ? 'mobile-visible' : ''}`}>
          <WeatherAndRadio
            observation={snapshot.observation}
            difficulty={snapshot.difficulty}
          />
        </div>
      </main>

      <DualCarCommands
        observation={snapshot.observation}
        selectedDriverId={selectedDriverId}
        lastActionNotice={snapshot.lastActionNotice}
        onSelectDriver={setSelectedDriverId}
        onBox={handleBox}
        onCancelPit={handleCancelPit}
        onSetPace={handleSetPace}
      />
    </div>
  );
}
