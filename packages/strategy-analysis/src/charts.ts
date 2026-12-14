import type {
  DualCarStrategyPrediction,
  MultiStopStrategySummary,
  ObservedLapRecord,
  PlayerObservation,
  RacePaceData,
  RacePaceDriverSeries,
  RaceTraceData,
  RaceTracePoint,
  RaceTraceReferenceMode,
  RaceTraceSeries,
  StintHistoryData,
  StintHistoryFutureSegment,
} from '@pitwall/contracts';

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function getStablePlayerIds(observation: PlayerObservation): string[] {
  if (observation.playerDriverIds && observation.playerDriverIds.length >= 2) {
    return [observation.playerDriverIds[0], observation.playerDriverIds[1]];
  }
  return observation.cars.filter((c) => c.isPlayer).map((c) => c.driverId);
}

function selectFeaturedDriverIds(observation: PlayerObservation, maxRivals = 3): string[] {
  const playerIds = getStablePlayerIds(observation);
  const rivals = observation.cars
    .filter((c) => !c.isPlayer && c.status !== 'retired')
    .slice(0, maxRivals)
    .map((c) => c.driverId);
  return [...playerIds, ...rivals];
}

export function buildRaceTraceData(
  observation: PlayerObservation,
  referenceMode: RaceTraceReferenceMode = 'leader',
  dualPrediction?: DualCarStrategyPrediction | null,
): RaceTraceData {
  const lt = observation.liveTelemetry;
  const playerIds = getStablePlayerIds(observation);
  const carAId = playerIds[0];
  const carBId = playerIds[1];
  const featuredIds = selectFeaturedDriverIds(observation, 3);

  const byLap = new Map<number, ObservedLapRecord[]>();
  for (const rec of lt.completedLaps) {
    const arr = byLap.get(rec.lap);
    if (arr) arr.push(rec);
    else byLap.set(rec.lap, [rec]);
  }

  const laps = [...byLap.keys()].sort((a, b) => a - b);
  const refCumByLap = new Map<number, number>();
  let referenceLabel = '每圈领跑者';

  if (referenceMode === 'carA' && carAId) {
    referenceLabel = `${observation.cars.find((c) => c.driverId === carAId)?.driverCode ?? 'A'} 车`;
  } else if (referenceMode === 'carB' && carBId) {
    referenceLabel = `${observation.cars.find((c) => c.driverId === carBId)?.driverCode ?? 'B'} 车`;
  }

  for (const lap of laps) {
    const entries = byLap.get(lap)!;
    let refRec: ObservedLapRecord | undefined;
    if (referenceMode === 'carA' && carAId) {
      refRec = entries.find((e) => e.driverId === carAId);
    } else if (referenceMode === 'carB' && carBId) {
      refRec = entries.find((e) => e.driverId === carBId);
    } else {
      refRec = [...entries].sort((a, b) => a.position - b.position || a.cumulativeTimeMs - b.cumulativeTimeMs)[0];
    }
    if (refRec) {
      refCumByLap.set(lap, refRec.cumulativeTimeMs);
    }
  }

  const series: RaceTraceSeries[] = featuredIds.map((driverId) => {
    const carView = observation.cars.find((c) => c.driverId === driverId);
    const points: RaceTracePoint[] = [];

    for (const lap of laps) {
      const refCum = refCumByLap.get(lap);
      if (refCum === undefined) continue;
      const rec = byLap.get(lap)!.find((e) => e.driverId === driverId);
      if (!rec) continue;
      points.push({
        lap,
        // + ahead of reference (faster), - behind reference (slower)
        deltaVsRefSec: Math.round(((refCum - rec.cumulativeTimeMs) / 1000) * 100) / 100,
        compound: rec.compound,
        isPitLap: rec.isPitLap,
        source: rec.source,
      });
    }

    let predictedPitPoints: RaceTracePoint[] | undefined;
    if (
      dualPrediction &&
      observation.phase !== 'finished' &&
      points.length > 0 &&
      (driverId === carAId || driverId === carBId)
    ) {
      const pred = driverId === carAId ? dualPrediction.carA : dualPrediction.carB;
      const lastPt = points[points.length - 1]!;
      if (pred.valid && pred.pitWindowComparison[0]) {
        const w0 = pred.pitWindowComparison[0];
        const pitHorizonDeltaSec =
          w0.netGainVsStayOutMs !== null
            ? (w0.netGainVsStayOutMs - (pred.projectedLapPaceDeltaMs < 0 ? 0 : 0)) / 1000
            : -pred.estimatedPitLossMs / 1000;
        const projEndLap = Math.min(
          observation.scheduledLaps,
          lastPt.lap + Math.max(1, pred.horizonLaps),
        );
        const dropAtPitSec = pred.isRedFlagFreeSwap ? 0 : pred.estimatedPitLossMs / 1000;
        predictedPitPoints = [
          lastPt,
          {
            lap: Math.min(observation.scheduledLaps, lastPt.lap + 1),
            deltaVsRefSec: Math.round((lastPt.deltaVsRefSec - dropAtPitSec) * 100) / 100,
            compound: pred.targetCompound,
            isPitLap: !pred.isRedFlagFreeSwap,
            source: 'predicted',
          },
          ...(projEndLap > lastPt.lap + 1
            ? [
                {
                  lap: projEndLap,
                  deltaVsRefSec:
                    Math.round((lastPt.deltaVsRefSec + pitHorizonDeltaSec) * 100) / 100,
                  compound: pred.targetCompound,
                  isPitLap: false,
                  source: 'predicted' as const,
                },
              ]
            : []),
        ];
      }
    }

    return {
      driverId,
      driverCode: carView?.driverCode ?? driverId,
      teamColor: carView?.teamColor ?? '#4E92DF',
      isPlayer: Boolean(carView?.isPlayer),
      isReference:
        (referenceMode === 'carA' && driverId === carAId) ||
        (referenceMode === 'carB' && driverId === carBId),
      points,
      predictedPitPoints,
    };
  });

  const minLap = laps[0] ?? observation.leaderLap;
  const maxPredictedLap = Math.max(
    laps[laps.length - 1] ?? observation.leaderLap,
    ...series.flatMap((s) => (s.predictedPitPoints ?? []).map((p) => p.lap)),
  );

  return {
    takeoverLap: lt.takeoverLap,
    referenceMode,
    referenceLabel,
    observedUpToLap: lt.observedUpToLap,
    minLap,
    maxLap: Math.max(minLap + 1, maxPredictedLap),
    series,
    flagSpans: lt.flagSpans.map((f) => ({ type: f.type, startLap: f.startLap, endLap: f.endLap })),
  };
}

