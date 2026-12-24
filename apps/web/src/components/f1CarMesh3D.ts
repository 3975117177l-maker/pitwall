/**
 * High-Precision Parametric 3D Ground-Effect F1 Race Car Geometry Builder (FIA 2022–2025 Proportions)
 * Coordinate System (meters, right-handed):
 * - X: Longitudinal (-2.80m rear wing .. +2.83m nose tip; Front Axle = +1.50m, Rear Axle = -2.10m, WB = 3.60m)
 * - Y: Lateral (-1.00m right .. +1.00m left; Max Width = 2.00m)
 * - Z: Vertical (0.00m ground plane .. +0.95m roll hoop top, +1.06m T-cam)
 *
 * Groups allow per-subsystem dynamic highlighting, X-ray internal visibility, DRS articulation,
 * and independent 4-wheel removal/mounting in the interactive Pit Stop stage!
 */

export type CarPartGroup =
  | 'body'
  | 'frontWing'
  | 'floor'
  | 'rearWing'
  | 'drsFlap'
  | 'suspension'
  | 'halo'
  | 'internal'
  | 'wheelFL'
  | 'wheelFR'
  | 'wheelRL'
  | 'wheelRR'
  | 'brakeFL'
  | 'brakeFR'
  | 'brakeRL'
  | 'brakeRR';

export interface MeshPart {
  group: CarPartGroup;
  /** Interleaved [x, y, z, nx, ny, nz] per vertex */
  vertices: Float32Array;
  indices: Uint32Array;
  /** Optional subtle wireframe edge pairs [x1,y1,z1, x2,y2,z2, ...] */
  wireLines: Float32Array;
}

class MeshBuilder {
  private verts: number[] = [];
  private idx: number[] = [];
  private lines: number[] = [];

  addVertex(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
    const len = Math.hypot(nx, ny, nz) || 1;
    const i = this.verts.length / 6;
    this.verts.push(x, y, z, nx / len, ny / len, nz / len);
    return i;
  }

