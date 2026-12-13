import type {
  GameDifficulty,
  PaceMode,
  PitRejoinPrediction,
  TyreCompound,
} from '@pitwall/contracts';
import { getScenarioBundleById, listScenarios, SCENARIO_IDS } from '@pitwall/scenarios';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PredictionWorkerResponse } from './app/predictionWorker.js';
import {
  GameController,
  type GameControllerSnapshot,
  getTickSchedule,
  type PlaybackSpeed,
} from './app/gameController.js';
import { BriefingScreen } from './components/BriefingScreen.js';
import { DualCarCommands } from './components/DualCarCommands.js';
import { SettlementScreen } from './components/SettlementScreen.js';
import { StrategySuite } from './components/StrategySuite.js';
import { TimingTower } from './components/TimingTower.js';
import { TopControlBar } from './components/TopControlBar.js';
import { TrackMap } from './components/TrackMap.js';

type ScreenMode = 'briefing' | 'pitwall';
type MobileTab = 'map' | 'timing' | 'strategy' | 'intel';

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

function defaultCompoundsForBundle(bundle: ReturnType<typeof getScenarioBundleById>): Record<string, TyreCompound> {
  const defaultComp: TyreCompound = bundle.ruleset.mandatoryDryCompounds >= 2 ? 'M' : 'I';
  return {
    [bundle.scenario.playerDriverIds[0]]: defaultComp,
    [bundle.scenario.playerDriverIds[1]]: defaultComp,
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
  const [selectedCompounds, setSelectedCompounds] = useState<Record<string, TyreCompound>>(() =>
    defaultCompoundsForBundle(bundle),
  );
  const [mobileTab, setMobileTab] = useState<MobileTab>('map');
  const [pitPredictionState, setPitPredictionState] = useState<PitRejoinPrediction | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const jobIdRef = useRef(0);
  const lastAppliedJobRef = useRef(0);
  const lastReqKeyRef = useRef('');
  const latestSelectionRef = useRef<{ driverId: string; compound: TyreCompound }>({
    driverId: bundle.scenario.playerDriverIds[0],
    compound: bundle.ruleset.mandatoryDryCompounds >= 2 ? 'M' : 'I',
  });

  const activeCompound: TyreCompound =
    selectedCompounds[selectedDriverId] ??
    (bundle.ruleset.mandatoryDryCompounds >= 2 ? 'M' : 'I');
  latestSelectionRef.current = { driverId: selectedDriverId, compound: activeCompound };

  const bundleMeta = useMemo(
    () => ({
      circuit: bundle.circuit,
      season: bundle.season,
      drivers: bundle.drivers,
      ruleset: bundle.ruleset,
    }),
    [bundle],
  );

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    const worker = new Worker(new URL('./app/predictionWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<PredictionWorkerResponse>) => {
      const { jobId, prediction } = event.data;
      if (jobId < lastAppliedJobRef.current) return;
      const curSel = latestSelectionRef.current;
      if (prediction.driverId !== curSel.driverId || prediction.targetCompound !== curSel.compound) {
        return;
      }
      lastAppliedJobRef.current = jobId;
      setPitPredictionState(prediction);
    };
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (screen !== 'pitwall' || snapshot.observation.phase === 'finished') return;
    if (typeof window !== 'undefined' && window.innerWidth <= 900 && mobileTab !== 'strategy') {
      return;
    }
    const obs = snapshot.observation;
    const bucket = Math.floor(obs.revision / 8);
    const cmdId = obs.playerCommands[0]?.commandId ?? '';
    const reqKey = `${bundle.scenario.id}:${snapshot.seed}:${bucket}:${selectedDriverId}:${activeCompound}:${cmdId}`;
    if (lastReqKeyRef.current === reqKey) return;
    lastReqKeyRef.current = reqKey;

    jobIdRef.current += 1;
    const currentJobId = jobIdRef.current;

    if (workerRef.current) {
      workerRef.current.postMessage({
        jobId: currentJobId,
        observation: obs,
        meta: bundleMeta,
        request: {
          driverId: selectedDriverId,
          targetCompound: activeCompound,
          includeTeammatePending: true,
        },
      });
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || !controllerRef.current) return;
      const pred = controllerRef.current.getPitPrediction(obs, selectedDriverId, activeCompound);
      if (!cancelled) {
        setPitPredictionState(pred);
      }
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    screen,
    mobileTab,
    bundle.scenario.id,
    bundleMeta,
    snapshot.seed,
    snapshot.observation.revision,
    snapshot.observation.phase,
    selectedDriverId,
    activeCompound,
  ]);

  useEffect(() => {
    if (screen !== 'pitwall') return;
    if (snapshot.paused || snapshot.observation.phase === 'finished') return;

    const schedule = getTickSchedule(snapshot.speed);
    const timer = window.setInterval(() => {
      if (controllerRef.current) {
        setSnapshot(controllerRef.current.tick(schedule.stepsPerTick));
      }
    }, schedule.wallIntervalMs);

    return () => window.clearInterval(timer);
  }, [screen, snapshot.paused, snapshot.speed, snapshot.observation.phase]);

  const handleSelectScenario = (nextId: string) => {
    if (!SCENARIO_IDS.includes(nextId)) return;
    const nextBundle = getScenarioBundleById(nextId);
    setSelectedScenarioId(nextId);
    setLoadWarning(null);
    lastReqKeyRef.current = '';
    setPitPredictionState(null);
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('scenario', nextId);
    window.history.replaceState({}, '', nextUrl);
    controllerRef.current = new GameController(nextBundle, 202604, difficulty);
    setSnapshot(controllerRef.current.getSnapshot());
    setSelectedDriverId(nextBundle.scenario.playerDriverIds[0]);
    setSelectedCompounds(defaultCompoundsForBundle(nextBundle));
  };

  const handleStartRace = () => {
    const next = controllerRef.current!.startNew(bundle, 202604, difficulty);
    lastReqKeyRef.current = '';
    setPitPredictionState(null);
    setSnapshot(next);
    setSelectedDriverId(bundle.scenario.playerDriverIds[0]);
    setSelectedCompounds(defaultCompoundsForBundle(bundle));
    setScreen('pitwall');
  };

  const handleRestartSameSeed = () => {
    lastReqKeyRef.current = '';
    setPitPredictionState(null);
    setSnapshot(controllerRef.current!.restartSameSeed());
    setSelectedDriverId(bundle.scenario.playerDriverIds[0]);
    setSelectedCompounds(defaultCompoundsForBundle(bundle));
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

  const fallbackCar =
    snapshot.observation.cars.find((c) => c.driverId === selectedDriverId) ??
    snapshot.observation.cars[0];
  const fallbackLossMs =
    bundle.circuit.pitLane.baseTransitMs + bundle.circuit.pitLane.baseServiceMs - 8000;
  const pitPrediction: PitRejoinPrediction =
    pitPredictionState &&
    pitPredictionState.driverId === selectedDriverId &&
    pitPredictionState.targetCompound === activeCompound
      ? pitPredictionState
      : {
          driverId: selectedDriverId,
          targetCompound: activeCompound,
          provenance: 'simulated',
          valid: true,
          estimatedPitLossMs: fallbackLossMs,
          pitLossRangeMs: [Math.max(0, fallbackLossMs - 700), fallbackLossMs + 1800],
          estimatedRejoinPosition: fallbackCar?.position ?? 1,
          rejoinPositionRange: [fallbackCar?.position ?? 1, fallbackCar?.position ?? 1],
          rejoinTrafficStatus: 'clean_air',
          nearbyAheadDriverCode: null,
          nearbyBehindDriverCode: null,
          gapAheadMs: null,
          gapBehindMs: null,
          doubleStackWarning: false,
          expectedQueueWaitMs: 0,
          outLapPaceDeltaMs: 0,
          projectedLapPaceDeltaMs: 0,
          pitWindowComparison: [
            { pitInLaps: 0, label: '本圈停', valid: false, rejoinPosition: null, netGainVsStayOutMs: null, horizonLaps: 0, isRecommended: false },
            { pitInLaps: 1, label: '+1圈停', valid: false, rejoinPosition: null, netGainVsStayOutMs: null, horizonLaps: 0, isRecommended: false },
            { pitInLaps: 2, label: '+2圈停', valid: false, rejoinPosition: null, netGainVsStayOutMs: null, horizonLaps: 0, isRecommended: false },
          ],
          note: '正在后台分支推演最新出站窗口...',
        };
  const crossover = controllerRef.current!.getTyreCrossover(snapshot.observation);
  const tyreAnalysis = controllerRef.current!.getTyreStrategyAnalysis(
    snapshot.observation,
    selectedDriverId,
    activeCompound,
  );

  return (
    <div className="pitwall-shell">
      <TopControlBar
        observation={snapshot.observation}
        playerDriverIds={bundle.scenario.playerDriverIds}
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
          地图
        </button>
        <button
          type="button"
          className={`mobile-tab-btn ${mobileTab === 'timing' ? 'active' : ''}`}
          data-testid="mobile-tab-timing"
          onClick={() => setMobileTab('timing')}
        >
          计时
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
        <div className={`workspace-col col-timing ${mobileTab === 'timing' ? 'mobile-visible' : ''}`}>
          <TimingTower
            cars={snapshot.observation.cars}
            selectedDriverId={selectedDriverId}
            playerDriverIds={bundle.scenario.playerDriverIds}
            onSelectDriver={setSelectedDriverId}
          />
        </div>

        <div className={`workspace-col col-map ${mobileTab === 'map' ? 'mobile-visible' : ''}`}>
          <TrackMap
            observation={snapshot.observation}
            prevObservation={snapshot.prevObservation}
            lastTickWallMs={snapshot.lastTickWallMs}
            tickIntervalMs={snapshot.tickIntervalMs}
            paused={snapshot.paused}
            selectedDriverId={selectedDriverId}
          />
        </div>

        <div
          className={`workspace-col col-intel ${
            mobileTab === 'strategy' || mobileTab === 'intel' ? 'mobile-visible' : ''
          } ${mobileTab === 'strategy' ? 'mobile-only-strategy' : ''} ${
            mobileTab === 'intel' ? 'mobile-only-radio' : ''
          }`}
        >
          <StrategySuite
            observation={snapshot.observation}
            difficulty={snapshot.difficulty}
            selectedDriverId={selectedDriverId}
            selectedCompound={activeCompound}
            pitPrediction={pitPrediction}
            crossover={crossover}
            tyreAnalysis={tyreAnalysis}
            curatedRadio={snapshot.curatedRadio}
            internalEventCount={snapshot.internalEventCount}
            mode="full"
          />
        </div>
      </main>

      <DualCarCommands
        observation={snapshot.observation}
        playerDriverIds={bundle.scenario.playerDriverIds}
        selectedDriverId={selectedDriverId}
        selectedCompounds={selectedCompounds}
        lastActionNotice={snapshot.lastActionNotice}
        onSelectDriver={setSelectedDriverId}
        onSelectCompound={(driverId, comp) =>
          setSelectedCompounds((prev) => ({ ...prev, [driverId]: comp }))
        }
        onBox={handleBox}
        onCancelPit={handleCancelPit}
        onSetPace={handleSetPace}
      />
    </div>
  );
}
