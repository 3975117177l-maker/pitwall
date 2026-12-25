import type {
  CircuitSchema,
  CornerDef,
  DataProvenance,
  DriverProfile,
  GlobalFlag,
  Point2D,
  RaceControlScheduleEvent,
  RacePhase,
  RulesetSchema,
  ScenarioObjective,
  ScenarioSchema,
  SeasonSchema,
  TyreCompound,
  WeatherScheduleEvent,
} from './content.js';

export const MINI_SECTORS_PER_SECTOR = 3;
export const MINI_SECTOR_COUNT = 3 * MINI_SECTORS_PER_SECTOR;

export type CarPath = 'track' | 'pit_entry' | 'pit_lane' | 'pit_box' | 'pit_exit';
export type PaceMode = 'save' | 'normal' | 'push';
export type ErsMode = 'harvest' | 'balanced' | 'overtake' | 'deploy';
export type FuelMode = 'save' | 'normal' | 'push';
export type TeamOrderMode = 'free' | 'hold' | 'swap';
export type CarStatus = 'running' | 'finished' | 'retired';
export type GameDifficulty = 'casual' | 'pro';
export type TrafficState = 'clean_air' | 'dirty_air' | 'blocked' | 'blue_flag_yielding';
export type SegmentPerfStatus = 'none' | 'purple' | 'green' | 'yellow';
export type SectorTimingLaps = [number | null, number | null, number | null];
export type TyreCliffRisk = 'low' | 'medium' | 'high' | 'cliff';
export type TyreThermalZone = 'cold' | 'optimal' | 'hot';
export type TyreThermalDisplayState = 'cold' | 'warming' | 'optimal' | 'hot';

export interface TyreThermalStatus {
  state: TyreThermalDisplayState;
  zone: TyreThermalZone;
  temperatureNorm: number;
  equilibriumTempNorm: number;
  /** Positive ms/lap currently lost due to cold, warming, or overheating */
  lapTimePenaltyMs: number;
  /** Extra wear percentage from overheating (0 when not hot) */
  overheatWearExtraPct: number;
  /** Estimated remaining laps to reach optimal thermal window (0 when optimal/hot) */
  warmupLapsRemaining: number;
}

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
  damagePaceLossMs?: number;
  aquaplaningRemainingMs?: number;
  aquaplaningCheckedKey?: string;
  teamId: string;
  isPlayer: boolean;
  startPosition: number;
  completedLaps: number;
  lapDistanceM: number;
  totalDistanceM: number;
  sectorIndex: 1 | 2 | 3;
  path: CarPath;
  pitProgressMs: number;
  pitTargetMs: number;
  pitProgressNorm: number;
  pitEntrySimTimeMs: number | null;
  pitWaitStartedMs: number | null;
  pitEntryPosition?: number | null;
  pitBoxServiceMs?: number | null;
  pitBoxIsSlow?: boolean;
  manualPitServiceMs?: number;
  manualPitUnsafeRelease?: boolean;
  timePenaltyMs?: number;
  currentLapTimeMs: number;
  lastLapMs: number | null;
  bestLapMs: number | null;
  sectorTimesMs: [number | null, number | null, number | null];
  bestSectorTimesMs: [number | null, number | null, number | null];
  sectorStatuses: [SegmentPerfStatus, SegmentPerfStatus, SegmentPerfStatus];
  bestMiniSectorMs: Array<number | null>;
  miniSectorStatuses: SegmentPerfStatus[];
  currentMiniSectorIndex: number;
  currentMiniSectorElapsedMs: number;
  currentSectorElapsedMs: number;
  /** Earliest track distance for which timing is available on this lap. */
  segmentTimingStartM?: number;
  miniSectorTimesMs?: Array<number | null>;
  /** Most recent measured or scenario reference split for each sector before the current lap. */
  lastLapSegments?: {
    sectorTimesMs: CarState['sectorTimesMs'];
    sectorStatuses: CarState['sectorStatuses'];
    miniSectorTimesMs: Array<number | null>;
    miniSectorStatuses: SegmentPerfStatus[];
    /** Null denotes a scenario reference. Absent in saves that recorded just the previous lap. */
    sectorLaps?: SectorTimingLaps;
  };
  lastSpeedMps: number;
  tyre: ActiveTyreState;
  tyreInventory: TyreSetState[];
  usedDryCompounds: TyreCompound[];
  paceMode: PaceMode;
  ersMode: ErsMode;
  ersEnergyPct: number;
  ersLapDeployPct: number;
  ersDeploying: boolean;
  drsEligible: boolean;
  drsActive: boolean;
  drsEligibleZoneIds: string[];
  fuelMode: FuelMode;
  fuelRemainingKg: number;
  fuelBurnPerLapKg: number;
  fuelDeltaLaps: number;
  teamOrder: TeamOrderMode;
  status: CarStatus;
  retirementReason?: string | null;
  finishTimeMs: number | null;
  pitStops: number;
  totalPitLossMs: number;
  isOutLap: boolean;
  pitCallIssuedAtMs?: number | null;
  activePitCommandId: string | null;
  pendingPitCompound: TyreCompound | null;
  pendingPitSetId: string | null;
  pitFromCompound?: TyreCompound | null;
  lapTimingInvalidated?: boolean;
  hadNeutralizationThisLap?: boolean;
  trafficState: TrafficState;
  blockedByDriverId: string | null;
  trafficTimeLostMs: number;
  overtakesCompleted: number;
  blueFlagActive: boolean;
  lastRivalDecisionMs: number;
  lastRivalContextSig?: string;
  cliffWarnedThisStint: boolean;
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
  totalElapsedMs: number;
  maxTotalElapsedMs: number | null;
  totalRemainingMs: number | null;
}

