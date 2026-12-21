import { useEffect, useRef, type RefObject } from 'react';
import { getTickSchedule, type GameController, type GameControllerSnapshot } from './gameController.js';

interface RaceLoopOptions {
  isPitwall: boolean;
  isLaunching: boolean;
  controllerRef: RefObject<GameController | null>;
  raceGenerationRef: RefObject<number>;
  snapshot: GameControllerSnapshot;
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

  useEffect(() => {
    if (!isPitwall || isLaunching || generation !== raceGenerationRef.current || snapshot.observation.phase !== 'finished') return;
    setPauseMenuOpen(false);
    if (finishedSaveClearedGenRef.current !== generation) {
      finishedSaveClearedGenRef.current = generation;
      void clearSave({ scenarioId: snapshot.observation.scenarioId, seed: snapshot.seed });
    }
  }, [isPitwall, isLaunching, generation, raceGenerationRef, snapshot.observation.phase,
    snapshot.observation.scenarioId, snapshot.seed, clearSave, setPauseMenuOpen]);

  // Fixed-rate playback loop with live tick timing instrumentation.
  useEffect(() => {
    if (!isPitwall || isLaunching || snapshot.paused || snapshot.observation.phase === 'finished') return;
    const controller = controllerRef.current;
    if (!controller) return;
    const schedule = getTickSchedule(snapshot.speed);
    const timer = window.setInterval(() => {
      if (controller !== controllerRef.current || generation !== raceGenerationRef.current) return;
      const t0 = performance.now();
      const nextSnap = controller.tick(schedule.stepsPerTick);
      perfStatsRef.current.lastTickMs = Math.round((performance.now() - t0) * 100) / 100;
      publishPerfStats();
      setSnapshot(nextSnap);
    }, schedule.wallIntervalMs);
    return () => window.clearInterval(timer);
  }, [isPitwall, isLaunching, generation, snapshot.paused, snapshot.speed, snapshot.observation.phase,
    controllerRef, raceGenerationRef, perfStatsRef, publishPerfStats, setSnapshot]);
}
