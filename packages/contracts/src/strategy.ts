import type { RacePhase, TyreCompound } from './content.js';
import type { TyreCliffRisk, TyreThermalStatus, TyreThermalZone } from './simulation.js';

export interface PitPredictionRequest {
  driverId: string;
  targetCompound: TyreCompound;
  sampleSeed?: number;
  includeTeammatePending?: boolean;
}

export interface PitWindowOption {
  pitInLaps: 0 | 1 | 2;
  label: string;
  valid: boolean;
  rejoinPosition: number | null;
  /** Positive = pitting saves time vs staying out over shared comparison horizon */
  netGainVsStayOutMs: number | null;
  horizonLaps: number;
  isRecommended: boolean;
  queueWaitMs?: number;
  usedDistanceApproximation?: boolean;
  reason?: string;
}

export interface PitRejoinPrediction {
  driverId: string;
  targetCompound: TyreCompound;
  provenance: 'simulated';
  observationRevision: number;
  observedLap: number;
  horizonLaps: number;
  valid: boolean;
  invalidReason?: string;
  isRedFlagFreeSwap?: boolean;
  usedDistanceApproximation?: boolean;
  estimatedPitLossMs: number;
  pitLossRangeMs: [number, number];
  pitServiceMs?: number;
  pitTransitLossMs?: number;
  estimatedRejoinPosition: number;
  rejoinPositionRange: [number, number];
  rejoinTrafficStatus: 'clean_air' | 'dirty_air' | 'traffic_pack';
  nearbyAheadDriverCode: string | null;
  nearbyBehindDriverCode: string | null;
  gapAheadMs: number | null;
  gapBehindMs: number | null;
  doubleStackWarning: boolean;
  expectedQueueWaitMs: number;
  /** Signed ms vs current car pace: negative = faster, positive = slower */
  outLapPaceDeltaMs: number;
  /** Signed ms vs current car pace: negative = faster, positive = slower */
  projectedLapPaceDeltaMs: number;
  pitWindowComparison: PitWindowOption[];
  undercutSummary?: string;
  note: string;
}

export interface DualCarConflictOption {
  planId: 'same_lap' | 'a_first_b_next' | 'b_first_a_next';
  label: string;
  valid: boolean;
  firstPitterCode: string | null;
  queuedDriverCode: string | null;
  queueWaitMs: number;
  carARejoinPos: number | null;
  carBRejoinPos: number | null;
  /** Positive = staggered sequence saves combined team time vs same-lap double stack */
  combinedTimeDeltaVsSameLapMs: number | null;
  note: string;
}

export interface DualCarStrategyPrediction {
  observationRevision: number;
  observedLap: number;
  scenarioId: string;
  seed: number;
  carA: PitRejoinPrediction;
  carB: PitRejoinPrediction;
  conflictStatus: 'none' | 'draft_conflict' | 'order_conflict' | 'active_queue';
  conflictSummary: string;
  recommendedSequence: 'independent' | 'same_lap' | 'a_first_b_next' | 'b_first_a_next';
  jointOptions: DualCarConflictOption[];
}

export interface TyreHistoricalPoint {
  lap: number;
  ageLaps: number;
  lapTimeMs: number;
  deltaVsCurrentModelMs: number;
  compound: TyreCompound;
}

export interface TyreDegCurvePoint {
  lapOffset: number;
  projectedWearPct: number;
  remainingLifePct: number;
  projectedLapTimeMs: number;
  /** Signed ms vs current model lap time: negative = faster, positive = slower */
  deltaVsStartMs: number;
  cliffRisk: TyreCliffRisk;
  thermalZone: TyreThermalZone;
}

export interface CompoundStrategyRow {
  compound: TyreCompound;
  label: string;
  category: 'dry' | 'wet';
  availableSets: number;
  exhausted?: boolean;
  outLapTimeMs: number;
  steadyLapTimeMs: number;
  deltaVsCurrentSteadyMs: number;
  estimatedUsefulLaps: number;
  cliffWearThresholdPct?: number;
  optimalWindowLaps?: number;
  isOptimalNow: boolean;
}

export interface TyreStrategyAnalysis {
  driverId: string;
  observedLap: number;
  currentAvgWetnessPct: number;
  currentRacePhase: RacePhase;
  currentCompound: TyreCompound;
  candidateCompound: TyreCompound;
  horizonLaps: number;
  remainingLifePct: number;
  lapsToCliff: number | null;
  cliffWearThresholdPct: number;
  optimalWindowLaps: number | null;
  warmupLapsEstimate: number;
  candidateAvailableSets: number;
  candidateStartWearPct: number;
  totalAvailableSets: number;
  inventoryWarning?: string;
  thermalZone: TyreThermalZone;
  thermalStatus?: TyreThermalStatus;
  candidateOutLapThermalPenaltyMs?: number;
  candidateColdTrackPenaltyActive?: boolean;
  historicalPoints: TyreHistoricalPoint[];
  currentCurve: TyreDegCurvePoint[];
  candidateCurve: TyreDegCurvePoint[];
  compoundTable: CompoundStrategyRow[];
  modelNote: string;
}

export interface TyreCrossoverSummary {
  provenance: 'forecast';
  currentWetnessPct: number;
  recommendedCompound: TyreCompound;
  wetToInterThresholdPct: number | null;
  interToDryThresholdPct: number | null;
  compoundLapTimesMs: Record<TyreCompound, number>;
  explanation: string;
}

export type RaceTraceReferenceMode = 'leader' | 'carA' | 'carB';

export interface RaceTracePoint {
  lap: number;
  /** Positive = ahead of reference (s), Negative = behind reference (s) */
  deltaVsRefSec: number;
  compound: TyreCompound;
  isPitLap: boolean;
  source: 'historical_pre_takeover' | 'takeover_snapshot' | 'simulated' | 'predicted';
}

