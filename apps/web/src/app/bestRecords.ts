import type { GameDifficulty, PlayerObservation } from '@pitwall/contracts';
import { formatSharePosition } from './resultShare.js';

export const BEST_RECORDS_STORAGE_KEY = 'pitwall_best_records_v1';

export interface ScenarioBestRecord {
  scenarioId: string;
  scenarioVersion: string;
  difficulty: GameDifficulty;
  playerPoints: number;
  bestFinishPos: number;
  playerFinishSummary: string;
  objectivesMetCount: number;
  objectivesTotal: number;
  seed: number;
  achievedAtIso: string;
}

export type BestRecordsMap = Record<string, ScenarioBestRecord>;

export function bestRecordKey(
  scenarioId: string,
  scenarioVersion: string,
  difficulty: GameDifficulty,
): string {
  return `${scenarioId}::${scenarioVersion}::${difficulty}`;
}

function isValidBestRecord(raw: unknown): raw is ScenarioBestRecord {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Record<string, unknown>;
  return (
    typeof r.scenarioId === 'string' &&
    r.scenarioId.length > 0 &&
    typeof r.scenarioVersion === 'string' &&
    r.scenarioVersion.length > 0 &&
    (r.difficulty === 'casual' || r.difficulty === 'pro') &&
    typeof r.playerPoints === 'number' &&
    Number.isFinite(r.playerPoints) &&
    typeof r.bestFinishPos === 'number' &&
    Number.isFinite(r.bestFinishPos) &&
    r.bestFinishPos >= 1 &&
    typeof r.playerFinishSummary === 'string' &&
    typeof r.objectivesMetCount === 'number' &&
    Number.isFinite(r.objectivesMetCount) &&
    typeof r.objectivesTotal === 'number' &&
    Number.isFinite(r.objectivesTotal) &&
    typeof r.seed === 'number' &&
    Number.isFinite(r.seed) &&
    typeof r.achievedAtIso === 'string'
  );
}

export function sanitizeBestRecords(raw: unknown): BestRecordsMap {
  if (!raw || typeof raw !== 'object') return {};
  const result: BestRecordsMap = {};
  for (const value of Object.values(raw as Record<string, unknown>)) {
    if (!isValidBestRecord(value)) continue;
    const key = bestRecordKey(value.scenarioId, value.scenarioVersion, value.difficulty);
    const existing = result[key];
    if (!existing || isBetterBestRecord(value, existing)) {
      result[key] = value;
    }
  }
  return result;
}

export function isBetterBestRecord(
  candidate: ScenarioBestRecord,
  current: ScenarioBestRecord,
): boolean {
  if (candidate.playerPoints !== current.playerPoints) {
    return candidate.playerPoints > current.playerPoints;
  }
  if (candidate.objectivesMetCount !== current.objectivesMetCount) {
    return candidate.objectivesMetCount > current.objectivesMetCount;
  }
  if (candidate.bestFinishPos !== current.bestFinishPos) {
    return candidate.bestFinishPos < current.bestFinishPos;
  }
  return false;
}

export function loadBestRecords(): BestRecordsMap {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(BEST_RECORDS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeBestRecords(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function saveBestRecords(records: BestRecordsMap): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(BEST_RECORDS_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore private-mode or quota errors cleanly
  }
}

export function buildBestRecordFromObservation(
  observation: PlayerObservation,
  scenarioVersion: string,
  seed: number,
  difficulty: GameDifficulty,
  achievedAtIso: string = new Date().toISOString(),
): ScenarioBestRecord | null {
  if (observation.phase !== 'finished' || !observation.summary) return null;
  const summary = observation.summary;
  const statusByDriver = new Map(observation.cars.map((car) => [car.driverId, car.status]));
  const playerResults = summary.playerResults;
  const bestFinishPos = playerResults.reduce(
    (best, car) => Math.min(best, car.position),
    Number.POSITIVE_INFINITY,
  );
  const playerFinishSummary = playerResults
    .map((car) => `${car.driverCode} ${formatSharePosition(car.position, statusByDriver.get(car.driverId))}`)
    .join(' / ');
  const objectivesMetCount = summary.objectivesMet.filter((obj) => obj.met).length;

  return {
    scenarioId: observation.scenarioId,
    scenarioVersion,
    difficulty,
    playerPoints: summary.playerPoints,
    bestFinishPos: Number.isFinite(bestFinishPos) ? bestFinishPos : 20,
    playerFinishSummary,
    objectivesMetCount,
    objectivesTotal: summary.objectivesMet.length,
    seed,
    achievedAtIso,
  };
}

export function mergeBestRecord(
  currentMap: BestRecordsMap,
  candidate: ScenarioBestRecord,
): { records: BestRecordsMap; isNewBest: boolean } {
  const key = bestRecordKey(candidate.scenarioId, candidate.scenarioVersion, candidate.difficulty);
  const existing = currentMap[key];
  if (existing && !isBetterBestRecord(candidate, existing)) {
    return { records: currentMap, isNewBest: false };
  }
  return {
    records: {
      ...currentMap,
      [key]: candidate,
    },
    isNewBest: true,
  };
}

export function recordFinishedRaceBest(
  currentMap: BestRecordsMap,
  observation: PlayerObservation,
  scenarioVersion: string,
  seed: number,
  difficulty: GameDifficulty,
): { records: BestRecordsMap; isNewBest: boolean } {
  const candidate = buildBestRecordFromObservation(observation, scenarioVersion, seed, difficulty);
  if (!candidate) return { records: currentMap, isNewBest: false };
  const merged = mergeBestRecord(currentMap, candidate);
  if (merged.isNewBest) {
    saveBestRecords(merged.records);
  }
  return merged;
}

export function getBestRecordForScenario(
  records: BestRecordsMap,
  scenarioId: string,
  scenarioVersion?: string,
  difficulty?: GameDifficulty,
): ScenarioBestRecord | null {
  let best: ScenarioBestRecord | null = null;
  for (const record of Object.values(records)) {
    if (record.scenarioId !== scenarioId) continue;
    if (scenarioVersion && record.scenarioVersion !== scenarioVersion) continue;
    if (difficulty && record.difficulty !== difficulty) continue;
    if (!best || isBetterBestRecord(record, best)) {
      best = record;
    }
  }
  return best;
}
