import type {
  CircuitSchema,
  DataProvenance,
  DriverProfile,
  GlobalFlag,
  Point2D,
  RacePhase,
  RulesetSchema,
  ScenarioObjective,
  SeasonSchema,
  TyreCompound,
  WeatherScheduleEvent,
} from './content.js';

export type CarPath = 'track' | 'pit_entry' | 'pit_lane' | 'pit_box' | 'pit_exit';
export type PaceMode = 'save' | 'normal' | 'push';
export type CarStatus = 'running' | 'finished' | 'retired';
export type GameDifficulty = 'casual' | 'pro';

export type CommandStatus =
  | 'accepted'
  | 'committed'
  | 'executing'
  | 'completed'
  | 'cancelled'
  | 'rejected';

export interface TyreSetState {
  setId: string;
  compound: TyreCompound;
  usedLaps: number;
  wear: number;
  available: boolean;
}

export interface ActiveTyreState {
  setId: string;
  compound: TyreCompound;
  ageLaps: number;
  wear: number;
  temperatureNorm: number; // 0..1 warmup state
}

export interface CarState {
  driverId: string;
  teamId: string;
  isPlayer: boolean;
  completedLaps: number;
  lapDistanceM: number;
  totalDistanceM: number;
  sectorIndex: 1 | 2 | 3;
  path: CarPath;
  pitProgressMs: number;
  pitTargetMs: number;
  pitEntrySimTimeMs: number | null;
  pitWaitStartedMs: number | null;
  currentLapTimeMs: number;
  lastLapMs: number | null;
  bestLapMs: number | null;
  sectorTimesMs: [number | null, number | null, number | null];
  currentSectorElapsedMs: number;
  lastSpeedMps: number;
  tyre: ActiveTyreState;
  tyreInventory: TyreSetState[];
  usedDryCompounds: TyreCompound[];
  paceMode: PaceMode;
  status: CarStatus;
  finishTimeMs: number | null;
  pitStops: number;
  totalPitLossMs: number;
  activePitCommandId: string | null;
  pendingPitCompound: TyreCompound | null;
  pendingPitSetId: string | null;
}

export interface LocalFlagState {
  sectorIndex: 1 | 2 | 3;
  flag: 'clear' | 'yellow' | 'double_yellow';
  reason?: string;
}

export interface RaceClockState {
  elapsedMs: number;
  maxRaceTimeMs: number;
  remainingMs: number;
}

export interface WeatherState {
  rainIntensity: number;
  airTempC: number;
  trackTempC: number;
  lastUpdatedMs: number;
}

export interface TrackState {
  sectorWetness: [number, number, number];
  gripLevel: number;
}

export interface TeamPitBoxState {
  occupiedByDriverId: string | null;
  queueDriverIds: string[];
}

export interface PitResourceState {
  boxes: Record<string, TeamPitBoxState>;
}

export interface RandomStreamState {
  seed: number;
  streams: Record<string, number>;
}

export type RaceCommand =
  | {
      id: string;
      driverId: string;
      issuedAtMs: number;
      type: 'BOX';
      compound: TyreCompound;
    }
  | {
      id: string;
      driverId: string;
      issuedAtMs: number;
      type: 'CANCEL_PIT';
    }
  | {
      id: string;
      driverId: string;
      issuedAtMs: number;
      type: 'SET_PACE';
      paceMode: PaceMode;
    };

export interface CommandRecord {
  commandId: string;
  driverId: string;
  type: RaceCommand['type'];
  status: CommandStatus;
  issuedAtMs: number;
  updatedAtMs: number;
  compound?: TyreCompound;
  paceMode?: PaceMode;
  reason?: string;
}

export type RaceEventType =
  | 'RACE_INITIALIZED'
  | 'COMMAND_ACCEPTED'
  | 'COMMAND_REJECTED'
  | 'COMMAND_CANCELLED'
  | 'PIT_COMMITTED'
  | 'PIT_ENTRY'
  | 'PIT_QUEUED'
  | 'PIT_SERVICE_START'
  | 'PIT_SERVICE_COMPLETE'
  | 'PIT_EXIT'
  | 'SECTOR_COMPLETED'
  | 'LAP_COMPLETED'
  | 'WEATHER_CHANGED'
  | 'CHECKERED_FLAG'
  | 'CAR_FINISHED'
  | 'RACE_FINISHED';

export interface RaceEvent {
  id: string;
  simulationTimeMs: number;
  revision: number;
  type: RaceEventType;
  driverId?: string;
  commandId?: string;
  message: string;
  payload: Record<string, unknown>;
}

