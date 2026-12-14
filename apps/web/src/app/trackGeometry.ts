import type { CornerDef, Point2D, SectorDef } from '@pitwall/contracts';

export interface PolylineSampler {
  points: Point2D[];
  totalLength: number;
  svgPathData: string;
  sampleAt: (progress01: number) => Point2D;
  sampleTangentAt: (progress01: number) => Point2D;
  sampleNormalAt: (progress01: number) => Point2D;
  sliceSvgPath: (startNorm: number, endNorm: number) => string;
}

export interface ProjectedCorner {
  number: number;
  name: string;
  anchor: Point2D;
  labelPos: Point2D;
}

function catmullRomPoint(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number,
): Point2D {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

export function buildSmoothPolyline(
  rawPoints: Point2D[],
  closed: boolean,
  subdivisions = 6,
): PolylineSampler {
  if (rawPoints.length < 2) {
    const pt = rawPoints[0] ?? { x: 0, y: 0 };
    return {
      points: [pt],
      totalLength: 0,
      svgPathData: '',
      sampleAt: () => ({ ...pt }),
      sampleTangentAt: () => ({ x: 1, y: 0 }),
      sampleNormalAt: () => ({ x: 0, y: -1 }),
      sliceSvgPath: () => '',
    };
  }

  const dense: Point2D[] = [];
  const n = rawPoints.length;
  const segCount = closed ? n : n - 1;

  for (let i = 0; i < segCount; i += 1) {
    const p0 = closed ? rawPoints[(i - 1 + n) % n]! : rawPoints[Math.max(0, i - 1)]!;
    const p1 = rawPoints[i]!;
    const p2 = rawPoints[(i + 1) % n]!;
    const p3 = closed ? rawPoints[(i + 2) % n]! : rawPoints[Math.min(n - 1, i + 2)]!;

    for (let s = 0; s < subdivisions; s += 1) {
      dense.push(catmullRomPoint(p0, p1, p2, p3, s / subdivisions));
    }
  }
  if (!closed) {
    dense.push({ ...rawPoints[n - 1]! });
  }

  const denseCount = dense.length;
  const ringCount = closed ? denseCount : denseCount - 1;
  const cumLengths: number[] = [0];
  let totalLength = 0;
  for (let i = 0; i < ringCount; i += 1) {
    const a = dense[i]!;
    const b = dense[(i + 1) % denseCount]!;
    totalLength += Math.hypot(b.x - a.x, b.y - a.y);
    cumLengths.push(totalLength);
  }

  const sampleWithIndex = (progress01: number): { pt: Point2D; tx: number; ty: number } => {
    const norm = closed
      ? ((progress01 % 1) + 1) % 1
      : Math.max(0, Math.min(1, progress01));
    if (totalLength <= 1e-6) return { pt: { ...dense[0]! }, tx: 1, ty: 0 };
    const target = norm * totalLength;

    // Binary search cumulative lengths
    let lo = 0;
    let hi = ringCount - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cumLengths[mid]! <= target) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }

    const a = dense[lo]!;
    const b = dense[(lo + 1) % denseCount]!;
    const segStart = cumLengths[lo]!;
    const segLen = Math.max(1e-6, cumLengths[lo + 1]! - segStart);
    const t = Math.max(0, Math.min(1, (target - segStart) / segLen));
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const hyp = Math.max(1e-6, Math.hypot(dx, dy));
    return {
      pt: {
        x: Math.round((a.x + dx * t) * 100) / 100,
        y: Math.round((a.y + dy * t) * 100) / 100,
      },
      tx: dx / hyp,
      ty: dy / hyp,
    };
  };

  const sampleAt = (progress01: number): Point2D => sampleWithIndex(progress01).pt;

  const sampleTangentAt = (progress01: number): Point2D => {
    const { tx, ty } = sampleWithIndex(progress01);
    return { x: tx, y: ty };
  };

  const sampleNormalAt = (progress01: number): Point2D => {
    const { tx, ty } = sampleWithIndex(progress01);
    return { x: -ty, y: tx };
  };

  const svgPathData =
    dense.length > 0
      ? `M ${dense.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ')}${closed ? ' Z' : ''}`
      : '';

  const sliceSvgPath = (startNorm: number, endNorm: number): string => {
    if (!closed) {
      const s = Math.max(0, Math.min(1, startNorm));
      const e = Math.max(0, Math.min(1, endNorm));
      const steps = 28;
      const pts: Point2D[] = [];
      for (let i = 0; i <= steps; i += 1) {
        pts.push(sampleAt(s + ((e - s) * i) / steps));
      }
      return `M ${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ')}`;
    }
    // Closed loop: always trace forward in driving direction, wrapping across S/F (1.0 -> 0.0)
    // when endNorm < startNorm.
    const s = ((startNorm % 1) + 1) % 1;
    let e = endNorm === 1 ? 1 : ((endNorm % 1) + 1) % 1;
    if (e < s) {
      e += 1;
    }
    const span = Math.max(0, e - s);
    const steps = Math.max(28, Math.ceil(span * 140));
    const pts: Point2D[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const p = s + (span * i) / steps;
      pts.push(sampleAt(p));
    }
    return `M ${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ')}`;
  };

  return {
    points: dense,
    totalLength,
    svgPathData,
    sampleAt,
    sampleTangentAt,
    sampleNormalAt,
    sliceSvgPath,
  };
}

export function projectCorners(
  sampler: PolylineSampler,
  corners: CornerDef[],
  lengthM: number,
): ProjectedCorner[] {
  if (lengthM <= 0 || corners.length === 0) return [];
  // Compute rough centroid to push labels outward cleanly
  let cx = 0;
  let cy = 0;
  for (const p of sampler.points) {
    cx += p.x;
    cy += p.y;
  }
  cx /= Math.max(1, sampler.points.length);
  cy /= Math.max(1, sampler.points.length);

  return corners.map((c) => {
    const norm = c.distanceM / lengthM;
    const anchor = sampler.sampleAt(norm);
    const vx = anchor.x - cx;
    const vy = anchor.y - cy;
    const len = Math.max(1, Math.hypot(vx, vy));
    return {
      number: c.number,
      name: c.name,
      anchor,
      labelPos: {
        x: Math.max(18, Math.min(582, Math.round(anchor.x + (vx / len) * 18))),
        y: Math.max(16, Math.min(326, Math.round(anchor.y + (vy / len) * 16))),
      },
    };
  });
}

export function buildSectorPaths(
  sampler: PolylineSampler,
  sectors: SectorDef[],
  lengthM: number,
): [string, string, string] {
  if (lengthM <= 0 || sectors.length < 3) {
    return [sampler.sliceSvgPath(0, 0.33), sampler.sliceSvgPath(0.33, 0.66), sampler.sliceSvgPath(0.66, 1)];
  }
  const sorted = [...sectors].sort((a, b) => a.index - b.index);
  return [
    sampler.sliceSvgPath(sorted[0]!.startM / lengthM, sorted[0]!.endM / lengthM),
    sampler.sliceSvgPath(sorted[1]!.startM / lengthM, sorted[1]!.endM / lengthM),
    sampler.sliceSvgPath(sorted[2]!.startM / lengthM, sorted[2]!.endM / lengthM),
  ];
}
