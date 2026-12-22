import { useEffect, useRef, type RefObject } from 'react';
import { getTickSchedule, type GameController, type GameControllerSnapshot } from './gameController.js';

interface RaceLoopOptions {
  isPitwall: boolean;
  isLaunching: boolean;
  controllerRef: RefObject<GameController | null>;
  raceGenerationRef: RefObject<number>;
  snapshot: GameControllerSnapshot | null;
  setSnapshot: (snapshot: GameControllerSnapshot) => void;
  perfStatsRef: RefObject<NonNullable<Window['__pitwallPerf']>>;
  publishPerfStats: () => void;
  clearSave: (race: { scenarioId: string; seed: number }) => Promise<void>;
  setPauseMenuOpen: (open: boolean) => void;
}

export function useRaceLoop({
  isPitwall, isLaunching, controllerRef, raceGenerationRef, snapshot, setSnapshot,
  perfStatsRef, publishPerfStats, clearSave, setPauseMenuOpen,
}: RaceLoopOptions) {
  const finishedSaveClearedGenRef = useRef(-1);
  const generation = raceGenerationRef.current;
  const obsPhase = snapshot?.observation.phase ?? null;
  const obsScenarioId = snapshot?.observation.scenarioId ?? null;
  const snapshotSeed = snapshot?.seed ?? 0;
  const snapshotPaused = snapshot?.paused ?? true;
  const snapshotSpeed = snapshot?.speed ?? 1;

  useEffect(() => {
    if (!isPitwall || isLaunching || generation !== raceGenerationRef.current || obsPhase !== 'finished' || !obsScenarioId) return;
    setPauseMenuOpen(false);
    if (finishedSaveClearedGenRef.current !== generation) {
      finishedSaveClearedGenRef.current = generation;
      void clearSave({ scenarioId: obsScenarioId, seed: snapshotSeed });
    }
  }, [isPitwall, isLaunching, generation, raceGenerationRef, obsPhase, obsScenarioId, snapshotSeed, clearSave, setPauseMenuOpen]);

  // Fixed-rate playback loop with live tick timing instrumentation.
  useEffect(() => {
    if (!isPitwall || isLaunching || snapshotPaused || !obsPhase || obsPhase === 'finished') return;
    const controller = controllerRef.current;
    if (!controller) return;
    const schedule = getTickSchedule(snapshotSpeed);
    const timer = window.setInterval(() => {
      if (controller !== controllerRef.current || generation !== raceGenerationRef.current) return;
      const t0 = performance.now();
      const nextSnap = controller.tick(schedule.stepsPerTick);
      perfStatsRef.current.lastTickMs = Math.round((performance.now() - t0) * 100) / 100;
      publishPerfStats();
      setSnapshot(nextSnap);
    }, schedule.wallIntervalMs);
    return () => window.clearInterval(timer);
  }, [isPitwall, isLaunching, generation, snapshotPaused, snapshotSpeed, obsPhase,
    controllerRef, raceGenerationRef, perfStatsRef, publishPerfStats, setSnapshot]);
}
