import type { TyreCompound } from './content.js';
import type { TyreCliffRisk, TyreThermalZone } from './simulation.js';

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
  netGainVsStayOutMs: number | null; // positive = pitting saves time vs staying out over common horizon
  horizonLaps: number;
  isRecommended: boolean;
  reason?: string;
}

export interface PitRejoinPrediction {
  driverId: string;
  targetCompound: TyreCompound;
  provenance: 'simulated';
  valid: boolean;
  invalidReason?: string;
  estimatedPitLossMs: number;
  pitLossRangeMs: [number, number];
  estimatedRejoinPosition: number;
  rejoinPositionRange: [number, number];
  rejoinTrafficStatus: 'clean_air' | 'dirty_air' | 'traffic_pack';
  nearbyAheadDriverCode: string | null;
  nearbyBehindDriverCode: string | null;
  gapAheadMs: number | null;
  gapBehindMs: number | null;
  doubleStackWarning: boolean;
  expectedQueueWaitMs: number;
  outLapPaceDeltaMs: number;
  projectedLapPaceDeltaMs: number;
  pitWindowComparison: PitWindowOption[];
  note: string;
}

export interface TyreDegCurvePoint {
  lapOffset: number;
  projectedWearPct: number;
  remainingLifePct: number;
  projectedLapTimeMs: number;
  deltaVsStartMs: number;
  cliffRisk: TyreCliffRisk;
  thermalZone: TyreThermalZone;
}

export interface CompoundStrategyRow {
  compound: TyreCompound;
  label: string;
  category: 'dry' | 'wet';
  availableSets: number;
  outLapTimeMs: number;
  steadyLapTimeMs: number;
  deltaVsCurrentSteadyMs: number;
  estimatedUsefulLaps: number;
  isOptimalNow: boolean;
}

export interface TyreStrategyAnalysis {
  driverId: string;
  currentCompound: TyreCompound;
  candidateCompound: TyreCompound;
  horizonLaps: number;
  remainingLifePct: number;
  lapsToCliff: number | null;
  thermalZone: TyreThermalZone;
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
