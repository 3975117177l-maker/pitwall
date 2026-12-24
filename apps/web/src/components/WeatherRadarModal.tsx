import type { PlayerObservation } from '@pitwall/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type CircuitRadarGeography,
  NEXRAD_BANDS,
  dbzToMmH,
  fbm4,
  formatLatLon,
  getCircuitRadarGeo,
  lookupNexradRgba,
  ridgedNoise3,
} from '../app/radarGeography.js';
import { formatRaceClock } from './format.js';

interface WeatherRadarModalProps {
  open: boolean;
  observation: PlayerObservation;
  onClose: () => void;
}

type RadarProduct = 'reflectivity' | 'precip_rate' | 'ir_satellite';
type ZoomRangeKm = 15 | 35 | 65;

interface MesoscaleCell {
  id: string;
  /** World offset from circuit at t = 0 (NOW), km (+x East, +y North) */
  x0Km: number;
  y0Km: number;
  /** Major / minor semi-axes in km */
  rxKm: number;
  ryKm: number;
  rotRad: number;
  peakDbz: number;
  cloudTopKm: number;
  /** Motion speed multiplier relative to synoptic wind */
  speedMul: number;
  /** Show SCIT tracking badge & forecast cone */
  tracked: boolean;
}

interface RadarForecastSlot {
  minuteOffset: number;
  label: string;
  rainProbPct: number;
  peakDbz: number;
  intensityMmH: number;
}

interface CursorProbe {
  px: number;
  py: number;
  lat: number;
  lon: number;
  distKm: number;
  bearingLabel: string;
  dbz: number;
  mmh: number;
  cloudTempC: number;
}

interface WindParticle {
  x: number;
  y: number;
  age: number;
  maxAge: number;
}

const CANVAS_W = 680;
const CANVAS_H = 390;
const FIELD_W = 226;
const FIELD_H = 130;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function compassDirFromMathDeg(deg: number): string {
  // Math deg (0=E, 90=N) -> compass bearing (0=N, 90=E)
  const bearing = ((90 - deg) % 360 + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(bearing / 45) % 8] ?? 'NE';
}

function bearingLabelFromDelta(dxKm: number, dyKm: number): string {
  const mathDeg = (Math.atan2(dyKm, dxKm) * 180) / Math.PI;
  return compassDirFromMathDeg(mathDeg);
}

/**
 * Evaluate continuous IR 10.8µm cloud cover (0..1) and mesoscale Doppler
 * reflectivity (dBZ) at world coordinate (xKm, yKm) and forecast time (min).
 * Uses domain-warped 4-octave fBM + ridged convective cellular cores (NEVER smooth ovals).
 */
function sampleMeteoField(
  xKm: number,
  yKm: number,
  timeMin: number,
  ux: number,
  uy: number,
  speedKmPerMin: number,
  cells: MesoscaleCell[],
  cloudBias: number,
  circuitDryGuard: boolean,
): { dbz: number; cloud: number } {
  const advX = ux * speedKmPerMin * timeMin;
  const advY = uy * speedKmPerMin * timeMin;
  const evolve = timeMin * 0.018;

  // 1. Domain-warped geostationary IR satellite cloud deck (always alive across region!)
  const cx = (xKm - advX * 0.72) * 0.052;
  const cy = (yKm - advY * 0.72) * 0.052;
  const warpX = fbm4(cx + 3.1 + evolve, cy - 1.7) - 0.5;
  const warpY = fbm4(cx - 5.4, cy + 4.2 - evolve) - 0.5;
  const baseCloud = fbm4(cx + warpX * 1.45, cy + warpY * 1.45);
  const fineWisp = fbm4(cx * 2.4 - warpY * 0.8 + 11.2, cy * 2.4 + warpX * 0.8);
  let cloud = clamp((baseCloud * 0.74 + fineWisp * 0.26 - 0.34 + cloudBias) * 2.15, 0, 1);

  // 2. Mesoscale Stratiform + Embedded Convective Radar Reflectivity (dBZ)
  let dbz = 0;
  for (let i = 0; i < cells.length; i += 1) {
    const c = cells[i]!;
    const cellX = c.x0Km + advX * c.speedMul;
    const cellY = c.y0Km + advY * c.speedMul;
    const dx = xKm - cellX;
    const dy = yKm - cellY;
    // Quick bounding cull
    const maxR = Math.max(c.rxKm, c.ryKm) * 2.35;
    if (Math.abs(dx) > maxR || Math.abs(dy) > maxR) continue;

    // Rotate into frontal alignment
    const cosR = Math.cos(-c.rotRad);
    const sinR = Math.sin(-c.rotRad);
    const rx = dx * cosR - dy * sinR;
    const ry = dx * sinR + dy * cosR;

    // Domain warp perimeter so rain bands have jagged, feathery, torn edges (zero oval look!)
    const sx = (xKm - advX * c.speedMul) * 0.11;
    const sy = (yKm - advY * c.speedMul) * 0.11;
    const dwX = (fbm4(sx + i * 5.7, sy - i * 3.1) - 0.5) * c.rxKm * 0.78;
    const dwY = (fbm4(sx - i * 2.9 + 8.3, sy + i * 4.7) - 0.5) * c.ryKm * 0.78;

    const nx = (rx + dwX) / c.rxKm;
    const ny = (ry + dwY) / c.ryKm;
    // Asymmetric leading edge: steeper convective wall downwind (nx > 0), broader trailing stratiform tail (nx < 0)
    const asymNx = nx > 0 ? nx * 1.24 : nx * 0.86;
    const dist2 = asymNx * asymNx + ny * ny;

    if (dist2 < 2.8) {
      const stratiformEnv = Math.exp(-dist2 * 1.08);
      const texture = fbm4(sx * 1.85 + 2.1, sy * 1.85 - 1.4);
      const convectiveCore = Math.pow(ridgedNoise3(sx * 2.1 + i * 3.3, sy * 2.1 + 1.9), 2.1);

      // Broad 10-34 dBZ stratiform shield + vivid 40-60 dBZ embedded convective cores (yellow/orange/red!)
      const stratDbz = c.peakDbz * 0.72 * stratiformEnv * (0.62 + texture * 0.65);
      const coreEnv = Math.exp(-dist2 * 1.95);
      const coreDbz = c.peakDbz * coreEnv * (0.86 + convectiveCore * 0.44);
      const cellDbz = Math.max(stratDbz, coreDbz);
      if (cellDbz > dbz) dbz = cellDbz;

      // Dense storm anvil thickens IR cloud deck right above rain cells
      const anvilCloud = clamp(stratiformEnv * 0.95 + coreEnv * 0.45, 0, 1);
      if (anvilCloud > cloud) cloud = anvilCloud;
    }
  }

  // Keep circuit center honestly clear (0 dBZ) when live track rain is 0% at NOW
  if (circuitDryGuard && Math.abs(timeMin) < 4) {
    const rTrack = Math.hypot(xKm, yKm);
    if (rTrack < 7.5) {
      const atten = clamp((rTrack - 2.6) / 4.9, 0, 1);
      dbz *= atten * atten;
    }
  }

  return { dbz: clamp(dbz, 0, 68), cloud };
}

