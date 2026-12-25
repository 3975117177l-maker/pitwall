import type { PlayerObservation } from '@pitwall/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../styles/pitwall/fui-overlays.css';
import {
  type CircuitRadarGeography,
  NEXRAD_BANDS,
  REAL_MAP_TILE_CACHE,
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
type BasemapMode = 'esri' | 'loading' | 'fallback';

interface TileDrawStatus {
  loadedCount: number;
  failedCount: number;
  pendingCount: number;
}

/** Dynamic mesoscale convective system (ribbon/band that morphs, shears, intensifies & decays over time!) */
interface RainBandSpec {
  id: string;
  /** Center offset at t=0 (km) */
  x0Km: number;
  y0Km: number;
  /** Elongated frontal axis length & thickness (km) */
  lenKm: number;
  widthKm: number;
  /** Orientation angle (rad) — tilted along front, not parallel circles */
  angleRad: number;
  peakDbz: number;
  cloudTopKm: number;
  /** Differential advection speed (shear between upper/lower atmosphere!) */
  speedMul: number;
  /** Cross-wind propagation drift (right-moving supercell/frontal shear!) */
  crossDriftMul: number;
  /** Lifecycle phase offset so cells continuously bloom, peak & decay asynchronously */
  lifePhase: number;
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
const FIELD_W = 228;
const FIELD_H = 132;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function compassDirFromMathDeg(deg: number): string {
  const bearing = ((90 - deg) % 360 + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(bearing / 45) % 8] ?? 'NE';
}

function bearingLabelFromDelta(dxKm: number, dyKm: number): string {
  const mathDeg = (Math.atan2(dyKm, dxKm) * 180) / Math.PI;
  return compassDirFromMathDeg(mathDeg);
}

/**
 * Evaluate continuously-morphing Meteosat IR 10.8µm cloud deck & dynamic mesoscale
 * Doppler rain bands. Uses two differentially-sheared atmospheric flow layers + temporal
 * domain-warping so rain bands continuously curl, stretch, bloom, split & decay organically
 * instead of sliding rigidly like frozen ovals!
 */
function sampleDynamicMeteoField(
  xKm: number,
  yKm: number,
  timeMin: number,
  morphPhase: number,
  ux: number,
  uy: number,
  speedKmPerMin: number,
  bands: RainBandSpec[],
  cloudBias: number,
  circuitDryGuard: boolean,
): { dbz: number; cloud: number } {
  // Perpendicular vector for realistic wind shear & cross-frontal propagation
  const px = -uy;
  const py = ux;

  // Dual-layer sheared advection: upper jet moves faster & ~18° clockwise of lower inflow
  const upperAdvX = (ux * 0.95 + px * 0.30) * speedKmPerMin * (timeMin * 1.18 + morphPhase * 0.45);
  const upperAdvY = (uy * 0.95 + py * 0.30) * speedKmPerMin * (timeMin * 1.18 + morphPhase * 0.45);
  const lowAdvX = ux * speedKmPerMin * timeMin;
  const lowAdvY = uy * speedKmPerMin * timeMin;

  // Continuous temporal evolution term (drives organic cloud/cell churning even at LIVE NOW!)
  const tMorph = timeMin * 0.055 + morphPhase * 0.14;

  // 1. Dynamic 2-layer sheared IR 10.8µm satellite cloud field (continuously curling & morphing)
  const cx1 = (xKm - upperAdvX) * 0.046;
  const cy1 = (yKm - upperAdvY) * 0.046;
  const warp1X = fbm4(cx1 + 2.4 + tMorph * 0.65, cy1 - 1.9 - tMorph * 0.42) - 0.5;
  const warp1Y = fbm4(cx1 - 4.7 - tMorph * 0.48, cy1 + 3.6 + tMorph * 0.58) - 0.5;
  const highDeck = fbm4(cx1 + warp1X * 1.75, cy1 + warp1Y * 1.75);

  const cx2 = (xKm - lowAdvX * 0.78) * 0.088;
  const cy2 = (yKm - lowAdvY * 0.78) * 0.088;
  const lowCumulus = fbm4(cx2 - warp1Y * 1.15 + tMorph * 0.38, cy2 + warp1X * 1.15 - tMorph * 0.32);

  let cloud = clamp((highDeck * 0.64 + lowCumulus * 0.36 - 0.34 + cloudBias) * 2.15, 0, 1);

  // 2. Mesoscale Squall-Band & Convective Streamer Reflectivity (ZERO rigid circular blobs!)
  let dbz = 0;

  // Subtle regional moisture streamer filaments so rain connects organically across the front
  const fx = (xKm - lowAdvX * 0.85) * 0.068;
  const fy = (yKm - lowAdvY * 0.85) * 0.068;
  const curlX = (fbm4(fx + 6.2 + tMorph * 0.85, fy - 3.1 + tMorph * 0.45) - 0.5) * 14.5;
  const curlY = (fbm4(fx - 2.8 - tMorph * 0.55, fy + 5.4 - tMorph * 0.75) - 0.5) * 14.5;

  for (let i = 0; i < bands.length; i += 1) {
    const b = bands[i]!;
    // Curved/sheared storm-band motion + breathing lifecycle pulse (cells grow, peak & decay!)
    const lifeWave = 0.84 + 0.24 * Math.sin(tMorph * 2.1 + b.lifePhase);
    const bandShiftX = (ux * b.speedMul + px * b.crossDriftMul) * speedKmPerMin * timeMin;
    const bandShiftY = (uy * b.speedMul + py * b.crossDriftMul) * speedKmPerMin * timeMin;
    const bx = b.x0Km + bandShiftX;
    const by = b.y0Km + bandShiftY;

    // Apply local turbulent curl warp to distance -> bends straight bands into organic hooks & bow echoes!
    const dx = xKm - bx + curlX * 0.72;
    const dy = yKm - by + curlY * 0.72;
    const maxR = Math.max(b.lenKm, b.widthKm) * 2.2;
    if (Math.abs(dx) > maxR || Math.abs(dy) > maxR) continue;

    // Rotate into elongated frontal band frame + gentle bow curvature along band length
    const cosA = Math.cos(-b.angleRad);
    const sinA = Math.sin(-b.angleRad);
    const along = dx * cosA - dy * sinA;
    const bowBend = (along * along) / (b.lenKm * b.lenKm * 2.8) * b.widthKm * 0.65;
    const across = dx * sinA + dy * cosA - bowBend;

    // Asymmetric leading convective wall vs broad trailing stratiform rain shield
    const nx = along / b.lenKm;
    const ny = (across > 0 ? across * 1.32 : across * 0.78) / b.widthKm;
    const dist2 = nx * nx + ny * ny;

    if (dist2 < 2.65) {
      // Multi-scale evolving internal texture (continuously breaks up & reforms!)
      const sx = (xKm - bandShiftX) * 0.095;
      const sy = (yKm - bandShiftY) * 0.095;
      const sheetNoise = fbm4(sx + i * 4.3 + tMorph * 0.9, sy - i * 2.7 - tMorph * 0.65);
      const breakups = fbm4(sx * 2.2 - tMorph * 1.15 + 9.1, sy * 2.2 + tMorph * 0.85);
      // Ridged convective updraft cells blooming & fading inside the frontal ribbon!
      const cellRigA = ridgedNoise3(sx * 1.9 + tMorph * 0.95 + i * 2.1, sy * 1.9 - tMorph * 0.7);
      const cellRigB = ridgedNoise3(sx * 2.5 - tMorph * 0.8 + 5.3, sy * 2.5 + tMorph * 1.05);
      const corePulse = Math.pow(Math.max(cellRigA, cellRigB * 0.92), 2.05);

      const env = Math.exp(-dist2 * 0.96);
      // Tear ragged gaps & feathery streamers into the outer stratiform shield
      const raggedMask = clamp((sheetNoise * 0.68 + breakups * 0.32 - 0.24) * 1.95, 0, 1.25);
      const stratDbz = b.peakDbz * 0.72 * env * raggedMask * lifeWave;

      // Sharp embedded yellow/orange/red convective cores aligned near the leading front
      const coreEnv = Math.exp(-(nx * nx * 1.15 + (ny - 0.12) * (ny - 0.12) * 2.4));
      const coreDbz = b.peakDbz * 1.08 * coreEnv * (0.48 + corePulse * 0.82) * lifeWave;

      const cellDbz = Math.max(stratDbz, coreDbz);
      if (cellDbz > dbz) dbz = cellDbz;

      const anvil = clamp(env * raggedMask * 0.92 + coreEnv * 0.45, 0, 1);
      if (anvil > cloud) cloud = anvil;
    }
  }

  // Keep circuit center honestly clear (0 dBZ) when live track rain is 0% around NOW
  if (circuitDryGuard && Math.abs(timeMin) < 4) {
    const rTrack = Math.hypot(xKm, yKm);
    if (rTrack < 7.5) {
      const atten = clamp((rTrack - 2.6) / 4.9, 0, 1);
      dbz *= atten * atten;
    }
  }

  return { dbz: clamp(dbz, 0, 68), cloud };
}

function drawRealTopographicTiles(
  ctx: CanvasRenderingContext2D,
  geo: CircuitRadarGeography,
  zoomKm: ZoomRangeKm,
  cx: number,
  cy: number,
  pxPerKm: number,
): TileDrawStatus {
  const z = zoomKm === 15 ? 11 : zoomKm === 35 ? 10 : 9;
  const n = 2 ** z;
  const latRad = (geo.lat * Math.PI) / 180;
  const txCenter = ((geo.lon + 180) / 360) * n;
  const tyCenter = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const kmPerTile = (40075.016686 * Math.cos(latRad)) / n;
  const tilePx = kmPerTile * pxPerKm;

  const minTx = Math.floor(txCenter - cx / tilePx) - 1;
  const maxTx = Math.ceil(txCenter + (CANVAS_W - cx) / tilePx);
  const minTy = Math.floor(tyCenter - cy / tilePx) - 1;
  const maxTy = Math.ceil(tyCenter + (CANVAS_H - cy) / tilePx);

  let anyBaseLoaded = false;
  let loadedCount = 0;
  let failedCount = 0;
  let pendingCount = 0;
  const nowMs = Date.now();

  // Pass 1: Real Dark Road/Water/Border Basemap (Esri World_Dark_Gray_Base — zero API key / watermark)
  for (let ty = minTy; ty <= maxTy; ty += 1) {
    if (ty < 0 || ty >= n) continue;
    for (let tx = minTx; tx <= maxTx; tx += 1) {
      const wx = ((tx % n) + n) % n;
      const baseUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${ty}/${wx}`;
      const tile = REAL_MAP_TILE_CACHE.requestTile(baseUrl, nowMs);
      if (tile.loaded && tile.img.naturalWidth > 0) {
        anyBaseLoaded = true;
        loadedCount += 1;
        const dx = cx + (tx - txCenter) * tilePx;
        const dy = cy + (ty - tyCenter) * tilePx;
        ctx.drawImage(tile.img as CanvasImageSource, dx, dy, tilePx + 0.6, tilePx + 0.6);
      } else if (tile.failed) {
        failedCount += 1;
      } else {
        pendingCount += 1;
      }
    }
  }

  // Pass 2: Real 3D Topographic Mountain & Valley Relief (Esri World_Shaded_Relief multiplied onto dark base)
  ctx.save();
  ctx.globalCompositeOperation = anyBaseLoaded ? 'multiply' : 'source-over';
  ctx.globalAlpha = anyBaseLoaded ? 0.78 : 0.36;
  for (let ty = minTy; ty <= maxTy; ty += 1) {
    if (ty < 0 || ty >= n) continue;
    for (let tx = minTx; tx <= maxTx; tx += 1) {
      const wx = ((tx % n) + n) % n;
      const reliefUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/${z}/${ty}/${wx}`;
      const tile = REAL_MAP_TILE_CACHE.requestTile(reliefUrl, nowMs);
      if (tile.loaded && tile.img.naturalWidth > 0) {
        anyBaseLoaded = true;
        loadedCount += 1;
        const dx = cx + (tx - txCenter) * tilePx;
        const dy = cy + (ty - tyCenter) * tilePx;
        ctx.drawImage(tile.img as CanvasImageSource, dx, dy, tilePx + 0.6, tilePx + 0.6);
      } else if (tile.failed) {
        failedCount += 1;
      } else {
        pendingCount += 1;
      }
    }
  }
  ctx.restore();

  // Pass 3: Real Geographic City & River Labels (Esri World_Dark_Gray_Reference)
  ctx.save();
  ctx.globalAlpha = 0.85;
  for (let ty = minTy; ty <= maxTy; ty += 1) {
    if (ty < 0 || ty >= n) continue;
    for (let tx = minTx; tx <= maxTx; tx += 1) {
      const wx = ((tx % n) + n) % n;
      const refUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/${z}/${ty}/${wx}`;
      const tile = REAL_MAP_TILE_CACHE.requestTile(refUrl, nowMs);
      if (tile.loaded && tile.img.naturalWidth > 0) {
        loadedCount += 1;
        const dx = cx + (tx - txCenter) * tilePx;
        const dy = cy + (ty - tyCenter) * tilePx;
        ctx.drawImage(tile.img as CanvasImageSource, dx, dy, tilePx + 0.6, tilePx + 0.6);
      } else if (tile.failed) {
        failedCount += 1;
      } else {
        pendingCount += 1;
      }
    }
  }
  ctx.restore();

  return { loadedCount, failedCount, pendingCount };
}

/** Pre-bake Layer 0 + Layer 1 at HiDPI Retina Resolution for razor-sharp cartography */
function renderStaticBasemap(
  geo: CircuitRadarGeography,
  zoomKm: ZoomRangeKm,
  dpr: number,
): HTMLCanvasElement {
  const off = document.createElement('canvas');
  off.width = Math.round(CANVAS_W * dpr);
  off.height = Math.round(CANVAS_H * dpr);
  const ctx = off.getContext('2d');
  if (!ctx) return off;

  ctx.scale(dpr, dpr);

  const cx = CANVAS_W / 2;
  const cy = CANVAS_H / 2;
  const pxPerKm = (CANVAS_H * 0.47) / zoomKm;
  const toX = (dxKm: number) => cx + dxKm * pxPerKm;
  const toY = (dyKm: number) => cy - dyKm * pxPerKm;

  // 1. Dark neutral terrain + NW directional hillshade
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

  for (const road of geo.highways) {
    ctx.save();
    ctx.beginPath();
    road.points.forEach(([dx, dy], idx) => {
      if (idx === 0) ctx.moveTo(toX(dx), toY(dy));
      else ctx.lineTo(toX(dx), toY(dy));
    });
    ctx.strokeStyle = 'rgba(120, 113, 108, 0.38)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    if (road.label && road.points.length >= 3) {
      const mid = road.points[Math.floor(road.points.length / 2)]!;
      const mx = toX(mid[0]);
      const my = toY(mid[1]);
      if (mx > 32 && mx < CANVAS_W - 32 && my > 44 && my < CANVAS_H - 34) {
        ctx.fillStyle = '#18181b';
        ctx.strokeStyle = 'rgba(161, 161, 170, 0.42)';
        ctx.lineWidth = 0.9;
        ctx.fillRect(mx - 12, my - 6.5, 24, 13);
        ctx.strokeRect(mx - 12, my - 6.5, 24, 13);
        ctx.fillStyle = '#d4d4d8';
        ctx.font = 'bold 8.5px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(road.label, mx, my + 3);
      }
    }
    ctx.restore();
  }

  const stepDeg = zoomKm <= 15 ? 0.05 : zoomKm <= 35 ? 0.1 : 0.25;
  const cosLat = Math.cos((geo.lat * Math.PI) / 180);
  const halfLatSpan = (CANVAS_H / 2 / pxPerKm) / 110.574;
  const halfLonSpan = (CANVAS_W / 2 / pxPerKm) / (111.32 * cosLat);

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.065)';
  ctx.lineWidth = 0.8;
  ctx.font = '9px monospace';
  ctx.fillStyle = 'rgba(161, 161, 170, 0.62)';

  const minLat = Math.floor((geo.lat - halfLatSpan) / stepDeg) * stepDeg;
  for (let lat = minLat; lat <= geo.lat + halfLatSpan; lat += stepDeg) {
    const py = toY((lat - geo.lat) * 110.574);
    if (py < 42 || py > CANVAS_H - 30) continue;
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(CANVAS_W, py);
    ctx.stroke();
    ctx.fillText(`${lat.toFixed(2)}°N`, 6, py - 3);
  }

  const minLon = Math.floor((geo.lon - halfLonSpan) / stepDeg) * stepDeg;
  for (let lon = minLon; lon <= geo.lon + halfLonSpan; lon += stepDeg) {
    const px = toX((lon - geo.lon) * 111.32 * cosLat);
    if (px < 48 || px > CANVAS_W - 48) continue;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, CANVAS_H);
    ctx.stroke();
    const h = lon >= 0 ? 'E' : 'W';
    ctx.fillText(`${Math.abs(lon).toFixed(2)}°${h}`, px + 3, CANVAS_H - 28);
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
  const [playing, setPlaying] = useState(true); // Live dynamic radar evolution on by default!
  const [probe, setProbe] = useState<CursorProbe | null>(null);
  const [basemapMode, setBasemapMode] = useState<BasemapMode>('loading');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sweepRef = useRef(0);
  const morphPhaseRef = useRef(0);
  const forecastMinRef = useRef(0);
  const lastSyncedQuantizedRef = useRef(0);
  const probeRef = useRef<CursorProbe | null>(null);
  const basemapModeRef = useRef<BasemapMode>('loading');
  const windParticlesRef = useRef<WindParticle[]>([]);
  const basemapRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const meteoLayerRef = useRef<{
    key: string;
    cloudCanvas: HTMLCanvasElement;
    cctx: CanvasRenderingContext2D | null;
    cImg: ImageData | null;
    radarCanvas: HTMLCanvasElement;
    rctx: CanvasRenderingContext2D | null;
    rImg: ImageData | null;
  } | null>(null);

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
        ? 'VCP 12 · 强对流模式'
        : weather.rainIntensity > 0.05 || weatherForecast.rainTrend === 'wetting'
          ? 'VCP 215 · 降水扫描'
          : 'VCP 35 · 区域监测';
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

  // Elongated Frontal Rain Bands & Embedded Convective Streamers (NOT isolated circles!)
  const rainBands = useMemo<RainBandSpec[]>(() => {
    const { ux, uy, motionRad } = meteo;
    const px = -uy;
    const py = ux;
    const rainNow = weather.rainIntensity;
    const wetting = weatherForecast.rainTrend === 'wetting';
    const drying = weatherForecast.rainTrend === 'drying' || (rainNow < 0.05 && track.avgWetness > 0.08);
    // Frontal ribbon lies roughly 65° across wind direction (true baroclinic front orientation!)
    const frontAngle = motionRad + 1.12;

    if (rainNow >= 0.05) {
      const peakMain = Math.round(clamp(40 + rainNow * 22, 40, 62));
      return [
        {
          id: 'H1',
          x0Km: -ux * 2 + px * 2,
          y0Km: -uy * 2 + py * 2,
          lenKm: 28,
          widthKm: 9.5,
          angleRad: frontAngle,
          peakDbz: peakMain,
          cloudTopKm: Number((8.2 + rainNow * 4.2).toFixed(1)),
          speedMul: 0.95,
          crossDriftMul: 0.14,
          lifePhase: 0.4,
          tracked: true,
        },
        {
          id: 'M2',
          x0Km: -ux * 18 + px * 11,
          y0Km: -uy * 18 + py * 11,
          lenKm: 24,
          widthKm: 8.5,
          angleRad: frontAngle - 0.25,
          peakDbz: Math.max(34, peakMain - 5),
          cloudTopKm: 9.1,
          speedMul: 0.82,
          crossDriftMul: -0.18,
          lifePhase: 2.1,
          tracked: true,
        },
        {
          id: 'C4',
          x0Km: ux * 16 - px * 14,
          y0Km: uy * 16 - py * 14,
          lenKm: 22,
          widthKm: 7.8,
          angleRad: frontAngle + 0.18,
          peakDbz: Math.max(32, peakMain - 8),
          cloudTopKm: 7.8,
          speedMul: 1.08,
          crossDriftMul: 0.12,
          lifePhase: 4.0,
          tracked: true,
        },
      ];
    }

    if (wetting) {
      const leadDist = Math.max(10, Math.min(22, weatherForecast.horizonMin * 1.05));
      const peakLead = Math.round(clamp(40 + (weatherForecast.rainRangePct[1] / 100) * 20, 40, 58));
      return [
        {
          id: 'H1',
          x0Km: -ux * leadDist,
          y0Km: -uy * leadDist,
          lenKm: 32,
          widthKm: 10.5,
          angleRad: frontAngle,
          peakDbz: peakLead,
          cloudTopKm: 10.8,
          speedMul: 1.02,
          crossDriftMul: 0.10,
          lifePhase: 0.6,
          tracked: true,
        },
        {
          id: 'M2',
          x0Km: -ux * (leadDist + 16) + px * 10,
          y0Km: -uy * (leadDist + 16) + py * 10,
          lenKm: 26,
          widthKm: 9.0,
          angleRad: frontAngle - 0.2,
          peakDbz: Math.max(36, peakLead - 5),
          cloudTopKm: 9.5,
          speedMul: 0.88,
          crossDriftMul: -0.15,
          lifePhase: 2.8,
          tracked: true,
        },
      ];
    }

    // Dry / drying interlude (e.g. Hockenheim L25): elongated departing frontal band downwind + approaching ragged squall band upwind!
    const boost = drying ? 8 : 3;
    return [
      {
        id: 'D1',
        x0Km: ux * 17.5 + px * 5.0,
        y0Km: uy * 17.5 + py * 5.0,
        lenKm: 29,
        widthKm: 9.0,
        angleRad: frontAngle - 0.18,
        peakDbz: 44 + boost,
        cloudTopKm: 9.6,
        speedMul: 0.96,
        crossDriftMul: 0.16,
        lifePhase: 0.8,
        tracked: true,
      },
      {
        id: 'W3',
        x0Km: -ux * 23.0 - px * 8.5,
        y0Km: -uy * 23.0 - py * 8.5,
        lenKm: 26,
        widthKm: 8.8,
        angleRad: frontAngle + 0.14,
        peakDbz: 46 + Math.round(boost * 0.6),
        cloudTopKm: 10.4,
        speedMul: 0.84,
        crossDriftMul: -0.18,
        lifePhase: 2.5,
        tracked: true,
      },
      {
        id: 'N5',
        x0Km: -ux * 6.0 + px * 22.0,
        y0Km: -uy * 6.0 + py * 22.0,
        lenKm: 22,
        widthKm: 7.4,
        angleRad: frontAngle - 0.3,
        peakDbz: 38,
        cloudTopKm: 7.6,
        speedMul: 1.05,
        crossDriftMul: -0.12,
        lifePhase: 4.4,
        tracked: true,
      },
    ];
  }, [meteo, weather.rainIntensity, track.avgWetness, weatherForecast]);

  const circuitDryGuard = weather.rainIntensity < 0.04;
  const cloudBias = clamp(
    track.avgWetness * 0.18 + weather.rainIntensity * 0.28 + (weatherForecast.rainTrend === 'wetting' ? 0.14 : 0.07),
    0.06,
    0.36,
  );

  const trackCenterSample = useMemo(
    () =>
      sampleDynamicMeteoField(
        0,
        0,
        forecastMin,
        morphPhaseRef.current,
        meteo.ux,
        meteo.uy,
        meteo.speedKmPerMin,
        rainBands,
        cloudBias,
        circuitDryGuard,
      ),
    [forecastMin, meteo, rainBands, cloudBias, circuitDryGuard],
  );

  const regionalMaxDbz = useMemo(
    () => Math.max(Math.round(trackCenterSample.dbz), ...rainBands.map((b) => b.peakDbz)),
    [trackCenterSample.dbz, rainBands],
  );

  const renderParamsRef = useRef({
    geo,
    zoomKm,
    product,
    showClouds,
    showWind,
    showTracks,
    playing,
    meteo,
    rainBands,
    cloudBias,
    circuitDryGuard,
    track,
  });
  renderParamsRef.current = {
    geo,
    zoomKm,
    product,
    showClouds,
    showWind,
    showTracks,
    playing,
    meteo,
    rainBands,
    cloudBias,
    circuitDryGuard,
    track,
  };

  useEffect(() => {
    if (windParticlesRef.current.length === 0) {
      const arr: WindParticle[] = [];
      for (let i = 0; i < 120; i += 1) {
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

  // HiDPI 60fps Composite Loop decoupled from React state (reads refs, throttles slider sync to ~5Hz)
  useEffect(() => {
    if (!open) return;
    let rafId = 0;
    let last = performance.now();
    let lastUiSyncMs = last;

    const frame = (now: number) => {
      const dt = Math.min(0.08, (now - last) / 1000);
      last = now;
      const params = renderParamsRef.current;

      sweepRef.current = (sweepRef.current + dt * 34) % 360;
      // Continuous organic atmospheric morphing (always alive, never frozen stickers!)
      morphPhaseRef.current += dt * (params.playing ? 1.15 : 0.38);

      if (params.playing) {
        const next = forecastMinRef.current + dt * 2.6;
        forecastMinRef.current = next > 30 ? -15 : next;
        const quantized = Math.round(forecastMinRef.current * 2) / 2;
        if (quantized !== lastSyncedQuantizedRef.current && now - lastUiSyncMs >= 180) {
          lastSyncedQuantizedRef.current = quantized;
          lastUiSyncMs = now;
          setForecastMin(quantized);
        }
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

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(CANVAS_W * dpr);
      const targetH = Math.round(CANVAS_H * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const cx = CANVAS_W / 2;
      const cy = CANVAS_H / 2;
      const pxPerKm = (CANVAS_H * 0.47) / params.zoomKm;
      const toX = (dxKm: number) => cx + dxKm * pxPerKm;
      const toY = (dyKm: number) => cy - dyKm * pxPerKm;

      // L0 + L1: Real-World Topographic Relief + Dark Road/City Map Tiles (fallback to cached WGS84 vector basemap)
      const baseKey = `${params.geo.id}:${params.zoomKm}:${dpr}`;
      if (!basemapRef.current || basemapRef.current.key !== baseKey) {
        basemapRef.current = { key: baseKey, canvas: renderStaticBasemap(params.geo, params.zoomKm, dpr) };
      }
      ctx.drawImage(basemapRef.current.canvas, 0, 0, CANVAS_W, CANVAS_H);
      const tileStatus = drawRealTopographicTiles(ctx, params.geo, params.zoomKm, cx, cy, pxPerKm);
      const nextBasemapMode: BasemapMode =
        tileStatus.loadedCount > 0
          ? 'esri'
          : tileStatus.pendingCount > 0
            ? 'loading'
            : 'fallback';
      if (basemapModeRef.current !== nextBasemapMode) {
        basemapModeRef.current = nextBasemapMode;
        setBasemapMode(nextBasemapMode);
      }

      // L2 + L3: Dynamic Morphing IR Cloud Deck + Serrated Doppler Rain Bands (reused offscreen canvases + single merged sampling pass)
      const curForecastMin = forecastMinRef.current;
      const timeBucket = Math.round(curForecastMin * 2.5) / 2.5;
      const morphBucket = Math.floor(morphPhaseRef.current * 4) / 4;
      const bandSig = params.rainBands.map((b) => `${b.id}:${b.peakDbz}`).join('|');
      const meteoKey = `${params.geo.id}:${params.zoomKm}:${timeBucket}:${morphBucket}:${params.product}:${params.cloudBias.toFixed(2)}:${params.circuitDryGuard}:${bandSig}`;

      if (!meteoLayerRef.current) {
        const cloudCanvas = document.createElement('canvas');
        cloudCanvas.width = FIELD_W;
        cloudCanvas.height = FIELD_H;
        const cctx = cloudCanvas.getContext('2d');
        const cImg = cctx ? cctx.createImageData(FIELD_W, FIELD_H) : null;

        const radarCanvas = document.createElement('canvas');
        radarCanvas.width = FIELD_W;
        radarCanvas.height = FIELD_H;
        const rctx = radarCanvas.getContext('2d');
        const rImg = rctx ? rctx.createImageData(FIELD_W, FIELD_H) : null;

        meteoLayerRef.current = {
          key: '',
          cloudCanvas,
          cctx,
          cImg,
          radarCanvas,
          rctx,
          rImg,
        };
      }

      const meteoLayer = meteoLayerRef.current;
      if (meteoLayer.key !== meteoKey) {
        const { cctx, cImg, rctx, rImg } = meteoLayer;
        if (cctx && cImg && rctx && rImg) {
          for (let py = 0; py < FIELD_H; py += 1) {
            const dyKm = (cy - ((py + 0.5) / FIELD_H) * CANVAS_H) / pxPerKm;
            for (let px = 0; px < FIELD_W; px += 1) {
              const dxKm = (((px + 0.5) / FIELD_W) * CANVAS_W - cx) / pxPerKm;
              const { dbz, cloud } = sampleDynamicMeteoField(
                dxKm,
                dyKm,
                timeBucket,
                morphBucket,
                params.meteo.ux,
                params.meteo.uy,
                params.meteo.speedKmPerMin,
                params.rainBands,
                params.cloudBias,
                params.circuitDryGuard,
              );
              const idx = (py * FIELD_W + px) * 4;
              if (cloud > 0.08) {
                const lum = Math.round(115 + cloud * 135);
                const alpha =
                  params.product === 'ir_satellite'
                    ? Math.round(clamp(cloud * 235, 0, 240))
                    : Math.round(clamp(cloud * 108, 0, 114));
                cImg.data[idx] = lum;
                cImg.data[idx + 1] = Math.min(255, lum + 4);
                cImg.data[idx + 2] = Math.min(255, lum + 10);
                cImg.data[idx + 3] = alpha;
              } else {
                cImg.data[idx + 3] = 0;
              }

              const effDbz =
                params.product === 'ir_satellite'
                  ? dbz >= 36
                    ? dbz
                    : 0
                  : params.product === 'precip_rate'
                    ? dbz >= 20
                      ? dbz * 1.05
                      : 0
                    : dbz;
              const [r, g, b, a] = lookupNexradRgba(effDbz);
              rImg.data[idx] = r;
              rImg.data[idx + 1] = g;
              rImg.data[idx + 2] = b;
              rImg.data[idx + 3] = params.product === 'ir_satellite' ? Math.round(a * 0.72) : a;
            }
          }
          cctx.putImageData(cImg, 0, 0);
          rctx.putImageData(rImg, 0, 0);
        }
        meteoLayer.key = meteoKey;
      }

      if (params.showClouds || params.product === 'ir_satellite') {
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(meteoLayer.cloudCanvas, 0, 0, CANVAS_W, CANVAS_H);
        ctx.restore();
      }

      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(meteoLayer.radarCanvas, 0, 0, CANVAS_W, CANVAS_H);
      ctx.restore();

      // L4: Animated Wind Streamlines
      if (params.showWind) {
        ctx.save();
        const vx = params.meteo.ux * (22 + params.meteo.speedKph * 0.9);
        const vy = -params.meteo.uy * (22 + params.meteo.speedKph * 0.9);
        ctx.lineWidth = 1.1;
        for (const p of windParticlesRef.current) {
          p.age += dt * 32;
          if (p.age > p.maxAge || p.x < -10 || p.x > CANVAS_W + 10 || p.y < -10 || p.y > CANVAS_H + 10) {
            p.x = Math.random() * CANVAS_W;
            p.y = Math.random() * CANVAS_H;
            p.age = 0;
          }
          const curl = Math.sin(p.x * 0.015 + p.y * 0.015 + morphPhaseRef.current) * 8;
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

      // L5: Linear Range Rings + Subtle Doppler Scan Arm
      const ringSet: number[] = params.zoomKm === 15 ? [5, 10, 15] : params.zoomKm === 35 ? [10, 20, 30] : [15, 30, 50];
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.17)';
      ctx.lineWidth = 0.85;
      for (const rKm of ringSet) {
        const rPx = rKm * pxPerKm;
        ctx.beginPath();
        ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(228, 228, 231, 0.82)';
        ctx.font = 'bold 9.5px monospace';
        ctx.fillText(`${rKm}km`, cx + rPx * 0.707 + 3, cy - rPx * 0.707 - 2);
      }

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

      // L6: Crisp Circuit Outline
      const pts = params.track.trackPoints;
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
        const targetSpanPx = params.zoomKm === 15 ? 118 : params.zoomKm === 35 ? 64 : 38;
        const scale = targetSpanPx / Math.max(1, Math.max(maxX - minX, maxY - minY));
        const midX = (minX + maxX) / 2;
        const midY = (minY + maxY) / 2;
        const rot = params.geo.trackNorthRotRad ?? 0;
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

        ctx.strokeStyle = '#e10600';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(cx, cy, 4, 0, Math.PI * 2);
        ctx.stroke();

        if (params.zoomKm <= 15) {
          [0, Math.floor(pts.length / 3), Math.floor((pts.length * 2) / 3)].forEach((pIdx, sIdx) => {
            const [sx, sy] = mapPt(pts[pIdx]!);
            const wetPct = Math.round((params.track.sectorWetness[sIdx] ?? 0) * 100);
            ctx.fillStyle = 'rgba(9, 9, 11, 0.9)';
            ctx.strokeStyle = wetPct >= 30 ? '#38bdf8' : 'rgba(255,255,255,0.45)';
            ctx.lineWidth = 1;
            ctx.fillRect(sx - 21, sy - 8, 42, 15);
            ctx.strokeRect(sx - 21, sy - 8, 42, 15);
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 9.5px monospace';
            ctx.textAlign = 'center';
            ctx.fillText(`S${sIdx + 1} ${wetPct}%`, sx, sy + 2.5);
          });
        }
        ctx.restore();
      }

      // L7: SCIT Storm Band Centroids & Curved Forecast Cones (track tag boxes so city labels never overlap!)
      const occupied: Array<[number, number, number, number]> = [
        [cx - 34, cy - 24, cx + 34, cy + 24],
      ];
      if (params.showTracks) {
        const pxV = -params.meteo.uy;
        const pyV = params.meteo.ux;
        for (const b of params.rainBands) {
          if (!b.tracked) continue;
          const vxKm = (params.meteo.ux * b.speedMul + pxV * b.crossDriftMul) * params.meteo.speedKmPerMin;
          const vyKm = (params.meteo.uy * b.speedMul + pyV * b.crossDriftMul) * params.meteo.speedKmPerMin;
          const cxKm = b.x0Km + vxKm * curForecastMin;
          const cyKm = b.y0Km + vyKm * curForecastMin;
          const sx = toX(cxKm);
          const sy = toY(cyKm);
          if (sx < 16 || sx > CANVAS_W - 16 || sy < 44 || sy > CANVAS_H - 34) continue;

          const moveAngle = Math.atan2(vyKm, vxKm);
          const dist30Km = Math.hypot(vxKm, vyKm) * 30;
          const endX = toX(cxKm + vxKm * 30);
          const endY = toY(cyKm + vyKm * 30);

          const coneSpread = 0.22;
          const ex1 = toX(cxKm + Math.cos(moveAngle + coneSpread) * dist30Km);
          const ey1 = toY(cyKm + Math.sin(moveAngle + coneSpread) * dist30Km);
          const ex2 = toX(cxKm + Math.cos(moveAngle - coneSpread) * dist30Km);
          const ey2 = toY(cyKm + Math.sin(moveAngle - coneSpread) * dist30Km);

          ctx.save();
          ctx.fillStyle = 'rgba(250, 204, 21, 0.11)';
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(ex1, ey1);
          ctx.lineTo(ex2, ey2);
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = 'rgba(250, 204, 21, 0.8)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(endX, endY);
          ctx.stroke();
          ctx.setLineDash([]);

          for (const mStep of [10, 20, 30]) {
            const mx = toX(cxKm + vxKm * mStep);
            const my = toY(cyKm + vyKm * mStep);
            ctx.fillStyle = '#fde047';
            ctx.beginPath();
            ctx.arc(mx, my, 2.3, 0, Math.PI * 2);
            ctx.fill();
          }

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

          const tagW = 104;
          const tagX = clamp(sx + 8, 8, CANVAS_W - tagW - 8);
          const tagY = clamp(sy - 18, 42, CANVAS_H - 36);
          ctx.fillStyle = 'rgba(9, 9, 11, 0.92)';
          ctx.fillRect(tagX, tagY, tagW, 17);
          ctx.strokeStyle = b.peakDbz >= 45 ? '#fd9500' : b.peakDbz >= 35 ? '#facc15' : '#22c55e';
          ctx.lineWidth = 1;
          ctx.strokeRect(tagX, tagY, tagW, 17);
          ctx.fillStyle = '#f4f4f5';
          ctx.font = 'bold 9.5px monospace';
          ctx.textAlign = 'left';
          ctx.fillText(`${b.id} ${b.peakDbz}dBZ · ${b.cloudTopKm}k`, tagX + 4, tagY + 12);
          occupied.push([tagX - 4, tagY - 3, tagX + tagW + 4, tagY + 20]);
          ctx.restore();
        }
      }

      // L8: Crisp Retina City Labels & Official Radar Dish (with collision culling!)
      ctx.save();
      ctx.textAlign = 'left';
      const sortedCities = [...params.geo.cities].sort((a, b) => Number(Boolean(b.major)) - Number(Boolean(a.major)));
      for (const city of sortedCities) {
        if (params.zoomKm === 65 && !city.major) continue;
        const sx = toX(city.dxKm);
        const sy = toY(city.dyKm);
        if (sx < 14 || sx > CANVAS_W - 72 || sy < 46 || sy > CANVAS_H - 32) continue;

        const labelW = city.name.length * 6.8 + 12;
        const box: [number, number, number, number] = [sx - 3, sy - 8, sx + labelW, sy + 7];
        if (occupied.some(([x1, y1, x2, y2]) => box[0] < x2 && box[2] > x1 && box[1] < y2 && box[3] > y1)) continue;
        occupied.push(box);

        ctx.fillStyle = city.major ? '#f4f4f5' : '#d4d4d8';
        ctx.strokeStyle = '#09090b';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(sx, sy, city.major ? 2.7 : 2.0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fill();

        ctx.font = city.major ? 'bold 10.5px sans-serif' : '9.5px sans-serif';
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = 'rgba(9, 9, 11, 0.94)';
        ctx.strokeText(city.name, sx + 5.5, sy + 3.5);
        ctx.fillStyle = city.major ? '#f4f4f5' : '#d4d4d8';
        ctx.fillText(city.name, sx + 5.5, sy + 3.5);
      }

      if (params.geo.stationOffsetKm) {
        const rx = toX(params.geo.stationOffsetKm[0]);
        const ry = toY(params.geo.stationOffsetKm[1]);
        if (rx > 16 && rx < CANVAS_W - 76 && ry > 42 && ry < CANVAS_H - 32) {
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(rx, ry, 5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(rx, ry, 1.8, 0, Math.PI * 2);
          ctx.fillStyle = '#22c55e';
          ctx.fill();
          ctx.font = 'bold 9.5px monospace';
          ctx.lineWidth = 3.2;
          ctx.strokeStyle = '#09090b';
          ctx.strokeText(`RADAR ${params.geo.stationCode.split(' ')[1] ?? ''}`, rx + 7, ry + 3.5);
          ctx.fillStyle = '#86efac';
          ctx.fillText(`RADAR ${params.geo.stationCode.split(' ')[1] ?? ''}`, rx + 7, ry + 3.5);
        }
      }
      ctx.restore();

      const activeProbe = probeRef.current;
      if (activeProbe) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
        ctx.lineWidth = 0.9;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(activeProbe.px, 0);
        ctx.lineTo(activeProbe.px, CANVAS_H);
        ctx.moveTo(0, activeProbe.py);
        ctx.lineTo(CANVAS_W, activeProbe.py);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [open]);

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
      const sample = sampleDynamicMeteoField(
        dxKm,
        dyKm,
        forecastMinRef.current,
        morphPhaseRef.current,
        meteo.ux,
        meteo.uy,
        meteo.speedKmPerMin,
        rainBands,
        cloudBias,
        circuitDryGuard,
      );
      const dbz = Math.round(sample.dbz);
      const cloudTempC = Math.round(14 - sample.cloud * 66 - (dbz >= 40 ? 12 : 0));
      const nextProbe: CursorProbe = {
        px,
        py,
        lat,
        lon,
        distKm: Math.hypot(dxKm, dyKm),
        bearingLabel: bearingLabelFromDelta(dxKm, dyKm),
        dbz,
        mmh: dbzToMmH(dbz),
        cloudTempC,
      };
      probeRef.current = nextProbe;
      setProbe(nextProbe);
    },
    [geo, zoomKm, meteo, rainBands, cloudBias, circuitDryGuard],
  );

  if (!open) return null;

  const avgWetPct = Math.round(track.avgWetness * 100);
  const trackDbzNow = Math.round(trackCenterSample.dbz);
  const trackMmhNow = dbzToMmH(trackDbzNow);
  const prodLabel =
    product === 'reflectivity' ? '多普勒回波 (dBZ)' : product === 'precip_rate' ? '降水强度 (mm/h)' : '红外卫星云图 (IR 10.8µm)';
  const timeTag =
    Math.abs(forecastMin) < 0.4
      ? '实况 LIVE'
      : forecastMin > 0
        ? `短临预报 +${Math.round(forecastMin)}分钟`
        : `实况回放 ${Math.round(forecastMin)}分钟`;
  const etaText =
    weather.rainIntensity > 0.05
      ? `赛道降水覆盖中 · 峰值 ${regionalMaxDbz} dBZ`
      : weatherForecast.rainTrend === 'wetting'
        ? `上游雨带逼近 · 预计 ${Math.max(2, Math.round(weatherForecast.horizonMin * 0.6))} 分钟抵达`
        : `赛道当前干窗口 · 周边 16–35km 过境雨带演变中 (${regionalMaxDbz} dBZ)`;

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
                  onMouseLeave={() => {
                    probeRef.current = null;
                    setProbe(null);
                  }}
                />

                {/* CRISP RETINA DOM HUD OVERLAYS (Zero Blurry Canvas Stamps!) */}
                <div className="radar-hud-tl">
                  <strong>{geo.stationCode} · {prodLabel}</strong>
                  <span style={{ color: Math.abs(forecastMin) < 0.4 ? '#4ade80' : '#facc15' }}>
                    {meteo.vcpMode} · 仰角 0.5° · {timeTag}
                  </span>
                </div>
                <div className="radar-hud-tr">{geo.regionName}</div>
                <div className="radar-hud-bottom">
                  {probe ? (
                    <span>
                      坐标 <strong>{formatLatLon(probe.lat, probe.lon)}</strong> · 距赛道 <strong>{probe.distKm.toFixed(1)}km {probe.bearingLabel}</strong> · 回波 <strong>{probe.dbz} dBZ</strong> ({probe.mmh.toFixed(1)} mm/h) · 云顶 <strong>{probe.cloudTempC}°C</strong>
                    </span>
                  ) : (
                    <span>
                      赛道中心 <strong>{formatLatLon(geo.lat, geo.lon)}</strong> · 移动鼠标至雷达任意位置读取精确经纬度、回波强度与云顶温度
                    </span>
                  )}
                </div>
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

              <div
                data-testid="radar-basemap-status"
                data-basemap-mode={basemapMode}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  padding: '4px 10px',
                  background: 'var(--panel-well)',
                  borderTop: '1px solid var(--border-subtle)',
                  fontFamily: 'var(--font-mono)',
                  fontSize: '10px',
                  color: basemapMode === 'fallback' ? '#fde68a' : 'var(--muted)',
                }}
              >
                <span>
                  {basemapMode === 'fallback'
                    ? '本地离线矢量化地形底图（Esri 瓦片暂不可用）'
                    : basemapMode === 'loading'
                      ? '底图 © Esri · 正在加载高精度地形瓦片…'
                      : '底图 © Esri · World Dark Gray / Shaded Relief'}
                </span>
                <span>{basemapMode === 'fallback' ? 'WGS84 OFFLINE VECTOR' : 'ARCGIS ONLINE'}</span>
              </div>

              <div className="radar-scrubber-bar">
                <button
                  type="button"
                  className="radar-play-btn"
                  data-testid="radar-play-toggle"
                  onClick={() => {
                    const nextPlaying = !playing;
                    setPlaying(nextPlaying);
                    if (!nextPlaying) {
                      const quantized = Math.round(forecastMinRef.current * 2) / 2;
                      forecastMinRef.current = quantized;
                      lastSyncedQuantizedRef.current = quantized;
                      setForecastMin(quantized);
                    }
                  }}
                >
                  {playing ? '暂停演变' : '播放演变'}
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
                      const nextMin = Number(e.target.value);
                      forecastMinRef.current = nextMin;
                      lastSyncedQuantizedRef.current = Math.round(nextMin * 2) / 2;
                      setPlaying(false);
                      setForecastMin(nextMin);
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
