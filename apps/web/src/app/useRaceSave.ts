import type { SaveSlotEnvelope, TyreCompound } from '@pitwall/contracts';
import { getScenarioBundleById, SCENARIO_IDS } from '@pitwall/scenarios';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { GameController, GameControllerSnapshot } from './gameController.js';
import {
  checkSaveCompatibility,
  deleteSaveSlot,
  PRIMARY_SAVE_SLOT_ID,
  readLatestSaveSlot,
  type SaveCompatibilityResult,
  writeSaveSlot,
} from './saveManager.js';

type SaveFeedback = { kind: 'saved' | 'error'; copy: string };

interface RaceSaveOptions {
  enabled: boolean;
  isPitwall: boolean;
  isLaunching: boolean;
  controllerRef: RefObject<GameController | null>;
  raceGenerationRef: RefObject<number>;
  snapshot: GameControllerSnapshot;
  selectedCompounds: Record<string, TyreCompound>;
}

export function useRaceSave({
  enabled, isPitwall, isLaunching, controllerRef, raceGenerationRef, snapshot, selectedCompounds,
}: RaceSaveOptions) {
  const [savedEnvelope, setSavedEnvelope] = useState<SaveSlotEnvelope | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<SaveFeedback | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastAutoSavedLapRef = useRef(-1);
  const generation = raceGenerationRef.current;

  // Reads, writes and deletes share the same queue even across a race change.
  const queueSaveOperation = useCallback(<T,>(operation: () => Promise<T>) => {
    const result = saveQueueRef.current.then(operation);
    saveQueueRef.current = result.then(() => undefined, () => undefined);
    return result;
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void queueSaveOperation(async () => {
      if (!active) return;
      const slot = await readLatestSaveSlot(PRIMARY_SAVE_SLOT_ID);
      if (active) setSavedEnvelope(slot);
    });
    return () => {
      active = false;
    };
  }, [enabled, queueSaveOperation]);

  const savedSlotInfo = useMemo<{
    envelope: SaveSlotEnvelope;
    compatibility: SaveCompatibilityResult;
  } | null>(() => {
    if (!savedEnvelope || !enabled) return null;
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
  }, [savedEnvelope, enabled]);

  const persistCurrentSave = useCallback(
    async (isManual: boolean): Promise<boolean> => {
      if (!enabled || !controllerRef.current) return false;
      if (controllerRef.current.getSnapshot().observation.phase === 'finished') return false;
      const saveGeneration = raceGenerationRef.current;
      // Export synchronously, before waiting for earlier storage operations.
      const envelope = controllerRef.current.exportSaveEnvelope(PRIMARY_SAVE_SLOT_ID, selectedCompounds);
      return queueSaveOperation(async () => {
        const res = await writeSaveSlot(envelope);
        if (res.ok) setSavedEnvelope(envelope);
        if (saveGeneration !== raceGenerationRef.current) return res.ok;
        if (res.ok) {
          setLastSavedAt(envelope.summary.savedAtIso);
          if (isManual) {
            const time = new Date(envelope.summary.savedAtIso).toLocaleTimeString('zh-CN', { hour12: false });
            setSaveFeedback({ kind: 'saved', copy: `已保存 · ${time}` });
          }
        } else if (isManual) {
          setSaveFeedback({ kind: 'error', copy: '保存失败。请检查浏览器存储后重试。' });
        }
        return res.ok;
      });
    },
    [enabled, controllerRef, raceGenerationRef, selectedCompounds, queueSaveOperation],
  );

  const clearSave = useCallback((race?: { scenarioId: string; seed: number }) => {
    if (!enabled) return Promise.resolve();
    const saveGeneration = raceGenerationRef.current;
    return queueSaveOperation(async () => {
      if (race) {
        const slot = await readLatestSaveSlot(PRIMARY_SAVE_SLOT_ID);
        if (slot?.summary.scenarioId !== race.scenarioId || slot.summary.seed !== race.seed) return;
      }
      await deleteSaveSlot(PRIMARY_SAVE_SLOT_ID);
      setSavedEnvelope(null);
      if (saveGeneration === raceGenerationRef.current) {
        setLastSavedAt(null);
        setSaveFeedback(null);
      }
    });
  }, [enabled, raceGenerationRef, queueSaveOperation]);

  const resetRaceSave = useCallback((leaderLap = -1, savedAt: string | null = null) => {
    lastAutoSavedLapRef.current = leaderLap;
    setLastSavedAt(savedAt);
    setSaveFeedback(null);
  }, []);

  useEffect(() => {
    if (!enabled || !isPitwall || isLaunching || generation !== raceGenerationRef.current) return;
    const obs = snapshot.observation;
    if (obs.phase !== 'finished' && obs.leaderLap > lastAutoSavedLapRef.current && obs.revision > 0) {
      lastAutoSavedLapRef.current = obs.leaderLap;
      void persistCurrentSave(false);
    }
  }, [enabled, isPitwall, isLaunching, generation, raceGenerationRef, snapshot.observation.phase,
    snapshot.observation.leaderLap, snapshot.observation.revision, persistCurrentSave]);

  return { savedSlotInfo, saveFeedback, lastSavedAt, persistCurrentSave, clearSave, resetRaceSave };
}
