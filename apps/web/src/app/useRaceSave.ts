import type { SaveSlotEnvelope, TyreCompound } from '@pitwall/contracts';
import { getScenarioBundleById, SCENARIO_IDS } from '@pitwall/scenarios';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { GameController, GameControllerSnapshot } from './gameController.js';
import {
  checkSaveCompatibility,
  clearAllSaveSlots,
  deleteSaveSlot,
  getScenarioSaveSlotId,
  PRIMARY_SAVE_SLOT_ID,
  readAllSaveSlots,
  type SaveCompatibilityResult,
  writeSaveSlot,
} from './saveManager.js';

type SaveFeedback = { kind: 'saved' | 'error'; copy: string };

export interface SavedSlotEntry {
  envelope: SaveSlotEnvelope;
  compatibility: SaveCompatibilityResult;
}

interface RaceSaveOptions {
  enabled: boolean;
  isPitwall: boolean;
  isLaunching: boolean;
  controllerRef: RefObject<GameController | null>;
  raceGenerationRef: RefObject<number>;
  snapshot: GameControllerSnapshot;
  selectedCompounds: Record<string, TyreCompound>;
}

function evaluateSlotCompatibility(envelope: SaveSlotEnvelope): SaveCompatibilityResult {
  let targetBundle: ReturnType<typeof getScenarioBundleById> | null = null;
  if (SCENARIO_IDS.includes(envelope.summary.scenarioId)) {
    try {
      targetBundle = getScenarioBundleById(envelope.summary.scenarioId);
    } catch {
      targetBundle = null;
    }
  }
  return checkSaveCompatibility(envelope.summary, targetBundle);
}

export function useRaceSave({
  enabled, isPitwall, isLaunching, controllerRef, raceGenerationRef, snapshot, selectedCompounds,
}: RaceSaveOptions) {
  const [savedEnvelopes, setSavedEnvelopes] = useState<SaveSlotEnvelope[]>([]);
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
      const slots = await readAllSaveSlots();
      if (active) setSavedEnvelopes(slots);
    });
    return () => {
      active = false;
    };
  }, [enabled, queueSaveOperation]);

  const savedSlotEntries = useMemo<SavedSlotEntry[]>(() => {
    if (!enabled || savedEnvelopes.length === 0) return [];
    return savedEnvelopes.map((envelope) => ({
      envelope,
      compatibility: evaluateSlotCompatibility(envelope),
    }));
  }, [savedEnvelopes, enabled]);

  const savedSlotInfo = savedSlotEntries[0] ?? null;

  const savedSlotByScenarioId = useMemo<Record<string, SavedSlotEntry>>(() => {
    const map: Record<string, SavedSlotEntry> = {};
    for (const entry of savedSlotEntries) {
      const id = entry.envelope.summary.scenarioId;
      if (!(id in map)) {
        map[id] = entry;
      }
    }
    return map;
  }, [savedSlotEntries]);

  const persistCurrentSave = useCallback(
    async (isManual: boolean): Promise<boolean> => {
      if (!enabled || !controllerRef.current) return false;
      const currentSnapshot = controllerRef.current.getSnapshot();
      if (currentSnapshot.observation.phase === 'finished') return false;
      const saveGeneration = raceGenerationRef.current;
      const scenarioId = currentSnapshot.observation.scenarioId;
      const slotId = getScenarioSaveSlotId(scenarioId);
      // Export synchronously, before waiting for earlier storage operations.
      const envelope = controllerRef.current.exportSaveEnvelope(slotId, selectedCompounds);
      return queueSaveOperation(async () => {
        const res = await writeSaveSlot(envelope);
        if (res.ok) {
          // Clean up any legacy autosave_latest belonging to the same scenario to avoid duplicate entries.
          const currentSlots = await readAllSaveSlots();
          const legacySameScenario = currentSlots.find(
            (slot) =>
              slot.summary.slotId === PRIMARY_SAVE_SLOT_ID &&
              slot.summary.scenarioId === scenarioId,
          );
          if (legacySameScenario) {
            await deleteSaveSlot(PRIMARY_SAVE_SLOT_ID);
          }
          setSavedEnvelopes(await readAllSaveSlots());
        }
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

  const clearSave = useCallback(
    (target?: { scenarioId: string; seed: number } | { slotId: string }) => {
      if (!enabled) return Promise.resolve();
      const saveGeneration = raceGenerationRef.current;
      return queueSaveOperation(async () => {
        if (!target) {
          await clearAllSaveSlots();
          setSavedEnvelopes([]);
          if (saveGeneration === raceGenerationRef.current) {
            setLastSavedAt(null);
            setSaveFeedback(null);
          }
          return;
        }
        if ('slotId' in target) {
          await deleteSaveSlot(target.slotId);
          setSavedEnvelopes(await readAllSaveSlots());
          if (saveGeneration === raceGenerationRef.current) {
            setLastSavedAt(null);
            setSaveFeedback(null);
          }
          return;
        }
        const slots = await readAllSaveSlots();
        const matching = slots.filter(
          (slot) =>
            slot.summary.scenarioId === target.scenarioId &&
            slot.summary.seed === target.seed,
        );
        if (matching.length === 0) return;
        for (const slot of matching) {
          await deleteSaveSlot(slot.summary.slotId);
        }
        setSavedEnvelopes(await readAllSaveSlots());
        if (saveGeneration === raceGenerationRef.current) {
          setLastSavedAt(null);
          setSaveFeedback(null);
        }
      });
    },
    [enabled, raceGenerationRef, queueSaveOperation],
  );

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

  return {
    savedSlotInfo,
    savedSlotEntries,
    savedSlotByScenarioId,
    saveFeedback,
    lastSavedAt,
    persistCurrentSave,
    clearSave,
    resetRaceSave,
  };
}
