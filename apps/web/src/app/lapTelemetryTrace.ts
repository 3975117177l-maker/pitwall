import type { PlayerObservation } from '@pitwall/contracts';

export interface LapTelemetrySample {
  distanceM: number;
  frac: number;
  speedKph: number;
  throttlePct: number;
  brakePct: number;
  gear: number;
}

export interface LapTelemetryProfile {
  lengthM: number;
  samples: LapTelemetrySample[];
  sectorFracs: [number, number];
  drsRanges: Array<[number, number]>;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Generates an authentic, static McLaren ATLAS / FastF1 distance-indexed full-lap telemetry trace
 * derived physically from the real circuit geometry (trackPoints curvature + forward accel + backward braking passes).
 * Zero jitter, zero scrolling lag — only a lightweight live distance cursor moves across the lap!
 */
export function buildLapTelemetryProfile(
  observation: PlayerObservation,
  isWet: boolean,
  isPush: boolean,
  sampleCount = 128,
): LapTelemetryProfile {
  const { track } = observation;
  const pts = track.trackPoints;
  const lengthM = Math.max(1000, track.lengthM);

  // 1. Compute cumulative arc length along the closed circuit loop
  const n = pts.length;
  const cumLen: number[] = [0];
  let totalPoly = 0;
  for (let i = 0; i < n; i += 1) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    totalPoly += Math.hypot(b.x - a.x, b.y - a.y);
    cumLen.push(totalPoly);
  }
  const scaleMPerUnit = lengthM / Math.max(1, totalPoly);

  // Helper to sample point on closed polyline at distance fraction [0, 1)
  const sampleAt = (frac: number): { x: number; y: number } => {
    const target = (((frac % 1) + 1) % 1) * totalPoly;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cumLen[mid]! <= target) lo = mid;
      else hi = mid - 1;
    }
    const segLen = Math.max(1e-6, cumLen[lo + 1]! - cumLen[lo]!);
    const t = (target - cumLen[lo]!) / segLen;
    const p0 = pts[lo]!;
    const p1 = pts[(lo + 1) % n]!;
    return { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t };
  };

  // 2. Compute smoothed geometric curvature at each uniform lap-distance station
  const dsM = lengthM / sampleCount;
  const rawMaxV: number[] = [];
  const gripFactor = (isWet ? 0.78 : 1.0) * (isPush ? 1.02 : 0.99);
  const topSpeedMs = (isWet ? 304 : 332) / 3.6;

  for (let i = 0; i < sampleCount; i += 1) {
    const f = i / sampleCount;
    const stepF = 1 / sampleCount;
    const pPrev = sampleAt(f - stepF * 1.6);
    const pCurr = sampleAt(f);
    const pNext = sampleAt(f + stepF * 1.6);

    const v1x = (pCurr.x - pPrev.x) * scaleMPerUnit;
    const v1y = (pCurr.y - pPrev.y) * scaleMPerUnit;
    const v2x = (pNext.x - pCurr.x) * scaleMPerUnit;
    const v2y = (pNext.y - pCurr.y) * scaleMPerUnit;
    const l1 = Math.hypot(v1x, v1y) || 1;
    const l2 = Math.hypot(v2x, v2y) || 1;
    const cross = Math.abs(v1x * v2y - v1y * v2x);
    const dot = v1x * v2x + v1y * v2y;
    const angle = Math.atan2(cross, Math.max(-1e6, dot));
    const curvature = angle / ((l1 + l2) * 0.5);

    // Cornering grip limit: v = sqrt(latG * g / curvature)
    const latAccel = 41.5 * gripFactor; // ~4.2G modern ground-effect F1
    const vCorner = curvature > 0.0008 ? Math.sqrt(latAccel / curvature) : topSpeedMs;
    rawMaxV.push(clamp(vCorner, 62 / 3.6, topSpeedMs));
  }

  // 3. Two-pass physical forward acceleration + backward braking envelope (looped twice for periodic continuity!)
  const v = [...rawMaxV];
  const maxAccelBase = 11.2 * gripFactor; // m/s^2
  const maxBrakeDecel = 44.0 * gripFactor; // ~4.5G carbon-ceramic braking!

  for (let pass = 0; pass < 2; pass += 1) {
    // Forward acceleration pass
    for (let i = 0; i < sampleCount; i += 1) {
      const prev = (i - 1 + sampleCount) % sampleCount;
      const vp = v[prev]!;
      const aeroDragFactor = Math.max(0.18, 1 - Math.pow(vp / (topSpeedMs * 1.06), 2.1));
      const vNextMax = Math.sqrt(vp * vp + 2 * maxAccelBase * aeroDragFactor * dsM);
      v[i] = Math.min(v[i]!, vNextMax);
    }
    // Backward braking pass
    for (let i = sampleCount - 1; i >= 0; i -= 1) {
      const next = (i + 1) % sampleCount;
      const vn = v[next]!;
      const vPrevMax = Math.sqrt(vn * vn + 2 * maxBrakeDecel * dsM);
      v[i] = Math.min(v[i]!, vPrevMax);
    }
  }

  // 4. Derive crisp, authentic F1 Throttle (flat 100% / 0% drop), Brake (binary heavy zones), and stepped Gear (1-8)
  const samples: LapTelemetrySample[] = [];
  for (let i = 0; i < sampleCount; i += 1) {
    const vCurr = v[i]!;
    const vNext = v[(i + 1) % sampleCount]!;
    const speedKph = Math.round(vCurr * 3.6);
    const dv = vNext - vCurr;
    const accel = (vNext * vNext - vCurr * vCurr) / (2 * dsM);

    let brakePct = 0;
    let throttlePct = 100;
    if (accel < -7.5) {
      brakePct = clamp(Math.round((-accel / maxBrakeDecel) * 100), 35, 100);
      throttlePct = 0;
    } else if (accel < -1.8) {
      brakePct = 0;
      throttlePct = clamp(Math.round(45 + (accel + 7.5) * 8), 10, 82);
    } else if (dv > -0.15) {
      throttlePct = speedKph < 115 && vCurr >= rawMaxV[i]! * 0.97 ? 68 : 100;
    } else {
      throttlePct = 40;
    }

    const gear =
      speedKph < 88 ? 2 :
      speedKph < 126 ? 3 :
      speedKph < 164 ? 4 :
      speedKph < 205 ? 5 :
      speedKph < 245 ? 6 :
      speedKph < 286 ? 7 : 8;

    samples.push({
      distanceM: Math.round((i / sampleCount) * lengthM),
      frac: i / sampleCount,
      speedKph,
      throttlePct,
      brakePct,
      gear,
    });
  }

  const drsRanges: Array<[number, number]> = track.drsZones.map((z) => [
    clamp(z.startM / lengthM, 0, 1),
    clamp(z.endM / lengthM, 0, 1),
  ]);

  return {
    lengthM,
    samples,
    sectorFracs: [1 / 3, 2 / 3],
    drsRanges,
  };
}
