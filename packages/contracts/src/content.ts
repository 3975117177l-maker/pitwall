export type DataProvenance = 'synthetic' | 'observed' | 'estimated' | 'simulated' | 'forecast';

export type TyreCompound = 'S' | 'M' | 'H' | 'I' | 'W';
export type TyreCategory = 'dry' | 'wet';

export type GlobalFlag = 'green' | 'yellow' | 'sc' | 'vsc' | 'red' | 'checkered';
export type RacePhase = 'running' | 'safety_car' | 'vsc' | 'red_flag' | 'finished';

export type RuleCapability =
  | 'pit_stop_basic'
  | 'tyre_compounds'
  | 'flag_states_basic'
  | 'race_clock'
  | 'local_yellow_flags'
  | 'safety_car'
  | 'virtual_safety_car'
  | 'red_flag_restart'
  | 'overtaking_traffic'
  | 'blue_flag_lapping'
  | 'rival_strategy_ai'
  | 'pit_rejoin_prediction'
  | 'team_orders'
  | 'dynamic_incidents'
  | 'pit_crew_readiness'
  | 'wet_slick_aquaplaning'
  | 'refueling_2008';

export interface EntityRef {
  id: string;
  version: string;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface CornerDef {
  number: number;
  name: string;
  distanceM: number;
}

export interface SectorDef {
  index: 1 | 2 | 3;
  startM: number;
  endM: number;
}

export interface PitLaneDef {
  entryM: number;
  exitM: number;
  commitPointM: number;
  laneLengthM: number;
  baseTransitMs: number;
  baseServiceMs: number;
  crewPrepLeadMs?: number;
  unpreparedStopMaxPenaltyMs?: number;
  /** Estimate rival opportunity cost from the authored entry/exit geometry and phase pace. */
  rivalPitLossModel?: 'track_bypass';
  doubleStackResetMs?: number;
  normalSigmaMs?: number;
  slowStopProb?: number;
  severeStopProb?: number;
}

export interface OvertakingZoneDef {
  id: string;
  startM: number;
  endM: number;
  /** 0 (impossible) to 1 (very easy) */
  difficulty: number;
  /** Whether this overtaking zone acts as a DRS zone (defaults to true unless explicitly false) */
  drs?: boolean;
  /** Optional display label for the DRS zone (e.g. "DRS 1", "DRS 2") */
  drsLabel?: string;
  /** Optional DRS detection point distance in meters (defaults to startM - 180m) */
  detectionPointM?: number;
}

export interface SectorTraitWeights {
  power: number;
  aero: number;
  traction: number;
}

export interface CircuitSchema {
  schemaVersion: number;
  id: string;
  version: string;
  layoutVersion: string;
  name: string;
  provenance: DataProvenance;
  lengthM: number;
  baseLapTimeMs: number;
  sectors: SectorDef[];
  sectorTraits?: [SectorTraitWeights, SectorTraitWeights, SectorTraitWeights];
  incidentRiskFactor?: number;
  pitLane: PitLaneDef;
  overtakingZones: OvertakingZoneDef[];
  corners?: CornerDef[];
  drainageRatePerMin: number;
  baseGrip: number;
  trackPoints: Point2D[];
  pitPoints: Point2D[];
}

export type StrategyRiskProfile = 'aggressive' | 'balanced' | 'conservative';

export interface TeamCarProfile {
  powerDeltaMs: number;
  aeroDeltaMs: number;
  tractionDeltaMs: number;
}

export interface TeamDef {
  id: string;
  name: string;
  shortName: string;
  color: string;
  carPaceDeltaMs: number;
  carProfile?: TeamCarProfile;
  strategyRisk?: StrategyRiskProfile;
}

export interface TyreCompoundSpec {
  code: TyreCompound;
  label: string;
  category: TyreCategory;
  baseLapDeltaMs: number;
  degPerLapMs: number;
  cliffWearThreshold: number;
  cliffPenaltyMs: number;
  warmupLaps: number;
  warmupPenaltyMs: number;
  coldTrackThresholdC?: number;
  coldWarmupExtraLaps?: number;
  coldWarmupExtraPenaltyMs?: number;
  coldSteadyOffsetMs?: number;
  optimalWetnessMin: number;
  optimalWetnessMax: number;
  mismatchPenaltyMs: number;
}

export interface SeasonSchema {
  schemaVersion: number;
  id: string;
  version: string;
  year: number;
  provenance: DataProvenance;
  teams: TeamDef[];
  compounds: Record<TyreCompound, TyreCompoundSpec>;
}

export interface DriverProfile {
  id: string;
  code: string;
  name: string;
  number: number;
  teamId: string;
  provenance: DataProvenance;
  basePaceDeltaMs: number;
  tyreManagement: number;
  wetSkill: number;
  overtakeSkill: number;
  defenseSkill: number;
  consistency: number;
}

export interface DriverCatalogSchema {
  schemaVersion: number;
  id: string;
  version: string;
  seasonId: string;
  drivers: DriverProfile[];
}

export interface RulesetSchema {
  schemaVersion: number;
  id: string;
  version: string;
  year: number;
  requiredCapabilities: RuleCapability[];
  aquaplaningConfig?: {
    wetnessThreshold?: number;
    maxSlowdownMs?: number;
    maxCumulativeDamageMs?: number;
  };
  maxRaceTimeMs: number;
  maxTotalElapsedMs?: number;
  mandatoryDryCompounds: number;
  pitSpeedLimitKph: number;
  pointsTable: number[];
  allowPitUnderFlags: Record<GlobalFlag, boolean>;
  allowFreeTyreChangeUnderRedFlag?: boolean;
  speedLimitFactorByPhase: Record<RacePhase, number>;
  localYellowSpeedFactor: number;
  allowOvertakeByPhase: Record<RacePhase, boolean>;
  allowOvertakeUnderLocalYellow: boolean;
  pauseRaceClockUnderRedFlag: boolean;
}

export interface InitialTyreSetSpec {
  setId: string;
  compound: TyreCompound;
  usedLaps: number;
  wear: number;
  available: boolean;
}

export interface InitialCarSpec {
  driverId: string;
  retirementReason?: string;
  /** Estimated pace loss for damage sustained before the takeover. */
  damagePaceLossMs?: number;
  completedLaps: number;
  lapDistanceM: number;
  currentLapTimeMs: number;
  lastLapMs: number | null;
  sectorTimesMs: [number | null, number | null, number | null];
  currentTyre: {
    setId: string;
    compound: TyreCompound;
    ageLaps: number;
    wear: number;
  };
  usedDryCompounds?: TyreCompound[];
  tyreInventory: InitialTyreSetSpec[];
  pitStops: number;
}

export interface PreTakeoverStintRecord {
  driverId: string;
  stintIndex: number;
  setId: string;
  compound: TyreCompound;
  startLap: number;
  endLap: number;
  isActiveAtTakeover?: boolean;
}

export interface PreTakeoverPitStopRecord {
  driverId: string;
  lap: number;
  stopNumber: number;
  fromCompound: TyreCompound;
  toCompound: TyreCompound;
  laneDurationMs: number | null;
  timeOfDay?: string;
}

export interface PreTakeoverLapRecord {
  lap: number;
  driverId: string;
  position: number;
  lapTimeMs: number;
  cumulativeTimeMs: number;
  compound: TyreCompound;
  setId: string;
  tyreAgeLaps: number;
  isPitLap?: boolean;
  isOutLap?: boolean;
  hadNeutralization?: boolean;
}

export interface PreTakeoverFlagSpan {
  type: 'vsc' | 'sc' | 'red_flag';
  startLap: number;
  endLap: number;
  label?: string;
}

export interface PreTakeoverHistorySchema {
  provenance: DataProvenance;
  sourceNote: string;
  upToLap: number;
  stints: PreTakeoverStintRecord[];
  pitStops: PreTakeoverPitStopRecord[];
  laps: PreTakeoverLapRecord[];
  flagSpans: PreTakeoverFlagSpan[];
}

export interface WeatherSnapshotInput {
  rainIntensity: number; // 0..1
  airTempC: number;
  trackTempC: number;
  sectorWetness: [number, number, number]; // 0..1
}

export interface WeatherScheduleEvent {
  atMs: number;
  rainIntensity: number;
  airTempC: number;
  trackTempC: number;
  summary: string;
}

export interface RaceControlScheduleEvent {
  id: string;
  atMs: number;
  /** Optional race-progress guard, using the leader's current lap. */
  atLeaderLap?: number;
  /** A car to retire when this scheduled SC or VSC event is triggered. */
  retireDriverId?: string;
  kind:
    | 'LOCAL_YELLOW_ON'
    | 'LOCAL_YELLOW_OFF'
    | 'GLOBAL_VSC_ON'
    | 'GLOBAL_SC_ON'
    | 'GLOBAL_RED_ON'
    | 'GLOBAL_GREEN_RESUME';
  sectorIndex?: 1 | 2 | 3;
  reason: string;
}

export interface ScenarioObjective {
  id: string;
  label: string;
  targetPosition: number;
  targetTeamPoints?: number;
  description: string;
}

export interface ScenarioSchema {
  schemaVersion: number;
  id: string;
  version: string;
  synthetic: boolean;
  title: string;
  subtitle: string;
  briefing: string;
  tags: string[];
  difficultyLabel: string;
  refs: {
    circuit: EntityRef;
    season: EntityRef;
    drivers: EntityRef;
    ruleset: EntityRef;
  };
  scheduledLaps: number;
  takeoverLap?: number;
  takeoverTimeMs: number;
  initialTotalElapsedMs?: number;
  initialRubberLevel?: number;
  incidentConfig?: {
    enabled: boolean;
    baseRatePerLap?: number;
    minLapBeforeSevere?: number;
    severeRedFlagProb?: number;
    scProb?: number;
    maxRedFlagsPerRace?: number;
    minLapsBetweenSevere?: number;
    minRemainingLapsForRedFlag?: number;
    redFlagDurationMs?: number;
    redFlagTotalClockOverheadMs?: number;
    yellowDurationMs?: [number, number, number];
    vscDurationMs?: [number, number, number];
    scDurationMs?: [number, number, number];
  };
  preTakeoverHistory?: PreTakeoverHistorySchema;
  playerTeamId: string;
  playerDriverIds: [string, string];
  initialWeather: WeatherSnapshotInput;
  /** Future external weather timeline; strictly hidden from player/rival observation until simulationTimeMs >= atMs */
  weatherSchedule: WeatherScheduleEvent[];
  /** Future race control schedule; strictly hidden from observation until simulationTimeMs >= atMs */
  raceControlSchedule?: RaceControlScheduleEvent[];
  initialCars: InitialCarSpec[];
  objectives: ScenarioObjective[];
  provenance: {
    dataClass: DataProvenance;
    sourceNote: string;
    licenseStatus: 'synthetic-internal' | 'licensed' | 'pending';
  };
  calibration: {
    version: string;
    note: string;
  };
  /** Historical or benchmark reference for post-race comparison only; strictly excluded from runtime observation */
  historicalReference?: {
    kind?: 'historical_result' | 'benchmark_strategy';
    note: string;
    winnerDriverId?: string;
    winnerLabel?: string;
    playerTeamPoints?: number;
    driverFinishPositions?: Record<string, number>;
    keyMoments?: string[];
  };
}

export interface ScenarioBundle {
  circuit: CircuitSchema;
  season: SeasonSchema;
  drivers: DriverCatalogSchema;
  ruleset: RulesetSchema;
  scenario: ScenarioSchema;
}

export interface ScenarioCatalogEntry {
  id: string;
  version: string;
  title: string;
  subtitle: string;
  briefing: string;
  difficultyLabel: string;
  synthetic: boolean;
  licenseStatus: 'synthetic-internal' | 'licensed' | 'pending';
  tags: string[];
  circuitName: string;
  circuitLengthM: number;
  trackPoints: Point2D[];
  takeoverLap: number;
  scheduledLaps: number;
  driverCount: number;
  initialAvgWetnessPct: number;
  pitLossApproxSec: number;
  mandatoryDryCompounds: number;
  objectives: Array<{ id: string; label: string; description: string }>;
}