export type FinishReason = 'scheduled_laps' | 'race_clock_limit' | 'total_clock_limit';

export interface LapPositionSnapshot {
  lap: number;
  positions: Record<string, number>;
  compounds: Record<string, TyreCompound>;
  source?: 'historical_pre_takeover' | 'simulated';
}

export interface PitStopRecord {
  driverId: string;
  driverCode: string;
  lap: number;
  simulationTimeMs: number;
  fromCompound: TyreCompound;
  toCompound: TyreCompound;
  pitLossMs: number;
  serviceMs?: number;
  isSlowStop?: boolean;
  penaltyMs?: number;
  unsafeRelease?: boolean;
  queueWaitMs: number;
  positionBefore: number;
  positionAfter: number;
  wasRedFlagSwap?: boolean;
  source?: 'historical_pre_takeover' | 'simulated';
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
  rubberLevel: number;
}

export interface TeamPitBoxState {
  occupiedByDriverId: string | null;
  queueDriverIds: string[];
  boxReadyAtMs?: number;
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
      source?: 'player' | 'rival';
    }
  | {
      id: string;
      driverId: string;
      issuedAtMs: number;
      type: 'CANCEL_PIT';
      source?: 'player' | 'rival';
    }
  | {
      id: string;
      driverId: string;
      issuedAtMs: number;
      type: 'SET_PACE';
      paceMode: PaceMode;
      source?: 'player' | 'rival';
    }
  | {
      id: string;
      driverId: string;
      issuedAtMs: number;
      type: 'SET_ERS';
      ersMode: ErsMode;
      source?: 'player' | 'rival';
    }
  | {
      id: string;
      driverId: string;
      issuedAtMs: number;
      type: 'SET_FUEL';
      fuelMode: FuelMode;
      source?: 'player' | 'rival';
    }
  | {
      id: string;
      driverId: string;
      issuedAtMs: number;
      type: 'SET_TEAM_ORDER';
      teamOrder: TeamOrderMode;
      source?: 'player' | 'rival';
    }
  | {
      id: string;
      driverId: string;
      issuedAtMs: number;
      type: 'COMPLETE_MANUAL_PIT';
      serviceMs: number;
      unsafeRelease?: boolean;
      source?: 'player';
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
  ersMode?: ErsMode;
  fuelMode?: FuelMode;
  teamOrder?: TeamOrderMode;
  serviceMs?: number;
  unsafeRelease?: boolean;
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
  | 'PIT_STOP_ISSUE'
  | 'PIT_EXIT'
  | 'SECTOR_COMPLETED'
  | 'LAP_COMPLETED'
  | 'WEATHER_CHANGED'
  | 'LOCAL_FLAG_CHANGED'
  | 'GLOBAL_PHASE_CHANGED'
  | 'RULE_WARNING'
  | 'OVERTAKE_COMPLETED'
  | 'BLUE_FLAG_YIELD'
  | 'TEAM_ORDER_UPDATED'
  | 'TEAM_ORDER_SWAP_COMPLETED'
  | 'CAR_RETIRED'
  | 'SC_RESTART'
  | 'RIVAL_PIT_DECISION'
  | 'TYRE_CLIFF_WARNING'
  | 'AQUAPLANING'
  | 'CHECKERED_FLAG'
  | 'CAR_FINISHED'
  | 'RACE_FINISHED';

export interface RaceEvent {
  id: string;
  seq: number;
  priority: number;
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
  category: 'command' | 'pit' | 'race_control' | 'weather' | 'timing' | 'rules' | 'traffic' | 'rival';
  commandId?: string;
  driverId?: string;
  reason: string;
  summary: string;
  details?: Record<string, unknown>;
}

export interface ObservedLapRecord {
  lap: number;
  driverId: string;
  driverCode: string;
  lapTimeMs: number;
  cumulativeTimeMs: number;
  compound: TyreCompound;
  setId: string;
  tyreAgeLaps: number;
  position: number;
  isPitLap: boolean;
  isOutLap: boolean;
  hadNeutralization: boolean;
  isValidCleanLap: boolean;
  source: 'historical_pre_takeover' | 'takeover_snapshot' | 'simulated';
}

export interface ObservedStintRecord {
  driverId: string;
  driverCode: string;
  stintIndex: number;
  setId: string;
  compound: TyreCompound;
  startLap: number;
  endLap: number;
  isActive: boolean;
  isRedFlagSwap: boolean;
  startedBeforeTakeover: boolean;
  dataSource?: 'historical_pre_takeover' | 'simulated';
  cleanLapCount: number;
  avgCleanLapMs: number | null;
}

export interface ObservedFlagSpan {
  type: 'vsc' | 'sc' | 'red_flag';
  startLap: number;
  endLap: number;
  isActive: boolean;
  label?: string;
}

export interface LiveTelemetryHistory {
  takeoverLap: number;
  observedUpToLap: number;
  referenceBaselineLapMs: number;
  completedLaps: ObservedLapRecord[];
  stints: ObservedStintRecord[];
  flagSpans: ObservedFlagSpan[];
}

export interface RaceState {
  schemaVersion: number;
  revision: number;
  simulationTimeMs: number;
  scenarioId: string;
  scenarioVersion: string;
  synthetic: boolean;
  licenseStatus: 'synthetic-internal' | 'licensed' | 'pending';
  provenanceNote: string;
  scenarioTitle: string;
  scheduledLaps: number;
  playerTeamId: string;
  playerDriverIds: [string, string];
  phase: RacePhase;
  globalFlag: GlobalFlag;
  raceClock: RaceClockState;
  redFlagPausedClockMs: number;
  localFlags: LocalFlagState[];
  weather: WeatherState;
  track: TrackState;
  circuit: CircuitSchema;
  season: SeasonSchema;
  drivers: Record<string, DriverProfile>;
  ruleset: RulesetSchema;
  objectives: ScenarioObjective[];
  /** Authoritative external weather timeline — NEVER exposed directly to observations */
  weatherSchedule: WeatherScheduleEvent[];
  /** Authoritative race control schedule — NEVER exposed directly to observations */
  raceControlSchedule: RaceControlScheduleEvent[];
  appliedRaceControlEventIds: string[];
  incidentConfig?: ScenarioSchema['incidentConfig'];
  /** Authoritative hidden rival command queue — NEVER exposed to player observation */
  rivalPendingCommands: RaceCommand[];
  cars: CarState[];
  pitResources: PitResourceState;
  processedCommandIds: string[];
  commandRecords: Record<string, CommandRecord>;
  eventSeq: number;
  logSeq: number;
  rngState: RandomStreamState;
  checkeredTriggered: boolean;
  finishReason: FinishReason | null;
  leaderCompletedLaps: number;
  evaluatedOvertakeIds: string[];
  evaluatedBlueFlagIds: string[];
  activeIncident?: {
    id: string;
    driverId: string;
    sectorIndex: 1 | 2 | 3;
    severity: 'yellow' | 'vsc' | 'sc' | 'red_flag';
    stage: 'yellow' | 'vsc' | 'sc' | 'red_flag' | 'clearing';
    startedAtMs: number;
    nextTransitionAtMs: number;
    reason: string;
  } | null;
  evaluatedIncidentLaps?: number[];
  redFlagCount?: number;
  lastSevereIncidentLap?: number;
  sessionBestSectorMs: [number | null, number | null, number | null];
  segmentTimingVersion?: 1;
  sessionBestMiniSectorMs: Array<number | null>;
  sessionBestLapMs: number | null;
  lapHistory: LapPositionSnapshot[];
  pitStopRecords: PitStopRecord[];
  liveTelemetry: LiveTelemetryHistory;
  /** Internal reference benchmark/historical result — NEVER exposed until phase === 'finished' */
  postRaceReference?: ScenarioSchema['historicalReference'];
  provenance: DataProvenance;
}

export interface CarStandingView {
  position: number;
  startPosition: number;
  positionDelta: number;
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
  retirementReason?: string | null;
  gapToLeaderMs: number | null;
  intervalToAheadMs: number | null;
  lapsBehindLeader: number;
  lapsDownDisplay: string | null;
  lastLapMs: number | null;
  bestLapMs: number | null;
  currentLapTimeMs: number;
  sectorTimesMs: [number | null, number | null, number | null];
  sectorStatuses: [SegmentPerfStatus, SegmentPerfStatus, SegmentPerfStatus];
  miniSectorStatuses: SegmentPerfStatus[];
  /** Lap shared by the time and mini-sector statuses within each group. Null denotes a scenario reference. */
  sectorTimingLaps?: SectorTimingLaps;
  tyreCompound: TyreCompound;
  tyreAgeLaps: number;
  tyreWearPct: number;
  tyreTemperatureNorm: number;
  tyreCliffRisk: TyreCliffRisk;
  damagePaceLossMs?: number;
  timePenaltyMs?: number;
  aquaplaningRemainingMs?: number;
  aquaplaningCheckedKey?: string;
  isOutLap: boolean;
  usedDryCompounds: TyreCompound[];
  paceMode: PaceMode;
  ersMode: ErsMode;
  ersEnergyPct: number;
  ersLapDeployPct: number;
  ersDeploying: boolean;
  drsEligible: boolean;
  drsActive: boolean;
  fuelMode: FuelMode;
  fuelRemainingKg: number;
  fuelBurnPerLapKg: number;
  fuelDeltaLaps: number;
  teamOrder: TeamOrderMode;
  pitStops: number;
  totalPitLossMs: number;
  pitProgressNorm: number;
  pitCallReadiness?: 'ready' | 'hurried' | 'next_lap';
  pitCrewEstimatedPenaltyMs?: number;
  pitBoxServiceMs?: number | null;
  pitBoxIsSlow?: boolean;
  pitFromCompound?: TyreCompound | null;
  pitEntryPosition?: number | null;
  pitProgressMs?: number;
  pitTargetMs?: number;
  pitEntrySimTimeMs?: number | null;
  pitWaitStartedMs?: number | null;
  pitCallIssuedAtMs?: number | null;
  activePitCommandId: string | null;
  pendingPitCompound: TyreCompound | null;
  canCancelPit: boolean;
  tyreInventory: TyreSetState[];
  mapPosition: Point2D;
  lapProgressNorm: number;
  trafficState: TrafficState;
  blueFlagActive: boolean;
  overtakesCompleted: number;
  trafficTimeLostMs: number;
}

export interface RaceSummaryView {
  playerPoints: number;
  winnerDriverId: string;
  winnerName: string;
  finishReason: FinishReason;
  completedLeaderLaps: number;
  scheduledLaps: number;
  playerResults: Array<{
    driverId: string;
    driverCode: string;
    driverName: string;
    startPosition: number;
    position: number;
    points: number;
    pitStops: number;
    totalPitLossMs: number;
    finishTimeMs: number | null;
    dryCompoundRuleMet: boolean;
    overtakesCompleted: number;
    trafficTimeLostMs: number;
  }>;
  objectivesMet: Array<{
    id: string;
    label: string;
    met: boolean;
    detail: string;
  }>;
  lapHistory: LapPositionSnapshot[];
  pitStopRecords: PitStopRecord[];
  referenceComparison?: ScenarioSchema['historicalReference'];
}

export const ENGINE_VERSION = '0.6.0';
export const SAVE_FORMAT_VERSION = 1;

export interface SaveSlotSummary {
  slotId: string;
  saveFormatVersion: number;
  engineVersion: string;
  scenarioId: string;
  scenarioTitle: string;
  scenarioVersion: string;
  rulesetVersion: string;
  circuitVersion: string;
  contentHash: string;
  fixedStepMs: number;
  seed: number;
  difficulty: GameDifficulty;
  leaderLap: number;
  scheduledLaps: number;
  playerPosSummary: string;
  phase: RacePhase;
  savedAtIso: string;
  synthetic: boolean;
}

export interface SaveSlotEnvelope {
  summary: SaveSlotSummary;
  state: RaceState;
  commandCounter: number;
  autoPauseOnCritical: boolean;
  selectedCompounds: Record<string, TyreCompound>;
  radioMessages: Array<{
    id: string;
    simulationTimeMs: number;
    severity: 'critical' | 'high' | 'strategic';
    category: 'race_control' | 'player' | 'rival';
    tag: string;
    message: string;
    dedupeKey: string;
  }>;
  lastActionByDriver: Record<string, { text: string; tone: 'ok' | 'warn'; atMs: number }>;
}

/**
 * Strictly isolated read-only player view.
 * Excludes rngState, future weatherSchedule, future raceControlSchedule, rivalPendingCommands, and historicalReference.
 */
export interface PlayerObservation {
  schemaVersion: number;
  revision: number;
  simulationTimeMs: number;
  scenarioId: string;
  scenarioVersion: string;
  scenarioTitle: string;
  playerDriverIds: [string, string];
  synthetic: boolean;
  licenseStatus: 'synthetic-internal' | 'licensed' | 'pending';
  provenanceNote: string;
  phase: RacePhase;
  globalFlag: GlobalFlag;
  localFlags: LocalFlagState[];
  raceClock: RaceClockState;
  leaderLap: number;
  scheduledLaps: number;
  mandatoryDryCompounds: number;
  allowFreeTyreChangeUnderRedFlag: boolean;
  weather: {
    rainIntensity: number;
    airTempC: number;
    trackTempC: number;
    trendLabel: string;
  };
  weatherForecast: {
    horizonMin: number;
    rainTrend: 'drying' | 'steady' | 'wetting';
    rainRangePct: [number, number];
    note: string;
    provenance: 'forecast';
  };
  track: {
    lengthM: number;
    sectorWetness: [number, number, number];
    avgWetness: number;
    gripLevel: number;
    rubberLevel: number;
    pitCommitPointM: number;
    pitEntryM: number;
    pitExitM: number;
    trackPoints: Point2D[];
    pitPoints: Point2D[];
    corners: CornerDef[];
    drsEnabled: boolean;
    drsDisabledReason: string | null;
    drsZones: Array<{
      id: string;
      label: string;
      startM: number;
      endM: number;
      detectionPointM: number;
    }>;
  };
  compounds: SeasonSchema['compounds'];
  cars: CarStandingView[];
  playerCommands: CommandRecord[];
  recentEvents: RaceEvent[];
  pitBoxStatus: TeamPitBoxState;
  objectives: ScenarioObjective[];
  liveTelemetry: LiveTelemetryHistory;
  summary: RaceSummaryView | null;
}

/**
 * Strictly isolated observation view for a rival/AI strategist.
 * Never exposes player's unexecuted pit commands, future schedules, rngState, or historicalReference.
 */
export interface RivalObservation {
  revision: number;
  simulationTimeMs: number;
  driverId: string;
  phase: RacePhase;
  globalFlag: GlobalFlag;
  localFlags: LocalFlagState[];
  leaderLap: number;
  scheduledLaps: number;
  mandatoryDryCompounds: number;
  allowFreeTyreChangeUnderRedFlag: boolean;
  weather: {
    rainIntensity: number;
    trackTempC: number;
    avgWetness: number;
  };
  ownCar: {
    position: number;
    completedLaps: number;
    lapDistanceM: number;
    path: CarPath;
    tyreCompound: TyreCompound;
    tyreWearPct: number;
    tyreTemperatureNorm: number;
    usedDryCompounds: TyreCompound[];
    tyreInventory: TyreSetState[];
    pitStops: number;
  };
  publicStandings: Array<{
    position: number;
    driverId: string;
    teamId: string;
    completedLaps: number;
    tyreCompound: TyreCompound;
    pitStops: number;
    path: CarPath;
    gapToLeaderMs: number | null;
  }>;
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