  addTri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  addQuad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d);
  }

  addLine(p1: [number, number, number], p2: [number, number, number]): void {
    this.lines.push(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
  }

  /** Loft a smooth closed cross-section ring sequence: stations[s][k] = [x,y,z] */
  addLoft(stations: Array<Array<[number, number, number]>>, closedRing = true, emitWire = true): void {
    const numS = stations.length;
    if (numS < 2) return;
    const numK = stations[0]!.length;
    const grid: number[][] = [];

    for (let s = 0; s < numS; s += 1) {
      const row: number[] = [];
      const prevS = Math.max(0, s - 1);
      const nextS = Math.min(numS - 1, s + 1);
      for (let k = 0; k < numK; k += 1) {
        const p = stations[s]![k]!;
        const pPrevS = stations[prevS]![k]!;
        const pNextS = stations[nextS]![k]!;
        const kPrev = closedRing ? (k - 1 + numK) % numK : Math.max(0, k - 1);
        const kNext = closedRing ? (k + 1) % numK : Math.min(numK - 1, k + 1);
        const pPrevK = stations[s]![kPrev]!;
        const pNextK = stations[s]![kNext]!;

        const tx = pNextS[0] - pPrevS[0];
        const ty = pNextS[1] - pPrevS[1];
        const tz = pNextS[2] - pPrevS[2];
        const ux = pNextK[0] - pPrevK[0];
        const uy = pNextK[1] - pPrevK[1];
        const uz = pNextK[2] - pPrevK[2];

        const nx = ty * uz - tz * uy;
        const ny = tz * ux - tx * uz;
        const nz = tx * uy - ty * ux;
        row.push(this.addVertex(p[0], p[1], p[2], nx, ny, nz));
      }
      grid.push(row);
    }

    const kLimit = closedRing ? numK : numK - 1;
    for (let s = 0; s < numS - 1; s += 1) {
      for (let k = 0; k < kLimit; k += 1) {
        const k2 = (k + 1) % numK;
        this.addQuad(grid[s]![k]!, grid[s + 1]![k]!, grid[s + 1]![k2]!, grid[s]![k2]!);
      }
    }

    if (emitWire) {
      // Longitudinal feature ribs + periodic section rings (creates authentic CAD wireframe look!)
      const ringStep = Math.max(1, Math.floor(numS / 6));
      for (let s = 0; s < numS; s += ringStep) {
        for (let k = 0; k < kLimit; k += 1) {
          const k2 = (k + 1) % numK;
          this.addLine(stations[s]![k]!, stations[s]![k2]!);
        }
      }
      const ribStep = Math.max(1, Math.floor(numK / 6));
      for (let k = 0; k < numK; k += ribStep) {
        for (let s = 0; s < numS - 1; s += 1) {
          this.addLine(stations[s]![k]!, stations[s + 1]![k]!);
        }
      }
    }
  }

  /** Add a 3D cylindrical tube between two points */
  addTube(p0: [number, number, number], p1: [number, number, number], r0: number, r1 = r0, segs = 10): void {
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    const ax = dx / len;
    const ay = dy / len;
    const az = dz / len;
    const ref: [number, number, number] = Math.abs(az) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    // b = normalize(a x ref)
    let bx = ay * ref[2] - az * ref[1];
    let by = az * ref[0] - ax * ref[2];
    let bz = ax * ref[1] - ay * ref[0];
    const bl = Math.hypot(bx, by, bz) || 1;
    bx /= bl;
    by /= bl;
    bz /= bl;
    // c = a x b
    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;

    const ring0: Array<[number, number, number]> = [];
    const ring1: Array<[number, number, number]> = [];
    for (let i = 0; i < segs; i += 1) {
      const ang = (i / segs) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const ox = bx * ca + cx * sa;
      const oy = by * ca + cy * sa;
      const oz = bz * ca + cz * sa;
      ring0.push([p0[0] + ox * r0, p0[1] + oy * r0, p0[2] + oz * r0]);
      ring1.push([p1[0] + ox * r1, p1[1] + oy * r1, p1[2] + oz * r1]);
    }
    this.addLoft([ring0, ring1], true, false);
    this.addLine(p0, p1);
  }

  /** Add a beveled 3D box */
  addBox(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, wire = true): void {
    const hx = sx / 2;
    const hy = sy / 2;
    const hz = sz / 2;
    const faces: Array<{ n: [number, number, number]; pts: Array<[number, number, number]> }> = [
      { n: [1, 0, 0], pts: [[cx + hx, cy - hy, cz - hz], [cx + hx, cy + hy, cz - hz], [cx + hx, cy + hy, cz + hz], [cx + hx, cy - hy, cz + hz]] },
      { n: [-1, 0, 0], pts: [[cx - hx, cy + hy, cz - hz], [cx - hx, cy - hy, cz - hz], [cx - hx, cy - hy, cz + hz], [cx - hx, cy + hy, cz + hz]] },
      { n: [0, 1, 0], pts: [[cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz + hz], [cx + hx, cy + hy, cz + hz]] },
      { n: [0, -1, 0], pts: [[cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz + hz], [cx - hx, cy - hy, cz + hz]] },
      { n: [0, 0, 1], pts: [[cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz], [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz]] },
      { n: [0, 0, -1], pts: [[cx - hx, cy + hy, cz - hz], [cx + hx, cy + hy, cz - hz], [cx + hx, cy - hy, cz - hz], [cx - hx, cy - hy, cz - hz]] },
    ];
    for (const f of faces) {
      const ids = f.pts.map((p) => this.addVertex(p[0], p[1], p[2], f.n[0], f.n[1], f.n[2]));
      this.addQuad(ids[0]!, ids[1]!, ids[2]!, ids[3]!);
      if (wire) {
        for (let i = 0; i < 4; i += 1) {
          this.addLine(f.pts[i]!, f.pts[(i + 1) % 4]!);
        }
      }
    }
  }

  /** Add a curved 3D airfoil wing spanning across Y */
  addAirfoilWing(
    yStations: Array<{ y: number; xLead: number; chord: number; zLead: number; zTrail: number; thickness: number }>,
    emitWire = true,
  ): void {
    const stations: Array<Array<[number, number, number]>> = [];
    const profileU = [0, 0.12, 0.35, 0.65, 1.0, 0.65, 0.35, 0.12];
    const profileSign = [0, 1, 1, 0.7, 0, -0.35, -0.45, -0.35];

    for (const st of yStations) {
      const ring: Array<[number, number, number]> = [];
      for (let i = 0; i < profileU.length; i += 1) {
        const u = profileU[i]!;
        const x = st.xLead - u * st.chord;
        const zBase = st.zLead + (st.zTrail - st.zLead) * u;
        const camber = Math.sin(u * Math.PI) * st.thickness * 0.45;
        const z = zBase + camber + profileSign[i]! * st.thickness;
        ring.push([x, st.y, z]);
      }
      stations.push(ring);
    }
    this.addLoft(stations, true, emitWire);
  }

  build(group: CarPartGroup): MeshPart {
    return {
      group,
      vertices: new Float32Array(this.verts),
      indices: new Uint32Array(this.idx),
      wireLines: new Float32Array(this.lines),
    };
  }
}

