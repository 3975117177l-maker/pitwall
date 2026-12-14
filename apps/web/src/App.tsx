import type {
  DualCarStrategyPrediction,
  ErsMode,
  FuelMode,
  GameDifficulty,
  PaceMode,
  SaveSlotEnvelope,
  TeamOrderMode,
  TyreCompound,
} from '@pitwall/contracts';
import { getScenarioBundleById, listScenarios, SCENARIO_IDS } from '@pitwall/scenarios';
import { computeRivalStrategyAnalysis } from '@pitwall/strategy-analysis';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  PredictionWorkerMessage,
  PredictionWorkerResponse,
} from './app/predictionWorker.js';
import {
  GameController,
  type GameControllerSnapshot,
  getTickSchedule,
  type PlaybackSpeed,
} from './app/gameController.js';
import { getReleaseConfig } from './app/releaseConfig.js';
import {
  checkSaveCompatibility,
  deleteSaveSlot,
  PRIMARY_SAVE_SLOT_ID,
  readLatestSaveSlot,
  type SaveCompatibilityResult,
  writeSaveSlot,
} from './app/saveManager.js';
import { trackFunnelEvent } from './app/telemetryFunnel.js';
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

function defaultCompoundsForBundle(
  bundle: ReturnType<typeof getScenarioBundleById>,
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

export function App() {
  const releaseConfig = useMemo(() => getReleaseConfig(), []);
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
  const [dualPredictionState, setDualPredictionState] = useState<DualCarStrategyPrediction | null>(
    null,
  );
  const [savedEnvelope, setSavedEnvelope] = useState<SaveSlotEnvelope | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const workerInFlightRef = useRef(false);
  const pendingPredictMsgRef = useRef<Extract<PredictionWorkerMessage, { type: 'PREDICT' }> | null>(
    null,
  );
  const lastInitedMetaScenarioRef = useRef<string | null>(null);
  const raceGenerationRef = useRef(1);
  const jobIdRef = useRef(0);
  const lastAppliedJobRef = useRef(0);
  const lastReqKeyRef = useRef('');
  const lastAutoSavedLapRef = useRef(-1);
  const firstCmdTrackedRef = useRef(false);
  const firstBoxTrackedRef = useRef(false);
  const finishedTrackedGenRef = useRef(-1);
  const perfStatsRef = useRef({
    maxQueueDepth: 0,
    inFlight: false,
    completedPredictions: 0,
    droppedStaleResponses: 0,
    lastPredictionComputeMs: 0,
    lastTickMs: 0,
  });

  const latestSelectionRef = useRef<{
    raceGeneration: number;
    scenarioId: string;
    seed: number;
    carAId: string;
    compA: TyreCompound;
    carBId: string;
    compB: TyreCompound;
  }>({
    raceGeneration: 1,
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
    raceGeneration: raceGenerationRef.current,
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

  // Funnel: track briefing entry + load saved checkpoint on mount
  useEffect(() => {
    trackFunnelEvent('briefing_view', selectedScenarioId);
    if (!releaseConfig.enableSaveLoad) return;
    let active = true;
    void readLatestSaveSlot(PRIMARY_SAVE_SLOT_ID).then((slot) => {
      if (active) setSavedEnvelope(slot);
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Compute compatibility of loaded save slot against current catalog
  const savedSlotInfo = useMemo<{
    envelope: SaveSlotEnvelope;
    compatibility: SaveCompatibilityResult;
  } | null>(() => {
    if (!savedEnvelope || !releaseConfig.enableSaveLoad) return null;
    let targetBundle: ReturnType<typeof getScenarioBundleById> | null = null;
    if (SCENARIO_IDS.includes(savedEnvelope.summary.scenarioId)) {
      try {
        targetBundle = getScenarioBundleById(savedEnvelope.summary.scenarioId);
      } catch {
        targetBundle = null;
      }
    }
    return {
      envelope: savedEnvelope,
      compatibility: checkSaveCompatibility(savedEnvelope.summary, targetBundle),
    };
  }, [savedEnvelope, releaseConfig.enableSaveLoad]);

  const persistCurrentSave = useCallback(
    async (isManual: boolean) => {
      if (!releaseConfig.enableSaveLoad || !controllerRef.current) return;
      const snap = controllerRef.current.getSnapshot();
      if (snap.observation.phase === 'finished') return;
      const envelope = controllerRef.current.exportSaveEnvelope(
        PRIMARY_SAVE_SLOT_ID,
        selectedCompounds,
      );
      const res = await writeSaveSlot(envelope);
      if (res.ok) {
        setSavedEnvelope(envelope);
        if (isManual) {
          trackFunnelEvent('race_save', envelope.summary.scenarioId, {
            lap: envelope.summary.leaderLap,
            backend: res.backend,
          });
          setSaveNotice('已存档');
          window.setTimeout(() => setSaveNotice(null), 1800);
        }
      }
    },
    [releaseConfig.enableSaveLoad, selectedCompounds],
  );

  // Worker lifecycle with single in-flight + 1 replaceable pending slot backpressure
  useEffect(() => {
    if (!releaseConfig.enableLivePrediction || typeof Worker === 'undefined') return;
    const worker = new Worker(new URL('./app/predictionWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<PredictionWorkerResponse>) => {
      const { jobId, raceGeneration, computeMs, prediction } = event.data;
      workerInFlightRef.current = false;
      perfStatsRef.current.inFlight = false;
      perfStatsRef.current.lastPredictionComputeMs = computeMs;

      const curSel = latestSelectionRef.current;
      const validGeneration = raceGeneration === curSel.raceGeneration;
      const validSelection =
        validGeneration &&
        jobId >= lastAppliedJobRef.current &&
        prediction.scenarioId === curSel.scenarioId &&
        prediction.seed === curSel.seed &&
        prediction.carA.driverId === curSel.carAId &&
        prediction.carA.targetCompound === curSel.compA &&
        prediction.carB.driverId === curSel.carBId &&
        prediction.carB.targetCompound === curSel.compB;

      if (validSelection) {
        lastAppliedJobRef.current = jobId;
        perfStatsRef.current.completedPredictions += 1;
        setDualPredictionState(prediction);
      } else {
        perfStatsRef.current.droppedStaleResponses += 1;
      }

      // Immediately dispatch the latest pending request (coalesced slot of depth 1)
      const nextPending = pendingPredictMsgRef.current;
      if (nextPending) {
        pendingPredictMsgRef.current = null;
        if (nextPending.raceGeneration === latestSelectionRef.current.raceGeneration) {
          workerInFlightRef.current = true;
          perfStatsRef.current.inFlight = true;
          worker.postMessage(nextPending);
        }
      }
      window.__pitwallPerf = { ...perfStatsRef.current };
    };
    workerRef.current = worker;
    lastInitedMetaScenarioRef.current = null;
    workerInFlightRef.current = false;
    pendingPredictMsgRef.current = null;

    return () => {
      worker.terminate();
      workerRef.current = null;
      workerInFlightRef.current = false;
      pendingPredictMsgRef.current = null;
    };
  }, [releaseConfig.enableLivePrediction]);

  // Send static bundleMeta ONCE whenever scenario changes
  useEffect(() => {
    if (!workerRef.current || !releaseConfig.enableLivePrediction) return;
    if (lastInitedMetaScenarioRef.current === bundle.scenario.id) return;
    lastInitedMetaScenarioRef.current = bundle.scenario.id;
    workerRef.current.postMessage({
      type: 'INIT_META',
      scenarioId: bundle.scenario.id,
      meta: bundleMeta,
    } satisfies PredictionWorkerMessage);
  }, [bundle.scenario.id, bundleMeta, releaseConfig.enableLivePrediction]);

  // Enqueue coalesced prediction request (queue depth strictly <= 1)
  useEffect(() => {
    if (!releaseConfig.enableLivePrediction) return;
    if (screen !== 'pitwall' || snapshot.observation.phase === 'finished') return;
    if (typeof window !== 'undefined' && window.innerWidth <= 768 && mobileTab !== 'strategy') {
      return;
    }
    const obs = snapshot.observation;
    const revStride = snapshot.speed >= 10 ? 24 : 12;
    const bucket = Math.floor(obs.revision / revStride);
    const cmdSig = obs.playerCommands
      .slice(0, 4)
      .map((c) => `${c.commandId}:${c.status}`)
      .join('|');
    const reqKey = `${raceGenerationRef.current}:${bundle.scenario.id}:${snapshot.seed}:${bucket}:${carAId}:${compA}:${carBId}:${compB}:${cmdSig}:${obs.phase}`;
    if (lastReqKeyRef.current === reqKey) return;
    lastReqKeyRef.current = reqKey;

    jobIdRef.current += 1;
    const currentJobId = jobIdRef.current;

    if (workerRef.current) {
      if (lastInitedMetaScenarioRef.current !== bundle.scenario.id) {
        lastInitedMetaScenarioRef.current = bundle.scenario.id;
        workerRef.current.postMessage({
          type: 'INIT_META',
          scenarioId: bundle.scenario.id,
          meta: bundleMeta,
        } satisfies PredictionWorkerMessage);
      }
      const msg: Extract<PredictionWorkerMessage, { type: 'PREDICT' }> = {
        type: 'PREDICT',
        jobId: currentJobId,
        raceGeneration: raceGenerationRef.current,
        requestKey: reqKey,
        observation: obs,
        carA: { driverId: carAId, targetCompound: compA },
        carB: { driverId: carBId, targetCompound: compB },
        sampleSeed: snapshot.seed,
      };
      if (workerInFlightRef.current) {
        // Coalesce: overwrite the single pending slot so queue depth never exceeds 1
        pendingPredictMsgRef.current = msg;
        perfStatsRef.current.maxQueueDepth = Math.max(perfStatsRef.current.maxQueueDepth, 1);
      } else {
        workerInFlightRef.current = true;
        perfStatsRef.current.inFlight = true;
        workerRef.current.postMessage(msg);
      }
      window.__pitwallPerf = { ...perfStatsRef.current };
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
    releaseConfig.enableLivePrediction,
    screen,
    mobileTab,
    bundle.scenario.id,
    bundleMeta,
    snapshot.seed,
    snapshot.speed,
    snapshot.observation.revision,
    snapshot.observation.phase,
    carAId,
    compA,
    carBId,
    compB,
  ]);

  // Auto-save on each completed leader lap + track race finish funnel
  useEffect(() => {
    if (screen !== 'pitwall') return;
    const obs = snapshot.observation;
    if (obs.phase === 'finished') {
      if (finishedTrackedGenRef.current !== raceGenerationRef.current) {
        finishedTrackedGenRef.current = raceGenerationRef.current;
        trackFunnelEvent('race_finish', obs.scenarioId, {
          points: obs.summary?.playerPoints ?? 0,
          laps: obs.summary?.completedLeaderLaps ?? obs.leaderLap,
        });
      }
      return;
    }
    if (
      releaseConfig.enableSaveLoad &&
      obs.leaderLap > lastAutoSavedLapRef.current &&
      obs.revision > 0
    ) {
      lastAutoSavedLapRef.current = obs.leaderLap;
      void persistCurrentSave(false);
    }
  }, [
    screen,
    snapshot.observation.phase,
    snapshot.observation.leaderLap,
    snapshot.observation.revision,
    snapshot.observation.scenarioId,
    snapshot.observation.summary,
    releaseConfig.enableSaveLoad,
    persistCurrentSave,
  ]);

  // Fixed-rate playback loop with live tick timing instrumentation
  useEffect(() => {
    if (screen !== 'pitwall') return;
    if (snapshot.paused || snapshot.observation.phase === 'finished') return;

    const schedule = getTickSchedule(snapshot.speed);
    const timer = window.setInterval(() => {
      if (controllerRef.current) {
        const t0 = performance.now();
        const nextSnap = controllerRef.current.tick(schedule.stepsPerTick);
        perfStatsRef.current.lastTickMs = Math.round((performance.now() - t0) * 100) / 100;
        window.__pitwallPerf = { ...perfStatsRef.current };
        setSnapshot(nextSnap);
      }
    }, schedule.wallIntervalMs);

    return () => window.clearInterval(timer);
  }, [screen, snapshot.paused, snapshot.speed, snapshot.observation.phase]);

  const bumpRaceGeneration = () => {
    raceGenerationRef.current += 1;
    pendingPredictMsgRef.current = null;
    lastReqKeyRef.current = '';
    lastAppliedJobRef.current = 0;
    lastAutoSavedLapRef.current = -1;
    firstCmdTrackedRef.current = false;
    firstBoxTrackedRef.current = false;
    setDualPredictionState(null);
  };

  const handleSelectScenario = (nextId: string) => {
    if (!SCENARIO_IDS.includes(nextId)) return;
    const nextBundle = getScenarioBundleById(nextId);
    bumpRaceGeneration();
    setSelectedScenarioId(nextId);
    setLoadWarning(null);
    trackFunnelEvent('scenario_select', nextId);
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
    bumpRaceGeneration();
    const next = controllerRef.current!.startNew(bundle, 202604, difficulty);
    setSnapshot(next);
    setSelectedDriverId(bundle.scenario.playerDriverIds[0]);
    setFocusedRivalId(null);
    setSelectedCompounds(defaultCompoundsForBundle(bundle));
    setScreen('pitwall');
    trackFunnelEvent('race_start', bundle.scenario.id, { difficulty, seed: 202604 });
  };

  const handleResumeSave = () => {
    if (!savedSlotInfo || !savedSlotInfo.compatibility.compatible) return;
    const env = savedSlotInfo.envelope;
    const targetBundle = getScenarioBundleById(env.summary.scenarioId);
    bumpRaceGeneration();
    setSelectedScenarioId(targetBundle.scenario.id);
    setDifficulty(env.summary.difficulty);
    setLoadWarning(null);
    const ctl = new GameController(targetBundle, env.summary.seed, env.summary.difficulty);
    const res = ctl.restoreFromSaveEnvelope(targetBundle, env);
    if (!res.ok) {
      setLoadWarning(res.reason);
      return;
    }
    controllerRef.current = ctl;
    setSnapshot(res.snapshot);
    setSelectedDriverId(targetBundle.scenario.playerDriverIds[0]);
    setFocusedRivalId(null);
    setSelectedCompounds(
      Object.keys(env.selectedCompounds ?? {}).length > 0
        ? env.selectedCompounds
        : defaultCompoundsForBundle(targetBundle),
    );
    lastAutoSavedLapRef.current = res.snapshot.observation.leaderLap;
    setScreen('pitwall');
    trackFunnelEvent('race_resume', targetBundle.scenario.id, {
      lap: env.summary.leaderLap,
      seed: env.summary.seed,
    });
  };

  const handleDeleteSave = async () => {
    await deleteSaveSlot(PRIMARY_SAVE_SLOT_ID);
    setSavedEnvelope(null);
  };

  const handleRestartSameSeed = () => {
    bumpRaceGeneration();
    setSnapshot(controllerRef.current!.restartSameSeed());
    setSelectedDriverId(bundle.scenario.playerDriverIds[0]);
    setFocusedRivalId(null);
    setSelectedCompounds(defaultCompoundsForBundle(bundle));
    setScreen('pitwall');
    trackFunnelEvent('race_restart', bundle.scenario.id, { mode: 'same_seed', seed: snapshot.seed });
  };

  const handleRestartNewSeed = () => {
    const newSeed = nextDeterministicSeed(snapshot.seed);
    bumpRaceGeneration();
    const next = controllerRef.current!.startNew(bundle, newSeed, difficulty);
    setSnapshot(next);
    setSelectedDriverId(bundle.scenario.playerDriverIds[0]);
    setFocusedRivalId(null);
    setSelectedCompounds(defaultCompoundsForBundle(bundle));
    setScreen('pitwall');
    trackFunnelEvent('race_restart', bundle.scenario.id, { mode: 'new_seed', seed: newSeed });
  };

  const handleBackToBriefing = () => {
    if (controllerRef.current) {
      controllerRef.current.setPaused(true);
      if (snapshot.observation.phase !== 'finished' && snapshot.observation.revision > 0) {
        void persistCurrentSave(false);
      }
    }
    setScreen('briefing');
  };

  const markFirstCommand = () => {
    if (!firstCmdTrackedRef.current) {
      firstCmdTrackedRef.current = true;
      trackFunnelEvent('first_command', bundle.scenario.id);
    }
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
    markFirstCommand();
    if (!firstBoxTrackedRef.current) {
      firstBoxTrackedRef.current = true;
      trackFunnelEvent('first_pit_box', bundle.scenario.id, { compound });
    }
    setSnapshot(controllerRef.current!.boxDriver(driverId, compound));
  };

  const handleCancelPit = (driverId: string) => {
    markFirstCommand();
    setSnapshot(controllerRef.current!.cancelPit(driverId));
  };

  const handleSetPace = (driverId: string, paceMode: PaceMode) => {
    markFirstCommand();
    setSnapshot(controllerRef.current!.setPace(driverId, paceMode));
  };

  const handleSetErsMode = (driverId: string, ersMode: ErsMode) => {
    markFirstCommand();
    setSnapshot(controllerRef.current!.setErsMode(driverId, ersMode));
  };

  const handleSetFuelMode = (driverId: string, fuelMode: FuelMode) => {
    markFirstCommand();
    setSnapshot(controllerRef.current!.setFuelMode(driverId, fuelMode));
  };

  const handleSetTeamOrder = (driverId: string, teamOrder: TeamOrderMode) => {
    markFirstCommand();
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

  // Memoize rival analysis outside JSX so unrelated UI interactions don't recompute
  const rivalAnalysis = useMemo(
    () =>
      computeRivalStrategyAnalysis(
        snapshot.observation,
        bundle.circuit,
        bundle.season,
        selectedDriverId,
        focusedRivalId,
      ),
    [snapshot.observation, bundle.circuit, bundle.season, selectedDriverId, focusedRivalId],
  );

  if (screen === 'briefing') {
    return (
      <BriefingScreen
        scenarios={scenarios}
        selectedScenarioId={selectedScenarioId}
        loadWarning={loadWarning}
        bundle={bundle}
        difficulty={difficulty}
        savedSlot={
          savedSlotInfo
            ? {
                summary: savedSlotInfo.envelope.summary,
                compatibility: savedSlotInfo.compatibility,
              }
            : null
        }
        onSelectScenario={handleSelectScenario}
        onSelectDifficulty={setDifficulty}
        onStartRace={handleStartRace}
        onResumeSave={handleResumeSave}
        onDeleteSave={() => {
          void handleDeleteSave();
        }}
      />
    );
  }

  if (snapshot.observation.phase === 'finished') {
    return (
      <SettlementScreen
        observation={snapshot.observation}
        seed={snapshot.seed}
        difficulty={snapshot.difficulty}
        enableShareCard={releaseConfig.enableShareCard}
        onRestartSameSeed={handleRestartSameSeed}
        onRestartNewSeed={handleRestartNewSeed}
        onShareResult={(method) => {
          trackFunnelEvent('result_share', snapshot.observation.scenarioId, { method });
        }}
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
    Math.abs(snapshot.observation.revision - matchedDualPrediction.observationRevision) > 28;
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

  return (
    <div className="pitwall-shell">
      <TopControlBar
        observation={snapshot.observation}
        playerDriverIds={bundle.scenario.playerDriverIds}
        paused={snapshot.paused}
        speed={snapshot.speed}
        difficulty={snapshot.difficulty}
        autoPauseOnCritical={snapshot.autoPauseOnCritical}
        enable20xSpeed={releaseConfig.enable20xSpeed}
        enableSaveLoad={releaseConfig.enableSaveLoad}
        saveNotice={saveNotice}
        onTogglePause={handleTogglePause}
        onSetSpeed={handleSetSpeed}
        onToggleAutoPause={handleToggleAutoPause}
        onToggleDifficulty={handleToggleDifficulty}
        onSaveRace={() => {
          void persistCurrentSave(true);
        }}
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
            focusedRivalId={rivalAnalysis?.rivalDriverId ?? focusedRivalId}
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
            dualPrediction={matchedDualPrediction}
            isPredictionStale={isPredictionStale}
            crossover={crossover}
            tyreAnalysis={tyreAnalysis}
            tyreAnalyses={{
              [carAId]: tyreAnalysisA,
              [carBId]: tyreAnalysisB,
            }}
            multiStopPlans={{
              [carAId]: multiStopPlanA,
              [carBId]: multiStopPlanB,
            }}
            onSelectDriver={setSelectedDriverId}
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