export function buildRacePaceData(observation: PlayerObservation): RacePaceData {
  const lt = observation.liveTelemetry;
  const featuredIds = selectFeaturedDriverIds(observation, 2);

  const series: RacePaceDriverSeries[] = featuredIds.map((driverId) => {
    const carView = observation.cars.find((c) => c.driverId === driverId);
    const driverLaps = lt.completedLaps
      .filter(
        (r) =>
          r.driverId === driverId &&
          (r.source === 'historical_pre_takeover' || r.source === 'simulated'),
      )
      .sort((a, b) => a.lap - b.lap);

    // Trailing 5 clean laps median broken on tyre set changes OR crossing historical->simulated boundary
    let activeSetId: string | null = null;
    let activeSource: string | null = null;
    let cleanWindow: number[] = [];
    let cleanSampleCount = 0;
    let latestMedianSec: number | null = null;

    const points = driverLaps.map((rec) => {
      if (rec.setId !== activeSetId || rec.source !== activeSource) {
        activeSetId = rec.setId;
        activeSource = rec.source;
        cleanWindow = [];
      }
      if (rec.isValidCleanLap) {
        cleanSampleCount += 1;
        cleanWindow.push(rec.lapTimeMs / 1000);
        if (cleanWindow.length > 5) {
          cleanWindow.shift();
        }
      }
      const rollingMedianSec =
        cleanWindow.length >= 2
          ? Math.round((median(cleanWindow) ?? 0) * 100) / 100
          : null;
      if (rollingMedianSec !== null) {
        latestMedianSec = rollingMedianSec;
      }
      return {
        lap: rec.lap,
        lapTimeSec: Math.round((rec.lapTimeMs / 1000) * 100) / 100,
        compound: rec.compound,
        isValidCleanLap: rec.isValidCleanLap,
        rollingMedianSec,
        isPitLap: rec.isPitLap,
        isOutLap: rec.isOutLap,
        hadNeutralization: rec.hadNeutralization,
        source: rec.source,
      };
    });

    return {
      driverId,
      driverCode: carView?.driverCode ?? driverId,
      teamColor: carView?.teamColor ?? '#4E92DF',
      isPlayer: Boolean(carView?.isPlayer),
      cleanSampleCount,
      latestMedianSec,
      points,
    };
  });

  return {
    takeoverLap: lt.takeoverLap,
    observedUpToLap: lt.observedUpToLap,
    series,
  };
}

