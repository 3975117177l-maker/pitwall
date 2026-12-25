import type {
  ErsMode,
  FuelMode,
  GameDifficulty,
  PaceMode,
  PlayerObservation,
  ScenarioBundle,
  TeamOrderMode,
  TyreCompound,
} from '@pitwall/contracts';
import {
  listScenarios,
  loadScenarioBundleById,
  SCENARIO_IDS,
} from '@pitwall/scenarios/web';
import { computeRivalStrategyAnalysis } from '@pitwall/strategy-analysis';
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  GameController,
  type GameControllerSnapshot,
  type PlaybackSpeed,
} from './app/gameController.js';
import {
  getBestRecordForScenario,
  loadBestRecords,
  recordFinishedRaceBest,
  type BestRecordsMap,
} from './app/bestRecords.js';
import { lazyWithRetry } from './app/lazyWithRetry.js';
import {
  loadCarEngineeringModal,
  loadPitStopOverlayModal,
  loadWeatherRadarModal,
  scheduleFuiPreload,
} from './app/preloadFuiAssets.js';
import { getReleaseConfig } from './app/releaseConfig.js';
import { RaceAudio, readRaceAudioFrame, type RaceAudioCursor } from './app/raceAudio.js';
import { checkSaveCompatibility } from './app/saveManager.js';
import { usePredictionWorker } from './app/usePredictionWorker.js';
import { useRaceSave, type SavedSlotEntry } from './app/useRaceSave.js';
import { useRaceLoop } from './app/useRaceLoop.js';
import { loadUserSettings, saveUserSettings, type UserSettings } from './app/userSettings.js';
import { BriefingScreen } from './components/BriefingScreen.js';
import { DualCarCommands } from './components/DualCarCommands.js';
import { FuiOverlayErrorBoundary } from './components/ErrorBoundary.js';
import { RaceEntryHeader } from './components/RaceEntryShared.js';
import { RaceLaunchOverlay, type RaceLaunchMode } from './components/RaceLaunchOverlay.js';
import { RaceLobby } from './components/RaceLobby.js';
import { PauseMenuModal } from './components/PauseMenuModal.js';
import { RadioPanel } from './components/RadioPanel.js';
import { RivalAnalysisPanel } from './components/RivalAnalysisPanel.js';
import { SupportDialog, SupportTrigger } from './components/SupportDialog.js';
import { SettingsModal } from './components/SettingsModal.js';
import { SettlementScreen } from './components/SettlementScreen.js';
import { StrategySuite } from './components/StrategySuite.js';
import { TimingTower } from './components/TimingTower.js';
import { TopControlBar } from './components/TopControlBar.js';
import { TrackMap } from './components/TrackMap.js';

const CarEngineeringModal = lazyWithRetry(loadCarEngineeringModal);
const WeatherRadarModal = lazyWithRetry(loadWeatherRadarModal);
const PitStopOverlayModal = lazyWithRetry(loadPitStopOverlayModal);

type ScreenMode = 'lobby' | 'briefing' | 'pitwall';
type MobileTab = 'map' | 'timing' | 'strategy' | 'intel';
type FuiLayerMode = 'none' | 'engineering' | 'radar' | 'pitstop';

function FuiLayerLoadingFallback({
  layer,
  onClose,
}: {
  layer: Exclude<FuiLayerMode, 'none'>;
  onClose: () => void;
}) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.repeat) {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const layerTitle =
    layer === 'engineering'
      ? '赛车工程遥测'
      : layer === 'radar'
        ? '多普勒气象雷达'
        : '维修区换胎控制台';

  return (
    <aside
      className={`fui-dock-host ${layer === 'pitstop' ? 'is-pit-stage' : ''}`}
      role="status"
      aria-busy="true"
      data-testid="fui-layer-loading"
    >
      <div className="fui-overlay-panel">
        <div className="fui-overlay-rail">
          <div className="fui-rail-left">
            <span className="fui-rail-tag">LOADING MODULE</span>
          </div>
          <div className="fui-rail-right">
            <span>FUI STANDBY</span>
          </div>
        </div>
        <header className="fui-overlay-header">
          <div className="fui-overlay-title-wrap">
            <h2>正在加载{layerTitle}…</h2>
            <span className="fui-overlay-subtitle">按需载入战术模块资源，请稍候</span>
          </div>
          <div className="fui-overlay-actions">
            <button
              type="button"
              className="fui-close-btn"
              data-testid="fui-layer-loading-close-btn"
              onClick={onClose}
            >
              收起 <kbd>Esc</kbd>
            </button>
          </div>
        </header>
        <div className="fui-overlay-body">
          <p className="briefing-copy">正在获取组件代码块并初始化画布与遥测视图…</p>
        </div>
      </div>
    </aside>
  );
}

declare global {
  interface Window {
    __pitwallPerf?: {
      maxQueueDepth: number;
      inFlight: boolean;
      completedPredictions: number;
      droppedStaleResponses: number;
      lastPredictionComputeMs: number;
      lastTickMs: number;
    };
  }
}

function readInitialScenarioSelection(): {
  id: string;
  warning: string | null;
  initialScreen: ScreenMode;
} {
  const params = new URLSearchParams(window.location.search);
  const requested = params.get('scenario');
  if (!requested) {
    return {
      id: SCENARIO_IDS[0] ?? 'hist-2022-monaco-01',
      warning: null,
      initialScreen: 'lobby',
    };
  }
  if (SCENARIO_IDS.includes(requested)) {
    return { id: requested, warning: null, initialScreen: 'briefing' };
  }
  return {
    id: SCENARIO_IDS[0] ?? 'hist-2022-monaco-01',
    warning: '未找到该赛事，请在大厅重新选择。',
    initialScreen: 'lobby',
  };
}

function updateScenarioUrl(scenarioId?: string): void {
  const nextUrl = new URL(window.location.href);
  if (scenarioId) nextUrl.searchParams.set('scenario', scenarioId);
  else nextUrl.searchParams.delete('scenario');
  window.history.replaceState({}, '', nextUrl);
}

function pickDefaultCompoundForCar(
  bundle: ScenarioBundle,
  driverId: string,
): TyreCompound {
  const preference: TyreCompound[] =
    bundle.ruleset.mandatoryDryCompounds >= 2 ? ['M', 'S', 'H', 'I', 'W'] : ['I', 'M', 'S', 'H', 'W'];
  const car = bundle.scenario.initialCars.find((c) => c.driverId === driverId);
  const availSet = new Set(
    (car?.tyreInventory ?? []).filter((s) => s.available).map((s) => s.compound),
  );
  return preference.find((c) => availSet.has(c)) ?? preference[0]!;
}

