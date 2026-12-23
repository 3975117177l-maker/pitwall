import type { PlayerObservation } from '@pitwall/contracts';
import { useEffect, useMemo, useRef } from 'react';
import { buildSectorPaths, buildSmoothPolyline, projectCorners } from '../app/trackGeometry.js';

interface TrackMapProps {
  observation: PlayerObservation;
  prevObservation: PlayerObservation | null;
  lastTickWallMs: number;
  tickIntervalMs: number;
  paused: boolean;
  selectedDriverId: string;
  activeFuiLayer?: 'none' | 'engineering' | 'radar' | 'pitstop';
  onOpenEngineering?: () => void;
  onOpenWeatherRadar?: () => void;
  onOpenPitMonitor?: () => void;
}

declare global {
  interface Window {
    __pitwallAnimStats?: {
      rafFrames: number;
      interpolatedMoves: number;
      perCarMoves: number;
      avgFrameMs: number;
      maxFrameMs: number;
      stallsOver250ms: number;
      pausedFrozen: boolean;
    };
    __resetPitwallAnimStats?: () => void;
  }
}

function interpolateLoopProgress(prev01: number, next01: number, alpha: number): number {
  let diff = next01 - prev01;
  if (diff < -0.5) {
    diff += 1;
  } else if (diff > 0.5) {
    diff -= 1;
  }
  return ((prev01 + diff * alpha) % 1 + 1) % 1;
}