export interface RaceTraceSeries {
  driverId: string;
  driverCode: string;
  teamColor: string;
  isPlayer: boolean;
  isReference: boolean;
  points: RaceTracePoint[];
  predictedPitPoints?: RaceTracePoint[];
}

export interface RaceTraceData {
  takeoverLap?: number;
  referenceMode: RaceTraceReferenceMode;
  referenceLabel: string;
  observedUpToLap: number;
  minLap: number;
  maxLap: number;
  series: RaceTraceSeries[];
  flagSpans: Array<{ type: 'vsc' | 'sc' | 'red_flag'; startLap: number; endLap: number }>;
}

export interface RacePaceLapPoint {
  lap: number;
  lapTimeSec: number;
  compound: TyreCompound;
  isValidCleanLap: boolean;
  rollingMedianSec: number | null;
  isPitLap: boolean;
  isOutLap: boolean;
  hadNeutralization: boolean;
  source?: 'historical_pre_takeover' | 'takeover_snapshot' | 'simulated';
}

export interface RacePaceDriverSeries {
  driverId: string;
  driverCode: string;
  teamColor: string;
  isPlayer: boolean;
  cleanSampleCount: number;
  latestMedianSec: number | null;
  points: RacePaceLapPoint[];
}

export interface RacePaceData {
  takeoverLap?: number;
  observedUpToLap: number;
  series: RacePaceDriverSeries[];
}

export interface StintHistorySegment {
  stintIndex: number;
  compound: TyreCompound;
  setId: string;
  startLap: number;
  endLap: number;
  isActive: boolean;
  isRedFlagSwap: boolean;
  startedBeforeTakeover: boolean;
  dataSource?: 'historical_pre_takeover' | 'simulated';
  cleanLapCount: number;
  avgCleanLapMs: number | null;
}

export interface StintHistoryFutureSegment {
  startLap: number;
  endLap: number;
  compound: TyreCompound;
  kind: 'planned' | 'predicted';
  label: string;
}

export interface StintHistoryDriverRow {
  driverId: string;
  driverCode: string;
  position: number;
  isPlayer: boolean;
  stints: StintHistorySegment[];
  futureStints?: StintHistoryFutureSegment[];
  pendingPitCompound: TyreCompound | null;
}

export interface StintHistoryData {
  takeoverLap?: number;
  observedUpToLap: number;
  currentLap: number;
  scheduledLaps: number;
  rows: StintHistoryDriverRow[];
  flagSpans: Array<{ type: 'vsc' | 'sc' | 'red_flag'; startLap: number; endLap: number }>;
}

export interface MultiStopPlanLeg {
  pitLap: number;
  toCompound: TyreCompound;
  stintLaps: number;
}

export interface MultiStopPlanOption {
  planId: string;
  label: string;
  stopsCount: 0 | 1 | 2;
  targetCompounds: TyreCompound[];
  legs: MultiStopPlanLeg[];
  /** Relative ms vs fastest legal plan: 0 = fastest, positive = slower */
  deltaVsBestMs: number;
  satisfiesDryRule: boolean;
  isRecommended: boolean;
  note: string;
}

export interface MultiStopStrategySummary {
  driverId: string;
  driverCode: string;
  observedLap: number;
  remainingLaps: number;
  availableSetsByCompound: Partial<Record<TyreCompound, number>>;
  totalAvailableSets: number;
  inventoryExhausted: boolean;
  inventoryWarning?: string;
  plans: MultiStopPlanOption[];
}

export type RivalGapTrend =
  | 'closing_on_rival'
  | 'rival_closing'
  | 'pulling_away'
  | 'falling_behind'
  | 'stable';

export interface RivalStrategyAnalysis {
  observedLap: number;
  remainingLaps: number;
  referenceDriverId: string;
  referenceDriverCode: string;
  referencePosition: number;
  rivalDriverId: string;
  rivalDriverCode: string;
  rivalDriverName: string;
  rivalTeamColor: string;
  rivalPosition: number;
  rivalIsPlayer: boolean;
  isRivalAhead: boolean;
  currentGapMs: number | null;
  lapsDifference: number;
  currentGapLabel: string;
  playerRecentLapMs: number | null;
  rivalRecentLapMs: number | null;
  paceSampleLaps: number;
  paceBasisLabel: string;
  /** rivalRecentLapMs - playerRecentLapMs: positive = player faster, negative = rival faster */
  relativePaceMsPerLap: number | null;
  relativePaceLabel: string;
  gapTrend: RivalGapTrend;
  gapTrendLabel: string;
  estimatedCatchLaps: number | null;
  estimatedCatchLapNumber: number | null;
  catchWithinRace: boolean;
  catchSummary: string;
  tyreCompound: TyreCompound;
  tyreAgeLaps: number;
  tyreWearPct: number;
  remainingLifePct: number;
  optimalWindowLaps: number | null;
  cliffWearThresholdPct: number;
  thermalStatus: TyreThermalStatus;
  pitStops: number;
  usedDryCompounds: TyreCompound[];
  mandatoryDryCompounds: number;
  dryRuleSatisfied: boolean;
  stintSequence: string[];
  availableDrySets: Partial<Record<TyreCompound, number>>;
  strategyNote: string;
  nearbyRivalIds: string[];
  drsEnabled: boolean;
  drsDisabledReason: string | null;
  playerDrsEligible: boolean;
  playerDrsActive: boolean;
  rivalDrsEligible: boolean;
  rivalDrsActive: boolean;
  drsBattleLabel: string;
  estimatedLapsToDrs: number | null;
}
