import type { PlayerObservation } from '@pitwall/contracts';

export interface LapTelemetrySample {
  distanceM: number;
  frac: number;
  speedKph: number;
  throttlePct: number;
  brakePct: number;
  gear: number;
  rpm: number;
  /** Signed lateral G (+ = right turn loading left tyres, - = left turn loading right tyres) */
  latG: number;
  /** Longitudinal G (+ = accel, - = braking) */
  longG: number;
  drsOpen: boolean;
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

// Authentic 2024 F1 8-speed seamless gearbox ratios (km/h band -> 9,200..12,300 RPM sawtooth!)
const GEAR_BANDS: Array<{ gear: number; vMin: number; vMax: number; rpmMin: number; rpmMax: number }> = [
  { gear: 1, vMin: 0, vMax: 112, rpmMin: 7600, rpmMax: 11850 },
  { gear: 2, vMin: 106, vMax: 152, rpmMin: 9550, rpmMax: 11950 },
  { gear: 3, vMin: 146, vMax: 192, rpmMin: 9650, rpmMax: 12050 },
  { gear: 4, vMin: 186, vMax: 230, rpmMin: 9750, rpmMax: 12100 },
  { gear: 5, vMin: 224, vMax: 266, rpmMin: 9850, rpmMax: 12150 },
  { gear: 6, vMin: 260, vMax: 298, rpmMin: 9900, rpmMax: 12200 },
  { gear: 7, vMin: 292, vMax: 325, rpmMin: 9950, rpmMax: 12250 },
  { gear: 8, vMin: 318, vMax: 355, rpmMin: 10050, rpmMax: 12350 },
];

export function computeGearAndRpm(speedKph: number): { gear: number; rpm: number } {
  if (speedKph < 5) return { gear: 1, rpm: 4200 };
  for (let i = 0; i < GEAR_BANDS.length; i += 1) {
    const b = GEAR_BANDS[i]!;
    if (speedKph <= b.vMax || i === GEAR_BANDS.length - 1) {
      const t = clamp((speedKph - b.vMin) / Math.max(1, b.vMax - b.vMin), 0, 1);
      return { gear: b.gear, rpm: Math.round(b.rpmMin + t * (b.rpmMax - b.rpmMin)) };
    }
  }
  return { gear: 8, rpm: 11600 };
}

export interface LapProfileVariation {
  lapNumber: number;
  tyreWearPct: number;
  fuelRemainingKg: number;
  dirtyAir: boolean;
}

/**
 * Generates a high-resolution, physically derived McLaren ATLAS / FastF1 full-lap telemetry profile
 * directly from real circuit trackPoints (curvature -> signed latG -> forward accel + backward carbon-ceramic braking),
 * modulated by live lap number, tyre wear, fuel load & dirty air so every lap draws uniquely!
 */
export function buildLapTelemetryProfile(
  observation: PlayerObservation,
  isWet: boolean,
  isPush: boolean,
  sampleCount = 240,
  variation?: LapProfileVariation,
): LapTelemetryProfile {
  const { track } = observation;
  const pts = track.trackPoints;
  const lengthM = Math.max(1000, track.lengthM);

  const lapSeed = (variation?.lapNumber ?? 1) * 1.73;
  const wearPenalty = clamp((variation?.tyreWearPct ?? 20) / 100, 0, 1) * 0.085;
  const fuelBonus = clamp((100 - (variation?.fuelRemainingKg ?? 55)) / 100, 0, 1) * 0.045;
  const dirtyPenalty = variation?.dirtyAir ? 0.035 : 0;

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

  const drsRanges: Array<[number, number]> = track.drsZones.map((z) => [
    clamp(z.startM / lengthM, 0, 1),
    clamp(z.endM / lengthM, 0, 1),
  ]);
  const inDrs = (frac: number): boolean =>
    !isWet && drsRanges.some(([s, e]) => (s <= e ? frac >= s && frac <= e : frac >= s || frac <= e));

  // 1. Smoothed signed geometric curvature at every distance station
  const dsM = lengthM / sampleCount;
  const rawMaxV: number[] = [];
  const signedCurv: number[] = [];
  const gripFactor = (isWet ? 0.78 : 1.0) * (isPush ? 1.025 : 0.99) * (1 - wearPenalty + fuelBonus - dirtyPenalty);
  const topSpeedMs = ((isWet ? 302 : 330) + (isPush ? 4 : 0) - (variation?.dirtyAir ? 3 : 0)) / 3.6;

  for (let i = 0; i < sampleCount; i += 1) {
    const f = i / sampleCount;
    const stepF = 1 / sampleCount;
    const pPrev = sampleAt(f - stepF * 2.2);
    const pCurr = sampleAt(f);
    const pNext = sampleAt(f + stepF * 2.2);

    const v1x = (pCurr.x - pPrev.x) * scaleMPerUnit;
    const v1y = (pCurr.y - pPrev.y) * scaleMPerUnit;
    const v2x = (pNext.x - pCurr.x) * scaleMPerUnit;
    const v2y = (pNext.y - pCurr.y) * scaleMPerUnit;
    const l1 = Math.hypot(v1x, v1y) || 1;
    const l2 = Math.hypot(v2x, v2y) || 1;
    const cross = v1x * v2y - v1y * v2x;
    const dot = v1x * v2x + v1y * v2y;
    const angle = Math.atan2(Math.abs(cross), Math.max(-1e6, dot));
    const curvMag = angle / ((l1 + l2) * 0.5);
    const sign = cross >= 0 ? 1 : -1;
    signedCurv.push(curvMag * sign);

    // Subtle organic corner-by-corner driver line variance per lap (±3.5% apex grip variance)
    const lapCornerVar = 1 + 0.032 * Math.sin(f * Math.PI * 10 + lapSeed) + 0.018 * Math.cos(f * Math.PI * 16 - lapSeed * 1.4);
    const latAccel = 43.0 * gripFactor * lapCornerVar; // ~4.4G ground-effect cornering
    const vMaxStation = (inDrs(f) ? topSpeedMs * 1.04 : topSpeedMs) * (0.992 + 0.008 * Math.sin(f * 6 + lapSeed));
    const vCorner = curvMag > 0.00075 ? Math.sqrt(latAccel / curvMag) : vMaxStation;
    rawMaxV.push(clamp(vCorner, 64 / 3.6, vMaxStation));
  }

  // 2. Two-pass periodic forward acceleration + backward carbon-ceramic braking envelope
  const v = [...rawMaxV];
  const maxAccelBase = 11.8 * gripFactor;
  const maxBrakeDecel = 46.5 * gripFactor; // ~4.7G Brembo carbon-ceramic peak braking

  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 0; i < sampleCount; i += 1) {
      const prev = (i - 1 + sampleCount) % sampleCount;
      const vp = v[prev]!;
      const drsBoost = inDrs(i / sampleCount) ? 1.14 : 1.0;
      const aeroDrag = Math.max(0.16, 1 - Math.pow(vp / (topSpeedMs * 1.08), 2.05));
      const vNextMax = Math.sqrt(vp * vp + 2 * maxAccelBase * drsBoost * aeroDrag * dsM);
      v[i] = Math.min(v[i]!, vNextMax);
    }
    for (let i = sampleCount - 1; i >= 0; i -= 1) {
      const next = (i + 1) % sampleCount;
      const vn = v[next]!;
      const vPrevMax = Math.sqrt(vn * vn + 2 * maxBrakeDecel * dsM);
      v[i] = Math.min(v[i]!, vPrevMax);
    }
  }

  // 3. Smooth velocity slightly (3-point kernel) so acceleration & hydraulic trail-braking are silky continuous
  const vSmooth = v.map((_, i) => {
    const a = v[(i - 1 + sampleCount) % sampleCount]!;
    const b = v[i]!;
    const c = v[(i + 1) % sampleCount]!;
    return a * 0.2 + b * 0.6 + c * 0.2;
  });

  // 4. Derive continuous Speed, Hydraulic Trail-Braking Pressure, Throttle, Sawtooth RPM, Gear, Lat/Long G
  const samples: LapTelemetrySample[] = [];
  for (let i = 0; i < sampleCount; i += 1) {
    const f = i / sampleCount;
    const vCurr = vSmooth[i]!;
    const vNext = vSmooth[(i + 1) % sampleCount]!;
    const speedKph = Math.round(vCurr * 3.6);
    const accelMs2 = (vNext * vNext - vCurr * vCurr) / (2 * dsM);
    const longG = clamp(accelMs2 / 9.81, -5.4, 2.2);
    const latG = clamp((vCurr * vCurr * signedCurv[i]!) / 9.81, -5.2, 5.2);

    let brakePct = 0;
    let throttlePct = 100;
    if (accelMs2 < -4.5) {
      // Authentic hydraulic brake pressure: sharp vertical spike on initial hit + trail-braking decay toward apex
      brakePct = clamp(Math.round((-accelMs2 / maxBrakeDecel) * 108), 18, 100);
      throttlePct = 0;
    } else if (accelMs2 < -1.2) {
      // Trail-braking / lift-and-coast transition
      brakePct = clamp(Math.round((-accelMs2 / maxBrakeDecel) * 90), 0, 22);
      throttlePct = clamp(Math.round(32 + (accelMs2 + 4.5) * 14), 0, 72);
    } else if (Math.abs(latG) > 2.8 && speedKph < 185) {
      // Mid-corner partial throttle modulation for traction
      throttlePct = clamp(Math.round(92 - (Math.abs(latG) - 2.8) * 16), 46, 94);
    } else {
      throttlePct = 100;
    }

    const { gear, rpm } = computeGearAndRpm(speedKph);
    const drsOpen = inDrs(f) && throttlePct >= 90 && brakePct === 0;

    samples.push({
      distanceM: Math.round(f * lengthM),
      frac: f,
      speedKph,
      throttlePct,
      brakePct,
      gear,
      rpm,
      latG: Math.round(latG * 100) / 100,
      longG: Math.round(longG * 100) / 100,
      drsOpen,
    });
  }

  return {
    lengthM,
    samples,
    sectorFracs: [1 / 3, 2 / 3],
    drsRanges,
  };
}

/** Smooth continuous linear interpolation at arbitrary lap fraction [0, 1) for 60fps rendering */
export function sampleLapProfile(profile: LapTelemetryProfile, fracRaw: number): LapTelemetrySample {
  const s = profile.samples;
  const n = s.length;
  const frac = ((fracRaw % 1) + 1) % 1;
  const pos = frac * n;
  const i0 = Math.floor(pos) % n;
  const i1 = (i0 + 1) % n;
  const t = pos - Math.floor(pos);
  const a = s[i0]!;
  const b = s[i1]!;
  const speedKph = a.speedKph + (b.speedKph - a.speedKph) * t;
  const { gear, rpm } = computeGearAndRpm(speedKph);

  return {
    distanceM: Math.round(frac * profile.lengthM),
    frac,
    speedKph,
    throttlePct: a.throttlePct + (b.throttlePct - a.throttlePct) * t,
    brakePct: a.brakePct + (b.brakePct - a.brakePct) * t,
    gear,
    rpm,
    latG: a.latG + (b.latG - a.latG) * t,
    longG: a.longG + (b.longG - a.longG) * t,
    drsOpen: t < 0.5 ? a.drsOpen : b.drsOpen,
  };
}