/** Pre-bake Layer 0 + Layer 1: Authentic WGS84 Dark GIS Topographic Basemap */
function renderStaticBasemap(
  geo: CircuitRadarGeography,
  zoomKm: ZoomRangeKm,
): HTMLCanvasElement {
  const off = document.createElement('canvas');
  off.width = CANVAS_W;
  off.height = CANVAS_H;
  const ctx = off.getContext('2d');
  if (!ctx) return off;

  const cx = CANVAS_W / 2;
  const cy = CANVAS_H / 2;
  const pxPerKm = (CANVAS_H * 0.47) / zoomKm;
  const toX = (dxKm: number) => cx + dxKm * pxPerKm;
  const toY = (dyKm: number) => cy - dyKm * pxPerKm;

  // 1. Neutral dark charcoal landmass base + subtle NW-lit elevation hillshade
  const hw = 170;
  const hh = 98;
  const hillCanvas = document.createElement('canvas');
  hillCanvas.width = hw;
  hillCanvas.height = hh;
  const hctx = hillCanvas.getContext('2d');
  if (hctx) {
    const img = hctx.createImageData(hw, hh);
    const evalElev = (dxKm: number, dyKm: number): number => {
      let h = fbm4(dxKm * 0.08 + 13.4, dyKm * 0.08 - 7.2) * 0.28;
      for (const hill of geo.hills) {
        const rx = dxKm - hill.dxKm;
        const ry = dyKm - hill.dyKm;
        const cr = Math.cos(-hill.rotRad);
        const sr = Math.sin(-hill.rotRad);
        const lx = (rx * cr - ry * sr) / hill.rxKm;
        const ly = (rx * sr + ry * cr) / hill.ryKm;
        const d2 = lx * lx + ly * ly;
        if (d2 < 3.5) {
          h += hill.height * Math.exp(-d2 * 0.95) * (0.65 + 0.55 * fbm4(dxKm * 0.16, dyKm * 0.16));
        }
      }
      return h;
    };

    const eps = Math.max(0.4, zoomKm * 0.025);
    for (let py = 0; py < hh; py += 1) {
      const dyKm = (cy - (py / hh) * CANVAS_H) / pxPerKm;
      for (let px = 0; px < hw; px += 1) {
        const dxKm = ((px / hw) * CANVAS_W - cx) / pxPerKm;
        const e0 = evalElev(dxKm, dyKm);
        const ex = evalElev(dxKm + eps, dyKm);
        const ey = evalElev(dxKm, dyKm + eps);
        // Subtle NW directional hillshade
        const slope = ((ey - e0) - (ex - e0)) * 2.2;
        const shade = clamp(18 + e0 * 11 + slope * 14, 11, 36);
        const idx = (py * hw + px) * 4;
        img.data[idx] = Math.round(shade);
        img.data[idx + 1] = Math.round(shade + 1);
        img.data[idx + 2] = Math.round(shade + 4);
        img.data[idx + 3] = 255;
      }
    }
    hctx.putImageData(img, 0, 0);
    ctx.drawImage(hillCanvas, 0, 0, CANVAS_W, CANVAS_H);
  } else {
    ctx.fillStyle = '#121317';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }

  // 2. Subtle Urban Area Footprints around major cities
  for (const city of geo.cities) {
    if (!city.major) continue;
    const ux = toX(city.dxKm);
    const uy = toY(city.dyKm);
    const ur = Math.max(7, 3.8 * pxPerKm);
    const g = ctx.createRadialGradient(ux, uy, 1, ux, uy, ur);
    g.addColorStop(0, 'rgba(255, 255, 255, 0.065)');
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(ux, uy, ur, 0, Math.PI * 2);
    ctx.fill();
  }

  // 3. Sea / Ocean Water Polygon (Monaco Mediterranean Sea)
  if (geo.seaPolygon && geo.seaPolygon.length > 2) {
    ctx.save();
    ctx.beginPath();
    geo.seaPolygon.forEach(([dx, dy], idx) => {
      if (idx === 0) ctx.moveTo(toX(dx), toY(dy));
      else ctx.lineTo(toX(dx), toY(dy));
    });
    ctx.closePath();
    ctx.fillStyle = '#080a0f';
    ctx.fill();
    ctx.restore();
  }

  // 4. Coastline crisp stroke
  if (geo.coastline && geo.coastline.length > 1) {
    ctx.save();
    ctx.beginPath();
    geo.coastline.forEach(([dx, dy], idx) => {
      if (idx === 0) ctx.moveTo(toX(dx), toY(dy));
      else ctx.lineTo(toX(dx), toY(dy));
    });
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  // 5. Major Rivers (Rhine, Neckar, Danube, Great Ouse, Var)
  for (const river of geo.rivers) {
    ctx.save();
    ctx.beginPath();
    river.points.forEach(([dx, dy], idx) => {
      if (idx === 0) ctx.moveTo(toX(dx), toY(dy));
      else ctx.lineTo(toX(dx), toY(dy));
    });
    ctx.strokeStyle = '#0b121d';
    ctx.lineWidth = Math.max(3, pxPerKm * 0.48);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.strokeStyle = '#253852';
    ctx.lineWidth = Math.max(1.3, pxPerKm * 0.22);
    ctx.stroke();
    ctx.restore();
  }

  // 6. Motorways / Autobahns + subtle route shields
  for (const road of geo.highways) {
    ctx.save();
    ctx.beginPath();
    road.points.forEach(([dx, dy], idx) => {
      if (idx === 0) ctx.moveTo(toX(dx), toY(dy));
      else ctx.lineTo(toX(dx), toY(dy));
    });
    ctx.strokeStyle = 'rgba(120, 113, 108, 0.36)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    if (road.label && road.points.length >= 3) {
      const mid = road.points[Math.floor(road.points.length / 2)]!;
      const mx = toX(mid[0]);
      const my = toY(mid[1]);
      if (mx > 30 && mx < CANVAS_W - 30 && my > 30 && my < CANVAS_H - 30) {
        ctx.fillStyle = '#18181b';
        ctx.strokeStyle = 'rgba(161, 161, 170, 0.38)';
        ctx.lineWidth = 0.9;
        ctx.fillRect(mx - 11, my - 6, 22, 12);
        ctx.strokeRect(mx - 11, my - 6, 22, 12);
        ctx.fillStyle = '#a1a1aa';
        ctx.font = 'bold 8px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(road.label, mx, my + 3);
      }
    }
    ctx.restore();
  }

  // 7. WGS84 Lat/Lon Graticule Grid
  const stepDeg = zoomKm <= 15 ? 0.05 : zoomKm <= 35 ? 0.1 : 0.25;
  const cosLat = Math.cos((geo.lat * Math.PI) / 180);
  const halfLatSpan = (CANVAS_H / 2 / pxPerKm) / 110.574;
  const halfLonSpan = (CANVAS_W / 2 / pxPerKm) / (111.32 * cosLat);

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.lineWidth = 0.8;
  ctx.font = '8.5px monospace';
  ctx.fillStyle = 'rgba(161, 161, 170, 0.55)';

  const minLat = Math.floor((geo.lat - halfLatSpan) / stepDeg) * stepDeg;
  for (let lat = minLat; lat <= geo.lat + halfLatSpan; lat += stepDeg) {
    const py = toY((lat - geo.lat) * 110.574);
    if (py < 18 || py > CANVAS_H - 18) continue;
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(CANVAS_W, py);
    ctx.stroke();
    ctx.fillText(`${lat.toFixed(2)}°N`, 6, py - 3);
  }

  const minLon = Math.floor((geo.lon - halfLonSpan) / stepDeg) * stepDeg;
  for (let lon = minLon; lon <= geo.lon + halfLonSpan; lon += stepDeg) {
    const px = toX((lon - geo.lon) * 111.32 * cosLat);
    if (px < 40 || px > CANVAS_W - 40) continue;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, CANVAS_H);
    ctx.stroke();
    const h = lon >= 0 ? 'E' : 'W';
    ctx.fillText(`${Math.abs(lon).toFixed(2)}°${h}`, px + 3, CANVAS_H - 6);
  }
  ctx.restore();

  return off;
}

