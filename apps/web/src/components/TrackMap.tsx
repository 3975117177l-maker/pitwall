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
  const drsZonePaths = useMemo(
    () =>
      (drsZones ?? []).map((z) => ({
        id: z.id,
        pathData: trackSampler.sliceSvgPath(z.startM / Math.max(1, lengthM), z.endM / Math.max(1, lengthM)),
        detectionPoint: trackSampler.sampleAt(z.detectionPointM / Math.max(1, lengthM)),
      })),
    [trackSampler, drsZones, lengthM],
  );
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
    const vbX = Math.round((minX - pad) * 10) / 10;
    const vbY = Math.round((minY - pad) * 10) / 10;
    const vbW = Math.round((spanX + pad * 2) * 10) / 10;
    const vbH = Math.round((spanY + pad * 2) * 10) / 10;
    const scale = Math.max(0.72, Math.min(1.08, Math.max(vbW, vbH) / 480));
    return {
      viewBox: `${vbX} ${vbY} ${vbW} ${vbH}`,
      scale,
    };
  }, [trackSampler, pitSampler, projectedCorners]);

  const carGroupRefs = useRef<Record<string, SVGGElement | null>>({});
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
  const activeYellowSectors = observation.localFlags
    .filter((f) => f.flag !== 'clear')
    .map((f) => `S${f.sectorIndex}`);

  return (
    <section className="panel map-panel" aria-label="赛道实时位置图">
      <div className="panel-header">
        <h2>赛道与维修区追踪</h2>
        <span className="mono muted-sm" data-testid="track-map-meta">
          湿度 {Math.round(avgWetness * 100)}% · 抓地 {Math.round(observation.track.gripLevel * 100)}% · 橡胶 {Math.round(observation.track.rubberLevel * 100)}%
          {activeYellowSectors.length > 0 && ` · 黄旗 ${activeYellowSectors.join('/')}`}
        </span>
      </div>

      <div className="map-canvas-wrap">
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
              stroke="#1C2029"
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
            const stroke = isYellow ? '#EAB308' : wet > 0.35 ? '#2C6B9E' : '#555D6E';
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

          {/* DRS Zones & Detection Points */}
          {drsZonePaths.map((z) => (
            <g key={z.id} data-testid="map-drs-zone" data-drs-enabled={drsEnabled ? 'true' : 'false'}>
              {z.pathData && (
                <path
                  d={z.pathData}
                  fill="none"
                  stroke={drsEnabled ? '#22C55E' : '#64748B'}
                  strokeWidth={(drsEnabled ? 2.6 : 1.6) * viewMetrics.scale}
                  strokeDasharray={drsEnabled ? undefined : `${4 * viewMetrics.scale} ${3 * viewMetrics.scale}`}
                  strokeLinecap="round"
                  opacity={drsEnabled ? 0.92 : 0.45}
                />
              )}
              <circle
                cx={z.detectionPoint.x}
                cy={z.detectionPoint.y}
                r={2.8 * viewMetrics.scale}
                fill={drsEnabled ? '#22C55E' : '#64748B'}
                stroke="#080A0E"
                strokeWidth={0.9 * viewMetrics.scale}
              >
                <title>DRS 检测点 ({z.id})</title>
              </circle>
            </g>
          ))}

          {/* Corner numbers T1..Tn */}
          {projectedCorners.map((c) => (
            <g key={c.number} className="corner-label-group">
              <circle cx={c.anchor.x} cy={c.anchor.y} r={2.2 * viewMetrics.scale} fill="#767E8E" />
              <text
                x={c.labelPos.x}
                y={c.labelPos.y}
                fill="#9BA3B4"
                fontSize={10 * viewMetrics.scale}
                fontWeight="600"
                textAnchor="middle"
                dominantBaseline="middle"
              >
                T{c.number}
              </text>
            </g>
          ))}

          {/* Start / Finish line */}
          <g transform={`translate(${startPoint.x}, ${startPoint.y})`}>
            <line
              x1={-5.5 * viewMetrics.scale}
              y1={-10.5 * viewMetrics.scale}
              x2={5.5 * viewMetrics.scale}
              y2={10.5 * viewMetrics.scale}
              stroke="#F3F4F6"
              strokeWidth={2.8 * viewMetrics.scale}
            />
            <text
              x={9 * viewMetrics.scale}
              y={-9 * viewMetrics.scale}
              fill="#F3F4F6"
              fontSize={10.5 * viewMetrics.scale}
              fontWeight="700"
            >
              S/F
            </text>
          </g>

          {/* Cars (60fps transformed via refs) */}
          {[...observation.cars]
            .sort((a, b) => Number(a.isPlayer) - Number(b.isPlayer))
            .map((car) => {
              const isSelected = car.driverId === selectedDriverId;
              const baseR = car.isPlayer ? (isSelected ? 8.8 : 7.5) : 5.2;
              const r = baseR * viewMetrics.scale;
              const showLabel = car.isPlayer || car.position <= 4;
              return (
                <g
                  key={car.driverId}
                  ref={(el) => {
                    carGroupRefs.current[car.driverId] = el;
                    if (el && !el.getAttribute('transform')) {
                      el.setAttribute(
                        'transform',
                        `translate(${car.mapPosition.x}, ${car.mapPosition.y})`,
                      );
                    }
                  }}
                  data-testid={`map-car-${car.driverId}`}
                  data-drs-active={car.drsActive ? 'true' : 'false'}
                >
                  {car.drsActive && (
                    <circle
                      r={r + 5.6 * viewMetrics.scale}
                      fill="none"
                      stroke="#22C55E"
                      strokeWidth={1.8 * viewMetrics.scale}
                      opacity={0.95}
                    />
                  )}
                  {car.isPlayer && (
                    <circle
                      r={r + 3.6 * viewMetrics.scale}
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
                  {showLabel && (
                    <text
                      x={10 * viewMetrics.scale}
                      y={3.5 * viewMetrics.scale}
                      fill={car.isPlayer ? '#F3F4F6' : '#CBD5E1'}
                      fontSize={(car.isPlayer ? 11.5 : 9.8) * viewMetrics.scale}
                      fontWeight={car.isPlayer ? '700' : '600'}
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
          <span className="pill pill-info">气象预报 · 未来 {observation.weatherForecast.horizonMin} 分钟</span>
          <span className="muted-sm">{observation.weatherForecast.note}</span>
        </div>
      </div>
    </section>
  );
}