/** Build a smooth superellipse cross-section ring at longitudinal position x */
function makeChassisRing(
  x: number,
  halfW: number,
  zBot: number,
  zTop: number,
  topSquareness = 2.2,
  botSquareness = 3.2,
  segs = 18,
): Array<[number, number, number]> {
  const ring: Array<[number, number, number]> = [];
  const zMid = (zBot + zTop) / 2;
  const halfH = (zTop - zBot) / 2;
  for (let i = 0; i < segs; i += 1) {
    const a = (i / segs) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const p = sa >= 0 ? topSquareness : botSquareness;
    const y = Math.sign(ca) * Math.pow(Math.abs(ca), 2 / p) * halfW;
    const z = zMid + Math.sign(sa) * Math.pow(Math.abs(sa), 2 / p) * halfH;
    ring.push([x, y, z]);
  }
  return ring;
}

/** Build a high-detail 3D 18-inch F1 Pirelli wheel (revolved profile + wheel cover + center lock) centered at (0,0,0) */
function buildWheelMesh(outerRadius: number, width: number, rimRadius: number): MeshBuilder {
  const b = new MeshBuilder();
  const halfW = width / 2;
  const profile: Array<[number, number]> = [
    [-halfW * 0.94, rimRadius * 0.25],
    [-halfW * 0.92, rimRadius * 0.96],
    [-halfW * 0.99, rimRadius * 1.18],
    [-halfW, outerRadius * 0.93],
    [-halfW * 0.88, outerRadius],
    [-halfW * 0.35, outerRadius * 1.005],
    [halfW * 0.35, outerRadius * 1.005],
    [halfW * 0.88, outerRadius],
    [halfW, outerRadius * 0.93],
    [halfW * 0.99, rimRadius * 1.18],
    [halfW * 0.92, rimRadius * 0.96],
    [halfW * 0.94, rimRadius * 0.25],
  ];

  const radialSegs = 32;
  const stations: Array<Array<[number, number, number]>> = [];
  for (const [py, pr] of profile) {
    const ring: Array<[number, number, number]> = [];
    for (let i = 0; i < radialSegs; i += 1) {
      const ang = (i / radialSegs) * Math.PI * 2;
      ring.push([Math.cos(ang) * pr, py, Math.sin(ang) * pr]);
    }
    stations.push(ring);
  }
  b.addLoft(stations, true, true);

  // Add realistic radial spoke & wheel-nut detail lines inside rim (shows clearly in X-ray view!)
  for (let i = 0; i < 10; i += 1) {
    const ang = (i / 10) * Math.PI * 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    b.addLine([ca * 0.055, halfW * 0.92, sa * 0.055], [ca * rimRadius * 0.94, halfW * 0.92, sa * rimRadius * 0.94]);
    b.addLine([ca * 0.055, -halfW * 0.92, sa * 0.055], [ca * rimRadius * 0.94, -halfW * 0.92, sa * rimRadius * 0.94]);
  }
  b.addTube([0, -halfW * 0.96, 0], [0, halfW * 0.96, 0], 0.052, 0.052, 12);
  return b;
}

