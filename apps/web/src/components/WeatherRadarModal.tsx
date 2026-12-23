import type { PlayerObservation } from '@pitwall/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatRaceClock } from './format.js';

interface WeatherRadarModalProps {
  open: boolean;
  observation: PlayerObservation;
  onClose: () => void;
}

type RadarProduct = 'reflectivity' | 'precip_rate';

interface StormCellSpec {
  id: string;
  baseX: number;
  baseY: number;
  rx: number;
  ry: number;
  rot: number;
  peakDbz: number;
}

interface RadarForecastSlot {
  minuteOffset: number;
  label: string;
  rainProbPct: number;
  peakDbz: number;
  intensityMmH: number;
}

/** Official 12-band NEXRAD WSR-88D / WMO Reflectivity Color Palette (dBZ -> RGBA) */
const NEXRAD_BANDS: Array<{ dbz: number; mmh: string; color: string; rgba: [number, number, number, number] }> = [
  { dbz: 10, mmh: '0.1', color: '#04e9e7', rgba: [4, 233, 231, 95] },
  { dbz: 15, mmh: '0.3', color: '#019ff4', rgba: [1, 159, 244, 130] },
  { dbz: 20, mmh: '0.6', color: '#0300f4', rgba: [3, 60, 244, 155] },
  { dbz: 25, mmh: '1.3', color: '#02fd02', rgba: [2, 235, 40, 175] },
  { dbz: 30, mmh: '2.7', color: '#01c501', rgba: [1, 197, 1, 195] },
  { dbz: 35, mmh: '5.6', color: '#008e00', rgba: [0, 148, 0, 210] },
  { dbz: 40, mmh: '11.5', color: '#fdf802', rgba: [253, 248, 2, 222] },
  { dbz: 45, mmh: '23.7', color: '#e5bc00', rgba: [236, 176, 0, 232] },
  { dbz: 50, mmh: '48.6', color: '#fd9500', rgba: [253, 132, 0, 240] },
  { dbz: 55, mmh: '99.8', color: '#fd0000', rgba: [248, 18, 18, 245] },
  { dbz: 60, mmh: '205', color: '#bc0000', rgba: [196, 0, 48, 250] },
  { dbz: 65, mmh: '350+', color: '#f800fd', rgba: [248, 0, 253, 255] },
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Marshall-Palmer Z-R relationship: Z = 200 * R^1.6 */
function dbzToMmH(dbz: number): number {
  if (dbz < 10) return 0;
  const z = Math.pow(10, dbz / 10);
  const r = Math.pow(z / 200, 1 / 1.6);
  return Math.round(r * 10) / 10;
}

function lookupNexradRgba(dbz: number): [number, number, number, number] {
  if (dbz < 9) return [0, 0, 0, 0];
  for (let i = NEXRAD_BANDS.length - 1; i >= 0; i -= 1) {
    if (dbz >= NEXRAD_BANDS[i]!.dbz) return NEXRAD_BANDS[i]!.rgba;
  }
  return NEXRAD_BANDS[0]!.rgba;
}

function hash2d(ix: number, iy: number): number {
  const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function smoothNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  return (
    hash2d(ix, iy) * (1 - u) * (1 - v) +
    hash2d(ix + 1, iy) * u * (1 - v) +
    hash2d(ix, iy + 1) * (1 - u) * v +
    hash2d(ix + 1, iy + 1) * u * v
  );
}

export function WeatherRadarModal({ open, observation, onClose }: WeatherRadarModalProps) {
  const [expanded, setExpanded] = useState(false);
  const [product, setProduct] = useState<RadarProduct>('reflectivity');
  const [forecastMin, setForecastMin] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [sweepDeg, setSweepDeg] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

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

  // Smooth 60fps Doppler radar sweep + timeline forecast playback
  useEffect(() => {
    if (!open) return;
    let last = performance.now();
    let rafId = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setSweepDeg((d) => (d + dt * 52) % 360);
      if (playing) {
        setForecastMin((prev) => {
          const next = prev + dt * 3.2;
          return next > 30 ? 0 : next;
        });
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [open, playing]);

  const { weather, weatherForecast, track } = observation;

  // Deterministic wind heading & barometric telemetry per scenario + live rain state
  const meteo = useMemo(() => {
    let seed = 0;
    for (let i = 0; i < observation.scenarioId.length; i += 1) {
      seed = (seed * 31 + observation.scenarioId.charCodeAt(i)) % 360;
    }
    const headingDeg = (seed % 110) + 35; // storm motion direction
    const speedKph = 24 + (seed % 18);
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const dirLabel = dirs[Math.round(headingDeg / 45) % 8] ?? 'NE';
    const humidityPct = Math.round(clamp(46 + track.avgWetness * 42 + weather.rainIntensity * 28, 36, 98));
    const dewPointC = Math.round((weather.airTempC - (100 - humidityPct) / 5) * 10) / 10;
    const pressureHpa = Math.round(1018 - weather.rainIntensity * 11 - (weatherForecast.rainTrend === 'wetting' ? 4 : 0));
    return {
      headingDeg,
      headingRad: (headingDeg * Math.PI) / 180,
      speedKph,
      dirLabel,
      humidityPct,
      dewPointC,
      pressureHpa,
    };
  }, [observation.scenarioId, track.avgWetness, weather.rainIntensity, weather.airTempC, weatherForecast.rainTrend]);

  // 6-slot forecast derived strictly from observation.weather & weatherForecast (zero hidden schedule leak)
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
      const peakDbz = rainProbPct < 8 ? 0 : Math.round(16 + (rainProbPct / 100) * 44);
      return {
        minuteOffset: m,
        label: m === 0 ? '现在' : `+${m}m`,
        rainProbPct,
        peakDbz,
        intensityMmH: dbzToMmH(peakDbz),
      };
    });
  }, [weather.rainIntensity, weatherForecast]);

  const activeProbPct = useMemo(() => {
    const t = clamp(forecastMin / 30, 0, 1);
    const s0 = forecastSlots[0]!.rainProbPct;
    const sN = forecastSlots[forecastSlots.length - 1]!.rainProbPct;
    return Math.round(s0 * (1 - t) + sN * t);
  }, [forecastMin, forecastSlots]);

  const activePeakDbz = activeProbPct < 8 && track.avgWetness < 0.08
    ? 0
    : Math.round(clamp(18 + (Math.max(activeProbPct / 100, track.avgWetness * 0.65)) * 42, 12, 64));
  const activeMmH = dbzToMmH(activePeakDbz);

  // Structured Convective Storm Cells (SCIT Centroids with real trajectory vectors!)
  const stormCells = useMemo<StormCellSpec[]>(() => {
    const activity = Math.max(activeProbPct / 100, track.avgWetness * 0.65);
    if (activity < 0.06) return [];
    const ux = Math.cos(meteo.headingRad);
    const uy = Math.sin(meteo.headingRad);
    // Start upwind when wetting, centered when steady, moving downwind when drying
    const baseShift =
      weatherForecast.rainTrend === 'wetting'
        ? -135
        : weatherForecast.rainTrend === 'drying'
          ? 70
          : -25;
    const peakA = Math.round(clamp(28 + activity * 34, 24, 62));
    const peakB = Math.round(clamp(22 + activity * 28, 18, 52));
    return [
      {
        id: 'CELL-A',
        baseX: 330 + ux * baseShift,
        baseY: 185 + uy * baseShift,
        rx: 108,
        ry: 62,
        rot: meteo.headingRad - 0.3,
        peakDbz: peakA,
      },
      {
        id: 'CELL-B',
        baseX: 330 + ux * (baseShift - 115) - uy * 82,
        baseY: 185 + uy * (baseShift - 115) + ux * 82,
        rx: 84,
        ry: 50,
        rot: meteo.headingRad + 0.2,
        peakDbz: peakB,
      },
    ];
  }, [activeProbPct, track.avgWetness, meteo.headingRad, weatherForecast.rainTrend]);

  // Draw High-Resolution NEXRAD Doppler Precipitation Radar Canvas
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 660;
    const H = 370;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }

    // 1. Dark cartographic terrain base + subtle topographic elevation contour loops
    ctx.fillStyle = '#03080f';
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(123, 232, 228, 0.07)';
    ctx.lineWidth = 1;
    for (let ring = 1; ring <= 4; ring += 1) {
      ctx.beginPath();
      ctx.ellipse(W * 0.48, H * 0.52, ring * 95, ring * 58, -0.22, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 2. High-detail NEXRAD Reflectivity / Precip Rate Field (banded convective cells + stratiform shield)
    if (stormCells.length > 0) {
      const rw = 220;
      const rh = 124;
      const off = document.createElement('canvas');
      off.width = rw;
      off.height = rh;
      const octx = off.getContext('2d');
      if (octx) {
        const img = octx.createImageData(rw, rh);
        const ux = Math.cos(meteo.headingRad);
        const uy = Math.sin(meteo.headingRad);
        const travelPx = forecastMin * 5.8;

        for (let py = 0; py < rh; py += 1) {
          const wy = (py / rh) * H;
          for (let px = 0; px < rw; px += 1) {
            const wx = (px / rw) * W;
            let dbz = 0;
            for (const cell of stormCells) {
              const cx = cell.baseX + ux * travelPx;
              const cy = cell.baseY + uy * travelPx;
              const dx = wx - cx;
              const dy = wy - cy;
              const cr = Math.cos(-cell.rot);
              const sr = Math.sin(-cell.rot);
              const lx = (dx * cr - dy * sr) / cell.rx;
              const ly = (dx * sr + dy * cr) / cell.ry;
              const dist2 = lx * lx + ly * ly;
              if (dist2 < 3.6) {
                const n1 = smoothNoise(wx * 0.025 - forecastMin * 0.05, wy * 0.025);
                const n2 = smoothNoise(wx * 0.065 + 4.1, wy * 0.065 - 2.3);
                const envelope = Math.exp(-dist2 * 0.92);
                const cellDbz = cell.peakDbz * envelope * (0.76 + n1 * 0.34 + n2 * 0.16);
                if (cellDbz > dbz) dbz = cellDbz;
              }
            }
            // In precip_rate product mode, emphasize heavy convective cores (>=35 dBZ)
            const displayDbz = product === 'precip_rate' ? (dbz < 24 ? 0 : dbz * 1.06) : dbz;
            const [r, g, b, a] = lookupNexradRgba(displayDbz);
            const idx = (py * rw + px) * 4;
            img.data[idx] = r;
            img.data[idx + 1] = g;
            img.data[idx + 2] = b;
            img.data[idx + 3] = a;
          }
        }
        octx.putImageData(img, 0, 0);
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(off, 0, 0, W, H);
        ctx.restore();
      }
    }

    // 3. Polar Doppler Range Rings (5 km / 15 km / 30 km) & 30° Azimuth Ticks
    const cx = W / 2;
    const cy = H / 2;
    ctx.strokeStyle = 'rgba(123, 232, 228, 0.24)';
    ctx.lineWidth = 0.9;
    for (const [r, label] of [[68, '5km'], [128, '15km'], [178, '30km']] as const) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(158, 178, 194, 0.75)';
      ctx.font = '9px monospace';
      ctx.fillText(label, cx + r + 4, cy - 3);
    }
    for (let deg = 0; deg < 360; deg += 30) {
      const rad = ((deg - 90) * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(rad) * 173, cy + Math.sin(rad) * 173);
      ctx.lineTo(cx + Math.cos(rad) * 182, cy + Math.sin(rad) * 182);
      ctx.stroke();
      if (deg % 90 === 0) {
        const lbl = deg === 0 ? 'N 000°' : deg === 90 ? 'E 090°' : deg === 180 ? 'S 180°' : 'W 270°';
        ctx.fillStyle = '#7be8e4';
        ctx.font = 'bold 9px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(lbl, cx + Math.cos(rad) * 194, cy + Math.sin(rad) * 190 + 3);
      }
    }
    ctx.textAlign = 'left';

    // 4. Subtle Live Doppler Sweep Beam
    const sweepRad = ((sweepDeg - 90) * Math.PI) / 180;
    const grad = ctx.createConicGradient(sweepRad - 0.45, cx, cy);
    grad.addColorStop(0, 'rgba(123, 232, 228, 0)');
    grad.addColorStop(0.11, 'rgba(123, 232, 228, 0.14)');
    grad.addColorStop(0.125, 'rgba(123, 232, 228, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, 178, 0, Math.PI * 2);
    ctx.fill();

    // 5. SCIT Storm Cell Centroid Markers & Projected Trajectory Cone (+10m / +20m / +30m)
    const ux = Math.cos(meteo.headingRad);
    const uy = Math.sin(meteo.headingRad);
    const travelPx = forecastMin * 5.8;
    for (const cell of stormCells) {
      const scx = cell.baseX + ux * travelPx;
      const scy = cell.baseY + uy * travelPx;
      if (scx < 10 || scx > W - 10 || scy < 10 || scy > H - 10) continue;

      // Trajectory Cone
      ctx.save();
      ctx.strokeStyle = 'rgba(253, 248, 2, 0.72)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(scx, scy);
      ctx.lineTo(scx + ux * 115, scy + uy * 115);
      ctx.stroke();
      ctx.setLineDash([]);

      // +10m / +20m projected markers
      for (const mStep of [10, 20]) {
        const px = scx + ux * mStep * 5.4;
        const py = scy + uy * mStep * 5.4;
        ctx.fillStyle = '#fdf802';
        ctx.beginPath();
        ctx.arc(px, py, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Storm Centroid Crosshair & Tag (offset upward/sideways to avoid circuit sector badge overlap)
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(scx, scy, 5, 0, Math.PI * 2);
      ctx.stroke();
      const tagX = scx > cx ? Math.min(W - 98, scx + 12) : Math.max(10, scx - 100);
      const tagY = scy < cy ? Math.max(36, scy - 26) : Math.min(H - 22, scy + 10);
      ctx.fillStyle = 'rgba(3, 8, 15, 0.9)';
      ctx.fillRect(tagX, tagY, 88, 16);
      ctx.strokeStyle = cell.peakDbz >= 45 ? '#fd9500' : '#02fd02';
      ctx.lineWidth = 1;
      ctx.strokeRect(tagX, tagY, 88, 16);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 9px monospace';
      ctx.fillText(`${cell.id} ${cell.peakDbz}dBZ`, tagX + 4, tagY + 11);
      ctx.restore();
    }

    // 6. Real Circuit Vector Overlay + S1/S2/S3 Wetness Telemetry Probes
    const pts = track.trackPoints;
    if (pts.length > 2) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const scale = Math.min(250 / Math.max(1, maxX - minX), 156 / Math.max(1, maxY - minY));
      const ox = cx - ((minX + maxX) / 2) * scale;
      const oy = cy - ((minY + maxY) / 2) * scale;

      ctx.save();
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const sx = p.x * scale + ox;
        const sy = p.y * scale + oy;
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
      ctx.strokeStyle = 'rgba(3, 8, 15, 0.94)';
      ctx.lineWidth = 7.5;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      [0, Math.floor(pts.length / 3), Math.floor((pts.length * 2) / 3)].forEach((pIdx, sIdx) => {
        const pt = pts[pIdx]!;
        const sx = pt.x * scale + ox;
        const sy = pt.y * scale + oy;
        const wetPct = Math.round((track.sectorWetness[sIdx] ?? 0) * 100);
        ctx.fillStyle = 'rgba(3, 8, 15, 0.9)';
        ctx.strokeStyle = wetPct >= 30 ? '#04e9e7' : '#7be8e4';
        ctx.lineWidth = 1.1;
        ctx.fillRect(sx - 22, sy - 9, 44, 15);
        ctx.strokeRect(sx - 22, sy - 9, 44, 15);
        ctx.fillStyle = '#f4f9fb';
        ctx.font = 'bold 9px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`S${sIdx + 1} ${wetPct}%`, sx, sy + 1);
      });
      ctx.restore();
    }

    // 7. Top-left Radar Scan Mode & Timestamp Stamp
    ctx.fillStyle = 'rgba(3, 8, 15, 0.88)';
    ctx.fillRect(10, 10, 214, 22);
    ctx.strokeStyle = 'rgba(123, 232, 228, 0.4)';
    ctx.strokeRect(10, 10, 214, 22);
    ctx.fillStyle = '#f4f9fb';
    ctx.font = 'bold 10px monospace';
    ctx.fillText(
      `${product === 'reflectivity' ? 'BASE REFL (dBZ)' : 'PRECIP RATE (mm/h)'} · ${forecastMin < 0.5 ? 'LIVE' : `+${Math.round(forecastMin)}m`}`,
      18,
      25,
    );
  }, [open, stormCells, forecastMin, sweepDeg, product, track, meteo]);

  if (!open) return null;

  const avgWetPct = Math.round(track.avgWetness * 100);
  const etaText =
    weather.rainIntensity > 0.05
      ? '降雨覆盖中'
      : weatherForecast.rainTrend === 'wetting'
        ? `预计 ${Math.max(2, Math.round(weatherForecast.horizonMin * 0.6))} 分钟内抵达`
        : '30 分钟内无强雨团';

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
            <span className={`fui-rail-tag ${activePeakDbz >= 40 ? 'is-caution' : ''}`}>
              METEO DOPPLER // CH-02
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
            <span className="fui-overlay-subtitle">{weatherForecast.note}</span>
          </div>
          <div className="fui-overlay-actions">
            <div className="fui-seg-switch" role="group" aria-label="雷达产品切换">
              <button
                type="button"
                aria-pressed={product === 'reflectivity'}
                onClick={() => setProduct('reflectivity')}
              >
                dBZ
              </button>
              <button
                type="button"
                aria-pressed={product === 'precip_rate'}
                onClick={() => setProduct('precip_rate')}
              >
                mm/h
              </button>
            </div>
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
              <div className="radar-canvas-viewport">
                <canvas ref={canvasRef} className="radar-canvas" data-testid="weather-radar-canvas" />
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
                    <span key={band.dbz}>{product === 'reflectivity' ? band.dbz : band.mmh}</span>
                  ))}
                </div>
              </div>
              <div className="radar-scrubber-bar">
                <button
                  type="button"
                  className="radar-play-btn"
                  data-testid="radar-play-toggle"
                  onClick={() => setPlaying((p) => !p)}
                >
                  {playing ? '暂停云图' : '播放云图'}
                </button>
                <div className="radar-slider-wrap">
                  <input
                    type="range"
                    className="radar-slider"
                    data-testid="radar-time-slider"
                    min={0}
                    max={30}
                    step={0.5}
                    value={forecastMin}
                    onChange={(e) => {
                      setPlaying(false);
                      setForecastMin(Number(e.target.value));
                    }}
                    aria-label="未来 30 分钟降水雷达时间轴"
                  />
                  <div className="radar-ticks">
                    <span>现在</span>
                    <span>+5m</span>
                    <span>+10m</span>
                    <span>+15m</span>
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
                  <span className="eng-block-meta">{activePeakDbz} dBZ · {activeMmH.toFixed(1)} mm/h</span>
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
                    <span>风暴移速</span>
                    <strong>{meteo.dirLabel} {meteo.speedKph}km/h</strong>
                  </div>
                </div>
              </section>

              <section className="eng-block">
                <div className="eng-block-head">
                  <h3>未来 30 分钟降水概率与强度</h3>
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