export function TrackMap({
  observation,
  prevObservation,
  lastTickWallMs,
  tickIntervalMs,
  paused,
  selectedDriverId,
  activeFuiLayer = 'none',
  onOpenEngineering,
  onOpenWeatherRadar,
  onOpenPitMonitor,
}: TrackMapProps) {
  const {
    trackPoints,
    pitPoints,
    avgWetness,
    sectorWetness,
    lengthM,
    corners,
    drsEnabled,
    drsZones,
  } = observation.track;

  const trackSampler = useMemo(
    () => buildSmoothPolyline(trackPoints, true, 6),
    [observation.scenarioId, observation.scenarioVersion],
  );
  const pitSampler = useMemo(
    () => buildSmoothPolyline(pitPoints, false, 6),
    [observation.scenarioId, observation.scenarioVersion],
  );
  const trackCentroid = useMemo(() => {
    const pts = trackSampler.points;
    if (pts.length === 0) return { x: 300, y: 170 };
    let cx = 0;
    let cy = 0;
    for (const p of pts) {
      cx += p.x;
      cy += p.y;
    }
    return { x: cx / pts.length, y: cy / pts.length };
  }, [trackSampler]);

  const drsOverlay = useMemo(() => {
    const len = Math.max(1, lengthM);
    const pickBestLabelPos = (
      pt: { x: number; y: number },
      normal: { x: number; y: number },
      dist: number,
    ) => {
      const candA = { x: pt.x + normal.x * dist, y: pt.y + normal.y * dist };
      const candB = { x: pt.x - normal.x * dist, y: pt.y - normal.y * dist };
      const minClearance = (cand: { x: number; y: number }) => {
        let best = Infinity;
        for (let i = 0; i < trackSampler.points.length; i += 3) {
          const tp = trackSampler.points[i]!;
          if (Math.hypot(tp.x - pt.x, tp.y - pt.y) < 10) continue;
          const d = Math.hypot(tp.x - cand.x, tp.y - cand.y);
          if (d < best) best = d;
        }
        for (const pp of pitSampler.points) {
          const d = Math.hypot(pp.x - cand.x, pp.y - cand.y);
          if (d < best) best = d;
        }
        return best;
      };
      const clearA = minClearance(candA);
      const clearB = minClearance(candB);
      if (Math.abs(clearA - clearB) > 4) {
        return clearA > clearB ? candA : candB;
      }
      const vx = pt.x - trackCentroid.x;
      const vy = pt.y - trackCentroid.y;
      return vx * normal.x + vy * normal.y >= 0 ? candA : candB;
    };

    const zones = (drsZones ?? []).map((z) => {
      const startNorm = ((z.startM / len) % 1 + 1) % 1;
      const endNorm = ((z.endM / len) % 1 + 1) % 1;
      const crossesSf = z.startM > z.endM;
      const span = crossesSf ? endNorm + 1 - startNorm : Math.max(0, endNorm - startNorm);
      // Place zone label away from S/F if the midpoint sits near 0.0
      let labelNorm = (startNorm + span * 0.5) % 1;
      if (crossesSf && (labelNorm < 0.035 || labelNorm > 0.965)) {
        labelNorm = (startNorm + span * 0.25) % 1;
      }
      const labelAnchor = trackSampler.sampleAt(labelNorm);
      const labelNormal = trackSampler.sampleNormalAt(labelNorm);
      return {
        id: z.id,
        label: z.label,
        startM: z.startM,
        endM: z.endM,
        detectionPointM: z.detectionPointM,
        crossesSf,
        pathData: trackSampler.sliceSvgPath(startNorm, endNorm),
        startPt: trackSampler.sampleAt(startNorm),
        startNormal: trackSampler.sampleNormalAt(startNorm),
        endPt: trackSampler.sampleAt(endNorm),
        endNormal: trackSampler.sampleNormalAt(endNorm),
        labelPos: pickBestLabelPos(labelAnchor, labelNormal, 16),
      };
    });

    // Deduplicate shared detection points (e.g. Hungaroring single detection point before T14 for DRS 1 & DRS 2)
    const detGroups: Array<{
      distanceM: number;
      zoneIds: string[];
      zoneLabels: string[];
    }> = [];
    for (const z of zones) {
      const existing = detGroups.find((g) => Math.abs(g.distanceM - z.detectionPointM) <= 5);
      if (existing) {
        existing.zoneIds.push(z.id);
        existing.zoneLabels.push(z.label);
      } else {
        detGroups.push({
          distanceM: z.detectionPointM,
          zoneIds: [z.id],
          zoneLabels: [z.label],
        });
      }
    }

    const detections = detGroups.map((g, idx) => {
      const norm = ((g.distanceM / len) % 1 + 1) % 1;
      const point = trackSampler.sampleAt(norm);
      const normal = trackSampler.sampleNormalAt(norm);
      const tag = detGroups.length === 1 ? 'DET' : `D${idx + 1}`;
      return {
        id: `det-${idx + 1}`,
        tag,
        distanceM: g.distanceM,
        zoneIds: g.zoneIds,
        zoneLabels: g.zoneLabels,
        point,
        normal,
        labelPos: pickBestLabelPos(point, normal, 16),
      };
    });

    return { zones, detections };
  }, [trackSampler, pitSampler, trackCentroid, drsZones, lengthM]);
  const sectorPaths = useMemo(
    () =>
      buildSectorPaths(
        trackSampler,
        [
          { index: 1, startM: 0, endM: lengthM * 0.33 },
          { index: 2, startM: lengthM * 0.33, endM: lengthM * 0.67 },
          { index: 3, startM: lengthM * 0.67, endM: lengthM },
        ],
        lengthM,
      ),
    [trackSampler, lengthM],
  );
  const projectedCorners = useMemo(
    () => projectCorners(trackSampler, corners, lengthM),
    [trackSampler, corners, lengthM],
  );

  const viewMetrics = useMemo(() => {
    const allPts = [
      ...trackSampler.points,
      ...pitSampler.points,
      ...projectedCorners.map((c) => c.labelPos),
      ...drsOverlay.zones.map((z) => z.labelPos),
      ...drsOverlay.detections.map((d) => d.labelPos),
    ];
    if (allPts.length === 0) {
      return {
        viewBox: '0 0 600 340',
        scale: 1,
      };
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of allPts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const spanX = Math.max(80, maxX - minX);
    const spanY = Math.max(80, maxY - minY);
    const pad = Math.max(16, Math.min(24, Math.max(spanX, spanY) * 0.068));
    const rightLabelPad = pad + 18;
    const vbX = Math.round((minX - pad) * 10) / 10;
    const vbY = Math.round((minY - pad) * 10) / 10;
    const vbW = Math.round((spanX + pad + rightLabelPad) * 10) / 10;
    const vbH = Math.round((spanY + pad * 2) * 10) / 10;
    const scale = Math.max(0.72, Math.min(1.08, Math.max(vbW, vbH) / 480));
    return {
      viewBox: `${vbX} ${vbY} ${vbW} ${vbH}`,
      scale,
    };
  }, [trackSampler, pitSampler, projectedCorners, drsOverlay]);

  const carGroupRefs = useRef<Record<string, SVGGElement | null>>({});
  const weatherDetailsRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismissForecast = (event: KeyboardEvent) => {
      const details = weatherDetailsRef.current;
      if (
        event.key !== 'Escape' || event.defaultPrevented || event.repeat ||
        !details?.open || !details.offsetParent || document.querySelector('dialog[open]')
      ) return;
      event.preventDefault();
      details.open = false;
      details.querySelector('summary')?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', dismissForecast);
    return () => document.removeEventListener('keydown', dismissForecast);
  }, []);
  const latestSnapshotRef = useRef({
    observation,
    prevObservation,
    lastTickWallMs,
    tickIntervalMs,
    paused,
  });
  latestSnapshotRef.current = {
    observation,
    prevObservation,
    lastTickWallMs,
    tickIntervalMs,
    paused,
  };

  useEffect(() => {
    let rafId = 0;
    let lastFrameWall = performance.now();
    let frameCount = 0;
    let totalFrameMs = 0;
    let maxFrameMs = 0;
    let stallsOver250ms = 0;
    let interpolatedMoves = 0;
    let lastAlpha = 1;
    let wasFrozen = false;
    let frozenAtRevision = -1;
    const lastRenderedCoords = new Map<string, string>();
    const perCarMoveCount = new Map<string, number>();

    window.__resetPitwallAnimStats = () => {
      frameCount = 0;
      totalFrameMs = 0;
      maxFrameMs = 0;
      stallsOver250ms = 0;
      interpolatedMoves = 0;
      perCarMoveCount.clear();
    };

    const animate = (now: number) => {
      const dtFrame = now - lastFrameWall;
      lastFrameWall = now;
      if (dtFrame > 0) {
        frameCount += 1;
        totalFrameMs += dtFrame;
        if (dtFrame > maxFrameMs) maxFrameMs = dtFrame;
        if (dtFrame >= 250) stallsOver250ms += 1;
      }

      const snap = latestSnapshotRef.current;
      const obs = snap.observation;
      const prevObs = snap.prevObservation;
      const isFrozen = snap.paused || obs.phase === 'finished';

      // Fast-path: skip per-car DOM/Map work while paused at the exact same revision after initial draw
      if (isFrozen && wasFrozen && obs.revision === frozenAtRevision && lastRenderedCoords.size === obs.cars.length) {
        window.__pitwallAnimStats = {
          rafFrames: frameCount,
          interpolatedMoves,
          perCarMoves:
            obs.cars.length > 0 ? Math.min(...obs.cars.map((c) => perCarMoveCount.get(c.driverId) ?? 0)) : 0,
          avgFrameMs: frameCount > 0 ? Math.round((totalFrameMs / frameCount) * 100) / 100 : 0,
          maxFrameMs: Math.round(maxFrameMs * 100) / 100,
          stallsOver250ms,
          pausedFrozen: true,
        };
        rafId = window.requestAnimationFrame(animate);
        return;
      }

      let alpha = 1;
      if (isFrozen) {
        if (!wasFrozen) {
          wasFrozen = true;
          frozenAtRevision = obs.revision;
        }
        // Hold exact visual position on pause; update to 1 if a command steps revision while paused
        alpha = obs.phase === 'finished' || obs.revision !== frozenAtRevision ? 1 : lastAlpha;
      } else {
        wasFrozen = false;
        alpha =
          !prevObs || snap.tickIntervalMs <= 0
            ? 1
            : Math.max(0, Math.min(1, (now - snap.lastTickWallMs) / snap.tickIntervalMs));
        lastAlpha = alpha;
      }

      const prevCarMap = prevObs
        ? new Map(prevObs.cars.map((c) => [c.driverId, c]))
        : null;

      for (const car of obs.cars) {
        const gEl = carGroupRefs.current[car.driverId];
        if (!gEl) continue;

        const prevCar = prevCarMap?.get(car.driverId);
        let pos = car.mapPosition;

        if (prevCar && !isFrozen) {
          if (prevCar.path === car.path) {
            if (car.path === 'track') {
              const pNorm = interpolateLoopProgress(
                prevCar.lapProgressNorm,
                car.lapProgressNorm,
                alpha,
              );
              pos = trackSampler.sampleAt(pNorm);
            } else {
              const pitNorm =
                prevCar.pitProgressNorm + (car.pitProgressNorm - prevCar.pitProgressNorm) * alpha;
              pos = pitSampler.sampleAt(pitNorm);
            }
          } else {
            // Smooth cross-path transition between main track and pit entry/exit curves
            const prevPos =
              prevCar.path === 'track'
                ? trackSampler.sampleAt(prevCar.lapProgressNorm)
                : pitSampler.sampleAt(prevCar.pitProgressNorm);
            const nextPos =
              car.path === 'track'
                ? trackSampler.sampleAt(car.lapProgressNorm)
                : pitSampler.sampleAt(car.pitProgressNorm);
            pos = {
              x: prevPos.x + (nextPos.x - prevPos.x) * alpha,
              y: prevPos.y + (nextPos.y - prevPos.y) * alpha,
            };
          }
        } else if (isFrozen) {
          // Hold previous rendered position when frozen unless a command stepped revision
          if (obs.revision === frozenAtRevision && lastRenderedCoords.has(car.driverId)) {
            continue;
          }
          pos =
            car.path === 'track'
              ? trackSampler.sampleAt(car.lapProgressNorm)
              : pitSampler.sampleAt(car.pitProgressNorm);
        } else {
          pos =
            car.path === 'track'
              ? trackSampler.sampleAt(car.lapProgressNorm)
              : pitSampler.sampleAt(car.pitProgressNorm);
        }

        const coordKey = `${pos.x.toFixed(2)},${pos.y.toFixed(2)}`;
        if (lastRenderedCoords.get(car.driverId) !== coordKey) {
          gEl.setAttribute('transform', `translate(${pos.x.toFixed(2)}, ${pos.y.toFixed(2)})`);
          lastRenderedCoords.set(car.driverId, coordKey);
          if (!isFrozen) {
            interpolatedMoves += 1;
            perCarMoveCount.set(car.driverId, (perCarMoveCount.get(car.driverId) ?? 0) + 1);
          }
        }
      }

      const activeMovesList = obs.cars.map((c) => perCarMoveCount.get(c.driverId) ?? 0);
      const minPerCarMoves = activeMovesList.length > 0 ? Math.min(...activeMovesList) : 0;

      window.__pitwallAnimStats = {
        rafFrames: frameCount,
        interpolatedMoves,
        perCarMoves: minPerCarMoves,
        avgFrameMs: frameCount > 0 ? Math.round((totalFrameMs / frameCount) * 100) / 100 : 0,
        maxFrameMs: Math.round(maxFrameMs * 100) / 100,
        stallsOver250ms,
        pausedFrozen: isFrozen,
      };

      rafId = window.requestAnimationFrame(animate);
    };

    rafId = window.requestAnimationFrame(animate);
    return () => {
      window.cancelAnimationFrame(rafId);
      delete window.__resetPitwallAnimStats;
    };
  }, [trackSampler, pitSampler]);

  const startPoint = trackSampler.sampleAt(0);
  const startNormal = trackSampler.sampleNormalAt(0);
  const dirArrowPt = trackSampler.sampleAt(0.025);
  const dirArrowTangent = trackSampler.sampleTangentAt(0.025);
  const dirArrowAngleDeg = (Math.atan2(dirArrowTangent.y, dirArrowTangent.x) * 180) / Math.PI;
  const sfOutSign =
    (startPoint.x - trackCentroid.x) * startNormal.x + (startPoint.y - trackCentroid.y) * startNormal.y >= 0
      ? 1
      : -1;
  const sfLabelPos = {
    x: startPoint.x + startNormal.x * sfOutSign * 16 * viewMetrics.scale,
    y: startPoint.y + startNormal.y * sfOutSign * 16 * viewMetrics.scale,
  };
  const activeYellowSectors = observation.localFlags
    .filter((f) => f.flag !== 'clear')
    .map((f) => `S${f.sectorIndex}`);
  const playerInPit = observation.cars.some((c) => c.isPlayer && c.path !== 'track');
  const avgWetPct = Math.round(avgWetness * 100);

  return (
    <section className="panel map-panel" aria-label="赛道实时位置图">
      <div className="panel-header">
        <h2>赛道与维修区追踪</h2>
        <span className="mono muted-sm" data-testid="track-map-meta">
          湿度 {avgWetPct}% · 抓地 {Math.round(observation.track.gripLevel * 100)}% · 橡胶 {Math.round(observation.track.rubberLevel * 100)}%
          {activeYellowSectors.length > 0 && ` · 黄旗 ${activeYellowSectors.join('/')}`}
        </span>
      </div>

      <div className="map-canvas-wrap">
        {(onOpenEngineering || onOpenWeatherRadar || onOpenPitMonitor) && (
          <div className="map-fui-dock" role="toolbar" aria-label="战术工程监控层">
            {onOpenEngineering && (
              <button
                type="button"
                className={`fui-layer-btn ${activeFuiLayer === 'engineering' ? 'is-active' : ''}`}
                data-testid="open-car-telemetry-btn"
                aria-expanded={activeFuiLayer === 'engineering'}
                onClick={onOpenEngineering}
                title="打开 F1 赛车工程实时监控（前翼/底板/胎温胎压/刹车/PU/ERS/冷却）"
              >
                <span className="fui-btn-dot" aria-hidden="true" />
                车体监控
              </button>
            )}
            {onOpenWeatherRadar && (
              <button
                type="button"
                className={`fui-layer-btn ${avgWetPct >= 15 || observation.weather.rainIntensity > 0 ? 'is-wet' : ''} ${activeFuiLayer === 'radar' ? 'is-active' : ''}`}
                data-testid="open-weather-radar-btn"
                aria-expanded={activeFuiLayer === 'radar'}
                onClick={onOpenWeatherRadar}
                title="打开赛道动态气象雷达与未来 30 分钟降雨预报"
              >
                <span className="fui-btn-dot" aria-hidden="true" />
                气象雷达{avgWetPct > 0 ? ` · ${avgWetPct}%` : ''}
              </button>
            )}
            {onOpenPitMonitor && (
              <button
                type="button"
                className={`fui-layer-btn ${playerInPit ? 'is-alert' : ''} ${activeFuiLayer === 'pitstop' ? 'is-active' : ''}`}
                data-testid="open-pit-monitor-btn"
                aria-expanded={activeFuiLayer === 'pitstop'}
                onClick={onOpenPitMonitor}
                title="打开维修区工位精密换胎监控与手动放行控制台"
              >
                <span className="fui-btn-dot" aria-hidden="true" />
                {playerInPit ? '进站作业中' : '工位监控'}
              </button>
            )}
          </div>
        )}
        {drsOverlay.zones.length > 0 && (
          <div className="map-drs-legend" aria-label="DRS 图例">
            <span className="map-legend-item">
              <i className={`map-legend-line ${drsEnabled ? '' : 'is-dim'}`} />
              <span>DRS 启用区({drsOverlay.zones.length})</span>
            </span>
            <span className="map-legend-item">
              <i className="map-legend-det" />
              <span>检测点</span>
            </span>
            <span className="map-legend-item">
              <i className="map-legend-active">DRS</i>
              <span>实车开启</span>
            </span>
          </div>
        )}
        <svg
          viewBox={viewMetrics.viewBox}
          preserveAspectRatio="xMidYMid meet"
          className="track-svg"
          role="img"
          aria-label="赛道实时俯视图"
        >
          {/* Pit lane path */}
          {pitSampler.svgPathData && (
            <path
              d={pitSampler.svgPathData}
              fill="none"
              stroke="#38BDF8"
              strokeWidth={4.4 * viewMetrics.scale}
              strokeDasharray={`${6 * viewMetrics.scale} ${4 * viewMetrics.scale}`}
              strokeLinecap="round"
              opacity={0.88}
            />
          )}

          {/* Main circuit outer casing */}
          {trackSampler.svgPathData && (
            <path
              d={trackSampler.svgPathData}
              fill="none"
              className="track-casing"
              stroke="var(--track-rim)"
              strokeWidth={14 * viewMetrics.scale}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}

          {/* Sector-colored smooth racing surface */}
          {sectorPaths.map((d, idx) => {
            const flag = observation.localFlags.find((f) => f.sectorIndex === idx + 1);
            const isYellow = Boolean(flag && flag.flag !== 'clear');
            const wet = sectorWetness[idx] ?? 0;
            const stroke = isYellow ? '#EAB308' : wet > 0.35 ? 'var(--track-wet)' : 'var(--track-dry)';
            return (
              <path
                key={idx}
                d={d}
                fill="none"
                stroke={stroke}
                strokeWidth={(isYellow ? 7.2 : 5.8) * viewMetrics.scale}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            );
          })}

          {/* DRS Activation Zones (green along track centerline, supporting S/F wrap-around) */}
          {drsOverlay.zones.map((z) => (
            <g
              key={z.id}
              data-testid="map-drs-zone"
              data-zone-id={z.id}
              data-zone-label={z.label}
              data-start-m={z.startM}
              data-end-m={z.endM}
              data-detection-m={z.detectionPointM}
              data-crosses-sf={z.crossesSf ? 'true' : 'false'}
              data-drs-enabled={drsEnabled ? 'true' : 'false'}
            >
              {z.pathData && (
                <path
                  className="track-drs-line"
                  d={z.pathData}
                  fill="none"
                  stroke="#22C55E"
                  strokeWidth={(drsEnabled ? 4.5 : 2.8) * viewMetrics.scale}
                  strokeDasharray={drsEnabled ? undefined : `${5 * viewMetrics.scale} ${3.5 * viewMetrics.scale}`}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={drsEnabled ? 0.96 : 0.52}
                >
                  <title>{`${z.label} 启用区 (${z.startM}m → ${z.endM}m${z.crossesSf ? '，跨起终点线' : ''})`}</title>
                </path>
              )}
              {/* Activation start tick */}
              <line
                x1={z.startPt.x - z.startNormal.x * 5.2 * viewMetrics.scale}
                y1={z.startPt.y - z.startNormal.y * 5.2 * viewMetrics.scale}
                x2={z.startPt.x + z.startNormal.x * 5.2 * viewMetrics.scale}
                y2={z.startPt.y + z.startNormal.y * 5.2 * viewMetrics.scale}
                stroke="#4ADE80"
                strokeWidth={1.8 * viewMetrics.scale}
                opacity={drsEnabled ? 0.95 : 0.6}
              />
              {/* Activation end tick */}
              <line
                x1={z.endPt.x - z.endNormal.x * 4.4 * viewMetrics.scale}
                y1={z.endPt.y - z.endNormal.y * 4.4 * viewMetrics.scale}
                x2={z.endPt.x + z.endNormal.x * 4.4 * viewMetrics.scale}
                y2={z.endPt.y + z.endNormal.y * 4.4 * viewMetrics.scale}
                stroke="#4ADE80"
                strokeWidth={1.4 * viewMetrics.scale}
                opacity={drsEnabled ? 0.8 : 0.45}
              />
              <text
                x={z.labelPos.x}
                y={z.labelPos.y}
                fill="#4ADE80"
                fontSize={8.6 * viewMetrics.scale}
                fontWeight="700"
                textAnchor="middle"
                dominantBaseline="middle"
                opacity={drsEnabled ? 0.95 : 0.62}
              >
                {z.label}
              </text>
            </g>
          ))}

          {/* DRS Detection Points (deduplicated when shared across zones) */}
          {drsOverlay.detections.map((d) => {
            const ds = 3.6 * viewMetrics.scale;
            return (
              <g
                key={d.id}
                data-testid="map-drs-detection"
                data-detection-m={d.distanceM}
                data-zone-ids={d.zoneIds.join(',')}
              >
                <line
                  x1={d.point.x - d.normal.x * 5.5 * viewMetrics.scale}
                  y1={d.point.y - d.normal.y * 5.5 * viewMetrics.scale}
                  x2={d.point.x + d.normal.x * 5.5 * viewMetrics.scale}
                  y2={d.point.y + d.normal.y * 5.5 * viewMetrics.scale}
                  stroke="#F59E0B"
                  strokeWidth={1.6 * viewMetrics.scale}
                  opacity={0.92}
                />
                <polygon
                  points={`${d.point.x},${d.point.y - ds} ${d.point.x + ds},${d.point.y} ${d.point.x},${d.point.y + ds} ${d.point.x - ds},${d.point.y}`}
                  fill="#F59E0B"
                  stroke="#080A0E"
                  strokeWidth={1.1 * viewMetrics.scale}
                >
                  <title>{`DRS 检测点 (${d.distanceM}m · ${d.zoneLabels.join(' / ')})`}</title>
                </polygon>
                <text
                  x={d.labelPos.x}
                  y={d.labelPos.y}
                  fill="#FBBF24"
                  fontSize={8.2 * viewMetrics.scale}
                  fontWeight="700"
                  textAnchor="middle"
                  dominantBaseline="middle"
                >
                  {d.tag}
                </text>
              </g>
            );
          })}

          {/* Corner numbers T1..Tn */}
          {projectedCorners.map((c) => (
            <g key={c.number} className="corner-label-group">
              <circle cx={c.anchor.x} cy={c.anchor.y} r={2.2 * viewMetrics.scale} fill="var(--subtle)" />
              <text
                x={c.labelPos.x}
                y={c.labelPos.y}
                fill="var(--muted)"
                fontSize={10 * viewMetrics.scale}
                fontWeight="600"
                textAnchor="middle"
                dominantBaseline="middle"
              >
                T{c.number}
              </text>
            </g>
          ))}

          {/* Start / Finish line (perpendicular to centerline) + driving direction chevron */}
          <g data-testid="map-sf-marker">
            <line
              x1={startPoint.x - startNormal.x * 8.5 * viewMetrics.scale}
              y1={startPoint.y - startNormal.y * 8.5 * viewMetrics.scale}
              x2={startPoint.x + startNormal.x * 8.5 * viewMetrics.scale}
              y2={startPoint.y + startNormal.y * 8.5 * viewMetrics.scale}
              stroke="#F3F4F6"
              strokeWidth={2.8 * viewMetrics.scale}
            />
            <g transform={`translate(${dirArrowPt.x}, ${dirArrowPt.y}) rotate(${dirArrowAngleDeg.toFixed(1)})`}>
              <polygon
                points={`${4.8 * viewMetrics.scale},0 ${-2.4 * viewMetrics.scale},${-3.2 * viewMetrics.scale} ${-2.4 * viewMetrics.scale},${3.2 * viewMetrics.scale}`}
                fill="#F3F4F6"
                stroke="#080A0E"
                strokeWidth={0.7 * viewMetrics.scale}
              />
            </g>
            <text
              x={sfLabelPos.x}
              y={sfLabelPos.y}
              fill="#F3F4F6"
              fontSize={9.6 * viewMetrics.scale}
              fontWeight="700"
              textAnchor="middle"
              dominantBaseline="middle"
            >
              S/F
            </text>
          </g>

          {/* Cars (60fps transformed via refs) */}
          {[...observation.cars]
            .sort((a, b) => Number(a.isPlayer) - Number(b.isPlayer) || Number(a.drsActive) - Number(b.drsActive))
            .map((car) => {
              const isSelected = car.driverId === selectedDriverId;
              const baseR = car.isPlayer ? (isSelected ? 8.8 : 7.5) : 5.2;
              const r = baseR * viewMetrics.scale;
              const showLabel = car.isPlayer || car.position <= 4 || car.drsActive;
              const initialPos =
                car.path === 'track'
                  ? trackSampler.sampleAt(car.lapProgressNorm)
                  : pitSampler.sampleAt(car.pitProgressNorm);
              const badgeW = 24 * viewMetrics.scale;
              const badgeH = 10.5 * viewMetrics.scale;
              return (
                <g
                  key={car.driverId}
                  ref={(el) => {
                    carGroupRefs.current[car.driverId] = el;
                    if (el && !el.getAttribute('transform')) {
                      el.setAttribute(
                        'transform',
                        `translate(${initialPos.x.toFixed(2)}, ${initialPos.y.toFixed(2)})`,
                      );
                    }
                  }}
                  data-testid={`map-car-${car.driverId}`}
                  data-drs-active={car.drsActive ? 'true' : 'false'}
                  data-lap-dist-m={Math.round(car.lapProgressNorm * lengthM)}
                >
                  {car.drsActive && (
                    <circle
                      r={r + 5.4 * viewMetrics.scale}
                      fill="none"
                      stroke="#22C55E"
                      strokeWidth={2 * viewMetrics.scale}
                      opacity={0.96}
                    />
                  )}
                  {car.isPlayer && (
                    <circle
                      r={r + 3.4 * viewMetrics.scale}
                      fill="none"
                      stroke={isSelected ? '#FFFFFF' : car.teamColor}
                      strokeWidth={1.6 * viewMetrics.scale}
                      opacity={0.92}
                    />
                  )}
                  <circle
                    r={r}
                    fill={car.teamColor}
                    stroke="#080A0E"
                    strokeWidth={1.5 * viewMetrics.scale}
                  />
                  {car.drsActive && (
                    <g
                      transform={`translate(0, ${-(r + 9.5 * viewMetrics.scale)})`}
                      data-testid={`map-car-drs-badge-${car.driverId}`}
                    >
                      <rect
                        x={-badgeW / 2}
                        y={-badgeH / 2}
                        width={badgeW}
                        height={badgeH}
                        rx={3 * viewMetrics.scale}
                        fill="#22C55E"
                        stroke="#DCFCE7"
                        strokeWidth={0.9 * viewMetrics.scale}
                      />
                      <text
                        x={0}
                        y={0.6 * viewMetrics.scale}
                        fill="#052E16"
                        fontSize={7.4 * viewMetrics.scale}
                        fontWeight="800"
                        textAnchor="middle"
                        dominantBaseline="middle"
                      >
                        DRS
                      </text>
                    </g>
                  )}
                  {showLabel && (
                    <text
                      className="map-driver-label"
                      x={10 * viewMetrics.scale}
                      y={3.5 * viewMetrics.scale}
                      fill={car.isPlayer ? '#F3F4F6' : car.drsActive ? '#86EFAC' : '#CBD5E1'}
                      fontSize={(car.isPlayer ? 11.5 : 9.8) * viewMetrics.scale}
                      fontWeight={car.isPlayer || car.drsActive ? '700' : '600'}
                    >
                      {car.driverCode}
                    </text>
                  )}
                </g>
              );
            })}
        </svg>
      </div>

      <div className="map-footer-grid">
        <div className="sector-wetness-bar">
          {sectorWetness.map((w, idx) => {
            const localFlag = observation.localFlags.find((f) => f.sectorIndex === idx + 1);
            const isYellow = Boolean(localFlag && localFlag.flag !== 'clear');
            return (
              <div
                key={idx}
                className={`sector-wet-pill ${isYellow ? 'is-yellow' : ''}`}
                data-testid={`sector-pill-${idx + 1}`}
              >
                <span>
                  S{idx + 1} {isYellow ? '黄旗' : '湿度'}
                </span>
                <strong className="mono">{Math.round(w * 100)}%</strong>
              </div>
            );
          })}
        </div>
        <div className="weather-outlook-strip">
          <details ref={weatherDetailsRef}>
            <summary className="pill pill-info weather-outlook-toggle">气象预报 · 未来 {observation.weatherForecast.horizonMin} 分钟</summary>
            <div className="weather-outlook-detail wetness-popover mono" data-testid="weather-outlook-detail">
              <span>当前降雨 {Math.round(observation.weather.rainIntensity * 100)}% · 赛温 {observation.weather.trackTempC.toFixed(1)}°C</span>
              <span>预计降雨强度 {observation.weatherForecast.rainRangePct.join('–')}%</span>
            </div>
          </details>
          <span className="muted-sm">{observation.weatherForecast.note}</span>
        </div>
      </div>
    </section>
  );
}
