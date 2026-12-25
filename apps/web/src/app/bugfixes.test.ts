import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DualCarStrategyPrediction,
  PlayerObservation,
  SaveSlotEnvelope,
} from '@pitwall/contracts';
import { getHist2022Hungary01Bundle, getHist2022Monaco01Bundle } from '@pitwall/scenarios';
import { getRaceCoverUrl, getRacePresentation } from './raceEntry.js';
import { listScenarios } from '@pitwall/scenarios/web';
import { GameController } from './gameController.js';
import { loadWithRetry, lazyWithRetry, resetAllLazyWithRetry } from './lazyWithRetry.js';
import {
  createPredictionWorkerHandler,
  type PredictionWorkerMessage,
  type PredictionWorkerResponse,
} from './predictionWorker.js';
import { handlePredictionWorkerResponse, type PredictMessage } from './usePredictionWorker.js';
import { BoundedTileCache, type TileImageLike } from './radarGeography.js';
import * as radarGeography from './radarGeography.js';
import {
  BRAKE_WINDOW_MIN_U,
  canBrake,
  getReleaseEvasion,
  stepPitTraffic,
  type PitTraffic,
} from './pitStopPhysics.js';
import {
  FUI_IMAGE_PATHS,
  loadCarEngineeringModal,
  loadPitStopOverlayModal,
  loadWeatherRadarModal,
  preloadFuiAssets,
  scheduleFuiPreload,
} from './preloadFuiAssets.js';
import {
  clearAllSaveSlots,
  getScenarioSaveSlotId,
  LS_FALLBACK_KEY,
  PRIMARY_SAVE_SLOT_ID,
  readAllSaveSlots,
  writeSaveSlot,
} from './saveManager.js';
import { ErrorBoundary, FuiOverlayErrorBoundary } from '../components/ErrorBoundary.js';
import {
  PitSfxPlayer,
  PitStopOverlayModal,
  pitSfxPlayer,
  resetPitSfxForTests,
} from '../components/PitStopOverlayModal.js';
import { RacePaceChart, RaceTraceChart, StintHistoryChart } from '../components/StrategyCharts.js';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    store,
    api: {
      getItem: vi.fn((key: string) => store.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => {
        store.set(key, value);
      }),
      removeItem: vi.fn((key: string) => {
        store.delete(key);
      }),
      clear: vi.fn(() => {
        store.clear();
      }),
    },
  };
}

function createMockIndexedDb() {
  const rows = new Map<string, SaveSlotEnvelope>();
  const clearCalls = { count: 0 };
  const putCalls = { count: 0 };

  const indexedDBMock = {
    open: vi.fn(() => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: vi.fn(),
          close: vi.fn(),
          transaction: vi.fn(() => {
            const tx: Record<string, unknown> = {
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
              objectStore: () => ({
                put: (env: SaveSlotEnvelope) => {
                  putCalls.count += 1;
                  rows.set(env.summary.slotId, structuredClone(env));
                  queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                },
                getAll: () => {
                  const getAllReq: Record<string, unknown> = {
                    result: [...rows.values()].map((v) => structuredClone(v)),
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  queueMicrotask(() => (getAllReq.onsuccess as (() => void) | null)?.());
                  return getAllReq;
                },
                get: (slotId: string) => {
                  const getReq: Record<string, unknown> = {
                    result: rows.has(slotId) ? structuredClone(rows.get(slotId)) : undefined,
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  queueMicrotask(() => (getReq.onsuccess as (() => void) | null)?.());
                  return getReq;
                },
                delete: (slotId: string) => {
                  rows.delete(slotId);
                  queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                },
                clear: () => {
                  clearCalls.count += 1;
                  rows.clear();
                  queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                },
              }),
            };
            return tx;
          }),
        },
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
      };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    }),
  };

  return { rows, clearCalls, putCalls, indexedDBMock };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetPitSfxForTests();
  resetAllLazyWithRetry();
});

