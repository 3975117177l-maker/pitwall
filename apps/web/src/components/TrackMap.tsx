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
  const { trackPoints, pitPoints, avgWetness, sectorWetness, lengthM, corners } = observation.track;

  const trackSampler = useMemo(
    () => buildSmoothPolyline(trackPoints, true, 6),
    [observation.scenarioId, observation.scenarioVersion],
  );
  const pitSampler = useMemo(
    () => buildSmoothPolyline(pitPoints, false, 6),
    [observation.scenarioId, observation.scenarioVersion],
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
        <h2>赛道与维修区实时追踪</h2>
        <span className="mono muted-sm" data-testid="track-map-meta">
          均湿 {Math.round(avgWetness * 100)}% · 抓地 {Math.round(observation.track.gripLevel * 100)}%
          {activeYellowSectors.length > 0 && ` · 局部黄旗 ${activeYellowSectors.join('/')}`}
        </span>
      </div>

      <div className="map-canvas-wrap">
        <svg viewBox="0 0 600 340" className="track-svg" role="img" aria-label="赛道实时俯视图">
          {/* Pit lane path */}
          {pitSampler.svgPathData && (
            <path
              d={pitSampler.svgPathData}
              fill="none"
              stroke="#4E92DF"
              strokeWidth="4.5"
              strokeDasharray="6 4"
              strokeLinecap="round"
              opacity={0.85}
            />
          )}

          {/* Main circuit outer casing */}
          {trackSampler.svgPathData && (
            <path
              d={trackSampler.svgPathData}
              fill="none"
              stroke="#242C38"
              strokeWidth="15"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}

          {/* Sector-colored smooth racing surface */}
          {sectorPaths.map((d, idx) => {
            const flag = observation.localFlags.find((f) => f.sectorIndex === idx + 1);
            const isYellow = Boolean(flag && flag.flag !== 'clear');
            const wet = sectorWetness[idx] ?? 0;
            const stroke = isYellow ? '#F4CB59' : wet > 0.35 ? '#35669A' : '#5B677B';
            return (
              <path
                key={idx}
                d={d}
                fill="none"
                stroke={stroke}
                strokeWidth={isYellow ? 7.5 : 6}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            );
          })}

          {/* Corner numbers T1..Tn */}
          {projectedCorners.map((c) => (
            <g key={c.number} className="corner-label-group">
              <circle cx={c.anchor.x} cy={c.anchor.y} r="2" fill="#98A2B3" />
              <text
                x={c.labelPos.x}
                y={c.labelPos.y}
                fill="#8E9AAE"
                fontSize="9.5"
                textAnchor="middle"
                dominantBaseline="middle"
              >
                T{c.number}
              </text>
            </g>
          ))}

          {/* Start / Finish line */}
          <g transform={`translate(${startPoint.x}, ${startPoint.y})`}>
            <line x1="-6" y1="-11" x2="6" y2="11" stroke="#E4E7EC" strokeWidth="3" />
            <text x="10" y="-10" fill="#E4E7EC" fontSize="10.5" fontWeight="700">
              S/F
            </text>
          </g>

          {/* Cars (60fps transformed via refs) */}
          {[...observation.cars]
            .sort((a, b) => Number(a.isPlayer) - Number(b.isPlayer))
            .map((car) => {
              const isSelected = car.driverId === selectedDriverId;
              const r = car.isPlayer ? (isSelected ? 8.5 : 7) : 5;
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
                  >
                  {car.isPlayer && (
                    <circle
                      r={r + 3.5}
                      fill="none"
                      stroke={isSelected ? '#FFFFFF' : car.teamColor}
                      strokeWidth="1.6"
                      opacity={0.9}
                    />
                  )}
                  <circle r={r} fill={car.teamColor} stroke="#0D1016" strokeWidth="1.5" />
                  {showLabel && (
                    <text
                      x="10"
                      y="3.5"
                      fill={car.isPlayer ? '#FFFFFF' : '#CBD5E1'}
                      fontSize={car.isPlayer ? '11' : '9.5'}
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
          <span className="pill pill-info">预测 · 未来 {observation.weatherForecast.horizonMin}m</span>
          <span className="muted-sm">{observation.weatherForecast.note}</span>
        </div>
      </div>
    </section>
  );
}