function defaultCompoundsForBundle(
  bundle: ScenarioBundle,
): Record<string, TyreCompound> {
  return {
    [bundle.scenario.playerDriverIds[0]]: pickDefaultCompoundForCar(
      bundle,
      bundle.scenario.playerDriverIds[0],
    ),
    [bundle.scenario.playerDriverIds[1]]: pickDefaultCompoundForCar(
      bundle,
      bundle.scenario.playerDriverIds[1],
    ),
  };
}

function nextDeterministicSeed(currentSeed: number): number {
  return (((Math.imul(currentSeed, 1664525) + 1013904223) >>> 0) % 900_000) + 100_000;
}

function selectActivePlayerPitCar(
  cars: PlayerObservation['cars'],
  playerDriverIds: readonly string[],
  completedPitKeys: ReadonlySet<string>,
) {
  const pitCars = playerDriverIds
    .map((id) => cars.find((c) => c.driverId === id))
    .filter((c): c is PlayerObservation['cars'][number] => Boolean(c && c.path !== 'track'));
  if (pitCars.length === 0) return null;
  const isCompleted = (car: PlayerObservation['cars'][number]) =>
    completedPitKeys.has(`${car.driverId}:${car.pitStops}`);
  return (
    pitCars.find((c) => (c.path === 'pit_lane' || c.path === 'pit_box') && !isCompleted(c)) ??
    pitCars.find((c) => c.path === 'pit_entry' && !isCompleted(c)) ??
    pitCars.find((c) => c.path === 'pit_lane' || c.path === 'pit_box' || c.path === 'pit_entry') ??
    pitCars.find((c) => c.path === 'pit_exit') ??
    null
  );
}