describe('R1.1 & R1.4 — GameController paused commands & manual pit write-back', () => {
  const hungaryBundle = getHist2022Hungary01Bundle();

  it('applies boxDriver, setPace, setErsMode, setFuelMode, and setTeamOrder while paused without advancing race time', () => {
    const ctl = new GameController(hungaryBundle, 202606, 'casual');
    const [carAId, carBId] = hungaryBundle.scenario.playerDriverIds;
    ctl.setPaused(true);

    const before = ctl.getSnapshot();
    const beforeState = structuredClone(ctl.getAuthoritativeStateForTests());

    const afterPace = ctl.setPace(carAId, 'push');
    expect(afterPace.observation.simulationTimeMs).toBe(before.observation.simulationTimeMs);
    expect(afterPace.observation.raceClock).toEqual(before.observation.raceClock);
    expect(afterPace.observation.revision).toBe(before.observation.revision + 1);
    expect(afterPace.observation.cars.find((c) => c.driverId === carAId)?.paceMode).toBe('push');

    const afterErs = ctl.setErsMode(carAId, 'overtake');
    expect(afterErs.observation.simulationTimeMs).toBe(before.observation.simulationTimeMs);
    expect(afterErs.observation.raceClock).toEqual(before.observation.raceClock);
    expect(afterErs.observation.revision).toBe(afterPace.observation.revision + 1);
    expect(afterErs.observation.cars.find((c) => c.driverId === carAId)?.ersMode).toBe('overtake');

    const afterFuel = ctl.setFuelMode(carBId, 'save');
    expect(afterFuel.observation.simulationTimeMs).toBe(before.observation.simulationTimeMs);
    expect(afterFuel.observation.raceClock).toEqual(before.observation.raceClock);
    expect(afterFuel.observation.revision).toBe(afterErs.observation.revision + 1);
    expect(afterFuel.observation.cars.find((c) => c.driverId === carBId)?.fuelMode).toBe('save');

    const afterOrder = ctl.setTeamOrder(carBId, 'hold');
    expect(afterOrder.observation.simulationTimeMs).toBe(before.observation.simulationTimeMs);
    expect(afterOrder.observation.raceClock).toEqual(before.observation.raceClock);
    expect(afterOrder.observation.revision).toBe(afterFuel.observation.revision + 1);
    expect(afterOrder.observation.cars.find((c) => c.driverId === carBId)?.teamOrder).toBe('hold');

    const afterBox = ctl.boxDriver(carAId, 'S');
    expect(afterBox.observation.simulationTimeMs).toBe(before.observation.simulationTimeMs);
    expect(afterBox.observation.raceClock).toEqual(before.observation.raceClock);
    expect(afterBox.observation.revision).toBe(afterOrder.observation.revision + 1);
    expect(afterBox.observation.cars.find((c) => c.driverId === carAId)?.pendingPitCompound).toBe('S');

    const afterState = ctl.getAuthoritativeStateForTests();
    expect(afterState.rngState).toEqual(beforeState.rngState);
    expect(afterState.cars.map((c) => c.totalDistanceM)).toEqual(beforeState.cars.map((c) => c.totalDistanceM));
  });

  it('applies completeManualPit with unsafeRelease while paused, records timePenaltyMs=5000 & RULE_WARNING without advancing clock', () => {
    const bundle = structuredClone(hungaryBundle);
    const carAId = bundle.scenario.playerDriverIds[0];
    const initCarA = bundle.scenario.initialCars.find((c) => c.driverId === carAId)!;
    // Position car A right before pit commit point so it enters pit lane rapidly
    initCarA.lapDistanceM = Math.max(0, bundle.circuit.pitLane.commitPointM - 15);

    const ctl = new GameController(bundle, 202606, 'casual');
    ctl.boxDriver(carAId, 'S');
    ctl.setPaused(false);

    let inPit = false;
    for (let i = 0; i < 40; i += 1) {
      const snap = ctl.tick(2);
      const car = snap.observation.cars.find((c) => c.driverId === carAId)!;
      if (car.path === 'pit_entry' || car.path === 'pit_lane' || car.path === 'pit_box') {
        inPit = true;
        break;
      }
    }
    expect(inPit).toBe(true);

    ctl.setPaused(true);
    const pausedBefore = ctl.getSnapshot();
    const simBefore = pausedBefore.observation.simulationTimeMs;
    const clockBefore = structuredClone(pausedBefore.observation.raceClock);
    const revBefore = pausedBefore.observation.revision;

    const afterManual = ctl.completeManualPit(carAId, {
      serviceMs: 2240,
      unsafeRelease: true,
    });

    expect(afterManual.observation.simulationTimeMs).toBe(simBefore);
    expect(afterManual.observation.raceClock).toEqual(clockBefore);
    expect(afterManual.observation.revision).toBe(revBefore + 1);

    const carView = afterManual.observation.cars.find((c) => c.driverId === carAId)!;
    expect(carView.timePenaltyMs).toBe(5000);
    expect(afterManual.lastActionByDriver[carAId]?.text).toContain('危险放行 +5s罚时');
    expect(
      afterManual.observation.recentEvents.some(
        (evt) => evt.type === 'RULE_WARNING' && evt.driverId === carAId,
      ),
    ).toBe(true);

    const authCar = ctl.getAuthoritativeStateForTests().cars.find((c) => c.driverId === carAId)!;
    expect(authCar.manualPitServiceMs).toBe(2240);
    expect(authCar.manualPitUnsafeRelease).toBe(true);
    expect(authCar.timePenaltyMs).toBe(5000);
  });
});

