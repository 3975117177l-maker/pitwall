import type {
  DualCarStrategyPrediction,
  ErsMode,
  FuelMode,
  GameDifficulty,
  PaceMode,
  TeamOrderMode,
  TyreCompound,
} from '@pitwall/contracts';
import { getScenarioBundleById, listScenarios, SCENARIO_IDS } from '@pitwall/scenarios';
import { computeRivalStrategyAnalysis } from '@pitwall/strategy-analysis';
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
import { RadioPanel } from './components/RadioPanel.js';
import { RivalAnalysisPanel } from './components/RivalAnalysisPanel.js';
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

function pickDefaultCompoundForCar(
  bundle: ReturnType<typeof getScenarioBundleById>,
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

function defaultCompoundsForBundle(bundle: ReturnType<typeof getScenarioBundleById>): Record<string, TyreCompound> {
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
  const [focusedRivalId, setFocusedRivalId] = useState<string | null>(null);
  const [selectedCompounds, setSelectedCompounds] = useState<Record<string, TyreCompound>>(() =>
    defaultCompoundsForBundle(bundle),
  );
  const [mobileTab, setMobileTab] = useState<MobileTab>('map');
  const [dualPredictionState, setDualPredictionState] = useState<DualCarStrategyPrediction | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const jobIdRef = useRef(0);
  const lastAppliedJobRef = useRef(0);
  const lastReqKeyRef = useRef('');
  const latestSelectionRef = useRef<{
    scenarioId: string;
    seed: number;
    carAId: string;
    compA: TyreCompound;
    carBId: string;
    compB: TyreCompound;
  }>({
    scenarioId: bundle.scenario.id,
    seed: snapshot.seed,
    carAId: bundle.scenario.playerDriverIds[0],
    compA: bundle.ruleset.mandatoryDryCompounds >= 2 ? 'M' : 'I',
    carBId: bundle.scenario.playerDriverIds[1],
    compB: bundle.ruleset.mandatoryDryCompounds >= 2 ? 'M' : 'I',
  });

  const carAId = bundle.scenario.playerDriverIds[0];
  const carBId = bundle.scenario.playerDriverIds[1];
  const defaultFallbackComp: TyreCompound = bundle.ruleset.mandatoryDryCompounds >= 2 ? 'M' : 'I';
  const compA: TyreCompound = selectedCompounds[carAId] ?? defaultFallbackComp;
  const compB: TyreCompound = selectedCompounds[carBId] ?? defaultFallbackComp;
  const activeCompound: TyreCompound = selectedCompounds[selectedDriverId] ?? defaultFallbackComp;
  latestSelectionRef.current = {
    scenarioId: bundle.scenario.id,
    seed: snapshot.seed,
    carAId,
    compA,
    carBId,
    compB,
  };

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
      if (
        prediction.scenarioId !== curSel.scenarioId ||
        prediction.seed !== curSel.seed ||
        prediction.carA.driverId !== curSel.carAId ||
        prediction.carA.targetCompound !== curSel.compA ||
        prediction.carB.driverId !== curSel.carBId ||
        prediction.carB.targetCompound !== curSel.compB
      ) {
        return;
      }
      lastAppliedJobRef.current = jobId;
      setDualPredictionState(prediction);
    };
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (screen !== 'pitwall' || snapshot.observation.phase === 'finished') return;
    if (typeof window !== 'undefined' && window.innerWidth <= 768 && mobileTab !== 'strategy') {
      return;
    }
    const obs = snapshot.observation;
    const bucket = Math.floor(obs.revision / 10);
    const cmdSig = obs.playerCommands
      .slice(0, 4)
      .map((c) => `${c.commandId}:${c.status}`)
      .join('|');
    const reqKey = `${bundle.scenario.id}:${snapshot.seed}:${bucket}:${carAId}:${compA}:${carBId}:${compB}:${cmdSig}:${obs.phase}`;
    if (lastReqKeyRef.current === reqKey) return;
    lastReqKeyRef.current = reqKey;

    jobIdRef.current += 1;
    const currentJobId = jobIdRef.current;

    if (workerRef.current) {
      workerRef.current.postMessage({
        jobId: currentJobId,
        requestKey: reqKey,
        observation: obs,
        meta: bundleMeta,
        carA: { driverId: carAId, targetCompound: compA },
        carB: { driverId: carBId, targetCompound: compB },
        sampleSeed: snapshot.seed,
      });
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || !controllerRef.current) return;
      const pred = controllerRef.current.getDualCarPrediction(
        obs,
        { driverId: carAId, targetCompound: compA },
        { driverId: carBId, targetCompound: compB },
      );
      if (!cancelled) {
        setDualPredictionState(pred);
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
    carAId,
    compA,
    carBId,
    compB,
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
    setDualPredictionState(null);
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('scenario', nextId);
    window.history.replaceState({}, '', nextUrl);
    controllerRef.current = new GameController(nextBundle, 202604, difficulty);
    setSnapshot(controllerRef.current.getSnapshot());
    setSelectedDriverId(nextBundle.scenario.playerDriverIds[0]);
    setFocusedRivalId(null);
    setSelectedCompounds(defaultCompoundsForBundle(nextBundle));
  };

  const handleStartRace = () => {
    const next = controllerRef.current!.startNew(bundle, 202604, difficulty);
    lastReqKeyRef.current = '';
    setDualPredictionState(null);
    setSnapshot(next);
    setSelectedDriverId(bundle.scenario.playerDriverIds[0]);
    setFocusedRivalId(null);
    setSelectedCompounds(defaultCompoundsForBundle(bundle));
    setScreen('pitwall');
  };

  const handleRestartSameSeed = () => {
    lastReqKeyRef.current = '';
    setDualPredictionState(null);
    setSnapshot(controllerRef.current!.restartSameSeed());
    setSelectedDriverId(bundle.scenario.playerDriverIds[0]);
    setFocusedRivalId(null);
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
    setSnapshot(
      controllerRef.current!.setAutoPauseOnCritical(!snapshot.autoPauseOnCritical),
    );
  };

  const handleToggleDifficulty = () => {
    const nextDiff: GameDifficulty = snapshot.difficulty === 'casual' ? 'pro' : 'casual';
    setDifficulty(nextDiff);
    setSnapshot(controllerRef.current!.setDifficulty(nextDiff));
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

  const matchedDualPrediction =
    dualPredictionState &&
    dualPredictionState.scenarioId === bundle.scenario.id &&
    dualPredictionState.seed === snapshot.seed
      ? dualPredictionState
      : null;
  const isPredictionStale =
    !matchedDualPrediction ||
    matchedDualPrediction.carA.targetCompound !== compA ||
    matchedDualPrediction.carB.targetCompound !== compB ||
    Math.abs(snapshot.observation.revision - matchedDualPrediction.observationRevision) > 12;
  const crossover = controllerRef.current!.getTyreCrossover(snapshot.observation);
  const tyreAnalysisA = controllerRef.current!.getTyreStrategyAnalysis(
    snapshot.observation,
    carAId,
    compA,
  );
  const tyreAnalysisB = controllerRef.current!.getTyreStrategyAnalysis(
    snapshot.observation,
    carBId,
    compB,
  );
  const tyreAnalysis = selectedDriverId === carBId ? tyreAnalysisB : tyreAnalysisA;
  const multiStopPlanA = controllerRef.current!.getMultiStopPlans(snapshot.observation, carAId);
  const multiStopPlanB = controllerRef.current!.getMultiStopPlans(snapshot.observation, carBId);
  const rivalAnalysis = computeRivalStrategyAnalysis(
    snapshot.observation,
    bundle.circuit,
    bundle.season,
    selectedDriverId,
    focusedRivalId,
  );

  return (
    <div className="pitwall-shell">
      <TopControlBar
        observation={snapshot.observation}
        playerDriverIds={bundle.scenario.playerDriverIds}
        paused={snapshot.paused}
        speed={snapshot.speed}
        difficulty={snapshot.difficulty}
        autoPauseOnCritical={snapshot.autoPauseOnCritical}
        alertBanner={snapshot.alertBanner}
        onTogglePause={handleTogglePause}
        onSetSpeed={handleSetSpeed}
        onToggleAutoPause={handleToggleAutoPause}
        onToggleDifficulty={handleToggleDifficulty}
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
            onSelectRival={setFocusedRivalId}
          />
        </div>

        <div
          className={`workspace-col col-map ${
            mobileTab === 'map' || mobileTab === 'intel' ? 'mobile-visible' : ''
          }`}
        >
          <div className={`map-slot ${mobileTab === 'map' ? 'mobile-slot-active' : ''}`}>
            <TrackMap
              observation={snapshot.observation}
              prevObservation={snapshot.prevObservation}
              lastTickWallMs={snapshot.lastTickWallMs}
              tickIntervalMs={snapshot.tickIntervalMs}
              paused={snapshot.paused}
              selectedDriverId={selectedDriverId}
            />
          </div>
          <div className={`radio-slot ${mobileTab === 'intel' ? 'mobile-slot-active' : ''}`}>
            <RadioPanel
              observation={snapshot.observation}
              curatedRadio={snapshot.curatedRadio}
            />
          </div>
        </div>

        <div className={`workspace-col col-intel ${mobileTab === 'strategy' ? 'mobile-visible' : ''}`}>
          <StrategySuite
            observation={snapshot.observation}
            difficulty={snapshot.difficulty}
            selectedDriverId={selectedDriverId}
            selectedCompounds={selectedCompounds}
            dualPrediction={matchedDualPrediction}
            isPredictionStale={isPredictionStale}
            crossover={crossover}
            tyreAnalysis={tyreAnalysis}
            tyreAnalyses={{ [carAId]: tyreAnalysisA, [carBId]: tyreAnalysisB }}
            multiStopPlans={{ [carAId]: multiStopPlanA, [carBId]: multiStopPlanB }}
            onSelectDriver={setSelectedDriverId}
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
        onSetErsMode={handleSetErsMode}
        onSetFuelMode={handleSetFuelMode}
        onSetTeamOrder={handleSetTeamOrder}
      />
    </div>
  );
}