export function WeatherRadarModal({ open, observation, onClose }: WeatherRadarModalProps) {
  const [expanded, setExpanded] = useState(false);
  const [product, setProduct] = useState<RadarProduct>('reflectivity');
  const [zoomKm, setZoomKm] = useState<ZoomRangeKm>(35);
  const [showClouds, setShowClouds] = useState(true);
  const [showWind, setShowWind] = useState(true);
  const [showTracks, setShowTracks] = useState(true);
  const [forecastMin, setForecastMin] = useState(0); // -15m .. +30m (0 = LIVE NOW)
  const [playing, setPlaying] = useState(false);
  const [probe, setProbe] = useState<CursorProbe | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sweepRef = useRef(0);
  const windParticlesRef = useRef<WindParticle[]>([]);
  const basemapRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const meteoLayerRef = useRef<{ key: string; cloudCanvas: HTMLCanvasElement; radarCanvas: HTMLCanvasElement } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const { weather, weatherForecast, track } = observation;
  const geo = useMemo(() => getCircuitRadarGeo(observation.scenarioId), [observation.scenarioId]);

  const meteo = useMemo(() => {
    const motionDeg = geo.defaultStormMotionDeg;
    const motionRad = (motionDeg * Math.PI) / 180;
    const ux = Math.cos(motionRad);
    const uy = Math.sin(motionRad);
    const speedKph = Math.round(geo.defaultWindSpeedKph + weather.rainIntensity * 14);
    const speedKmPerMin = speedKph / 60;
    const dirLabel = compassDirFromMathDeg(motionDeg);
    const humidityPct = Math.round(clamp(48 + track.avgWetness * 40 + weather.rainIntensity * 26, 38, 98));
    const dewPointC = Math.round((weather.airTempC - (100 - humidityPct) / 5) * 10) / 10;
    const pressureHpa = Math.round(1017 - weather.rainIntensity * 11 - (weatherForecast.rainTrend === 'wetting' ? 4 : 0));
    const vcpMode =
      weather.rainIntensity > 0.35
        ? 'VCP 12 · CONVECTIVE'
        : weather.rainIntensity > 0.05 || weatherForecast.rainTrend === 'wetting'
          ? 'VCP 215 · PRECIP'
          : 'VCP 35 · REGIONAL';
    return {
      motionDeg,
      motionRad,
      ux,
      uy,
      speedKph,
      speedKmPerMin,
      dirLabel,
      humidityPct,
      dewPointC,
      pressureHpa,
      vcpMode,
    };
  }, [geo, track.avgWetness, weather.rainIntensity, weather.airTempC, weatherForecast.rainTrend]);

  // 6-slot forecast strictly derived from observation (zero hidden schedule leak)
  const forecastSlots = useMemo<RadarForecastSlot[]>(() => {
    const [minPct, maxPct] = weatherForecast.rainRangePct;
    const midPct = (minPct + maxPct) / 2;
    const currentPct = Math.round(clamp(weather.rainIntensity * 100, 0, 100));
    return [0, 5, 10, 15, 20, 30].map((m) => {
      const t = m / 30;
      const targetPct =
        weatherForecast.rainTrend === 'wetting'
          ? Math.max(midPct, maxPct * 0.94)
          : weatherForecast.rainTrend === 'drying'
            ? Math.min(midPct, minPct + 6)
            : midPct;
      const rainProbPct = Math.round(clamp(currentPct * (1 - t) + targetPct * t, 0, 100));
      const peakDbz = rainProbPct < 6 ? 0 : Math.round(18 + (rainProbPct / 100) * 42);
      return {
        minuteOffset: m,
        label: m === 0 ? '现在' : `+${m}m`,
        rainProbPct,
        peakDbz,
        intensityMmH: dbzToMmH(peakDbz),
      };
    });
  }, [weather.rainIntensity, weatherForecast]);

  // Regional Mesoscale Storm Cells (ALWAYS authentic & physically honest!)
  // - Wet/wetting: primary convective front directly over or approaching circuit
  // - Dry/drying window (e.g. Hockenheim L25): departing rain band downwind + upwind peripheral cells 18-36km away,
  //   keeping the circuit center accurately clear (0 dBZ) while showing genuine regional weather!
  const mesoscaleCells = useMemo<MesoscaleCell[]>(() => {
    const { ux, uy, motionRad } = meteo;
    const px = -uy; // perpendicular left vector
    const py = ux;
    const rainNow = weather.rainIntensity;
    const wetting = weatherForecast.rainTrend === 'wetting';
    const drying = weatherForecast.rainTrend === 'drying' || (rainNow < 0.05 && track.avgWetness > 0.08);

    if (rainNow >= 0.05) {
      // Active rain over circuit!
      const peakMain = Math.round(clamp(38 + rainNow * 24, 38, 62));
      return [
        {
          id: 'H1',
          x0Km: -ux * 2.5 + px * 1.5,
          y0Km: -uy * 2.5 + py * 1.5,
          rxKm: 13.5,
          ryKm: 7.5,
          rotRad: motionRad - 0.18,
          peakDbz: peakMain,
          cloudTopKm: Number((7.5 + rainNow * 4.8).toFixed(1)),
          speedMul: 1.0,
          tracked: true,
        },
        {
          id: 'M2',
          x0Km: -ux * 19 + px * 9.5,
          y0Km: -uy * 19 + py * 9.5,
          rxKm: 15.0,
          ryKm: 8.5,
          rotRad: motionRad + 0.12,
          peakDbz: Math.max(28, peakMain - 6),
          cloudTopKm: Number((6.8 + rainNow * 3.8).toFixed(1)),
          speedMul: 0.92,
          tracked: true,
        },
        {
          id: 'C4',
          x0Km: ux * 18 - px * 12,
          y0Km: uy * 18 - py * 12,
          rxKm: 12.0,
          ryKm: 7.0,
          rotRad: motionRad - 0.1,
          peakDbz: Math.max(26, peakMain - 10),
          cloudTopKm: 7.2,
          speedMul: 1.08,
          tracked: true,
        },
        {
          id: 'S7',
          x0Km: -ux * 29 - px * 14,
          y0Km: -uy * 29 - py * 14,
          rxKm: 16.0,
          ryKm: 9.0,
          rotRad: motionRad,
          peakDbz: Math.max(24, peakMain - 12),
          cloudTopKm: 6.4,
          speedMul: 0.88,
          tracked: false,
        },
      ];
    }

    if (wetting) {
      // Approaching rain front upwind heading straight toward the circuit!
      const leadDist = Math.max(10, Math.min(22, weatherForecast.horizonMin * 1.1));
      const peakLead = Math.round(clamp(36 + (weatherForecast.rainRangePct[1] / 100) * 22, 36, 58));
      return [
        {
          id: 'H1',
          x0Km: -ux * leadDist - px * 1.5,
          y0Km: -uy * leadDist - py * 1.5,
          rxKm: 14.5,
          ryKm: 8.5,
          rotRad: motionRad - 0.25,
          peakDbz: peakLead,
          cloudTopKm: 10.6,
          speedMul: 1.05,
          tracked: true,
        },
        {
          id: 'M2',
          x0Km: -ux * (leadDist + 16) + px * 11,
          y0Km: -uy * (leadDist + 16) + py * 11,
          rxKm: 17.0,
          ryKm: 10.0,
          rotRad: motionRad + 0.15,
          peakDbz: Math.max(30, peakLead - 6),
          cloudTopKm: 9.4,
          speedMul: 0.96,
          tracked: true,
        },
        {
          id: 'C4',
          x0Km: -ux * (leadDist - 3) + px * 18,
          y0Km: -uy * (leadDist - 3) + py * 18,
          rxKm: 11.0,
          ryKm: 6.5,
          rotRad: motionRad - 0.12,
          peakDbz: 38,
          cloudTopKm: 8.2,
          speedMul: 1.0,
          tracked: true,
        },
      ];
    }

    // Dry or drying window (e.g. Hockenheim L25 brief dry break):
    // Departing shower band downwind + regional convective cells upwind/flanking across 16-36km radius!
    const departBoost = drying ? 10 : 4;
    return [
      {
        id: 'D1',
        x0Km: ux * 16.5 + px * 4.5,
        y0Km: uy * 16.5 + py * 4.5,
        rxKm: 13.5,
        ryKm: 7.8,
        rotRad: motionRad - 0.2,
        peakDbz: 42 + departBoost,
        cloudTopKm: 9.4,
        speedMul: 1.04,
        tracked: true,
      },
      {
        id: 'W3',
        x0Km: -ux * 25.0 - px * 12.0,
        y0Km: -uy * 25.0 - py * 12.0,
        rxKm: 14.0,
        ryKm: 8.2,
        rotRad: motionRad + 0.16,
        peakDbz: 46 + Math.round(departBoost * 0.6),
        cloudTopKm: 10.2,
        speedMul: 0.9,
        tracked: true,
      },
      {
        id: 'N5',
        x0Km: ux * 7.5 + px * 21.5,
        y0Km: uy * 7.5 + py * 21.5,
        rxKm: 11.5,
        ryKm: 6.5,
        rotRad: motionRad - 0.1,
        peakDbz: 34,
        cloudTopKm: 7.1,
        speedMul: 0.96,
        tracked: true,
      },
      {
        id: 'S8',
        x0Km: -ux * 18.0 + px * 19.0,
        y0Km: -uy * 18.0 + py * 19.0,
        rxKm: 12.0,
        ryKm: 6.8,
        rotRad: motionRad + 0.22,
        peakDbz: 31,
        cloudTopKm: 6.5,
        speedMul: 0.85,
        tracked: false,
      },
    ];
  }, [meteo, weather.rainIntensity, track.avgWetness, weatherForecast]);

  const circuitDryGuard = weather.rainIntensity < 0.04;
  const cloudBias = clamp(track.avgWetness * 0.18 + weather.rainIntensity * 0.28 + (weatherForecast.rainTrend === 'wetting' ? 0.14 : 0.06), 0.04, 0.36);

  // Sample track center at current scrubber time for live HUD readout
  const trackCenterSample = useMemo(() => {
    return sampleMeteoField(
      0,
      0,
      forecastMin,
      meteo.ux,
      meteo.uy,
      meteo.speedKmPerMin,
      mesoscaleCells,
      cloudBias,
      circuitDryGuard,
    );
  }, [forecastMin, meteo, mesoscaleCells, cloudBias, circuitDryGuard]);

  const regionalMaxDbz = useMemo(
    () => Math.max(Math.round(trackCenterSample.dbz), ...mesoscaleCells.map((c) => c.peakDbz)),
    [trackCenterSample.dbz, mesoscaleCells],
  );

  // Initialize wind particles once
  useEffect(() => {
    if (windParticlesRef.current.length === 0) {
      const arr: WindParticle[] = [];
      for (let i = 0; i < 125; i += 1) {
        arr.push({
          x: Math.random() * CANVAS_W,
          y: Math.random() * CANVAS_H,
          age: Math.random() * 65,
          maxAge: 45 + Math.random() * 45,
        });
      }
      windParticlesRef.current = arr;
    }
  }, []);

  // Main 60fps animation loop (lightweight composite over cached basemap + cached meteorological field!)
  useEffect(() => {
    if (!open) return;
    let rafId = 0;
    let last = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(0.08, (now - last) / 1000);
      last = now;
      sweepRef.current = (sweepRef.current + dt * 34) % 360;

      if (playing) {
        setForecastMin((prev) => {
          const next = prev + dt * 4.5;
          return next > 30 ? -15 : next;
        });
      }

      const canvas = canvasRef.current;
      if (!canvas) {
        rafId = window.requestAnimationFrame(frame);
        return;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = window.requestAnimationFrame(frame);
        return;
      }
      if (canvas.width !== CANVAS_W || canvas.height !== CANVAS_H) {
        canvas.width = CANVAS_W;
        canvas.height = CANVAS_H;
      }

      const cx = CANVAS_W / 2;
      const cy = CANVAS_H / 2;
      const pxPerKm = (CANVAS_H * 0.47) / zoomKm;
      const toX = (dxKm: number) => cx + dxKm * pxPerKm;
      const toY = (dyKm: number) => cy - dyKm * pxPerKm;

      // L0 + L1: Cached Dark WGS84 Topographic Basemap
      const baseKey = `${geo.id}:${zoomKm}`;
      if (!basemapRef.current || basemapRef.current.key !== baseKey) {
        basemapRef.current = { key: baseKey, canvas: renderStaticBasemap(geo, zoomKm) };
      }
      ctx.drawImage(basemapRef.current.canvas, 0, 0);

      // L2 + L3: Cached IR Satellite Cloud Deck + Serrated Polar/Mosaic Doppler Reflectivity
      const timeStep = Math.round(forecastMin * 2) / 2;
      const cellSig = mesoscaleCells.map((c) => `${c.id}:${c.peakDbz}:${c.x0Km.toFixed(0)}`).join('|');
      const meteoKey = `${geo.id}:${zoomKm}:${timeStep}:${product}:${cloudBias.toFixed(2)}:${circuitDryGuard}:${cellSig}`;

      if (!meteoLayerRef.current || meteoLayerRef.current.key !== meteoKey) {
        const cloudCanvas = document.createElement('canvas');
        cloudCanvas.width = 170;
        cloudCanvas.height = 98;
        const cctx = cloudCanvas.getContext('2d');

        const radarCanvas = document.createElement('canvas');
        radarCanvas.width = FIELD_W;
        radarCanvas.height = FIELD_H;
        const rctx = radarCanvas.getContext('2d');

        if (cctx && rctx) {
          // L2: Smooth geostationary IR 10.8um cloud layer
          const cImg = cctx.createImageData(cloudCanvas.width, cloudCanvas.height);
          for (let py = 0; py < cloudCanvas.height; py += 1) {
            const dyKm = (cy - ((py + 0.5) / cloudCanvas.height) * CANVAS_H) / pxPerKm;
            for (let px = 0; px < cloudCanvas.width; px += 1) {
              const dxKm = (((px + 0.5) / cloudCanvas.width) * CANVAS_W - cx) / pxPerKm;
              const { cloud } = sampleMeteoField(
                dxKm,
                dyKm,
                timeStep,
                meteo.ux,
                meteo.uy,
                meteo.speedKmPerMin,
                mesoscaleCells,
                cloudBias,
                circuitDryGuard,
              );
              const idx = (py * cloudCanvas.width + px) * 4;
              if (cloud > 0.08) {
                const lum = Math.round(115 + cloud * 135);
                const alpha = product === 'ir_satellite'
                  ? Math.round(clamp(cloud * 235, 0, 240))
                  : Math.round(clamp(cloud * 112, 0, 118));
                cImg.data[idx] = lum;
                cImg.data[idx + 1] = Math.min(255, lum + 4);
                cImg.data[idx + 2] = Math.min(255, lum + 10);
                cImg.data[idx + 3] = alpha;
              }
            }
          }
          cctx.putImageData(cImg, 0, 0);

          // L3: High-resolution serrated Doppler Radar Echo Mosaic (250m-500m bins)
          const rImg = rctx.createImageData(FIELD_W, FIELD_H);
          for (let py = 0; py < FIELD_H; py += 1) {
            const dyKm = (cy - ((py + 0.5) / FIELD_H) * CANVAS_H) / pxPerKm;
            for (let px = 0; px < FIELD_W; px += 1) {
              const dxKm = (((px + 0.5) / FIELD_W) * CANVAS_W - cx) / pxPerKm;
              const { dbz } = sampleMeteoField(
                dxKm,
                dyKm,
                timeStep,
                meteo.ux,
                meteo.uy,
                meteo.speedKmPerMin,
                mesoscaleCells,
                cloudBias,
                circuitDryGuard,
              );
              const effDbz =
                product === 'ir_satellite'
                  ? (dbz >= 36 ? dbz : 0) // Highlight only intense convective cores on IR mode
                  : product === 'precip_rate'
                    ? (dbz >= 20 ? dbz * 1.05 : 0)
                    : dbz;
              const [r, g, b, a] = lookupNexradRgba(effDbz);
              const idx = (py * FIELD_W + px) * 4;
              rImg.data[idx] = r;
              rImg.data[idx + 1] = g;
              rImg.data[idx + 2] = b;
              rImg.data[idx + 3] = product === 'ir_satellite' ? Math.round(a * 0.72) : a;
            }
          }
          rctx.putImageData(rImg, 0, 0);
        }
        meteoLayerRef.current = { key: meteoKey, cloudCanvas, radarCanvas };
      }

      if (showClouds || product === 'ir_satellite') {
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(meteoLayerRef.current.cloudCanvas, 0, 0, CANVAS_W, CANVAS_H);
        ctx.restore();
      }

      // Crisp serrated meteorological grid cells (NO blurry Gaussian smear!)
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(meteoLayerRef.current.radarCanvas, 0, 0, CANVAS_W, CANVAS_H);
      ctx.restore();

      // L4: Animated Windy-Style Wind Streamlines
      if (showWind) {
        ctx.save();
        const vx = meteo.ux * (22 + meteo.speedKph * 0.9);
        const vy = -meteo.uy * (22 + meteo.speedKph * 0.9); // canvas +y is South
        ctx.lineWidth = 1.1;
        for (const p of windParticlesRef.current) {
          p.age += dt * 32;
          if (p.age > p.maxAge || p.x < -10 || p.x > CANVAS_W + 10 || p.y < -10 || p.y > CANVAS_H + 10) {
            p.x = Math.random() * CANVAS_W;
            p.y = Math.random() * CANVAS_H;
            p.age = 0;
          }
          const curl = Math.sin(p.x * 0.015 + p.y * 0.015) * 6;
          const nx = p.x + (vx + curl) * dt;
          const ny = p.y + (vy - curl * 0.6) * dt;
          const lifeAlpha = Math.sin((p.age / p.maxAge) * Math.PI) * 0.42;
          ctx.strokeStyle = `rgba(228, 228, 231, ${lifeAlpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(p.x - vx * 0.14, p.y - vy * 0.14);
          ctx.lineTo(nx, ny);
          ctx.stroke();
          p.x = nx;
          p.y = ny;
        }
        ctx.restore();
      }

      // L5: True Linear Metric Range Rings + Subtle Live Doppler Scan Arm
      const ringSet: number[] = zoomKm === 15 ? [5, 10, 15] : zoomKm === 35 ? [10, 20, 30] : [15, 30, 50];
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.17)';
      ctx.lineWidth = 0.85;
      for (const rKm of ringSet) {
        const rPx = rKm * pxPerKm;
        ctx.beginPath();
        ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(212, 212, 216, 0.78)';
        ctx.font = 'bold 8.5px monospace';
        const lx = cx + rPx * 0.707 + 3;
        const ly = cy - rPx * 0.707 - 2;
        ctx.fillText(`${rKm}km`, lx, ly);
      }

      // Subtle 1px scan arm + faint 14° trailing glow (RadarScope / FIA authentic!)
      const maxRingPx = ringSet[ringSet.length - 1]! * pxPerKm;
      const sweepRad = ((sweepRef.current - 90) * Math.PI) / 180;
      const grad = ctx.createConicGradient(sweepRad - 0.25, cx, cy);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      grad.addColorStop(0.06, 'rgba(255, 255, 255, 0.08)');
      grad.addColorStop(0.072, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, maxRingPx, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(sweepRad) * maxRingPx, cy + Math.sin(sweepRad) * maxRingPx);
      ctx.stroke();
      ctx.restore();

      // L6: Real F1 Circuit Outline (ALWAYS ABOVE RAIN!) + Sector Wetness Probes
      const pts = track.trackPoints;
      if (pts.length > 2) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const pt of pts) {
          if (pt.x < minX) minX = pt.x;
          if (pt.x > maxX) maxX = pt.x;
          if (pt.y < minY) minY = pt.y;
          if (pt.y > maxY) maxY = pt.y;
        }
        // Scale track cleanly: recognizable close-up in 15km, tactical footprint in 35km/65km
        const targetSpanPx = zoomKm === 15 ? 118 : zoomKm === 35 ? 64 : 38;
        const scale = targetSpanPx / Math.max(1, Math.max(maxX - minX, maxY - minY));
        const midX = (minX + maxX) / 2;
        const midY = (minY + maxY) / 2;
        const rot = geo.trackNorthRotRad ?? 0;
        const cosT = Math.cos(rot);
        const sinT = Math.sin(rot);

        const mapPt = (p: { x: number; y: number }): [number, number] => {
          const lx = (p.x - midX) * scale;
          const ly = (p.y - midY) * scale;
          return [cx + lx * cosT - ly * sinT, cy + lx * sinT + ly * cosT];
        };

        ctx.save();
        ctx.beginPath();
        pts.forEach((pt, idx) => {
          const [sx, sy] = mapPt(pt);
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
        ctx.strokeStyle = 'rgba(9, 9, 11, 0.95)';
        ctx.lineWidth = 5.5;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.1;
        ctx.stroke();

        // Circuit center red crosshair marker
        ctx.strokeStyle = '#e10600';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(cx, cy, 4, 0, Math.PI * 2);
        ctx.stroke();

        if (zoomKm <= 15) {
          [0, Math.floor(pts.length / 3), Math.floor((pts.length * 2) / 3)].forEach((pIdx, sIdx) => {
            const [sx, sy] = mapPt(pts[pIdx]!);
            const wetPct = Math.round((track.sectorWetness[sIdx] ?? 0) * 100);
            ctx.fillStyle = 'rgba(9, 9, 11, 0.9)';
            ctx.strokeStyle = wetPct >= 30 ? '#38bdf8' : 'rgba(255,255,255,0.45)';
            ctx.lineWidth = 1;
            ctx.fillRect(sx - 20, sy - 8, 40, 14);
            ctx.strokeRect(sx - 20, sy - 8, 40, 14);
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 8.5px monospace';
            ctx.textAlign = 'center';
            ctx.fillText(`S${sIdx + 1} ${wetPct}%`, sx, sy + 2);
          });
        }
        ctx.restore();
      }

      // L7: SCIT Storm Cell Centroids, Forecast Cones (+10m/+20m/+30m) & Tags
      if (showTracks) {
        const advX = meteo.ux * meteo.speedKmPerMin * forecastMin;
        const advY = meteo.uy * meteo.speedKmPerMin * forecastMin;
        for (const c of mesoscaleCells) {
          if (!c.tracked) continue;
          const cxKm = c.x0Km + advX * c.speedMul;
          const cyKm = c.y0Km + advY * c.speedMul;
          const sx = toX(cxKm);
          const sy = toY(cyKm);
          if (sx < 14 || sx > CANVAS_W - 14 || sy < 14 || sy > CANVAS_H - 14) continue;

          const dist30Km = meteo.speedKmPerMin * 30 * c.speedMul;
          const endX = toX(cxKm + meteo.ux * dist30Km);
          const endY = toY(cyKm + meteo.uy * dist30Km);

          // Expanding uncertainty cone (±13°)
          const coneSpread = 0.22;
          const ex1 = toX(cxKm + Math.cos(meteo.motionRad + coneSpread) * dist30Km);
          const ey1 = toY(cyKm + Math.sin(meteo.motionRad + coneSpread) * dist30Km);
          const ex2 = toX(cxKm + Math.cos(meteo.motionRad - coneSpread) * dist30Km);
          const ey2 = toY(cyKm + Math.sin(meteo.motionRad - coneSpread) * dist30Km);

          ctx.save();
          ctx.fillStyle = 'rgba(250, 204, 21, 0.11)';
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(ex1, ey1);
          ctx.lineTo(ex2, ey2);
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = 'rgba(250, 204, 21, 0.78)';
          ctx.lineWidth = 1.15;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(endX, endY);
          ctx.stroke();
          ctx.setLineDash([]);

          // +10m / +20m / +30m forecast dots
          for (const mStep of [10, 20, 30]) {
            const dk = meteo.speedKmPerMin * mStep * c.speedMul;
            const mx = toX(cxKm + meteo.ux * dk);
            const my = toY(cyKm + meteo.uy * dk);
            ctx.fillStyle = '#fde047';
            ctx.beginPath();
            ctx.arc(mx, my, 2.3, 0, Math.PI * 2);
            ctx.fill();
          }

          // SCIT White Diamond Centroid
          ctx.fillStyle = '#09090b';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(sx, sy - 5);
          ctx.lineTo(sx + 5, sy);
          ctx.lineTo(sx, sy + 5);
          ctx.lineTo(sx - 5, sy);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // High-contrast SCIT Tag
          const tagW = 94;
          const tagX = clamp(sx + 8, 8, CANVAS_W - tagW - 8);
          const tagY = clamp(sy - 18, 34, CANVAS_H - 24);
          ctx.fillStyle = 'rgba(9, 9, 11, 0.9)';
          ctx.fillRect(tagX, tagY, tagW, 16);
          ctx.strokeStyle = c.peakDbz >= 45 ? '#fd9500' : c.peakDbz >= 35 ? '#facc15' : '#22c55e';
          ctx.lineWidth = 1;
          ctx.strokeRect(tagX, tagY, tagW, 16);
          ctx.fillStyle = '#f4f4f5';
          ctx.font = 'bold 8.5px monospace';
          ctx.textAlign = 'left';
          ctx.fillText(`${c.id} ${c.peakDbz}dBZ · ${c.cloudTopKm}k`, tagX + 4, tagY + 11);
          ctx.restore();
        }
      }

      // L8: Real City Labels & Nearby Official Radar Dish (RENDERED ABOVE RAIN with collision culling!)
      ctx.save();
      ctx.textAlign = 'left';
      const occupied: Array<[number, number, number, number]> = [
        [cx - 34, cy - 24, cx + 34, cy + 24], // Keep circuit footprint uncluttered
      ];
      const sortedCities = [...geo.cities].sort((a, b) => Number(Boolean(b.major)) - Number(Boolean(a.major)));
      for (const city of sortedCities) {
        if (zoomKm === 65 && !city.major) continue;
        const sx = toX(city.dxKm);
        const sy = toY(city.dyKm);
        if (sx < 14 || sx > CANVAS_W - 68 || sy < 42 || sy > CANVAS_H - 28) continue;

        const labelW = city.name.length * 6.2 + 12;
        const box: [number, number, number, number] = [sx - 3, sy - 8, sx + labelW, sy + 7];
        const collides = occupied.some(
          ([x1, y1, x2, y2]) => box[0] < x2 && box[2] > x1 && box[1] < y2 && box[3] > y1,
        );
        if (collides) continue;
        occupied.push(box);

        ctx.fillStyle = city.major ? '#f4f4f5' : '#a1a1aa';
        ctx.strokeStyle = '#09090b';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(sx, sy, city.major ? 2.6 : 1.9, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fill();

        ctx.font = city.major ? 'bold 9.5px sans-serif' : '8.5px sans-serif';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(9, 9, 11, 0.92)';
        ctx.strokeText(city.name, sx + 5, sy + 3);
        ctx.fillStyle = city.major ? '#e4e4e7' : '#a1a1aa';
        ctx.fillText(city.name, sx + 5, sy + 3);
      }

      // Plot real Doppler Radar Dish if within viewport (e.g. OMSZ HUBUD in Hungary, MF FRMVI in Monaco!)
      if (geo.stationOffsetKm) {
        const rx = toX(geo.stationOffsetKm[0]);
        const ry = toY(geo.stationOffsetKm[1]);
        if (rx > 16 && rx < CANVAS_W - 70 && ry > 30 && ry < CANVAS_H - 20) {
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(rx, ry, 5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(rx, ry, 1.8, 0, Math.PI * 2);
          ctx.fillStyle = '#22c55e';
          ctx.fill();
          ctx.font = 'bold 8.5px monospace';
          ctx.lineWidth = 3;
          ctx.strokeStyle = '#09090b';
          ctx.strokeText(`RADAR ${geo.stationCode.split(' ')[1] ?? ''}`, rx + 7, ry + 3);
          ctx.fillStyle = '#86efac';
          ctx.fillText(`RADAR ${geo.stationCode.split(' ')[1] ?? ''}`, rx + 7, ry + 3);
        }
      }
      ctx.restore();

      // Interactive Mouse Crosshair Probe
      if (probe) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.lineWidth = 0.9;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(probe.px, 0);
        ctx.lineTo(probe.px, CANVAS_H);
        ctx.moveTo(0, probe.py);
        ctx.lineTo(CANVAS_W, probe.py);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      // L9 Top-Left Station / Product / Time Stamp HUD
      ctx.save();
      const prodLabel =
        product === 'reflectivity' ? 'BASE REFL (dBZ)' : product === 'precip_rate' ? 'PRECIP (mm/h)' : 'METEOSAT IR 10.8µm';
      const timeTag = Math.abs(forecastMin) < 0.4 ? 'LIVE NOW' : forecastMin > 0 ? `NOWCAST +${Math.round(forecastMin)}m` : `HIST ${Math.round(forecastMin)}m`;
      ctx.fillStyle = 'rgba(9, 9, 11, 0.88)';
      ctx.fillRect(8, 8, 294, 30);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = 1;
      ctx.strokeRect(8, 8, 294, 30);
      ctx.fillStyle = '#f4f4f5';
      ctx.font = 'bold 9.5px monospace';
      ctx.fillText(`${geo.stationCode} · ${prodLabel}`, 14, 20);
      ctx.fillStyle = Math.abs(forecastMin) < 0.4 ? '#4ade80' : '#facc15';
      ctx.font = '8.5px monospace';
      ctx.fillText(`${meteo.vcpMode} · TILT 0.5° · ${timeTag}`, 14, 32);

      // Top-Right Region Stamp
      ctx.fillStyle = 'rgba(9, 9, 11, 0.84)';
      ctx.fillRect(CANVAS_W - 188, 8, 180, 20);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.strokeRect(CANVAS_W - 188, 8, 180, 20);
      ctx.fillStyle = '#d4d4d8';
      ctx.font = 'bold 8.5px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(geo.regionName, CANVAS_W - 14, 21);

      // Bottom-Left Live Cursor Probe OR Circuit Coordinate Bar
      const infoText = probe
        ? `${formatLatLon(probe.lat, probe.lon)} | ${probe.distKm.toFixed(1)}km ${probe.bearingLabel} | ${probe.dbz}dBZ (${probe.mmh.toFixed(1)}mm/h) | IR ${probe.cloudTempC}°C`
        : `${formatLatLon(geo.lat, geo.lon)} · 悬停雷达任意位置读取经纬度与回波强度`;
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(9, 9, 11, 0.88)';
      ctx.fillRect(8, CANVAS_H - 24, CANVAS_W - 16, 18);
      ctx.fillStyle = probe ? '#f4f4f5' : '#a1a1aa';
      ctx.font = '9px monospace';
      ctx.fillText(infoText, 14, CANVAS_H - 12);
      ctx.restore();

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [open, geo, zoomKm, product, showClouds, showWind, showTracks, forecastMin, playing, meteo, mesoscaleCells, cloudBias, circuitDryGuard, track, probe]);

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / Math.max(1, rect.width)) * CANVAS_W;
      const py = ((e.clientY - rect.top) / Math.max(1, rect.height)) * CANVAS_H;
      const cx = CANVAS_W / 2;
      const cy = CANVAS_H / 2;
      const pxPerKm = (CANVAS_H * 0.47) / zoomKm;
      const dxKm = (px - cx) / pxPerKm;
      const dyKm = (cy - py) / pxPerKm;
      const cosLat = Math.cos((geo.lat * Math.PI) / 180);
      const lat = geo.lat + dyKm / 110.574;
      const lon = geo.lon + dxKm / (111.32 * cosLat);
      const sample = sampleMeteoField(
        dxKm,
        dyKm,
        forecastMin,
        meteo.ux,
        meteo.uy,
        meteo.speedKmPerMin,
        mesoscaleCells,
        cloudBias,
        circuitDryGuard,
      );
      const dbz = Math.round(sample.dbz);
      const cloudTempC = Math.round(14 - sample.cloud * 66 - (dbz >= 40 ? 12 : 0));
      setProbe({
        px,
        py,
        lat,
        lon,
        distKm: Math.hypot(dxKm, dyKm),
        bearingLabel: bearingLabelFromDelta(dxKm, dyKm),
        dbz,
        mmh: dbzToMmH(dbz),
        cloudTempC,
      });
    },
    [geo, zoomKm, forecastMin, meteo, mesoscaleCells, cloudBias, circuitDryGuard],
  );

  if (!open) return null;

  const avgWetPct = Math.round(track.avgWetness * 100);
  const trackDbzNow = Math.round(trackCenterSample.dbz);
  const trackMmhNow = dbzToMmH(trackDbzNow);
  const etaText =
    weather.rainIntensity > 0.05
      ? `赛道降水覆盖中 · 峰值 ${regionalMaxDbz} dBZ`
      : weatherForecast.rainTrend === 'wetting'
        ? `上游雨团逼近 · 预计 ${Math.max(2, Math.round(weatherForecast.horizonMin * 0.6))} 分钟抵达`
        : `赛道当前干窗口 · 周边 16–35km 有过境雨带 (${regionalMaxDbz} dBZ)`;

  return (
    <div
      className={`fui-dock-host ${expanded ? 'is-expanded' : ''}`}
      data-testid="weather-radar-modal"
      role="dialog"
      aria-modal="false"
      aria-label="专业多普勒气象雷达"
    >
      <div className="fui-overlay-panel">
        <div className="fui-overlay-rail">
          <div className="fui-rail-left">
            <span className={`fui-rail-tag ${regionalMaxDbz >= 45 ? 'is-caution' : ''}`}>
              METEO DOPPLER // {geo.stationCode.split(' ')[0]}
            </span>
            <span>{etaText}</span>
          </div>
          <div className="fui-rail-right">
            <span>{meteo.pressureHpa} hPa · {formatRaceClock(observation.raceClock.elapsedMs)}</span>
          </div>
        </div>

        <header className="fui-overlay-header">
          <div className="fui-overlay-title-wrap">
            <h2>专业多普勒气象雷达（NEXRAD / FIA）</h2>
            <span className="fui-overlay-subtitle">{geo.stationName} · {weatherForecast.note}</span>
          </div>
          <div className="fui-overlay-actions">
            <button
              type="button"
              className="fui-close-btn"
              data-testid="radar-expand-toggle"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? '侧栏停靠' : '展开全览'}
            </button>
            <button type="button" className="fui-close-btn" data-testid="radar-close-btn" onClick={onClose}>
              收起 <kbd>Esc</kbd>
            </button>
          </div>
        </header>

        <div className="fui-overlay-body">
          <div className="radar-stack">
            <div className="radar-canvas-shell">
              {/* Top Interactive Layer / Product / Zoom Bar */}
              <div className="apx-stage-topbar">
                <div className="apx-view-tabs" role="tablist" aria-label="气象雷达产品切换">
                  <button type="button" role="tab" aria-selected={product === 'reflectivity'} onClick={() => setProduct('reflectivity')}>dBZ 回波</button>
                  <button type="button" role="tab" aria-selected={product === 'precip_rate'} onClick={() => setProduct('precip_rate')}>mm/h 降水</button>
                  <button type="button" role="tab" aria-selected={product === 'ir_satellite'} onClick={() => setProduct('ir_satellite')}>IR 卫星云图</button>
                </div>
                <div className="radar-mini-tools">
                  <div className="apx-view-tabs" role="group" aria-label="雷达缩放范围">
                    {([15, 35, 65] as ZoomRangeKm[]).map((z) => (
                      <button
                        key={z}
                        type="button"
                        data-testid={`radar-zoom-${z}`}
                        aria-selected={zoomKm === z}
                        onClick={() => setZoomKm(z)}
                      >
                        {z}km
                      </button>
                    ))}
                  </div>
                  <button type="button" className="fui-layer-btn" aria-pressed={showClouds} onClick={() => setShowClouds((v) => !v)}>云图</button>
                  <button type="button" className="fui-layer-btn" aria-pressed={showWind} onClick={() => setShowWind((v) => !v)}>风场</button>
                  <button type="button" className="fui-layer-btn" aria-pressed={showTracks} onClick={() => setShowTracks((v) => !v)}>路径</button>
                </div>
              </div>

              <div className="radar-canvas-viewport">
                <canvas
                  ref={canvasRef}
                  className="radar-canvas"
                  data-testid="weather-radar-canvas"
                  onMouseMove={handleMouseMove}
                  onMouseLeave={() => setProbe(null)}
                />
              </div>

              {/* Official 12-band NEXRAD dBZ + Marshall-Palmer mm/h Scale */}
              <div className="radar-dbz-scale" aria-label="官方多普勒反射率 dBZ 与降水率标尺">
                <div className="radar-dbz-swatches">
                  {NEXRAD_BANDS.map((band) => (
                    <span key={band.dbz} style={{ background: band.color }} title={`${band.dbz} dBZ · ${band.mmh} mm/h`} />
                  ))}
                </div>
                <div className="radar-dbz-labels">
                  {NEXRAD_BANDS.map((band) => (
                    <span key={band.dbz}>{product === 'precip_rate' ? band.mmh : band.dbz}</span>
                  ))}
                </div>
              </div>

              {/* Apple Weather / FIA Scrubber (-15m Replay -> NOW -> +30m Nowcast) */}
              <div className="radar-scrubber-bar">
                <button
                  type="button"
                  className="radar-play-btn"
                  data-testid="radar-play-toggle"
                  onClick={() => setPlaying((p) => !p)}
                >
                  {playing ? '暂停预报' : '播放云图'}
                </button>
                <div className="radar-slider-wrap">
                  <input
                    type="range"
                    className="radar-slider"
                    data-testid="radar-time-slider"
                    min={-15}
                    max={30}
                    step={0.5}
                    value={forecastMin}
                    onChange={(e) => {
                      setPlaying(false);
                      setForecastMin(Number(e.target.value));
                    }}
                    aria-label="实况回放与未来 30 分钟降水雷达时间轴"
                  />
                  <div className="radar-ticks">
                    <span>-15m</span>
                    <span>-5m</span>
                    <span style={{ color: '#4ade80', fontWeight: 700 }}>NOW</span>
                    <span>+10m</span>
                    <span>+20m</span>
                    <span>+30m</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="eng-col">
              <section className="eng-block">
                <div className="eng-block-head">
                  <h3>气象站实时大气遥测</h3>
                  <span className="eng-block-meta">赛道 {trackDbzNow} dBZ · {trackMmhNow.toFixed(1)} mm/h</span>
                </div>
                <div className="eng-two-col">
                  <div className="eng-kv-row">
                    <span>赛/气温</span>
                    <strong>{weather.trackTempC.toFixed(0)}°/{weather.airTempC.toFixed(0)}°C</strong>
                  </div>
                  <div className="eng-kv-row">
                    <span>湿/露点</span>
                    <strong>{meteo.humidityPct}%/{meteo.dewPointC}°</strong>
                  </div>
                  <div className="eng-kv-row">
                    <span>海平面压</span>
                    <strong>{meteo.pressureHpa} hPa</strong>
                  </div>
                  <div className="eng-kv-row">
                    <span>风暴移向</span>
                    <strong>{meteo.dirLabel} {meteo.speedKph}km/h</strong>
                  </div>
                </div>
              </section>

              <section className="eng-block">
                <div className="eng-block-head">
                  <h3>未来 30 分钟赛道降水概率</h3>
                  <span className="eng-block-meta">预报区间 {weatherForecast.rainRangePct[0]}–{weatherForecast.rainRangePct[1]}%</span>
                </div>
                <div className="radar-prob-chart">
                  {forecastSlots.map((slot) => {
                    const cls =
                      slot.peakDbz >= 52
                        ? 'is-storm'
                        : slot.peakDbz >= 40
                          ? 'is-heavy'
                          : slot.peakDbz >= 25
                            ? 'is-mod'
                            : '';
                    return (
                      <div key={slot.minuteOffset} className="radar-prob-col">
                        <span>{slot.rainProbPct}%</span>
                        <div className="radar-prob-bar-wrap">
                          <div className={`radar-prob-bar ${cls}`} style={{ height: `${Math.max(5, slot.rainProbPct)}%` }} />
                        </div>
                        <span>{slot.label}</span>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="eng-block">
                <div className="eng-block-head">
                  <h3>赛道三赛段积水监测</h3>
                  <span className="eng-block-meta">平均 {avgWetPct}%</span>
                </div>
                <div className="eng-two-col" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                  {track.sectorWetness.map((w, idx) => {
                    const pct = Math.round(w * 100);
                    return (
                      <div key={idx} className="eng-sub-row is-nominal">
                        <div className="eng-kv-row">
                          <span>S{idx + 1}</span>
                          <strong>{pct}%</strong>
                        </div>
                        <div className="eng-bar-track">
                          <div className="eng-bar-fill" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
