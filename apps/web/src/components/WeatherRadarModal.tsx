import type { PlayerObservation } from '@pitwall/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatRaceClock } from './format.js';

interface WeatherRadarModalProps {
  open: boolean;
  observation: PlayerObservation;
  onClose: () => void;
}

interface RadarForecastSlot {
  minuteOffset: number;
  label: string;
  rainProbPct: number;
  intensityMmH: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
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
  const a = hash2d(ix, iy);
  const b = hash2d(ix + 1, iy);
  const c = hash2d(ix, iy + 1);
  const d = hash2d(ix + 1, iy + 1);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

function fbm(x: number, y: number): number {
  return (
    smoothNoise(x, y) * 0.55 +
    smoothNoise(x * 2.1 + 7.3, y * 2.1 - 4.1) * 0.30 +
    smoothNoise(x * 4.2 - 3.7, y * 4.2 + 9.2) * 0.15
  );
}

/** Authentic meteorological dBZ reflectivity RGBA color ramp */
function dbzColor(level: number): [number, number, number, number] {
  if (level < 0.16) return [0, 0, 0, 0];
  if (level < 0.34) {
    const t = (level - 0.16) / 0.18;
    return [56, 189, 248, Math.round(70 + t * 90)];
  }
  if (level < 0.54) {
    const t = (level - 0.34) / 0.2;
    return [Math.round(14 + t * 20), Math.round(165 + t * 32), Math.round(233 - t * 139), Math.round(165 + t * 40)];
  }
  if (level < 0.72) {
    const t = (level - 0.54) / 0.18;
    return [Math.round(34 + t * 200), Math.round(197 - t * 18), Math.round(94 - t * 86), Math.round(205 + t * 25)];
  }
  if (level < 0.87) {
    const t = (level - 0.72) / 0.15;
    return [Math.round(234 + t * 15), Math.round(179 - t * 111), Math.round(8 + t * 48), 235];
  }
  return [217, 70, 239, 245];
}

export function WeatherRadarModal({ open, observation, onClose }: WeatherRadarModalProps) {
  const [forecastMin, setForecastMin] = useState(0);
  const [playing, setPlaying] = useState(true);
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

  // Smooth Apple-Weather style radar loop playback
  useEffect(() => {
    if (!open || !playing) return;
    let last = performance.now();
    let rafId = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setForecastMin((prev) => {
        const next = prev + dt * 3.8;
        return next > 30 ? 0 : next;
      });
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [open, playing]);

  const { weather, weatherForecast, track } = observation;

  // Build 6-slot 30-minute forecast strictly from observation.weather & weatherForecast (zero hidden leaks)
  const forecastSlots = useMemo<RadarForecastSlot[]>(() => {
    const [minPct, maxPct] = weatherForecast.rainRangePct;
    const midPct = (minPct + maxPct) / 2;
    const currentPct = Math.round(clamp(weather.rainIntensity * 100, 0, 100));
    const minutes = [0, 5, 10, 15, 20, 30];
    return minutes.map((m) => {
      const t = m / 30;
      const targetPct =
        weatherForecast.rainTrend === 'wetting'
          ? Math.max(midPct, maxPct * 0.92)
          : weatherForecast.rainTrend === 'drying'
            ? Math.min(midPct, minPct + 8)
            : midPct;
      const rainProbPct = Math.round(clamp(currentPct * (1 - t) + targetPct * t, 0, 100));
      const intensityMmH = Math.round((rainProbPct / 100) * (rainProbPct > 65 ? 16.5 : 8.5) * 10) / 10;
      return {
        minuteOffset: m,
        label: m === 0 ? '现在' : `+${m}m`,
        rainProbPct,
        intensityMmH,
      };
    });
  }, [weather.rainIntensity, weatherForecast]);

  const activeProbPct = useMemo(() => {
    const t = clamp(forecastMin / 30, 0, 1);
    const start = forecastSlots[0]!.rainProbPct;
    const end = forecastSlots[forecastSlots.length - 1]!.rainProbPct;
    return Math.round(start * (1 - t) + end * t);
  }, [forecastMin, forecastSlots]);

  const activeIntensityMmH = Math.round((activeProbPct / 100) * (activeProbPct > 65 ? 16.5 : 8.5) * 10) / 10;

  // Deterministic wind heading per scenario
  const windInfo = useMemo(() => {
    let seed = 0;
    for (let i = 0; i < observation.scenarioId.length; i += 1) {
      seed = (seed * 31 + observation.scenarioId.charCodeAt(i)) % 360;
    }
    const angleDeg = (seed % 140) + 25;
    const speedKph = 11 + (seed % 14);
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const dirLabel = dirs[Math.round(angleDeg / 45) % 8] ?? 'SW';
    return { angleDeg, angleRad: (angleDeg * Math.PI) / 180, speedKph, dirLabel };
  }, [observation.scenarioId]);

  // Draw meteorological radar field + real circuit outline on Canvas
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 720;
    const H = 410;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }

    // 1. Deep aerospace topographic background
    ctx.fillStyle = '#040a12';
    ctx.fillRect(0, 0, W, H);

    // Subtle lat/lon grid
    ctx.strokeStyle = 'rgba(123, 232, 228, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y <= H; y += 48) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    // 2. Precipitation radar cloud reflectivity field (smooth low-res offscreen upscale)
    const fieldStrength = clamp(activeProbPct / 100 + track.avgWetness * 0.25, 0, 1.15);
    if (fieldStrength > 0.04) {
      const rw = 144;
      const rh = 82;
      const off = document.createElement('canvas');
      off.width = rw;
      off.height = rh;
      const octx = off.getContext('2d');
      if (octx) {
        const img = octx.createImageData(rw, rh);
        const driftX = Math.cos(windInfo.angleRad) * forecastMin * 0.14;
        const driftY = Math.sin(windInfo.angleRad) * forecastMin * 0.14;
        const simDrift = (observation.simulationTimeMs / 60_000) * 0.06;

        for (let py = 0; py < rh; py += 1) {
          for (let px = 0; px < rw; px += 1) {
            const nx = (px / rw) * 4.4 - driftX - simDrift;
            const ny = (py / rh) * 2.6 - driftY;
            const n = fbm(nx + 3.2, ny + 1.8);
            // Bias slightly toward wetter sectors on circuit
            const sectorBias =
              px < rw * 0.35
                ? track.sectorWetness[0] * 0.24
                : px < rw * 0.68
                  ? track.sectorWetness[1] * 0.24
                  : track.sectorWetness[2] * 0.24;
            const intensity = clamp((n - (0.64 - fieldStrength * 0.44)) * 2.1 + sectorBias, 0, 1);
            const [r, g, b, a] = dbzColor(intensity);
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

    // 3. Radar Range Rings & Compass
    const cx = W / 2;
    const cy = H / 2;
    ctx.strokeStyle = 'rgba(123, 232, 228, 0.22)';
    ctx.lineWidth = 1;
    for (const [r, label] of [[90, '5 km'], [165, '10 km'], [240, '15 km']] as const) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(158, 178, 194, 0.72)';
      ctx.font = '10px monospace';
      ctx.fillText(label, cx + r + 5, cy - 3);
    }

    // Crosshairs
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(cx - 260, cy);
    ctx.lineTo(cx + 260, cy);
    ctx.moveTo(cx, cy - 190);
    ctx.lineTo(cx, cy + 190);
    ctx.stroke();
    ctx.setLineDash([]);

    // 4. Project & draw real circuit trackPoints centered inside radar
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
      const spanX = Math.max(1, maxX - minX);
      const spanY = Math.max(1, maxY - minY);
      const scale = Math.min(390 / spanX, 240 / spanY);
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
      ctx.strokeStyle = 'rgba(4, 9, 16, 0.9)';
      ctx.lineWidth = 9;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.strokeStyle = '#f4f9fb';
      ctx.lineWidth = 3.2;
      ctx.stroke();

      // Draw S1 / S2 / S3 sector wetness markers on circuit
      const sectorMarks = [0, Math.floor(pts.length / 3), Math.floor((pts.length * 2) / 3)];
      sectorMarks.forEach((pIdx, sIdx) => {
        const pt = pts[pIdx]!;
        const sx = pt.x * scale + ox;
        const sy = pt.y * scale + oy;
        const wetPct = Math.round((track.sectorWetness[sIdx] ?? 0) * 100);
        ctx.fillStyle = '#040a12';
        ctx.strokeStyle = wetPct >= 30 ? '#38bdf8' : '#7be8e4';
        ctx.lineWidth = 1.4;
        ctx.fillRect(sx - 24, sy - 11, 48, 18);
        ctx.strokeRect(sx - 24, sy - 11, 48, 18);
        ctx.fillStyle = '#f4f9fb';
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`S${sIdx + 1} ${wetPct}%`, sx, sy + 1);
      });
      ctx.restore();
    }

    // 5. Wind Vector Indicator (top-right corner)
    ctx.save();
    ctx.translate(W - 56, 48);
    ctx.strokeStyle = 'rgba(123, 232, 228, 0.45)';
    ctx.fillStyle = 'rgba(4, 10, 18, 0.85)';
    ctx.beginPath();
    ctx.arc(0, 0, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.rotate(windInfo.angleRad);
    ctx.strokeStyle = '#7be8e4';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-14, 0);
    ctx.lineTo(14, 0);
    ctx.lineTo(7, -5);
    ctx.moveTo(14, 0);
    ctx.lineTo(7, 5);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#7be8e4';
    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`WIND ${windInfo.dirLabel} ${windInfo.speedKph}km/h`, W - 56, 88);

    // Top-left live timestamp overlay
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(4, 10, 18, 0.84)';
    ctx.fillRect(12, 12, 198, 26);
    ctx.strokeStyle = 'rgba(123, 232, 228, 0.35)';
    ctx.strokeRect(12, 12, 198, 26);
    ctx.fillStyle = '#f4f9fb';
    ctx.font = 'bold 11px monospace';
    ctx.fillText(
      forecastMin < 0.5 ? 'LIVE RADAR · NOW' : `FORECAST · +${Math.round(forecastMin)} MIN`,
      22,
      29,
    );
  }, [open, activeProbPct, forecastMin, track, windInfo, observation.simulationTimeMs]);

  if (!open) return null;

  const avgWetPct = Math.round(track.avgWetness * 100);
  const tyreWindowAdvice =
    avgWetPct >= 62
      ? '全雨胎（W）窗口 · 积水极深注意滑水'
      : avgWetPct >= 22 || activeProbPct >= 55
        ? '半雨胎（I）核心窗口 · 密切关注干湿交叉点'
        : '干胎（S/M/H）窗口 · 赛道干燥抓地稳定';

  const trendText =
    weatherForecast.rainTrend === 'wetting'
      ? '雨带逼近 · 降水增强'
      : weatherForecast.rainTrend === 'drying'
        ? '云团移出 · 赛道渐干'
        : '天气稳态 · 波动较小';

  return (
    <div
      className="fui-overlay-backdrop"
      data-testid="weather-radar-modal"
      role="dialog"
      aria-modal="true"
      aria-label="专业动态气象雷达"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="fui-overlay-panel is-compact-modal">
        <div className="fui-overlay-rail">
          <div className="fui-rail-left">
            <span className={`fui-rail-tag ${activeProbPct >= 55 ? 'is-caution' : ''}`}>
              FIA METEO RADAR // CH-02
            </span>
            <span>{trendText}</span>
          </div>
          <div className="fui-rail-right">
            <span>{formatRaceClock(observation.raceClock.elapsedMs)}</span>
            <span>AIR {weather.airTempC.toFixed(1)}°C · TRK {weather.trackTempC.toFixed(1)}°C</span>
          </div>
        </div>

        <header className="fui-overlay-header">
          <div className="fui-overlay-title-wrap">
            <h2>赛道动态气象雷达与降水预报</h2>
            <span className="fui-overlay-subtitle">{weatherForecast.note}</span>
          </div>
          <div className="fui-overlay-actions">
            <button type="button" className="fui-close-btn" data-testid="radar-close-btn" onClick={onClose}>
              关闭 <kbd>Esc</kbd>
            </button>
          </div>
        </header>

        <div className="fui-overlay-body">
          <div className="radar-layout">
            <div className="radar-canvas-shell">
              <div className="radar-canvas-viewport">
                <canvas ref={canvasRef} className="radar-canvas" data-testid="weather-radar-canvas" />
                <div className="radar-legend-bar" aria-label="回波强度图例">
                  <span>弱雨</span>
                  <span className="radar-legend-gradient" />
                  <span>暴雨核心 dBZ</span>
                </div>
              </div>
              <div className="radar-scrubber-bar">
                <button
                  type="button"
                  className="radar-play-btn"
                  data-testid="radar-play-toggle"
                  onClick={() => setPlaying((p) => !p)}
                >
                  {playing ? '暂停推演' : '播放云图'}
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
                    aria-label="未来 30 分钟降水云图时间轴"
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
                  <h3>当前气象与时间轴读数</h3>
                  <span className="eng-block-meta">
                    {forecastMin < 0.5 ? '实时' : `+${Math.round(forecastMin)} 分钟`}
                  </span>
                </div>
                <div className="eng-kv-row">
                  <span>降雨概率</span>
                  <strong style={{ color: activeProbPct >= 50 ? '#38bdf8' : '#7be8e4' }}>{activeProbPct}%</strong>
                </div>
                <div className="eng-kv-row">
                  <span>预计降水强度</span>
                  <strong>{activeIntensityMmH.toFixed(1)} mm/h</strong>
                </div>
                <div className="eng-kv-row">
                  <span>风向 / 风速</span>
                  <strong>{windInfo.dirLabel} · {windInfo.speedKph} km/h</strong>
                </div>
                <div className="eng-kv-row">
                  <span>赛道温度 / 气温</span>
                  <strong>{weather.trackTempC.toFixed(1)}°C / {weather.airTempC.toFixed(1)}°C</strong>
                </div>
                <div className="eng-kv-row">
                  <span>预报区间（{weatherForecast.horizonMin}m）</span>
                  <strong>{weatherForecast.rainRangePct[0]}% – {weatherForecast.rainRangePct[1]}%</strong>
                </div>
              </section>

              <section className="eng-block">
                <div className="eng-block-head">
                  <h3>未来 30 分钟降雨概率</h3>
                  <span className="eng-block-meta">降水预报窗口</span>
                </div>
                <div className="radar-prob-chart">
                  {forecastSlots.map((slot) => (
                    <div key={slot.minuteOffset} className="radar-prob-col">
                      <span>{slot.rainProbPct}%</span>
                      <div className="radar-prob-bar-wrap">
                        <div
                          className={`radar-prob-bar ${slot.rainProbPct >= 65 ? 'is-heavy' : ''}`}
                          style={{ height: `${Math.max(4, slot.rainProbPct)}%` }}
                        />
                      </div>
                      <span>{slot.label}</span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="eng-block">
                <div className="eng-block-head">
                  <h3>三赛段积水与胎种建议</h3>
                  <span className="eng-block-meta">平均 {avgWetPct}%</span>
                </div>
                {track.sectorWetness.map((w, idx) => {
                  const pct = Math.round(w * 100);
                  const tone = pct >= 60 ? 'critical' : pct >= 25 ? 'caution' : 'nominal';
                  return (
                    <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                      <div className="eng-kv-row">
                        <span>第 {idx + 1} 赛段 (S{idx + 1})</span>
                        <strong>{pct}%</strong>
                      </div>
                      <div className="eng-bar-track">
                        <div className={`eng-bar-fill is-${tone}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
                <div className="eng-sub-note" style={{ marginTop: 4, color: '#d8eef2' }}>
                  {tyreWindowAdvice}
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