describe('R1.2 — predictionWorker & handlePredictionWorkerResponse non-blocking recovery', () => {
  const hungaryBundle = getHist2022Hungary01Bundle();

  function makePredictMsg(jobId: number, raceGeneration: number, obs: PlayerObservation): PredictMessage {
    const [carAId, carBId] = obs.playerDriverIds;
    return {
      type: 'PREDICT',
      jobId,
      raceGeneration,
      requestKey: `req-${jobId}`,
      observation: obs,
      carA: { driverId: carAId, targetCompound: 'S' },
      carB: { driverId: carBId, targetCompound: 'M' },
      sampleSeed: 202606,
    };
  }

  it('replies with PREDICTION_SKIPPED on META_MISMATCH and COMPUTE_ERROR instead of dropping silently', () => {
    const posted: PredictionWorkerResponse[] = [];
    const handler = createPredictionWorkerHandler((msg) => posted.push(msg));
    const ctl = new GameController(hungaryBundle, 202606, 'casual');
    const obs = ctl.getSnapshot().observation;

    // 1. PREDICT before INIT_META -> META_MISMATCH
    handler({ data: makePredictMsg(1, 1, obs) } as MessageEvent<PredictionWorkerMessage>);
    expect(posted.at(-1)).toEqual({
      type: 'PREDICTION_SKIPPED',
      jobId: 1,
      raceGeneration: 1,
      requestKey: 'req-1',
      reason: 'META_MISMATCH',
    });

    // 2. INIT_META for generation 1
    handler({
      data: {
        type: 'INIT_META',
        scenarioId: obs.scenarioId,
        raceGeneration: 1,
        meta: ctl.getBundleMeta(),
      },
    } as MessageEvent<PredictionWorkerMessage>);
    expect(posted.at(-1)).toEqual({
      type: 'META_READY',
      scenarioId: obs.scenarioId,
      raceGeneration: 1,
    });

    // 3. PREDICT with mismatched generation -> META_MISMATCH
    handler({ data: makePredictMsg(2, 2, obs) } as MessageEvent<PredictionWorkerMessage>);
    expect(posted.at(-1)).toEqual({
      type: 'PREDICTION_SKIPPED',
      jobId: 2,
      raceGeneration: 2,
      requestKey: 'req-2',
      reason: 'META_MISMATCH',
    });

    // 4. PREDICT with mismatched scenarioId -> META_MISMATCH
    handler({
      data: makePredictMsg(3, 1, { ...obs, scenarioId: 'other-scenario' }),
    } as MessageEvent<PredictionWorkerMessage>);
    expect(posted.at(-1)).toEqual({
      type: 'PREDICTION_SKIPPED',
      jobId: 3,
      raceGeneration: 1,
      requestKey: 'req-3',
      reason: 'META_MISMATCH',
    });

    // 5. PREDICT that throws inside predictDualCarStrategy -> COMPUTE_ERROR
    const brokenObs = { ...obs, cars: null as unknown as PlayerObservation['cars'] };
    handler({ data: makePredictMsg(4, 1, brokenObs) } as MessageEvent<PredictionWorkerMessage>);
    expect(posted.at(-1)).toEqual({
      type: 'PREDICTION_SKIPPED',
      jobId: 4,
      raceGeneration: 1,
      requestKey: 'req-4',
      reason: 'COMPUTE_ERROR',
    });

    // 6. Valid PREDICT still returns PREDICTION
    handler({ data: makePredictMsg(5, 1, obs) } as MessageEvent<PredictionWorkerMessage>);
    expect(posted.at(-1)?.type).toBe('PREDICTION');
  });

  it('clears inFlightJobId and immediately dispatches queued pending prediction upon PREDICTION_SKIPPED', () => {
    const ctl = new GameController(hungaryBundle, 202606, 'casual');
    const obs = ctl.getSnapshot().observation;
    const [carAId, carBId] = obs.playerDriverIds;

    let inFlightJobId: number | null = 10;
    let lastAppliedJobId = 0;
    let pendingMsg: PredictMessage | null = makePredictMsg(11, 2, obs);
    const dispatched: PredictMessage[] = [];
    const applied: DualCarStrategyPrediction[] = [];
    let metaReadyCount = 0;
    let publishCount = 0;
    const perfStats = {
      maxQueueDepth: 1,
      inFlight: true,
      completedPredictions: 0,
      droppedStaleResponses: 0,
      lastPredictionComputeMs: 0,
      lastTickMs: 0,
    };

    const makeCtx = () => ({
      currentRaceGeneration: 2,
      latestSelection: {
        raceGeneration: 2,
        scenarioId: obs.scenarioId,
        seed: 202606,
        carAId,
        compA: 'S' as const,
        carBId,
        compB: 'M' as const,
      },
      getInFlightJobId: () => inFlightJobId,
      setInFlightJobId: (id: number | null) => {
        inFlightJobId = id;
      },
      getLastAppliedJobId: () => lastAppliedJobId,
      setLastAppliedJobId: (id: number) => {
        lastAppliedJobId = id;
      },
      takePendingPredictMsg: () => {
        const next = pendingMsg;
        pendingMsg = null;
        return next;
      },
      perfStats,
      onMetaReady: () => {
        metaReadyCount += 1;
      },
      onApplyPrediction: (pred: DualCarStrategyPrediction) => {
        applied.push(pred);
      },
      onDispatchPending: (msg: PredictMessage) => {
        inFlightJobId = msg.jobId;
        perfStats.inFlight = true;
        dispatched.push(msg);
      },
      onPublishPerfStats: () => {
        publishCount += 1;
      },
    });

    // Stale jobId is ignored without clearing active inFlightJobId
    handlePredictionWorkerResponse(
      {
        type: 'PREDICTION_SKIPPED',
        jobId: 9,
        raceGeneration: 2,
        requestKey: 'req-9',
        reason: 'META_MISMATCH',
      },
      makeCtx(),
    );
    expect(inFlightJobId).toBe(10);
    expect(dispatched).toHaveLength(0);

    // Matching jobId clears inFlightJobId and immediately flushes queued job 11
    handlePredictionWorkerResponse(
      {
        type: 'PREDICTION_SKIPPED',
        jobId: 10,
        raceGeneration: 1,
        requestKey: 'req-10',
        reason: 'META_MISMATCH',
      },
      makeCtx(),
    );
    expect(perfStats.droppedStaleResponses).toBe(1);
    expect(pendingMsg).toBeNull();
    expect(dispatched.map((m) => m.jobId)).toEqual([11]);
    expect(inFlightJobId).toBe(11);
    expect(publishCount).toBe(1);
    expect(metaReadyCount).toBe(0);
    expect(applied).toHaveLength(0);
  });
});

describe('R1.3 & R2.2 — clearAllSaveSlots & saveManager IndexedDB / localStorage isolation', () => {
  const hungaryBundle = getHist2022Hungary01Bundle();

  it('clearAllSaveSlots removes all per-scenario (scenario:*) and legacy (autosave_latest) slots', async () => {
    const ls = createMemoryStorage();
    const idb = createMockIndexedDb();
    vi.stubGlobal('localStorage', ls.api);
    vi.stubGlobal('indexedDB', idb.indexedDBMock);

    const ctl = new GameController(hungaryBundle, 202606, 'casual');
    const slotMonaco = ctl.exportSaveEnvelope(getScenarioSaveSlotId('hist-2022-monaco-01'), {});
    slotMonaco.summary.scenarioId = 'hist-2022-monaco-01';
    const slotHungary = ctl.exportSaveEnvelope(getScenarioSaveSlotId('hist-2022-hungary-01'), {});
    const legacySlot = ctl.exportSaveEnvelope(PRIMARY_SAVE_SLOT_ID, {});

    await writeSaveSlot(slotMonaco);
    await writeSaveSlot(slotHungary);
    // Also populate legacy localStorage fallback container directly
    ls.api.setItem(
      LS_FALLBACK_KEY,
      JSON.stringify({
        version: 2,
        slots: {
          [PRIMARY_SAVE_SLOT_ID]: legacySlot,
          [slotHungary.summary.slotId]: slotHungary,
        },
      }),
    );

    expect((await readAllSaveSlots()).length).toBeGreaterThanOrEqual(3);

    await clearAllSaveSlots();
    expect(idb.clearCalls.count).toBe(1);
    expect(ls.store.has(LS_FALLBACK_KEY)).toBe(false);
    expect(await readAllSaveSlots()).toEqual([]);
  });

  it('ErrorBoundary clear-and-reset calls clearAllSaveSlots rather than only legacy key', async () => {
    const ls = createMemoryStorage();
    vi.stubGlobal('indexedDB', undefined);
    vi.stubGlobal('localStorage', ls.api);
    const assignHref = { value: '/pitwall?scenario=hist-2022-hungary-01' };
    vi.stubGlobal('window', {
      location: {
        pathname: '/',
        get href() {
          return assignHref.value;
        },
        set href(next: string) {
          assignHref.value = next;
        },
        reload: vi.fn(),
      },
    });

    const ctl = new GameController(hungaryBundle, 202606, 'casual');
    await writeSaveSlot(ctl.exportSaveEnvelope(getScenarioSaveSlotId('hist-2022-hungary-01'), {}));
    await writeSaveSlot(ctl.exportSaveEnvelope(PRIMARY_SAVE_SLOT_ID, {}));
    expect(ls.store.has(LS_FALLBACK_KEY)).toBe(true);

    const boundary = new ErrorBoundary({ children: null });
    const clearMethod = (boundary as unknown as { handleClearAndReset: () => Promise<void> }).handleClearAndReset;
    await clearMethod();

    expect(ls.store.has(LS_FALLBACK_KEY)).toBe(false);
    expect(await readAllSaveSlots()).toEqual([]);
    expect(assignHref.value).toBe('/');
  });

  it('writeSaveSlot skips localStorage when IndexedDB succeeds, and falls back when IndexedDB is unavailable', async () => {
    const ctl = new GameController(hungaryBundle, 202606, 'casual');
    const env = ctl.exportSaveEnvelope(getScenarioSaveSlotId('hist-2022-hungary-01'), {});

    // 1. IndexedDB available & succeeds -> zero localStorage calls
    const ls1 = createMemoryStorage();
    const idb = createMockIndexedDb();
    vi.stubGlobal('localStorage', ls1.api);
    vi.stubGlobal('indexedDB', idb.indexedDBMock);

    const idbResult = await writeSaveSlot(env);
    expect(idbResult).toEqual({ ok: true, backend: 'indexeddb' });
    expect(idb.putCalls.count).toBe(1);
    expect(ls1.api.getItem).not.toHaveBeenCalled();
    expect(ls1.api.setItem).not.toHaveBeenCalled();
    expect(ls1.store.has(LS_FALLBACK_KEY)).toBe(false);

    // 2. IndexedDB unavailable -> falls back to localStorage
    const ls2 = createMemoryStorage();
    vi.stubGlobal('localStorage', ls2.api);
    vi.stubGlobal('indexedDB', undefined);

    const lsResult = await writeSaveSlot(env);
    expect(lsResult).toEqual({ ok: true, backend: 'localstorage' });
    expect(ls2.api.setItem).toHaveBeenCalledTimes(1);
    expect(ls2.store.has(LS_FALLBACK_KEY)).toBe(true);
  });
});