/** Build ventilated carbon brake disc + caliper assembly centered at (0,0,0) */
function buildBrakeMesh(discRadius: number): MeshBuilder {
  const b = new MeshBuilder();
  const radialSegs = 22;
  const ringIn: Array<[number, number, number]> = [];
  const ringOutL: Array<[number, number, number]> = [];
  const ringOutR: Array<[number, number, number]> = [];
  for (let i = 0; i < radialSegs; i += 1) {
    const ang = (i / radialSegs) * Math.PI * 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    ringIn.push([ca * (discRadius * 0.55), 0, sa * (discRadius * 0.55)]);
    ringOutL.push([ca * discRadius, -0.022, sa * discRadius]);
    ringOutR.push([ca * discRadius, 0.022, sa * discRadius]);
  }
  b.addLoft([ringIn, ringOutL, ringOutR, ringIn], true, true);
  // Brembo brake caliper block at low-rear quadrant
  b.addBox(-discRadius * 0.65, 0, -discRadius * 0.45, 0.11, 0.095, 0.14, true);
  return b;
}

let cachedParts: MeshPart[] | null = null;

/** Generate and cache the full ~16,000-triangle FIA 2024 F1 3D car assembly */
export function buildF1Car3DMesh(): MeshPart[] {
  if (cachedParts) return cachedParts;

  const parts: MeshPart[] = [];

  // ==================== 1. MONOCOQUE, NOSE, AIRBOX, ENGINE COVER, SHARK FIN & SCULPTED SIDEPODS ====================
  const body = new MeshBuilder();
  const spineStations: Array<[number, number, number, number, number, number]> = [
    // [x, halfW, zBot, zTop, topSq, botSq]
    [2.78, 0.075, 0.135, 0.185, 2.0, 2.4],
    [2.56, 0.115, 0.145, 0.225, 2.0, 2.6],
    [2.18, 0.155, 0.165, 0.305, 2.2, 3.0],
    [1.76, 0.195, 0.175, 0.415, 2.4, 3.4],
    [1.36, 0.235, 0.165, 0.525, 2.6, 3.6],
    [0.94, 0.265, 0.145, 0.595, 2.8, 3.8],
    [0.54, 0.278, 0.13, 0.61, 2.6, 4.0], // Cockpit front
    [0.14, 0.275, 0.125, 0.57, 2.3, 4.0], // Cockpit mid
    [-0.24, 0.265, 0.13, 0.62, 2.4, 3.8], // Headrest
    [-0.44, 0.23, 0.14, 0.945, 1.8, 3.4], // Airbox Roll Hoop Apex (950mm!)
    [-0.78, 0.235, 0.15, 0.895, 1.9, 3.2], // Engine cover shoulder
    [-1.22, 0.215, 0.16, 0.78, 2.0, 3.0],
    [-1.68, 0.17, 0.175, 0.62, 2.1, 2.8],
    [-2.08, 0.115, 0.21, 0.46, 2.2, 2.6], // Coke-bottle taper
    [-2.42, 0.078, 0.26, 0.39, 2.0, 2.2], // Rear crash structure
  ];
  body.addLoft(
    spineStations.map(([x, hw, zb, zt, ts, bs]) => makeChassisRing(x, hw, zb, zt, ts, bs, 20)),
    true,
    true,
  );

  // Shark Fin vertical dorsal vane along engine cover
  body.addBox(-1.35, 0, 0.69, 1.25, 0.016, 0.24, true);

  // Sculpted Left & Right Downwash Sidepods (symmetrical mirror)
  for (const side of [-1, 1] as const) {
    const podStations: Array<Array<[number, number, number]>> = [];
    const specs: Array<[number, number, number, number, number]> = [
      // [x, yIn, yOut, zBot, zTop]
      [0.64, 0.22, 0.44, 0.26, 0.55], // High undercut inlet lip
      [0.44, 0.23, 0.69, 0.14, 0.58], // Widest sidepod shoulder
      [0.05, 0.24, 0.73, 0.11, 0.56],
      [-0.45, 0.22, 0.68, 0.1, 0.49], // Downwash ramp
      [-0.95, 0.19, 0.54, 0.1, 0.38],
      [-1.45, 0.14, 0.35, 0.12, 0.28], // Coke-bottle waist
      [-1.88, 0.1, 0.2, 0.16, 0.23],
    ];
    for (const [x, yIn, yOut, zBot, zTop] of specs) {
      const yMid = ((yIn + yOut) / 2) * side;
      const hw = (yOut - yIn) / 2;
      const ring = makeChassisRing(x, hw, zBot, zTop, 2.1, 2.6, 14).map(
        ([rx, ry, rz]): [number, number, number] => [rx, yMid + ry, rz],
      );
      podStations.push(ring);
    }
    body.addLoft(podStations, true, true);

    // Side wing mirrors + support stalks
    body.addBox(0.56, side * 0.43, 0.64, 0.14, 0.13, 0.055, true);
    body.addTube([0.56, side * 0.27, 0.56], [0.56, side * 0.41, 0.63], 0.012, 0.012, 6);
  }

  // Driver Helmet & Top T-Cam
  const helmetStations: Array<Array<[number, number, number]>> = [];
  for (let i = 0; i <= 8; i += 1) {
    const phi = (i / 8) * Math.PI;
    const r = Math.sin(phi) * 0.125;
    const z = 0.66 + Math.cos(phi) * 0.12;
    const ring: Array<[number, number, number]> = [];
    for (let j = 0; j < 14; j += 1) {
      const th = (j / 14) * Math.PI * 2;
      ring.push([0.08 + Math.cos(th) * r * 1.15, Math.sin(th) * r, z]);
    }
    helmetStations.push(ring);
  }
  body.addLoft(helmetStations, true, true);
  body.addTube([-0.46, 0, 0.94], [-0.46, 0, 1.045], 0.014, 0.014, 8);
  body.addBox(-0.46, 0, 1.05, 0.05, 0.34, 0.024, true);
  parts.push(body.build('body'));

  // ==================== 2. 4-ELEMENT GROUND-EFFECT FRONT WING (2000mm span) ====================
  const fw = new MeshBuilder();
  const elementConfigs = [
    { xCenter: 2.72, xTip: 2.52, chord: 0.22, zLead: 0.085, zTrail: 0.115, thick: 0.018 },
    { xCenter: 2.56, xTip: 2.38, chord: 0.17, zLead: 0.125, zTrail: 0.175, thick: 0.015 },
    { xCenter: 2.43, xTip: 2.26, chord: 0.15, zLead: 0.18, zTrail: 0.24, thick: 0.014 },
    { xCenter: 2.31, xTip: 2.15, chord: 0.13, zLead: 0.235, zTrail: 0.305, thick: 0.013 },
  ];
  for (const el of elementConfigs) {
    const ySteps = [-0.98, -0.78, -0.52, -0.24, 0, 0.24, 0.52, 0.78, 0.98];
    fw.addAirfoilWing(
      ySteps.map((y) => {
        const ay = Math.abs(y);
        const sweep = ay * (el.xCenter - el.xTip);
        // Authentic central spoon dip & outer arch
        const archZ = ay < 0.25 ? -0.018 * (1 - ay / 0.25) : 0.024 * Math.sin(((ay - 0.25) / 0.75) * Math.PI);
        return {
          y,
          xLead: el.xCenter - sweep,
          chord: el.chord * (1 - ay * 0.12),
          zLead: el.zLead + archZ,
          zTrail: el.zTrail + archZ * 1.1,
          thickness: el.thick,
        };
      }),
      true,
    );
  }
  // Curved FIA Front Wing Endplates + Outer Diveplanes + Nose Pylons
  for (const side of [-1, 1] as const) {
    fw.addBox(2.26, side * 0.99, 0.21, 0.58, 0.022, 0.26, true);
    fw.addBox(2.22, side * 1.015, 0.24, 0.34, 0.032, 0.02, true);
    fw.addBox(2.44, side * 0.44, 0.19, 0.24, 0.014, 0.12, false);
  }
  parts.push(fw.build('frontWing'));

  // ==================== 3. VENTURI FLOOR & MULTI-TUNNEL REAR DIFFUSER ====================
  const flr = new MeshBuilder();
  flr.addBox(-0.42, 0, 0.045, 2.72, 1.58, 0.032, true);
  // Floor edge wings & Venturi inlet fences
  for (const side of [-1, 1] as const) {
    flr.addBox(-0.32, side * 0.805, 0.068, 2.15, 0.045, 0.028, true);
    flr.addBox(0.84, side * 0.56, 0.11, 0.44, 0.016, 0.13, true);
    flr.addBox(0.82, side * 0.38, 0.11, 0.4, 0.016, 0.13, true);
  }
  // Rear Diffuser upward ramp + vertical strakes
  flr.addAirfoilWing(
    [-0.48, -0.24, 0, 0.24, 0.48].map((y) => ({
      y,
      xLead: -1.78,
      chord: 0.78,
      zLead: 0.055,
      zTrail: 0.29,
      thickness: 0.016,
    })),
    true,
  );
  for (const sy of [-0.36, -0.18, 0.18, 0.36]) {
    flr.addBox(-2.22, sy, 0.15, 0.62, 0.014, 0.18, true);
  }
  parts.push(flr.build('floor'));

  // ==================== 4. CARBON DOUBLE-WISHBONE SUSPENSION + PUSHRODS + OVER-WHEEL WINGLETS ====================
  const susp = new MeshBuilder();
  for (const side of [-1, 1] as const) {
    // Front Double Wishbones (X = 1.50m axle -> monocoque)
    susp.addTube([1.68, side * 0.19, 0.43], [1.50, side * 0.73, 0.43], 0.018, 0.015, 8); // Upper Front
    susp.addTube([1.22, side * 0.23, 0.42], [1.50, side * 0.73, 0.43], 0.018, 0.015, 8); // Upper Rear
    susp.addTube([1.72, side * 0.18, 0.21], [1.50, side * 0.73, 0.24], 0.02, 0.016, 8); // Lower Front
    susp.addTube([1.26, side * 0.22, 0.20], [1.50, side * 0.73, 0.24], 0.02, 0.016, 8); // Lower Rear
    susp.addTube([1.36, side * 0.21, 0.50], [1.49, side * 0.72, 0.27], 0.014, 0.014, 8); // Pullrod/Pushrod
    susp.addTube([1.56, side * 0.20, 0.32], [1.54, side * 0.73, 0.34], 0.013, 0.013, 6); // Steering Trackrod
    // Over-Wheel Aero Winglet ("Eyebrow") curving over front tyre!
    susp.addAirfoilWing(
      [side * 0.66, side * 0.76, side * 0.84].map((y) => ({
        y,
        xLead: 1.78,
        chord: 0.48,
        zLead: 0.56,
        zTrail: 0.74,
        thickness: 0.012,
      })),
      true,
    );

    // Rear Double Wishbones + Driveshaft (X = -2.10m axle -> gearbox)
    susp.addTube([-1.82, side * 0.14, 0.42], [-2.10, side * 0.64, 0.44], 0.018, 0.015, 8);
    susp.addTube([-2.32, side * 0.09, 0.41], [-2.10, side * 0.64, 0.44], 0.018, 0.015, 8);
    susp.addTube([-1.78, side * 0.14, 0.21], [-2.10, side * 0.64, 0.24], 0.02, 0.016, 8);
    susp.addTube([-2.30, side * 0.10, 0.22], [-2.10, side * 0.64, 0.24], 0.02, 0.016, 8);
    susp.addTube([-1.98, side * 0.12, 0.34], [-2.10, side * 0.64, 0.36], 0.022, 0.022, 10); // Driveshaft
  }
  parts.push(susp.build('suspension'));

  // ==================== 5. TITANIUM Y-SHAPED HALO SAFETY ARCH ====================
  const halo = new MeshBuilder();
  // Front Center Pylon rising forward of cockpit
  halo.addTube([0.74, 0, 0.59], [0.50, 0, 0.805], 0.026, 0.028, 10);
  // Left & Right sweeping titanium hoop arches
  for (const side of [-1, 1] as const) {
    const pts: Array<[number, number, number]> = [
      [0.50, 0, 0.805],
      [0.42, side * 0.14, 0.835],
      [0.24, side * 0.24, 0.835],
      [0.02, side * 0.27, 0.805],
      [-0.22, side * 0.24, 0.74],
    ];
    for (let i = 0; i < pts.length - 1; i += 1) {
      halo.addTube(pts[i]!, pts[i + 1]!, 0.026, 0.025, 10);
    }
  }
  parts.push(halo.build('halo'));

  // ==================== 6. REAR WING ASSEMBLY + SWAN-NECK + BEAM WING + LIVE DRS FLAP ====================
  const rw = new MeshBuilder();
  // Fixed Rear Wing Mainplane (1050mm span)
  rw.addAirfoilWing(
    [-0.51, -0.26, 0, 0.26, 0.51].map((y) => ({
      y,
      xLead: -2.42,
      chord: 0.28,
      zLead: 0.72,
      zTrail: 0.79,
      thickness: 0.024,
    })),
    true,
  );
  // Lower Beam Wing
  rw.addAirfoilWing(
    [-0.44, 0, 0.44].map((y) => ({
      y,
      xLead: -2.30,
      chord: 0.24,
      zLead: 0.34,
      zTrail: 0.44,
      thickness: 0.018,
    })),
    true,
  );
  // Curved FIA Rear Wing Endplates
  for (const side of [-1, 1] as const) {
    rw.addBox(-2.58, side * 0.525, 0.68, 0.44, 0.022, 0.46, true);
  }
  // Central Swan-Neck Pylon & DRS Actuator Pod
  rw.addTube([-2.18, 0, 0.42], [-2.42, 0, 0.88], 0.018, 0.018, 8);
  rw.addBox(-2.52, 0, 0.89, 0.24, 0.055, 0.055, true);
  parts.push(rw.build('rearWing'));

  // Separate Articulated DRS Upper Flap (pivots open around trailing hinge at X=-2.74, Z=0.92!)
  const drs = new MeshBuilder();
  drs.addAirfoilWing(
    [-0.50, -0.25, 0, 0.25, 0.50].map((y) => ({
      y,
      xLead: -2.54,
      chord: 0.22,
      zLead: 0.81,
      zTrail: 0.92,
      thickness: 0.018,
    })),
    true,
  );
  parts.push(drs.build('drsFlap'));

  // ==================== 7. X-RAY INTERNAL POWERTRAIN (V6 ICE, TURBO, ERS BATTERY, FUEL CELL, 8-SPEED GBX) ====================
  const internal = new MeshBuilder();
  internal.addBox(-0.48, 0, 0.28, 0.48, 0.36, 0.28, true); // Fuel Cell
  internal.addBox(-0.34, 0, 0.14, 0.46, 0.34, 0.11, true); // ERS Battery Pack
  internal.addBox(-1.12, 0, 0.34, 0.66, 0.34, 0.32, true); // 1.6L V6 Turbo ICE Block
  internal.addTube([-1.46, 0, 0.35], [-1.76, 0, 0.38], 0.075, 0.065, 12); // Turbocharger / MGU-H
  internal.addBox(-1.92, 0, 0.32, 0.62, 0.22, 0.24, true); // 8-Speed Carbon Gearbox Cassette
  internal.addTube([-1.50, 0, 0.42], [-2.48, 0, 0.40], 0.042, 0.036, 10); // Central Exhaust Tailpipe
  // Sidepod Internal Slanted Radiator Cores
  for (const side of [-1, 1] as const) {
    internal.addBox(0.02, side * 0.48, 0.32, 0.72, 0.16, 0.28, true);
  }
  parts.push(internal.build('internal'));

  // ==================== 8. FOUR INDEPENDENT 18-INCH PIRELLI WHEELS + CARBON BRAKE ASSEMBLIES ====================
  // Wheels are built centered at origin (0,0,0) and positioned via part transform matrices at render time!
  parts.push(buildWheelMesh(0.36, 0.305, 0.229).build('wheelFL'));
  parts.push(buildWheelMesh(0.36, 0.305, 0.229).build('wheelFR'));
  parts.push(buildWheelMesh(0.362, 0.405, 0.229).build('wheelRL'));
  parts.push(buildWheelMesh(0.362, 0.405, 0.229).build('wheelRR'));

  parts.push(buildBrakeMesh(0.164).build('brakeFL'));
  parts.push(buildBrakeMesh(0.164).build('brakeFR'));
  parts.push(buildBrakeMesh(0.164).build('brakeRL'));
  parts.push(buildBrakeMesh(0.164).build('brakeRR'));

  cachedParts = parts;
  return parts;
}

/** Exact FIA 2024 nominal 3D wheel hub centers (meters) */
export const WHEEL_CENTERS: Record<'FL' | 'FR' | 'RL' | 'RR', [number, number, number]> = {
  FL: [1.50, 0.847, 0.36],
  FR: [1.50, -0.847, 0.36],
  RL: [-2.10, 0.797, 0.362],
  RR: [-2.10, -0.797, 0.362],
};
