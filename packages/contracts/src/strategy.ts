import type { TyreCompound } from './content.js';

export interface PitPredictionRequest {
  driverId: string;
  targetCompound: TyreCompound;
  sampleSeed?: number;
  includeTeammatePending?: boolean;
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
  projectedLapPaceDeltaMs: number;
  note: string;
}

export interface TyreDegCurvePoint {
  lapOffset: number;
  projectedWearPct: number;
  projectedLapTimeMs: number;
  cliffRisk: 'low' | 'medium' | 'high' | 'cliff';
}

export interface TyreCrossoverSummary {
  provenance: 'forecast';
  currentWetnessPct: number;
  recommendedCompound: TyreCompound;
  wetToInterThresholdPct: number;
  interToDryThresholdPct: number;
  compoundLapTimesMs: Record<TyreCompound, number>;
  explanation: string;
}