export interface DiagnosticLogEntry {
  id: string;
  simulationTimeMs: number;
  revision: number;
  category: 'command' | 'pit' | 'race_control' | 'weather' | 'timing';
  commandId?: string;
  driverId?: string;
  reason: string;
  summary: string;
  details?: Record<string, unknown>;
}

export interface RaceState {
  schemaVersion: number;
  revision: number;
  simulationTimeMs: number;
  scenarioId: string;
  scenarioVersion: string;
  synthetic: boolean;
  scenarioTitle: string;
  scheduledLaps: number;
  playerTeamId: string;
  playerDriverIds: [string, string];
  phase: RacePhase;
  globalFlag: GlobalFlag;
  raceClock: RaceClockState;
  localFlags: LocalFlagState[];
  weather: WeatherState;
  track: TrackState;
  circuit: CircuitSchema;
  season: SeasonSchema;
  drivers: Record<string, DriverProfile>;
  ruleset: RulesetSchema;
  objectives: ScenarioObjective[];
  /** Authoritative external weather timeline — NEVER exposed directly to player observation */
  weatherSchedule: WeatherScheduleEvent[];
  cars: CarState[];
  pitResources: PitResourceState;
  processedCommandIds: string[];
  commandRecords: Record<string, CommandRecord>;
  eventSeq: number;
  logSeq: number;
  rngState: RandomStreamState;
  checkeredTriggered: boolean;
  leaderCompletedLaps: number;
  provenance: DataProvenance;
}

export interface CarStandingView {
  position: number;
  driverId: string;
  driverCode: string;
  driverName: string;
  driverNumber: number;
  teamId: string;
  teamName: string;
  teamShortName: string;
  teamColor: string;
  isPlayer: boolean;
  completedLaps: number;
  currentLap: number;
  sectorIndex: 1 | 2 | 3;
  path: CarPath;
  status: CarStatus;
  gapToLeaderMs: number | null;
  intervalToAheadMs: number | null;
  lapsBehindLeader: number;
  lastLapMs: number | null;
  bestLapMs: number | null;
  currentLapTimeMs: number;
  sectorTimesMs: [number | null, number | null, number | null];
  tyreCompound: TyreCompound;
  tyreAgeLaps: number;
  tyreWearPct: number;
  paceMode: PaceMode;
  pitStops: number;
  totalPitLossMs: number;
  activePitCommandId: string | null;
  pendingPitCompound: TyreCompound | null;
  canCancelPit: boolean;
  tyreInventory: TyreSetState[];
  mapPosition: Point2D;
  lapProgressNorm: number;
}

export interface RaceSummaryView {
  playerPoints: number;
  winnerDriverId: string;
  winnerName: string;
  playerResults: Array<{
    driverId: string;
    driverCode: string;
    driverName: string;
    position: number;
    points: number;
    pitStops: number;
    totalPitLossMs: number;
    finishTimeMs: number | null;
  }>;
  objectivesMet: Array<{
    id: string;
    label: string;
    met: boolean;
    detail: string;
  }>;
}

/**
 * Strictly isolated read-only player view.
 * Excludes rngState, future weatherSchedule entries, hidden rival plans, and historical future results.
 */
export interface PlayerObservation {
  schemaVersion: number;
  revision: number;
  simulationTimeMs: number;
  scenarioId: string;
  scenarioVersion: string;
  scenarioTitle: string;
  synthetic: boolean;
  phase: RacePhase;
  globalFlag: GlobalFlag;
  localFlags: LocalFlagState[];
  raceClock: RaceClockState;
  leaderLap: number;
  scheduledLaps: number;
  weather: {
    rainIntensity: number;
    airTempC: number;
    trackTempC: number;
    trendLabel: string;
  };
  track: {
    lengthM: number;
    sectorWetness: [number, number, number];
    avgWetness: number;
    gripLevel: number;
    pitCommitPointM: number;
    pitEntryM: number;
    pitExitM: number;
    trackPoints: Point2D[];
    pitPoints: Point2D[];
  };
  compounds: SeasonSchema['compounds'];
  cars: CarStandingView[];
  playerCommands: CommandRecord[];
  recentEvents: RaceEvent[];
  pitBoxStatus: TeamPitBoxState;
  objectives: ScenarioObjective[];
  summary: RaceSummaryView | null;
}

export interface StepInput {
  dtMs?: number;
  commands?: RaceCommand[];
}

export interface StepResult {
  state: RaceState;
  events: RaceEvent[];
  diagnostics: DiagnosticLogEntry[];
}

export interface AdvanceResult {
  state: RaceState;
  events: RaceEvent[];
  diagnostics: DiagnosticLogEntry[];
}

export interface CommandValidationResult {
  valid: boolean;
  reason: string;
}