export function App() {
  const releaseConfig = useMemo(() => getReleaseConfig(), []);
  const scenarios = useMemo(() => listScenarios(), []);
  const initialSelection = useMemo(() => readInitialScenarioSelection(), []);
  const [userSettings, setUserSettings] = useState<UserSettings>(() =>
    loadUserSettings(releaseConfig.enable20xSpeed),
  );
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>(initialSelection.id);
  const [activeBundle, setActiveBundle] = useState<ScenarioBundle | null>(null);
  const [loadingScenarioId, setLoadingScenarioId] = useState<string | null>(() =>
    initialSelection.initialScreen === 'briefing' ? initialSelection.id : null,
  );
  const [loadWarning, setLoadWarning] = useState<string | null>(initialSelection.warning);
  const loadRequestIdRef = useRef(0);

  const controllerRef = useRef<GameController | null>(null);

  const [screen, setScreen] = useState<ScreenMode>(initialSelection.initialScreen);
  const [difficulty, setDifficulty] = useState<GameDifficulty>(userSettings.defaultDifficulty);
  const difficultyRef = useRef<GameDifficulty>(difficulty);
  difficultyRef.current = difficulty;
  const userSettingsRef = useRef<UserSettings>(userSettings);
  userSettingsRef.current = userSettings;
  const [pauseMenuOpen, setPauseMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [activeFuiLayer, setActiveFuiLayer] = useState<FuiLayerMode>('none');
  const [fuiRetryKey, setFuiRetryKey] = useState(0);
  const [pitAutoPopup, setPitAutoPopup] = useState(true);
  const [pitFloatingMode, setPitFloatingMode] = useState(false);
  const [manualPitMode, setManualPitMode] = useState(true);
  const [waitingManualRelease, setWaitingManualRelease] = useState(false);
  const waitingManualReleaseRef = useRef(waitingManualRelease);
  waitingManualReleaseRef.current = waitingManualRelease;
  const autoOpenedPitKeyRef = useRef<string | null>(null);
  const manualTriggeredPitKeyRef = useRef<string | null>(null);
  const manualCompletedPitKeysRef = useRef<Set<string>>(new Set());
  const pitWasAutoOpenedRef = useRef(false);
  const supportResumeController = useRef<{ controller: GameController; generation: number } | null>(null);
  const [savingBusy, setSavingBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<GameControllerSnapshot | null>(null);
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');
  const [focusedRivalId, setFocusedRivalId] = useState<string | null>(null);
  const [selectedCompounds, setSelectedCompounds] = useState<Record<string, TyreCompound>>({});
  const [mobileTab, setMobileTab] = useState<MobileTab>('map');
  const [bestRecords, setBestRecords] = useState<BestRecordsMap>(() => loadBestRecords());
  const bestRecordsRef = useRef<BestRecordsMap>(bestRecords);
  bestRecordsRef.current = bestRecords;
  const [newBestGeneration, setNewBestGeneration] = useState<number | null>(null);
  const recordedBestGenRef = useRef(-1);
  const [launch, setLaunch] = useState<{ generation: number; mode: RaceLaunchMode } | null>(null);
  const [paintedGeneration, setPaintedGeneration] = useState(0);
  const launchGeneration = launch?.generation;
  const workspacePainted = paintedGeneration === launchGeneration;
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const raceGenerationRef = useRef(1);
  const raceGeneration = raceGenerationRef.current;
  const audioRef = useRef<RaceAudio | null>(null);
  if (!audioRef.current) audioRef.current = new RaceAudio();
  const audioCursorRef = useRef<RaceAudioCursor | null>(null);
  const perfStatsRef = useRef({
    maxQueueDepth: 0,
    inFlight: false,
    completedPredictions: 0,
    droppedStaleResponses: 0,
    lastPredictionComputeMs: 0,
    lastTickMs: 0,
  });
  const publishPerfStats = useCallback(() => {
    window.__pitwallPerf = { ...perfStatsRef.current };
  }, []);

  const carAId = activeBundle?.scenario.playerDriverIds[0] ?? '';
  const carBId = activeBundle?.scenario.playerDriverIds[1] ?? '';
  const defaultFallbackComp: TyreCompound =
    (activeBundle?.ruleset.mandatoryDryCompounds ?? 0) >= 2 ? 'M' : 'I';
  const compA: TyreCompound = selectedCompounds[carAId] ?? defaultFallbackComp;
  const compB: TyreCompound = selectedCompounds[carBId] ?? defaultFallbackComp;
  const handleSelectCompound = (driverId: string, compound: TyreCompound) => {
    setSelectedCompounds((previous) => ({ ...previous, [driverId]: compound }));
  };

  const { workerStatus, isLaunching, predictionView, resetPrediction } = usePredictionWorker({
    enabled: releaseConfig.enableLivePrediction,
    isPitwall: screen === 'pitwall',
    mobileTab,
    launchGeneration,
    workspacePainted,
    controllerRef,
    raceGenerationRef,
    snapshot,
    scenarioId: activeBundle?.scenario.id ?? selectedScenarioId,
    carAId,
    compA,
    carBId,
    compB,
    perfStatsRef,
    publishPerfStats,
  });
  useEffect(() => {
    if (screen === 'pitwall' && !isLaunching) {
      return scheduleFuiPreload(activeBundle?.scenario.id);
    }
  }, [screen, isLaunching, activeBundle?.scenario.id]);

  const {
    savedSlotInfo,
    savedSlotEntries,
    savedSlotByScenarioId,
    saveFeedback,
    lastSavedAt,
    persistCurrentSave,
    clearSave,
    resetRaceSave,
  } = useRaceSave({
    enabled: releaseConfig.enableSaveLoad,
    isPitwall: screen === 'pitwall',
    isLaunching,
    controllerRef,
    raceGenerationRef,
    snapshot,
    selectedCompounds,
  });
  useRaceLoop({
    isPitwall: screen === 'pitwall',
    isLaunching,
    controllerRef,
    raceGenerationRef,
    snapshot,
    setSnapshot,
    perfStatsRef,
    publishPerfStats,
    clearSave,
    setPauseMenuOpen,
  });

  useLayoutEffect(() => {
    if (screen === 'lobby' || screen === 'briefing') window.scrollTo(0, 0);
  }, [screen]);

  const snapshotPhase = snapshot?.observation.phase ?? null;

  // Keep native keyboard activation inside interactive controls and dialogs.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented || event.repeat ||
        document.querySelector('dialog[open]') ||
        settingsOpen || pauseMenuOpen || supportOpen || activeFuiLayer !== 'none' || isLaunching || screen !== 'pitwall' ||
        !controllerRef.current || snapshotPhase === 'finished'
      ) return;

      if (event.code === 'Space') {
        if (event.ctrlKey || event.metaKey || event.altKey ||
            (event.target instanceof Element && event.target.closest(
              'input, textarea, select, [contenteditable], button, a, [role="button"], [role="tab"], [role="menuitem"], [role="option"]',
            ))) return;
        event.preventDefault();
        setSnapshot(controllerRef.current.togglePause());
      } else if (event.key === 'Escape') {
        event.preventDefault();
        setSnapshot(controllerRef.current.setPaused(true));
        setPauseMenuOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen, pauseMenuOpen, supportOpen, activeFuiLayer, isLaunching, screen, snapshotPhase]);

  // Live Pit Stop Auto-Popup (triggers immediately upon entering pit_entry / pit_lane / pit_box!) & Manual Release Choreography
  useEffect(() => {
    if (screen !== 'pitwall' || isLaunching || !snapshot || !activeBundle || snapshot.observation.phase === 'finished') {
      return;
    }
    for (const driverId of activeBundle.scenario.playerDriverIds) {
      const car = snapshot.observation.cars.find((c) => c.driverId === driverId);
      if (car && car.path === 'track') {
        const prefix = `${driverId}:`;
        for (const key of manualCompletedPitKeysRef.current) {
          if (key.startsWith(prefix)) {
            manualCompletedPitKeysRef.current.delete(key);
          }
        }
      }
    }

    const playerPitCar = selectActivePlayerPitCar(
      snapshot.observation.cars,
      activeBundle.scenario.playerDriverIds,
      manualCompletedPitKeysRef.current,
    );

    if (playerPitCar) {
      const stopKey = `${raceGeneration}:${playerPitCar.driverId}:${playerPitCar.pitStops}`;
      const completedKey = `${playerPitCar.driverId}:${playerPitCar.pitStops}`;
      const enteringOrInBox =
        playerPitCar.path === 'pit_entry' || playerPitCar.path === 'pit_lane' || playerPitCar.path === 'pit_box';
      if (
        pitAutoPopup &&
        enteringOrInBox &&
        autoOpenedPitKeyRef.current !== stopKey &&
        !pauseMenuOpen &&
        !settingsOpen &&
        !supportOpen &&
        !document.querySelector('dialog[open]')
      ) {
        autoOpenedPitKeyRef.current = stopKey;
        pitWasAutoOpenedRef.current = true;
        setPitFloatingMode(true);
        setActiveFuiLayer('pitstop');
      }
      if (
        manualPitMode &&
        (playerPitCar.path === 'pit_lane' || playerPitCar.path === 'pit_box') &&
        manualTriggeredPitKeyRef.current !== stopKey &&
        !manualCompletedPitKeysRef.current.has(completedKey) &&
        controllerRef.current
      ) {
        manualTriggeredPitKeyRef.current = stopKey;
        setPitFloatingMode(false);
        setActiveFuiLayer('pitstop');
        setWaitingManualRelease(true);
        if (!snapshot.paused) {
          setSnapshot(controllerRef.current.setPaused(true));
        }
      }
      return;
    }

    // Car back on track: clear manual release gate & gently dismiss auto-opened pit monitor after result display
    if (waitingManualRelease) setWaitingManualRelease(false);
    if (pitWasAutoOpenedRef.current && activeFuiLayer === 'pitstop') {
      pitWasAutoOpenedRef.current = false;
      const timer = window.setTimeout(() => {
        setActiveFuiLayer((cur) => (cur === 'pitstop' ? 'none' : cur));
      }, 2200);
      return () => window.clearTimeout(timer);
    }
  }, [
    screen,
    isLaunching,
    snapshot,
    activeBundle,
    raceGeneration,
    pitAutoPopup,
    manualPitMode,
    waitingManualRelease,
    pauseMenuOpen,
    settingsOpen,
    supportOpen,
    activeFuiLayer,
  ]);

  // Unlock only in response to user interaction, including keyboard-only navigation.
  useEffect(() => {
    const audio = audioRef.current!;
    const unlock = () => audio.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    window.addEventListener('click', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('click', unlock);
      audio.dispose();
    };
  }, []);

  useEffect(() => {
    if (
      screen !== 'pitwall' ||
      isLaunching ||
      !snapshot ||
      !activeBundle ||
      raceGeneration !== raceGenerationRef.current ||
      snapshot.observation.phase !== 'finished'
    ) {
      return;
    }
    if (recordedBestGenRef.current === raceGeneration) return;
    recordedBestGenRef.current = raceGeneration;
    const result = recordFinishedRaceBest(
      bestRecordsRef.current,
      snapshot.observation,
      activeBundle.scenario.version,
      snapshot.seed,
      snapshot.difficulty,
    );
    bestRecordsRef.current = result.records;
    if (result.isNewBest) {
      setBestRecords(result.records);
      setNewBestGeneration(raceGeneration);
    } else {
      setNewBestGeneration(null);
    }
  }, [
    screen,
    isLaunching,
    raceGeneration,
    snapshot,
    activeBundle,
  ]);

  useEffect(() => {
    if (!snapshot || raceGeneration !== raceGenerationRef.current) return;
    const { cursor, sound } = readRaceAudioFrame(
      audioCursorRef.current,
      raceGeneration,
      snapshot,
      screen === 'pitwall' && !isLaunching && userSettings.soundEnabled,
    );
    audioCursorRef.current = cursor;
    if (sound) audioRef.current?.play(sound);
  }, [raceGeneration, snapshot, screen, isLaunching, userSettings.soundEnabled]);

  // The controller is initialized/restored before launch is set. Wait for the mounted
  // workspace to reach a paint opportunity, including when prediction is disabled.
  useLayoutEffect(() => {
    if (screen !== 'pitwall' || launchGeneration === undefined) return;
    let committedFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      committedFrame = window.requestAnimationFrame(() => setPaintedGeneration(launchGeneration));
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(committedFrame);
    };
  }, [screen, launchGeneration]);

  useEffect(() => {
    if (launchGeneration !== undefined && !isLaunching && screen === 'pitwall') {
      workspaceRef.current?.focus({ preventScroll: true });
    }
  }, [launchGeneration, isLaunching, screen]);

  const bumpRaceGeneration = useCallback(() => {
    raceGenerationRef.current += 1;
    autoOpenedPitKeyRef.current = null;
    manualTriggeredPitKeyRef.current = null;
    manualCompletedPitKeysRef.current.clear();
    pitWasAutoOpenedRef.current = false;
    setActiveFuiLayer('none');
    setWaitingManualRelease(false);
    resetPrediction();
    resetRaceSave();
  }, [resetPrediction, resetRaceSave]);

  const loadScenarioForBriefing = useCallback(
    async (nextId: string) => {
      if (!SCENARIO_IDS.includes(nextId)) return;
      const reqId = ++loadRequestIdRef.current;
      setSelectedScenarioId(nextId);
      setLoadWarning(null);
      updateScenarioUrl(nextId);
      setLoadingScenarioId(nextId);
      setScreen('briefing');
      try {
        const nextBundle = await loadScenarioBundleById(nextId);
        if (reqId !== loadRequestIdRef.current) return;
        bumpRaceGeneration();
        const ctl = new GameController(nextBundle, 202604, difficultyRef.current);
        ctl.setAutoPauseOnCritical(userSettingsRef.current.autoPauseOnCritical);
        ctl.setSpeed(userSettingsRef.current.defaultSpeed);
        controllerRef.current = ctl;
        setActiveBundle(nextBundle);
        setSnapshot(ctl.getSnapshot());
        setSelectedDriverId(nextBundle.scenario.playerDriverIds[0]);
        setFocusedRivalId(null);
        setSelectedCompounds(defaultCompoundsForBundle(nextBundle));
        setLoadingScenarioId(null);
      } catch {
        if (reqId !== loadRequestIdRef.current) return;
        setLoadingScenarioId(null);
        setLoadWarning('赛事数据加载失败，请检查网络后重试。');
        updateScenarioUrl();
        setScreen('lobby');
      }
    },
    [bumpRaceGeneration],
  );

  // Direct URL entry (?scenario=...) loads only the requested scenario bundle on demand.
  useEffect(() => {
    if (initialSelection.initialScreen === 'briefing') {
      void loadScenarioForBriefing(initialSelection.id);
    }
  }, [initialSelection.initialScreen, initialSelection.id, loadScenarioForBriefing]);

  const beginRaceHandoff = (mode: RaceLaunchMode) => {
    setLaunch({ generation: raceGenerationRef.current, mode });
    setScreen('pitwall');
  };

  const handleUpdateUserSettings = (next: UserSettings) => {
    const saved = saveUserSettings(next, releaseConfig.enable20xSpeed);
    setUserSettings(saved);
    if (saved.soundEnabled !== userSettings.soundEnabled &&
        saved.defaultDifficulty === userSettings.defaultDifficulty &&
        saved.autoPauseOnCritical === userSettings.autoPauseOnCritical &&
        saved.defaultSpeed === userSettings.defaultSpeed) return;
    setDifficulty(saved.defaultDifficulty);
    if (controllerRef.current) {
      controllerRef.current.setAutoPauseOnCritical(saved.autoPauseOnCritical);
      controllerRef.current.setDifficulty(saved.defaultDifficulty);
      if (screen !== 'pitwall') {
        controllerRef.current.setSpeed(saved.defaultSpeed);
      }
      setSnapshot(controllerRef.current.getSnapshot());
    }
  };

  const handleOpenSettings = () => {
    setSettingsOpen(true);
  };

  const handleGoToLobby = () => {
    loadRequestIdRef.current += 1;
    setLoadingScenarioId(null);
    setLaunch(null);
    setPauseMenuOpen(false);
    setActiveFuiLayer('none');
    setWaitingManualRelease(false);
    setLoadWarning(null);
    updateScenarioUrl();
    setScreen('lobby');
  };

  const handleSelectScenario = (nextId: string) => {
    void loadScenarioForBriefing(nextId);
  };

  const handleStartRace = () => {
    if (!activeBundle || !controllerRef.current) return;
    bumpRaceGeneration();
    setPauseMenuOpen(false);
    const ctl = controllerRef.current;
    ctl.startNew(activeBundle, 202604, difficulty);
    ctl.setAutoPauseOnCritical(userSettings.autoPauseOnCritical);
    const next = ctl.setSpeed(userSettings.defaultSpeed);
    setSnapshot(next);
    setSelectedDriverId(activeBundle.scenario.playerDriverIds[0]);
    setFocusedRivalId(null);
    setSelectedCompounds(defaultCompoundsForBundle(activeBundle));
    beginRaceHandoff('start');
  };

  const handleResumeSave = async (slotEntry: SavedSlotEntry | null = savedSlotInfo) => {
    if (!slotEntry || !slotEntry.compatibility.compatible) return;
    const env = slotEntry.envelope;
    const reqId = ++loadRequestIdRef.current;
    setLoadWarning(null);
    let targetBundle: ScenarioBundle;
    try {
      if (activeBundle && activeBundle.scenario.id === env.summary.scenarioId) {
        targetBundle = activeBundle;
      } else {
        setLoadingScenarioId(env.summary.scenarioId);
        targetBundle = await loadScenarioBundleById(env.summary.scenarioId);
      }
    } catch {
      if (reqId !== loadRequestIdRef.current) return;
      setLoadingScenarioId(null);
      setLoadWarning('赛事数据加载失败，请检查网络后重试。');
      return;
    }
    if (reqId !== loadRequestIdRef.current) return;
    const verifiedCompat = checkSaveCompatibility(env.summary, targetBundle);
    if (!verifiedCompat.compatible) {
      setLoadingScenarioId(null);
      setLoadWarning('无法恢复此存档。你可以清除旧档并开始新比赛。');
      return;
    }
    const ctl = new GameController(targetBundle, env.summary.seed, env.summary.difficulty);
    const res = ctl.restoreFromSaveEnvelope(targetBundle, env);
    if (!res.ok) {
      setLoadingScenarioId(null);
      setLoadWarning('无法恢复此存档。你可以清除旧档并开始新比赛。');
      return;
    }
    bumpRaceGeneration();
    setLoadingScenarioId(null);
    setPauseMenuOpen(false);
    setActiveBundle(targetBundle);
    setSelectedScenarioId(targetBundle.scenario.id);
    setDifficulty(env.summary.difficulty);
    setLoadWarning(null);
    ctl.setAutoPauseOnCritical(userSettingsRef.current.autoPauseOnCritical);
    controllerRef.current = ctl;
    setSnapshot(ctl.getSnapshot());
    setSelectedDriverId(targetBundle.scenario.playerDriverIds[0]);
    setFocusedRivalId(null);
    setSelectedCompounds(
      Object.keys(env.selectedCompounds ?? {}).length > 0
        ? env.selectedCompounds
        : defaultCompoundsForBundle(targetBundle),
    );
    resetRaceSave(res.snapshot.observation.leaderLap, env.summary.savedAtIso);
    beginRaceHandoff('resume');
  };

  const handleRestartSameSeed = () => {
    if (!activeBundle || !controllerRef.current) return;
    bumpRaceGeneration();
    setPauseMenuOpen(false);
    const ctl = controllerRef.current;
    ctl.restartSameSeed();
    ctl.setAutoPauseOnCritical(userSettings.autoPauseOnCritical);
    setSnapshot(ctl.setSpeed(userSettings.defaultSpeed));
    setSelectedDriverId(activeBundle.scenario.playerDriverIds[0]);
    setFocusedRivalId(null);
    setSelectedCompounds(defaultCompoundsForBundle(activeBundle));
    beginRaceHandoff('restart');
  };

  const handleRestartNewSeed = () => {
    if (!activeBundle || !controllerRef.current || !snapshot) return;
    const newSeed = nextDeterministicSeed(snapshot.seed);
    bumpRaceGeneration();
    setPauseMenuOpen(false);
    const ctl = controllerRef.current;
    ctl.startNew(activeBundle, newSeed, difficulty);
    ctl.setAutoPauseOnCritical(userSettings.autoPauseOnCritical);
    setSnapshot(ctl.setSpeed(userSettings.defaultSpeed));
    setSelectedDriverId(activeBundle.scenario.playerDriverIds[0]);
    setFocusedRivalId(null);
    setSelectedCompounds(defaultCompoundsForBundle(activeBundle));
    beginRaceHandoff('restart');
  };

  const handleOpenSupport = () => {
    const controller = controllerRef.current;
    if (supportOpen) return;
    supportResumeController.current = null;
    if (screen === 'pitwall' && controller) {
      const current = controller.getSnapshot();
      if (current.observation.phase !== 'finished' && !current.paused) {
        supportResumeController.current = { controller, generation: raceGenerationRef.current };
        setSnapshot(controller.setPaused(true));
      }
    }
    setSupportOpen(true);
  };

  const handleCloseSupport = () => {
    const token = supportResumeController.current;
    supportResumeController.current = null;
    setSupportOpen(false);
    if (token && token.controller === controllerRef.current &&
        token.generation === raceGenerationRef.current && screen === 'pitwall' &&
        token.controller.getSnapshot().observation.phase !== 'finished') {
      setSnapshot(token.controller.setPaused(false));
    }
  };

  const handleOpenPauseMenu = () => {
    if (controllerRef.current) {
      setSnapshot(controllerRef.current.setPaused(true));
    }
    setPauseMenuOpen(true);
  };

  const handlePauseResumePlay = () => {
    setPauseMenuOpen(false);
    if (controllerRef.current && snapshot && snapshot.observation.phase !== 'finished') {
      setSnapshot(controllerRef.current.setPaused(false));
    }
  };

  const handleManualSave = async (exit: boolean) => {
    if (savingBusy) return;
    setSavingBusy(true);
    try {
      if (await persistCurrentSave(true) && exit) handleGoToLobby();
    } finally {
      setSavingBusy(false);
    }
  };

  const handleAbandonRace = async () => {
    if (savingBusy || !activeBundle || !snapshot) return;
    setSavingBusy(true);
    const abandonedId = activeBundle.scenario.id;
    const abandonedSeed = snapshot.seed;
    try {
      await clearSave({ scenarioId: abandonedId, seed: abandonedSeed });
      bumpRaceGeneration();
      const freshCtl = new GameController(activeBundle, 202604, difficulty);
      freshCtl.setAutoPauseOnCritical(userSettings.autoPauseOnCritical);
      freshCtl.setSpeed(userSettings.defaultSpeed);
      controllerRef.current = freshCtl;
      setSnapshot(freshCtl.getSnapshot());
      handleGoToLobby();
    } finally {
      setSavingBusy(false);
    }
  };

  const handleBackToBriefing = () => {
    setLaunch(null);
    setPauseMenuOpen(false);
    if (controllerRef.current && snapshot) {
      controllerRef.current.setPaused(true);
      if (snapshot.observation.phase !== 'finished' && snapshot.observation.revision > 0) {
        void persistCurrentSave(false);
      }
    }
    updateScenarioUrl(activeBundle?.scenario.id ?? selectedScenarioId);
    setScreen('briefing');
  };

  const handleTogglePause = () => {
    setSnapshot(controllerRef.current!.togglePause());
  };

  const handleSetSpeed = (speed: PlaybackSpeed) => {
    const effectiveSpeed: PlaybackSpeed =
      !releaseConfig.enable20xSpeed && speed === 20 ? 10 : speed;
    setSnapshot(controllerRef.current!.setSpeed(effectiveSpeed));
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

  const handleSetErsMode = (driverId: string, ersMode: ErsMode) => {
    setSnapshot(controllerRef.current!.setErsMode(driverId, ersMode));
  };

  const handleSetFuelMode = (driverId: string, fuelMode: FuelMode) => {
    setSnapshot(controllerRef.current!.setFuelMode(driverId, fuelMode));
  };

  const handleSetTeamOrder = (driverId: string, teamOrder: TeamOrderMode) => {
    setSnapshot(controllerRef.current!.setTeamOrder(driverId, teamOrder));
  };

  const handleToggleAutoPause = () => {
    if (!controllerRef.current || !snapshot) return;
    setSnapshot(
      controllerRef.current.setAutoPauseOnCritical(!snapshot.autoPauseOnCritical),
    );
  };

  const handleToggleDifficulty = () => {
    if (!controllerRef.current || !snapshot) return;
    const nextDiff: GameDifficulty = snapshot.difficulty === 'casual' ? 'pro' : 'casual';
    setDifficulty(nextDiff);
    setSnapshot(controllerRef.current.setDifficulty(nextDiff));
  };

  const closeFuiLayer = useCallback(() => {
    pitWasAutoOpenedRef.current = false;
    setActiveFuiLayer('none');
    if (waitingManualReleaseRef.current) {
      setWaitingManualRelease(false);
      if (controllerRef.current) {
        const cur = controllerRef.current.getSnapshot();
        if (cur.observation.phase !== 'finished') {
          setSnapshot(controllerRef.current.setPaused(false));
        }
      }
    }
  }, []);

  // Memoize rival analysis & 5 strategy analysis calls above all early returns
  const isPitwallActive =
    screen === 'pitwall' &&
    Boolean(activeBundle) &&
    Boolean(snapshot) &&
    snapshot?.observation.phase !== 'finished' &&
    Boolean(controllerRef.current);
  const snapshotObs = snapshot?.observation ?? null;

  const rivalAnalysis = useMemo(
    () =>
      screen === 'pitwall' && activeBundle && snapshot
        ? computeRivalStrategyAnalysis(
            snapshot.observation,
            activeBundle.circuit,
            activeBundle.season,
            selectedDriverId,
            focusedRivalId,
          )
        : null,
    [screen, activeBundle, snapshot, selectedDriverId, focusedRivalId],
  );

  const crossover = useMemo(
    () =>
      isPitwallActive && snapshotObs && controllerRef.current
        ? controllerRef.current.getTyreCrossover(snapshotObs)
        : null,
    [isPitwallActive, snapshotObs],
  );
  const tyreAnalysisA = useMemo(
    () =>
      isPitwallActive && snapshotObs && controllerRef.current && carAId
        ? controllerRef.current.getTyreStrategyAnalysis(snapshotObs, carAId, compA)
        : null,
    [isPitwallActive, snapshotObs, carAId, compA],
  );
  const tyreAnalysisB = useMemo(
    () =>
      isPitwallActive && snapshotObs && controllerRef.current && carBId
        ? controllerRef.current.getTyreStrategyAnalysis(snapshotObs, carBId, compB)
        : null,
    [isPitwallActive, snapshotObs, carBId, compB],
  );
  const multiStopPlanA = useMemo(
    () =>
      isPitwallActive && snapshotObs && controllerRef.current && carAId
        ? controllerRef.current.getMultiStopPlans(snapshotObs, carAId)
        : null,
    [isPitwallActive, snapshotObs, carAId],
  );
  const multiStopPlanB = useMemo(
    () =>
      isPitwallActive && snapshotObs && controllerRef.current && carBId
        ? controllerRef.current.getMultiStopPlans(snapshotObs, carBId)
        : null,
    [isPitwallActive, snapshotObs, carBId],
  );

  const savedSlotsDisplay = useMemo(
    () =>
      savedSlotEntries.map((entry) => ({
        summary: entry.envelope.summary,
        compatibility: entry.compatibility,
      })),
    [savedSlotEntries],
  );
  const savedSlotDisplay = savedSlotsDisplay[0] ?? null;
  const savedSlotsByScenarioDisplay = useMemo(() => {
    const out: Record<string, { summary: SavedSlotEntry['envelope']['summary']; compatibility: SavedSlotEntry['compatibility'] }> = {};
    for (const [id, entry] of Object.entries(savedSlotByScenarioId)) {
      out[id] = {
        summary: entry.envelope.summary,
        compatibility: entry.compatibility,
      };
    }
    return out;
  }, [savedSlotByScenarioId]);
  const activeScenarioSaveEntry = savedSlotByScenarioId[selectedScenarioId] ?? null;
  const activeScenarioSaveDisplay = savedSlotsByScenarioDisplay[selectedScenarioId] ?? null;
  const activeScenarioBestRecord = useMemo(
    () =>
      activeBundle
        ? getBestRecordForScenario(bestRecords, activeBundle.scenario.id, activeBundle.scenario.version)
        : null,
    [bestRecords, activeBundle],
  );

  const settingsModalEl = (
    <SettingsModal
      open={settingsOpen}
      settings={userSettings}
      releaseConfig={releaseConfig}
      savedSlots={savedSlotsDisplay}
      onUpdateSettings={handleUpdateUserSettings}
      onDeleteSave={() => {
        void clearSave();
      }}
      onClose={() => setSettingsOpen(false)}
    />
  );

  const supportDialogEl = <SupportDialog open={supportOpen} onDismiss={handleCloseSupport} />;

  const loadingScenarioEntry = loadingScenarioId
    ? scenarios.find((item) => item.id === loadingScenarioId) ?? null
    : null;
  const loadingScreenEl = (
    <>
      <main className="race-entry race-briefing" data-testid="scenario-loading-screen">
        <div className="race-entry-wrap">
          <RaceEntryHeader
            onBack={handleGoToLobby}
            onOpenSettings={handleOpenSettings}
            extraAction={<SupportTrigger onOpen={handleOpenSupport} />}
          />
          <section className="race-loading-card" aria-busy="true">
            <span className="race-entry-label">按需加载赛事数据包</span>
            <h1>{loadingScenarioEntry ? loadingScenarioEntry.circuitName : '正在载入赛道'}</h1>
            <p>正在获取赛程、轮胎与遥测基线，马上进入策略简报…</p>
          </section>
        </div>
      </main>
      {settingsModalEl}
      {supportDialogEl}
    </>
  );

  if (screen === 'lobby') {
    return (
      <>
        <RaceLobby
          scenarios={scenarios}
          savedSlot={savedSlotDisplay}
          savedSlotsByScenario={savedSlotsByScenarioDisplay}
          bestRecords={bestRecords}
          loadWarning={loadWarning}
          onContinueGame={() => {
            void handleResumeSave(savedSlotInfo);
          }}
          onDeleteSave={() => {
            if (savedSlotInfo) {
              void clearSave({ slotId: savedSlotInfo.envelope.summary.slotId });
            }
          }}
          onOpenSettings={handleOpenSettings}
          onOpenSupport={handleOpenSupport}
          onSelectScenario={handleSelectScenario}
        />
        {settingsModalEl}
        {supportDialogEl}
      </>
    );
  }

  if (screen === 'briefing') {
    if (!activeBundle || activeBundle.scenario.id !== selectedScenarioId || loadingScenarioId) {
      return loadingScreenEl;
    }
    return (
      <>
        <BriefingScreen
          loadWarning={loadWarning}
          bundle={activeBundle}
          difficulty={difficulty}
          savedSlot={activeScenarioSaveDisplay}
          bestRecord={activeScenarioBestRecord}
          onSelectDifficulty={setDifficulty}
          onStartRace={handleStartRace}
          onBackToLobby={handleGoToLobby}
          onOpenSettings={handleOpenSettings}
          onOpenSupport={handleOpenSupport}
          onResumeSave={() => {
            void handleResumeSave(activeScenarioSaveEntry);
          }}
          onDeleteSave={() => {
            if (activeScenarioSaveEntry) {
              void clearSave({ slotId: activeScenarioSaveEntry.envelope.summary.slotId });
            }
          }}
        />
        {settingsModalEl}
        {supportDialogEl}
      </>
    );
  }

  if (!activeBundle || !snapshot || !controllerRef.current) {
    return loadingScreenEl;
  }

  const bundle = activeBundle;

  if (snapshot.observation.phase === 'finished') {
    return (
      <>
        <SettlementScreen
          observation={snapshot.observation}
          seed={snapshot.seed}
          difficulty={snapshot.difficulty}
          enableShareCard={releaseConfig.enableShareCard}
          isNewBest={newBestGeneration === raceGeneration}
          onRestartSameSeed={handleRestartSameSeed}
          onRestartNewSeed={handleRestartNewSeed}
          onBackToBriefing={handleBackToBriefing}
          onSelectOtherScenario={handleGoToLobby}
          onBackToHome={handleGoToLobby}
          onOpenSupport={handleOpenSupport}
        />
        {settingsModalEl}
        {supportDialogEl}
      </>
    );
  }

  const resolvedCrossover = crossover ?? controllerRef.current!.getTyreCrossover(snapshot.observation);
  const resolvedTyreAnalysisA =
    tyreAnalysisA ??
    controllerRef.current!.getTyreStrategyAnalysis(snapshot.observation, carAId, compA);
  const resolvedTyreAnalysisB =
    tyreAnalysisB ??
    controllerRef.current!.getTyreStrategyAnalysis(snapshot.observation, carBId, compB);
  const tyreAnalysis =
    selectedDriverId === carBId ? resolvedTyreAnalysisB : resolvedTyreAnalysisA;
  const resolvedMultiStopPlanA =
    multiStopPlanA ?? controllerRef.current!.getMultiStopPlans(snapshot.observation, carAId);
  const resolvedMultiStopPlanB =
    multiStopPlanB ?? controllerRef.current!.getMultiStopPlans(snapshot.observation, carBId);
  const activePlayerPitCar = selectActivePlayerPitCar(
    snapshot.observation.cars,
    bundle.scenario.playerDriverIds,
    manualCompletedPitKeysRef.current,
  );

  return (
    <>
      <div
        className="pitwall-shell"
        ref={workspaceRef}
        tabIndex={-1}
        inert={isLaunching}
        aria-busy={isLaunching}
        data-launch-mode={launch?.mode}
        data-launch-worker={workerStatus}
        data-launch-frame={workspacePainted ? 'committed' : 'pending'}
      >
        <TopControlBar
          observation={snapshot.observation}
          paused={snapshot.paused}
          speed={snapshot.speed}
          difficulty={snapshot.difficulty}
          autoPauseOnCritical={snapshot.autoPauseOnCritical}
          enable20xSpeed={releaseConfig.enable20xSpeed}
          menuButtonRef={menuButtonRef}
          savedAt={lastSavedAt}
          onTogglePause={handleTogglePause}
          onSetSpeed={handleSetSpeed}
          onToggleAutoPause={handleToggleAutoPause}
          onToggleDifficulty={handleToggleDifficulty}
          onOpenMenu={handleOpenPauseMenu}
          onOpenSupport={handleOpenSupport}
        />

        <nav className="mobile-tab-bar" aria-label="手机端视图切换">
          <button
            type="button"
            className={`mobile-tab-btn ${mobileTab === 'map' ? 'active' : ''}`}
            data-testid="mobile-tab-map"
            onClick={() => setMobileTab('map')}
          >
            地图
          </button>
          <button
            type="button"
            className={`mobile-tab-btn ${mobileTab === 'timing' ? 'active' : ''}`}
            data-testid="mobile-tab-timing"
            onClick={() => setMobileTab('timing')}
          >
            <span className="timing-tab-label">计时</span><span className="rival-tab-label">对手</span>
          </button>
          <button
            type="button"
            className={`mobile-tab-btn ${mobileTab === 'strategy' ? 'active' : ''}`}
            data-testid="mobile-tab-strategy"
            onClick={() => setMobileTab('strategy')}
          >
            策略
          </button>
          <button
            type="button"
            className={`mobile-tab-btn ${mobileTab === 'intel' ? 'active' : ''}`}
            data-testid="mobile-tab-intel"
            onClick={() => setMobileTab('intel')}
          >
            电台
          </button>
        </nav>

        <main className="pitwall-workspace">
          <div
            className={`workspace-col col-timing ${mobileTab === 'timing' ? 'mobile-visible' : ''}`}
          >
            <TimingTower
              cars={snapshot.observation.cars}
              selectedDriverId={selectedDriverId}
              focusedRivalId={rivalAnalysis?.rivalDriverId ?? focusedRivalId}
              playerDriverIds={bundle.scenario.playerDriverIds}
              onSelectDriver={setSelectedDriverId}
              onSelectRival={(driverId) => setFocusedRivalId(driverId)}
            />
            <RivalAnalysisPanel
              analysis={rivalAnalysis}
              cars={snapshot.observation.cars}
              playerDriverIds={bundle.scenario.playerDriverIds}
              referencePlayerId={selectedDriverId}
              focusedRivalId={focusedRivalId}
              onSelectReferencePlayer={setSelectedDriverId}
              onSelectRival={(driverId) => setFocusedRivalId(driverId)}
            />
          </div>

          <div className={`workspace-col col-map ${mobileTab === 'map' || mobileTab === 'intel' ? 'mobile-visible' : ''}`}>
            <div className={`map-slot ${mobileTab === 'map' ? 'mobile-slot-active' : 'mobile-slot-hidden'}`}>
              <TrackMap
                observation={snapshot.observation}
                prevObservation={snapshot.prevObservation}
                lastTickWallMs={snapshot.lastTickWallMs}
                tickIntervalMs={snapshot.tickIntervalMs}
                paused={snapshot.paused}
                selectedDriverId={selectedDriverId}
                activeFuiLayer={activeFuiLayer}
                onOpenEngineering={() => {
                  pitWasAutoOpenedRef.current = false;
                  setActiveFuiLayer((cur) => (cur === 'engineering' ? 'none' : 'engineering'));
                }}
                onOpenWeatherRadar={() => {
                  pitWasAutoOpenedRef.current = false;
                  setActiveFuiLayer((cur) => (cur === 'radar' ? 'none' : 'radar'));
                }}
                onOpenPitMonitor={() => {
                  pitWasAutoOpenedRef.current = false;
                  setPitFloatingMode(false);
                  setActiveFuiLayer((cur) => (cur === 'pitstop' ? 'none' : 'pitstop'));
                }}
              />
            </div>
            <div className={`radio-slot ${mobileTab === 'intel' ? 'mobile-slot-active' : 'mobile-slot-hidden'}`}>
              <RadioPanel
                observation={snapshot.observation}
                curatedRadio={snapshot.curatedRadio}
              />
            </div>
          </div>

          <div
            className={`workspace-col col-strategy ${mobileTab === 'strategy' ? 'mobile-visible' : ''}`}
          >
            <StrategySuite
              observation={snapshot.observation}
              difficulty={snapshot.difficulty}
              selectedDriverId={selectedDriverId}
              selectedCompounds={selectedCompounds}
              dualPrediction={predictionView.prediction}
              predictionUpdating={predictionView.updating}
              predictionLabel={predictionView.label}
              crossover={resolvedCrossover}
              tyreAnalysis={tyreAnalysis}
              tyreAnalyses={{
                [carAId]: resolvedTyreAnalysisA,
                [carBId]: resolvedTyreAnalysisB,
              }}
              multiStopPlans={{
                [carAId]: resolvedMultiStopPlanA,
                [carBId]: resolvedMultiStopPlanB,
              }}
              raceGeneration={raceGeneration}
              onSelectDriver={setSelectedDriverId}
              onSelectCompound={handleSelectCompound}
            />
          </div>
        </main>

        <DualCarCommands
          observation={snapshot.observation}
          playerDriverIds={bundle.scenario.playerDriverIds}
          selectedDriverId={selectedDriverId}
          selectedCompounds={selectedCompounds}
          lastActionByDriver={snapshot.lastActionByDriver}
          onSelectDriver={setSelectedDriverId}
          onSelectCompound={handleSelectCompound}
          onBox={handleBox}
          onCancelPit={handleCancelPit}
          onSetPace={handleSetPace}
          onSetErsMode={handleSetErsMode}
          onSetFuelMode={handleSetFuelMode}
          onSetTeamOrder={handleSetTeamOrder}
        />

        <PauseMenuModal
          open={pauseMenuOpen && !settingsOpen}
          observation={snapshot.observation}
          playerDriverIds={bundle.scenario.playerDriverIds}
          seed={snapshot.seed}
          difficulty={snapshot.difficulty}
          enableSaveLoad={releaseConfig.enableSaveLoad}
          savingBusy={savingBusy}
          saveFeedback={saveFeedback}
          onResumePlay={handlePauseResumePlay}
          onCloseKeepPaused={() => setPauseMenuOpen(false)}
          onRestartSameSeed={handleRestartSameSeed}
          onRestartNewSeed={handleRestartNewSeed}
          onSave={() => void handleManualSave(false)}
          onSaveAndExit={() => void handleManualSave(true)}
          onAbandon={() => {
            void handleAbandonRace();
          }}
          onOpenSettings={handleOpenSettings}
        />
        {settingsModalEl}
      </div>
      {activeFuiLayer !== 'none' && (
        <FuiOverlayErrorBoundary
          layerKey={`${activeFuiLayer}:${fuiRetryKey}`}
          onRetry={() => setFuiRetryKey((k) => k + 1)}
          onReload={() => {
            void persistCurrentSave(true).finally(() => {
              window.location.reload();
            });
          }}
          onClose={closeFuiLayer}
        >
          <Suspense
            fallback={<FuiLayerLoadingFallback layer={activeFuiLayer} onClose={closeFuiLayer} />}
          >
            {activeFuiLayer === 'engineering' && (
              <CarEngineeringModal
                open
                observation={snapshot.observation}
                prevObservation={snapshot.prevObservation}
                lastTickWallMs={snapshot.lastTickWallMs}
                tickIntervalMs={snapshot.tickIntervalMs}
                paused={snapshot.paused}
                playerDriverIds={bundle.scenario.playerDriverIds}
                selectedDriverId={selectedDriverId}
                onSelectDriver={setSelectedDriverId}
                onClose={closeFuiLayer}
              />
            )}
            {activeFuiLayer === 'radar' && (
              <WeatherRadarModal
                open
                observation={snapshot.observation}
                onClose={closeFuiLayer}
              />
            )}
            {activeFuiLayer === 'pitstop' && (
              <PitStopOverlayModal
                open
                floating={pitFloatingMode && !waitingManualRelease}
                observation={snapshot.observation}
                playerDriverIds={bundle.scenario.playerDriverIds}
                selectedDriverId={selectedDriverId}
                preferredPitDriverId={activePlayerPitCar?.driverId ?? null}
                selectedCompounds={selectedCompounds}
                autoPopupEnabled={pitAutoPopup}
                manualPitMode={manualPitMode}
                waitingManualRelease={waitingManualRelease}
                soundEnabled={userSettings.soundEnabled}
                onToggleAutoPopup={() => setPitAutoPopup((v) => !v)}
                onToggleManualPitMode={() => {
                  const next = !manualPitMode;
                  setManualPitMode(next);
                  if (!next && waitingManualRelease) {
                    setWaitingManualRelease(false);
                    if (
                      controllerRef.current &&
                      snapshot.paused &&
                      snapshot.observation.phase !== 'finished'
                    ) {
                      setSnapshot(controllerRef.current.setPaused(false));
                    }
                  }
                }}
                onManualRelease={(pitResult) => {
                  manualCompletedPitKeysRef.current.add(
                    `${pitResult.driverId}:${pitResult.pitStops}`,
                  );
                  setWaitingManualRelease(false);
                  const ctl = controllerRef.current;
                  if (!ctl) return;
                  const nextSnap = ctl.completeManualPit(pitResult.driverId, {
                    serviceMs: pitResult.serviceMs,
                    unsafeRelease: pitResult.unsafeRelease,
                  });
                  if (nextSnap.paused && nextSnap.observation.phase !== 'finished') {
                    setSnapshot(ctl.setPaused(false));
                  } else {
                    setSnapshot(nextSnap);
                  }
                }}
                onClose={closeFuiLayer}
              />
            )}
          </Suspense>
        </FuiOverlayErrorBoundary>
      )}
      {supportDialogEl}
      {launch && (
        <RaceLaunchOverlay
          key={launch.generation}
          active={isLaunching}
          mode={launch.mode}
          title={snapshot.observation.scenarioTitle}
          lap={snapshot.observation.leaderLap}
          totalLaps={snapshot.observation.scheduledLaps}
          workerStatus={workerStatus}
          workspacePainted={workspacePainted}
        />
      )}
    </>
  );
}