describe('R1.5 — PitSfxPlayer mute gate & single AudioContext reuse', () => {
  function makeFakeAudioContextClass() {
    let ctorCount = 0;
    let closeCount = 0;
    let resumeCount = 0;
    const createdContexts: Array<{ state: AudioContextState }> = [];

    class FakeAudioContext {
      state: AudioContextState = 'running';
      currentTime = 0;
      destination = {};

      constructor() {
        ctorCount += 1;
        createdContexts.push(this);
      }

      createOscillator() {
        return {
          type: 'sine',
          frequency: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
          onended: null as (() => void) | null,
        };
      }

      createGain() {
        return {
          gain: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
      }

      resume() {
        resumeCount += 1;
        this.state = 'running';
        return Promise.resolve();
      }

      close() {
        closeCount += 1;
        this.state = 'closed';
        return Promise.resolve();
      }
    }

    return {
      FakeAudioContext,
      getStats: () => ({ ctorCount, closeCount, resumeCount, createdContexts }),
    };
  }

  it('creates 0 AudioContexts when soundEnabled === false and reuses 1 AudioContext across multiple SFX calls when enabled', () => {
    const fake = makeFakeAudioContextClass();
    vi.stubGlobal('window', { AudioContext: fake.FakeAudioContext });

    // Muted calls create zero AudioContexts
    pitSfxPlayer.play('brake', false);
    pitSfxPlayer.play('gun_start', false);
    pitSfxPlayer.play('go', false);
    expect(fake.getStats().ctorCount).toBe(0);

    // Unmuted calls reuse a single AudioContext and never close it per sound
    const player = new PitSfxPlayer(() => fake.FakeAudioContext as unknown as typeof AudioContext);
    player.play('brake', true);
    player.play('gun_start', true);
    player.play('gun_lock', true);
    player.play('drop', true);
    player.play('go', true);

    expect(fake.getStats().ctorCount).toBe(1);
    expect(fake.getStats().closeCount).toBe(0);

    // Suspended context is resumed rather than recreated
    fake.getStats().createdContexts[0]!.state = 'suspended';
    player.play('unsafe', true);
    expect(fake.getStats().ctorCount).toBe(1);
    expect(fake.getStats().resumeCount).toBe(1);

    // Closed context is recreated cleanly
    fake.getStats().createdContexts[0]!.state = 'closed';
    player.play('gun_over', true);
    expect(fake.getStats().ctorCount).toBe(2);
  });
});

describe('R1.6 — PitStopOverlayModal displays engine-locked pendingPitCompound', () => {
  const hungaryBundle = getHist2022Hungary01Bundle();

  it('uses activePitCar.pendingPitCompound instead of bottom selectedCompounds during live pit stop and keeps old -> new across pit_exit', () => {
    const ctl = new GameController(hungaryBundle, 202606, 'casual');
    const baseObs = ctl.getSnapshot().observation;
    const [carAId, carBId] = baseObs.playerDriverIds;

    // Live stop in pit_box: car is on 'I', engine locked pendingPitCompound='S', while bottom picker says 'H'
    const obsInBox: PlayerObservation = {
      ...baseObs,
      cars: baseObs.cars.map((c) =>
        c.driverId === carAId
          ? {
              ...c,
              path: 'pit_box',
              tyreCompound: 'I',
              pendingPitCompound: 'S',
              pitStops: 1,
            }
          : c,
      ),
    };

    const htmlInBox = renderToStaticMarkup(
      createElement(PitStopOverlayModal, {
        open: true,
        observation: obsInBox,
        playerDriverIds: [carAId, carBId],
        selectedDriverId: carAId,
        selectedCompounds: { [carAId]: 'H', [carBId]: 'M' },
        autoPopupEnabled: true,
        manualPitMode: true,
        waitingManualRelease: false,
        soundEnabled: false,
        onToggleAutoPopup: () => {},
        onToggleManualPitMode: () => {},
        onManualRelease: () => {},
        onClose: () => {},
      }),
    );

    expect(htmlInBox).toContain('(I → S)');
    expect(htmlInBox).toContain('(S)');
    expect(htmlInBox).not.toContain('(I → H)');

    // Live stop in pit_exit: car swapped from pitFromCompound='I' to tyreCompound='S'
    const obsInExit: PlayerObservation = {
      ...baseObs,
      cars: baseObs.cars.map((c) =>
        c.driverId === carAId
          ? {
              ...c,
              path: 'pit_exit',
              tyreCompound: 'S',
              pitFromCompound: 'I',
              pendingPitCompound: null,
              pitStops: 2,
            }
          : c,
      ),
    };

    const htmlInExit = renderToStaticMarkup(
      createElement(PitStopOverlayModal, {
        open: true,
        observation: obsInExit,
        playerDriverIds: [carAId, carBId],
        selectedDriverId: carAId,
        selectedCompounds: { [carAId]: 'H', [carBId]: 'M' },
        autoPopupEnabled: true,
        manualPitMode: true,
        waitingManualRelease: false,
        soundEnabled: false,
        onToggleAutoPopup: () => {},
        onToggleManualPitMode: () => {},
        onManualRelease: () => {},
        onClose: () => {},
      }),
    );

    expect(htmlInExit).toContain('(I → S)');
    expect(htmlInExit).not.toContain('(I → H)');
  });

  it('hands off cleanly to Car 2 via preferredPitDriverId during double-stack when Car 1 is in pit_exit and Car 2 is in pit_box', () => {
    const ctl = new GameController(hungaryBundle, 202606, 'casual');
    const baseObs = ctl.getSnapshot().observation;
    const [carAId, carBId] = baseObs.playerDriverIds;
    const carACode = baseObs.cars.find((c) => c.driverId === carAId)!.driverCode;
    const carBCode = baseObs.cars.find((c) => c.driverId === carBId)!.driverCode;

    const doubleStackObs: PlayerObservation = {
      ...baseObs,
      cars: baseObs.cars.map((c) => {
        if (c.driverId === carAId) {
          return {
            ...c,
            path: 'pit_exit',
            tyreCompound: 'S',
            pitFromCompound: 'I',
            pendingPitCompound: null,
            pitStops: 2,
          };
        }
        if (c.driverId === carBId) {
          return {
            ...c,
            path: 'pit_box',
            tyreCompound: 'I',
            pendingPitCompound: 'M',
            pitStops: 1,
          };
        }
        return c;
      }),
    };

    const htmlWithPreferred = renderToStaticMarkup(
      createElement(PitStopOverlayModal, {
        open: true,
        observation: doubleStackObs,
        playerDriverIds: [carAId, carBId],
        selectedDriverId: carAId,
        preferredPitDriverId: carBId,
        selectedCompounds: { [carAId]: 'H', [carBId]: 'H' },
        autoPopupEnabled: true,
        manualPitMode: true,
        waitingManualRelease: true,
        soundEnabled: false,
        onToggleAutoPopup: () => {},
        onToggleManualPitMode: () => {},
        onManualRelease: () => {},
        onClose: () => {},
      }),
    );

    expect(htmlWithPreferred).toContain(carBCode);
    expect(htmlWithPreferred).toContain('(I → M)');
    expect(htmlWithPreferred).not.toContain(`#${baseObs.cars.find((c) => c.driverId === carAId)!.driverNumber} ${carACode}`);
    expect(htmlWithPreferred).not.toContain('(I → H)');

    // Even when preferredPitDriverId is omitted, modal prefers the non-pit_exit car (Car 2)
    const htmlAutoPriority = renderToStaticMarkup(
      createElement(PitStopOverlayModal, {
        open: true,
        observation: doubleStackObs,
        playerDriverIds: [carAId, carBId],
        selectedDriverId: carAId,
        selectedCompounds: { [carAId]: 'H', [carBId]: 'H' },
        autoPopupEnabled: true,
        manualPitMode: true,
        waitingManualRelease: true,
        soundEnabled: false,
        onToggleAutoPopup: () => {},
        onToggleManualPitMode: () => {},
        onManualRelease: () => {},
        onClose: () => {},
      }),
    );

    expect(htmlAutoPriority).toContain(carBCode);
    expect(htmlAutoPriority).toContain('(I → M)');
  });
});

describe('R1.8 — StrategyCharts updates cleanly on same-scenario restart', () => {
  const hungaryBundle = getHist2022Hungary01Bundle();

  it('recomputes RaceTraceChart, RacePaceChart, and StintHistoryChart across same-scenario restarts with different raceGeneration / seed', () => {
    const [carAId, carBId] = hungaryBundle.scenario.playerDriverIds;

    // Run 1: advance past lap 38 completion so simulated lap & prediction update
    const ctl1 = new GameController(hungaryBundle, 1001, 'casual');
    ctl1.setSpeed(20);
    for (let i = 0; i < 60; i += 1) {
      ctl1.tick(8);
      if (ctl1.getSnapshot().observation.leaderLap > 38) break;
    }
    const obs1 = ctl1.getSnapshot().observation;
    expect(obs1.leaderLap).toBeGreaterThan(38);
    const pred1 = ctl1.getDualCarPrediction(
      obs1,
      { driverId: carAId, targetCompound: 'S' },
      { driverId: carBId, targetCompound: 'M' },
    );

    // Run 2: restart same scenario with a different seed & raceGeneration
    const ctl2 = new GameController(hungaryBundle, 2002, 'casual');
    const obs2 = ctl2.getSnapshot().observation;
    const pred2 = ctl2.getDualCarPrediction(
      obs2,
      { driverId: carAId, targetCompound: 'M' },
      { driverId: carBId, targetCompound: 'S' },
    );

    const trace1 = renderToStaticMarkup(
      createElement(RaceTraceChart, {
        observation: obs1,
        dualPrediction: pred1,
        referenceMode: 'leader',
        onChangeReferenceMode: () => {},
        raceGeneration: 1,
      }),
    );
    const trace2 = renderToStaticMarkup(
      createElement(RaceTraceChart, {
        observation: obs2,
        dualPrediction: pred2,
        referenceMode: 'leader',
        onChangeReferenceMode: () => {},
        raceGeneration: 2,
      }),
    );
    expect(trace1).toContain('data-testid="race-trace-chart"');
    expect(trace2).toContain('data-testid="race-trace-chart"');
    expect(trace1).not.toBe(trace2);

    // Also verify two distinct predictions on the exact same observation (e.g. different seed/compound) produce distinct SVG output
    const pred2Alt = ctl2.getDualCarPrediction(
      obs2,
      { driverId: carAId, targetCompound: 'S' },
      { driverId: carBId, targetCompound: 'H' },
    );
    const trace2Alt = renderToStaticMarkup(
      createElement(RaceTraceChart, {
        observation: obs2,
        dualPrediction: pred2Alt,
        referenceMode: 'leader',
        onChangeReferenceMode: () => {},
        raceGeneration: 3,
      }),
    );
    expect(trace2Alt).not.toBe(trace2);

    const pace1 = renderToStaticMarkup(
      createElement(RacePaceChart, {
        observation: obs1,
        raceGeneration: 1,
      }),
    );
    const pace2 = renderToStaticMarkup(
      createElement(RacePaceChart, {
        observation: obs2,
        raceGeneration: 2,
      }),
    );
    expect(pace1).toContain('data-testid="race-pace-chart"');
    expect(pace2).toContain('data-testid="race-pace-chart"');
    expect(pace1).not.toBe(pace2);

    const stint1 = renderToStaticMarkup(
      createElement(StintHistoryChart, {
        observation: obs1,
        raceGeneration: 1,
      }),
    );
    const stint2 = renderToStaticMarkup(
      createElement(StintHistoryChart, {
        observation: obs2,
        raceGeneration: 2,
      }),
    );
    expect(stint1).toContain('data-testid="stint-history-chart"');
    expect(stint2).toContain('data-testid="stint-history-chart"');
    expect(stint1).not.toBe(stint2);
  });
});

describe('R1.9 — lazyWithRetry & FuiOverlayErrorBoundary', () => {
  it('retries once on transient failure, throws after exhaustion, and resetAllLazyWithRetry resets cached lazy components', async () => {
    let transientAttempts = 0;
    const recovered = await loadWithRetry(async () => {
      transientAttempts += 1;
      if (transientAttempts === 1) throw new Error('transient chunk error');
      return { ok: true };
    }, 1, 0);
    expect(recovered).toEqual({ ok: true });
    expect(transientAttempts).toBe(2);

    let exhaustedAttempts = 0;
    await expect(
      loadWithRetry(async () => {
        exhaustedAttempts += 1;
        throw new Error('persistent 404');
      }, 1, 0),
    ).rejects.toThrow('persistent 404');
    expect(exhaustedAttempts).toBe(2);

    let failPhase = true;
    let calls = 0;
    const StubComp = () => createElement('div', { 'data-testid': 'lazy-ok' }, 'loaded');
    const Retryable = lazyWithRetry(
      async () => {
        calls += 1;
        if (failPhase) throw new Error('chunk expired');
        return { default: StubComp };
      },
      { retries: 1, delayMs: 0 },
    );

    // Exhaust retries first
    await expect(
      loadWithRetry(
        async () => {
          calls += 1;
          if (failPhase) throw new Error('chunk expired');
          return { default: StubComp };
        },
        1,
        0,
      ),
    ).rejects.toThrow('chunk expired');
    expect(calls).toBe(2);

    // Reset registry and flip failPhase so next attempt succeeds
    failPhase = false;
    expect(() => Retryable.reset()).not.toThrow();
    expect(() => resetAllLazyWithRetry()).not.toThrow();
    const loadedAfterReset = await loadWithRetry(
      async () => ({ default: StubComp }),
      1,
      0,
    );
    expect(loadedAfterReset.default).toBe(StubComp);
  });

  it('FuiOverlayErrorBoundary transitions into error state and clears when layerKey changes', () => {
    const errState = FuiOverlayErrorBoundary.getDerivedStateFromError(new Error('ChunkLoadError'));
    expect(errState).toEqual({ hasError: true, errorMessage: 'ChunkLoadError' });

    const resetPropsState = FuiOverlayErrorBoundary.getDerivedStateFromProps(
      { layerKey: 'radar:0', children: null, onClose: () => {} },
      { hasError: true, errorMessage: 'ChunkLoadError', prevLayerKey: 'engineering:0' },
    );
    expect(resetPropsState).toEqual({
      hasError: false,
      errorMessage: '',
      prevLayerKey: 'radar:0',
    });

    const boundary = new FuiOverlayErrorBoundary({
      layerKey: 'radar:0',
      children: createElement('div', null, 'child'),
      onClose: () => {},
    });
    boundary.state = { hasError: true, errorMessage: 'ChunkLoadError', prevLayerKey: 'radar:0' };
    const html = renderToStaticMarkup(boundary.render() as React.ReactElement);
    expect(html).toContain('data-testid="fui-layer-error"');
    expect(html).toContain('data-testid="fui-layer-retry-btn"');
    expect(html).toContain('data-testid="fui-layer-reload-btn"');
    expect(html).toContain('ChunkLoadError');
  });
});

describe('R3.1 & R3.2 — Web catalog lazy geometry & WebP hero covers', () => {
  it('omits static trackPoints from Germany entry in @pitwall/scenarios/web', () => {
    const scenarios = listScenarios();
    const germany = scenarios.find((s) => s.id === 'hist-2019-germany-01');
    expect(germany).toBeDefined();
    expect(germany!.trackPoints).toEqual([]);
    for (const s of scenarios) {
      expect(s.trackPoints).toEqual([]);
    }
  });

  it('resolves all 4 licensed hero covers to existing .webp files in apps/web/public/images/', () => {
    const ids = [
      'hist-2019-germany-01',
      'hist-2022-monaco-01',
      'hist-2022-hungary-01',
      'hist-2022-silverstone-01',
    ];
    const publicImagesDir = path.resolve(process.cwd(), 'apps/web/public/images');

    for (const id of ids) {
      const url = getRaceCoverUrl(id);
      const pres = getRacePresentation(id);
      expect(url).toMatch(/^\/images\/[a-z]+-hero\.webp$/);
      expect(pres?.image).toMatch(/^[a-z]+-hero\.webp$/);
      const filename = url!.replace('/images/', '');
      expect(fs.existsSync(path.join(publicImagesDir, filename))).toBe(true);
      const legacyJpg = filename.replace(/\.webp$/, '.jpg');
      expect(fs.existsSync(path.join(publicImagesDir, legacyJpg))).toBe(false);
    }
  });
});

describe('R3.3 — BoundedTileCache LRU eviction & exponential backoff', () => {
  function makeMockTileFactory() {
    const images: TileImageLike[] = [];
    const createImage = () => {
      const img: TileImageLike = {
        crossOrigin: null,
        onload: null,
        onerror: null,
        src: '',
        naturalWidth: 256,
      };
      images.push(img);
      return img;
    };
    return { images, createImage };
  }

  it('evicts LRU entries beyond MAX_ENTRIES = 160 and clears img.src', () => {
    let now = 1000;
    const factory = makeMockTileFactory();
    const cache = new BoundedTileCache({
      createImage: factory.createImage,
      nowMs: () => now,
    });

    expect(BoundedTileCache.MAX_ENTRIES).toBe(160);
    expect(BoundedTileCache.MAX_RETRIES).toBe(4);
    expect(BoundedTileCache.BASE_BACKOFF_MS).toBe(2000);

    for (let i = 0; i < 160; i += 1) {
      now += 1;
      cache.requestTile(`https://tile.example/${i}.png`, now);
    }
    expect(cache.size).toBe(160);

    // Refresh tile 0 so tile 1 becomes the LRU entry
    now += 1;
    cache.requestTile('https://tile.example/0.png', now);
    const tile1Entry = cache.get('https://tile.example/1.png')!;
    expect(tile1Entry.img.src).toBe('https://tile.example/1.png');

    // Inserting 161st tile evicts tile 1 (and clears its img.src), keeping tile 0
    now += 1;
    cache.requestTile('https://tile.example/160.png', now);
    expect(cache.size).toBe(160);
    expect(cache.has('https://tile.example/0.png')).toBe(true);
    expect(cache.has('https://tile.example/1.png')).toBe(false);
    expect(tile1Entry.img.src).toBe('');
    expect(tile1Entry.img.onload).toBeNull();
    expect(tile1Entry.img.onerror).toBeNull();
  });

  it('applies exponential backoff (2s -> 4s -> 8s -> 16s) after failure up to MAX_RETRIES = 4', () => {
    let now = 10_000;
    const factory = makeMockTileFactory();
    const cache = new BoundedTileCache({
      createImage: factory.createImage,
      nowMs: () => now,
    });

    const url = 'https://tile.example/flaky.png';
    const entry = cache.requestTile(url, now);
    expect(factory.images).toHaveLength(1);

    // Failure #1 -> backoff 2s (nextRetryAt = 12_000)
    entry.img.onerror?.();
    expect(entry.failed).toBe(true);
    expect(entry.nextRetryAt).toBe(12_000);

    // Before backoff expires -> no retry
    now = 11_999;
    cache.requestTile(url, now);
    expect(factory.images).toHaveLength(1);
    expect(entry.retryCount).toBe(0);

    // At +2s -> retry #1, then fail #2 -> backoff 4s
    now = 12_000;
    cache.requestTile(url, now);
    expect(factory.images).toHaveLength(2);
    expect(entry.retryCount).toBe(1);
    entry.img.onerror?.();
    expect(entry.nextRetryAt).toBe(16_000);

    // Before +4s -> no retry
    now = 15_999;
    cache.requestTile(url, now);
    expect(factory.images).toHaveLength(2);

    // At +4s -> retry #2, then fail #3 -> backoff 8s
    now = 16_000;
    cache.requestTile(url, now);
    expect(factory.images).toHaveLength(3);
    expect(entry.retryCount).toBe(2);
    entry.img.onerror?.();
    expect(entry.nextRetryAt).toBe(24_000);

    // At +8s -> retry #3, then fail #4 -> backoff 16s
    now = 24_000;
    cache.requestTile(url, now);
    expect(factory.images).toHaveLength(4);
    expect(entry.retryCount).toBe(3);
    entry.img.onerror?.();
    expect(entry.nextRetryAt).toBe(40_000);

    // At +16s -> retry #4 (MAX_RETRIES reached), then fail #5 -> no further retries allowed
    now = 40_000;
    cache.requestTile(url, now);
    expect(factory.images).toHaveLength(5);
    expect(entry.retryCount).toBe(4);
    entry.img.onerror?.();

    now = 200_000;
    cache.requestTile(url, now);
    expect(factory.images).toHaveLength(5);
    expect(entry.retryCount).toBe(4);

    // A fresh URL that succeeds resets retryCount on onload
    const okEntry = cache.requestTile('https://tile.example/recover.png', now);
    okEntry.img.onerror?.();
    now += 2000;
    cache.requestTile('https://tile.example/recover.png', now);
    expect(okEntry.retryCount).toBe(1);
    okEntry.img.onload?.();
    expect(okEntry.loaded).toBe(true);
    expect(okEntry.failed).toBe(false);
    expect(okEntry.retryCount).toBe(0);
  });
});

describe('Pit stop entry and practice', () => {
  it.each([getHist2022Monaco01Bundle(), getHist2022Hungary01Bundle()])(
    'gates live entry and labels practice in $scenario.id',
    (bundle) => {
      const base = new GameController(bundle, 202606, 'casual').getSnapshot().observation;
      const { playerDriverIds } = base;
      const [selectedDriverId] = playerDriverIds;
      function render(live: boolean) {
        return renderToStaticMarkup(createElement(PitStopOverlayModal, {
          open: true,
          observation: live ? {
            ...base,
            cars: base.cars.map((car) => car.driverId === selectedDriverId
              ? { ...car, path: 'pit_entry' as const } : car),
          } : base,
          playerDriverIds,
          selectedDriverId,
          selectedCompounds: {},
          autoPopupEnabled: true,
          manualPitMode: true,
          waitingManualRelease: false,
          soundEnabled: false,
          onToggleAutoPopup: vi.fn(),
          onToggleManualPitMode: vi.fn(),
          onManualRelease: vi.fn(),
          onClose: vi.fn(),
        }));
      }

      const live = render(true);
      expect(live).toContain('赛车刚进入维修通道入口，正在驶向本队工位…');
      expect(live).toMatch(/data-testid="pit-main-trigger-btn" disabled="">赛车正在驶入维修道…/);
      expect(live).not.toContain('data-testid="pit-demo-btn"');
      const practice = render(false);
      expect(practice).toContain('PIT BOX // 练习模式（正赛无车进站）');
      expect(practice).toContain('当前正赛无赛车进站（赛车仍在赛道上）· 可进行换胎手感练习，不影响比赛');
      expect(practice).toContain('data-testid="pit-main-trigger-btn">换胎练习（不影响正赛）');
    },
  );
});

describe('Pit stop animation physics', () => {
  const initial: PitTraffic = { x: 380, speed: 245, yOffset: 0, evading: 'none' };

  it('only accepts braking during approach from 45%', () => {
    expect(canBrake('approach', BRAKE_WINDOW_MIN_U - 0.001)).toBe(false);
    expect(canBrake('approach', BRAKE_WINDOW_MIN_U)).toBe(true);
    expect(canBrake('approach', 1)).toBe(true);
    expect(canBrake('braking', 1)).toBe(false);
  });

  it.each(['approach', 'braking', 'torque', 'release', 'exit', 'done'] as const)(
    'keeps clear traffic at the limiter during %s',
    (phase) => {
      expect(stepPitTraffic(initial, phase, 0.1, 0, getReleaseEvasion(false, initial.x))).toEqual({
        ...initial, x: 404.5,
      });
    },
  );

  it('brakes, swerves and recovers for an approaching rival', () => {
    const reaction = getReleaseEvasion(true, initial.x);
    let traffic = initial;
    for (let frame = 0; frame < 10; frame += 1) {
      const next = stepPitTraffic(traffic, 'exit', 0.05, 0.3, reaction);
      expect(next.x).toBeGreaterThan(traffic.x);
      expect(next.speed).toBeLessThan(traffic.speed);
      expect(next.speed).toBeGreaterThanOrEqual(95);
      traffic = next;
    }
    expect(traffic).toMatchObject({ evading: 'braking' });
    expect(traffic.speed).toBeCloseTo(95, 0);
    expect(traffic.yOffset).toBeCloseTo(14, 0);
    const recovered = stepPitTraffic(traffic, 'exit', 0.5, 0.66, reaction);
    expect(recovered.evading).toBe('none');
    expect(recovered.speed).toBeGreaterThan(traffic.speed);
    expect(recovered.yOffset).toBeLessThan(traffic.yOffset);
    const done = stepPitTraffic(recovered, 'done', 0.1, 1, reaction);
    expect(done.x).toBeGreaterThan(recovered.x);
    expect(done.speed).toBeGreaterThan(recovered.speed);
  });

  it('keeps an alongside rival rolling with a smaller swerve', () => {
    const alongside = { ...initial, x: 490 };
    const next = stepPitTraffic(alongside, 'exit', 0.5, 0.3, getReleaseEvasion(true, alongside.x));
    expect(next.evading).toBe('near_miss');
    expect(next.x).toBeGreaterThan(alongside.x);
    expect(next.speed).toBeGreaterThanOrEqual(195);
    expect(next.speed).toBeLessThan(245);
    expect(next.yOffset).toBeCloseTo(10, 0);
  });
});

describe('FUI asset warming', () => {
  it('deduplicates chunks, decoded images and default radar tiles per scenario', async () => {
    const sources: string[] = [];
    const decode = vi.fn(async () => {});
    vi.stubGlobal('Image', class {
      onload: (() => void) | null = null;
      naturalWidth = 256;
      decode = decode;
      set src(value: string) {
        if (value) sources.push(value);
        this.onload?.();
      }
    });

    const { REAL_MAP_TILE_CACHE, prewarmRadarTiles, getCircuitRadarGeo, getRadarTileLayout } = radarGeography;
    const warmSpy = vi.spyOn(radarGeography, 'prewarmRadarTiles');
    const [monaco, hungary] = ['hist-2022-monaco-01', 'hist-2022-hungary-01'];
    try {
      preloadFuiAssets(monaco);
      preloadFuiAssets(monaco);
      for (const load of [loadCarEngineeringModal, loadWeatherRadarModal, loadPitStopOverlayModal]) {
        expect(load()).toBe(load());
        expect(typeof (await load()).default).toBe('function');
      }
      await vi.waitFor(() => expect(warmSpy.mock.calls).toEqual([[monaco]]));
      expect(sources.filter((src) => src.startsWith('images/'))).toEqual(FUI_IMAGE_PATHS);
      expect(decode).toHaveBeenCalledTimes(6);

      const { minTx, maxTx, minTy, maxTy } = getRadarTileLayout(getCircuitRadarGeo(monaco), 35);
      const tiles = sources.filter((src) => src.startsWith('https://'));
      expect(tiles).toHaveLength(3 * (maxTx - minTx + 1) * (maxTy - minTy + 1));
      for (const service of ['Canvas/World_Dark_Gray_Base', 'World_Shaded_Relief', 'Canvas/World_Dark_Gray_Reference']) {
        const url = `https://server.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/10/${minTy}/${minTx}`;
        expect(tiles).toContain(url);
        expect(REAL_MAP_TILE_CACHE.get(url)?.loaded).toBe(true);
      }
      prewarmRadarTiles(monaco);
      expect(sources).toHaveLength(6 + tiles.length);
      preloadFuiAssets(hungary);
      preloadFuiAssets(hungary);
      await vi.waitFor(() => expect(warmSpy.mock.calls).toEqual([[monaco], [hungary]]));
      expect(sources.length).toBeGreaterThan(6 + tiles.length);
      expect(decode).toHaveBeenCalledTimes(6);
    } finally {
      REAL_MAP_TILE_CACHE.clear();
    }
  });

  it('schedules cancellable idle work with a timer fallback', () => {
    const requestIdleCallback = vi.fn(() => 7);
    const cancelIdleCallback = vi.fn();
    vi.stubGlobal('window', { requestIdleCallback, cancelIdleCallback });
    const cancelIdle = scheduleFuiPreload();
    expect(requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), { timeout: 1200 });
    cancelIdle();
    expect(cancelIdleCallback).toHaveBeenCalledWith(7);

    const setTimeout = vi.fn(() => 8);
    const clearTimeout = vi.fn();
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    const cancelTimeout = scheduleFuiPreload();
    expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), 350);
    cancelTimeout();
    expect(clearTimeout).toHaveBeenCalledWith(8);
  });
});
