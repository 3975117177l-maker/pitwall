import type {
  CircuitSchema,
  PlayerObservation,
  SeasonSchema,
  TyreCompound,
  TyreCrossoverSummary,
  TyreDegCurvePoint,
} from '@pitwall/contracts';
import { buildTyreDegradationCurve, evaluateCompoundLapTimeMs } from '@pitwall/simulation';

const ALL_COMPOUNDS: TyreCompound[] = ['S', 'M', 'H', 'I', 'W'];

export function computeTyreCrossover(
  observation: PlayerObservation,
  circuit: CircuitSchema,
  season: SeasonSchema,
): TyreCrossoverSummary {
  const avgWetness = observation.track.avgWetness;
  const gripLevel = observation.track.gripLevel;

  const compoundLapTimesMs = {} as Record<TyreCompound, number>;
  let bestComp: TyreCompound = 'M';
  let bestLapMs = Number.MAX_SAFE_INTEGER;

  for (const comp of ALL_COMPOUNDS) {
    const lapMs = evaluateCompoundLapTimeMs({
      circuit,
      season,
      compound: comp,
      wear: 0.05,
      temperatureNorm: 0.9,
      avgWetness,
      gripLevel,
    });
    compoundLapTimesMs[comp] = lapMs;
    if (lapMs < bestLapMs) {
      bestLapMs = lapMs;
      bestComp = comp;
    }
  }

  // Scan wetness from 100% -> 0% to identify Wet->Inter and Inter->Dry crossover %
  let wetToInterThresholdPct = 48;
  let interToDryThresholdPct = 17;

  for (let wPct = 100; wPct >= 0; wPct -= 1) {
    const w = wPct / 100;
    const g = Math.max(0.55, Math.min(1, circuit.baseGrip - w * 0.22));
    const wLap = evaluateCompoundLapTimeMs({
      circuit,
      season,
      compound: 'W',
      wear: 0.05,
      temperatureNorm: 0.9,
      avgWetness: w,
      gripLevel: g,
    });
    const iLap = evaluateCompoundLapTimeMs({
      circuit,
      season,
      compound: 'I',
      wear: 0.05,
      temperatureNorm: 0.9,
      avgWetness: w,
      gripLevel: g,
    });
    const mLap = evaluateCompoundLapTimeMs({
      circuit,
      season,
      compound: 'M',
      wear: 0.05,
      temperatureNorm: 0.9,
      avgWetness: w,
      gripLevel: g,
    });
    if (iLap < wLap) {
      wetToInterThresholdPct = Math.max(wetToInterThresholdPct, wPct);
    }
    if (mLap < iLap) {
      interToDryThresholdPct = Math.max(interToDryThresholdPct, wPct);
    }
  }

  const currentWetnessPct = Math.round(avgWetness * 100);
  let explanation = `当前湿度 ${currentWetnessPct}%，模型估算最优配方为 ${season.compounds[bestComp].label} (${bestComp})。`;
  if (currentWetnessPct > wetToInterThresholdPct) {
    explanation = `当前积水 ${currentWetnessPct}% 高于全雨/半雨交叉点（~${wetToInterThresholdPct}%），全雨胎 W 仍具优势。`;
  } else if (currentWetnessPct > interToDryThresholdPct) {
    explanation = `当前湿度 ${currentWetnessPct}% 处于半雨区间（交叉点 ${interToDryThresholdPct}%–${wetToInterThresholdPct}%），半雨胎 I 单圈最优。`;
  } else {
    explanation = `当前湿度 ${currentWetnessPct}% 已低于干湿交叉点（~${interToDryThresholdPct}%），干地光头胎明显占优。`;
  }

  return {
    provenance: 'forecast',
    currentWetnessPct,
    recommendedCompound: bestComp,
    wetToInterThresholdPct,
    interToDryThresholdPct,
    compoundLapTimesMs,
    explanation,
  };
}

export function computeTyreDegradationCurveForCar(
  observation: PlayerObservation,
  circuit: CircuitSchema,
  season: SeasonSchema,
  driverId: string,
  lapsAhead = 8,
): TyreDegCurvePoint[] {
  const car = observation.cars.find((c) => c.driverId === driverId);
  if (!car) return [];
  return buildTyreDegradationCurve({
    circuit,
    season,
    compound: car.tyreCompound,
    currentWear: car.tyreWearPct / 100,
    currentTempNorm: car.tyreTemperatureNorm,
    avgWetness: observation.track.avgWetness,
    gripLevel: observation.track.gripLevel,
    lapsAhead,
  });
}