export function buildStintHistoryData(
  observation: PlayerObservation,
  multiStopPlans?: Record<string, MultiStopStrategySummary>,
): StintHistoryData {
  const lt = observation.liveTelemetry;
  const orderedCars = [...observation.cars].sort((a, b) => a.position - b.position);
  const currentLap = Math.max(1, observation.leaderLap);
  const scheduledLaps = observation.scheduledLaps;

  const rows = orderedCars.map((carView) => {
    const driverId = carView.driverId;
    const driverStints = lt.stints
      .filter((s) => s.driverId === driverId)
      .sort((a, b) => a.stintIndex - b.stintIndex)
      .map((s) => ({
        stintIndex: s.stintIndex,
        compound: s.compound,
        setId: s.setId,
        startLap: s.startLap,
        endLap: s.isActive ? Math.max(s.endLap, currentLap) : s.endLap,
        isActive: s.isActive,
        isRedFlagSwap: s.isRedFlagSwap,
        startedBeforeTakeover: s.startedBeforeTakeover,
        dataSource: s.dataSource,
        cleanLapCount: s.cleanLapCount,
        avgCleanLapMs: s.avgCleanLapMs,
      }));

    const futureStints: StintHistoryFutureSegment[] = [];
    if (
      carView?.isPlayer &&
      carView.status === 'running' &&
      observation.phase !== 'finished' &&
      currentLap < scheduledLaps
    ) {
      if (carView.pendingPitCompound) {
        const nextLap = Math.min(scheduledLaps, currentLap + 1);
        futureStints.push({
          startLap: nextLap,
          endLap: scheduledLaps,
          compound: carView.pendingPitCompound,
          kind: 'planned',
          label: `计划换 ${carView.pendingPitCompound}`,
        });
      } else {
        const summary = multiStopPlans?.[driverId];
        const topPlan =
          summary?.plans.find((p) => p.satisfiesDryRule) ?? summary?.plans[0];
        if (topPlan) {
          if (topPlan.stopsCount === 0) {
            futureStints.push({
              startLap: currentLap + 1,
              endLap: scheduledLaps,
              compound: carView.tyreCompound,
              kind: 'predicted',
              label: `预测延续 ${carView.tyreCompound}`,
            });
          } else if (topPlan.legs.length > 0) {
            for (let i = 0; i < topPlan.legs.length; i += 1) {
              const leg = topPlan.legs[i]!;
              const nextLeg = topPlan.legs[i + 1];
              const startLap = Math.max(
                currentLap + 1,
                Math.min(scheduledLaps, leg.pitLap),
              );
              const endLap = nextLeg
                ? Math.min(scheduledLaps, Math.max(startLap, nextLeg.pitLap - 1))
                : scheduledLaps;
              futureStints.push({
                startLap,
                endLap,
                compound: leg.toCompound,
                kind: 'predicted',
                label: `预测 L${leg.pitLap}→${leg.toCompound}`,
              });
            }
          }
        }
      }
    }

    return {
      driverId,
      driverCode: carView?.driverCode ?? driverId,
      position: carView?.position ?? 20,
      isPlayer: Boolean(carView?.isPlayer),
      stints: driverStints,
      futureStints: futureStints.length > 0 ? futureStints : undefined,
      pendingPitCompound: carView?.pendingPitCompound ?? null,
    };
  });

  return {
    takeoverLap: lt.takeoverLap,
    observedUpToLap: lt.observedUpToLap,
    currentLap,
    scheduledLaps,
    rows,
    flagSpans: lt.flagSpans.map((f) => ({ type: f.type, startLap: f.startLap, endLap: f.endLap })),
  };
}
