import { useEffect, useRef } from 'react';
import { buildF1Car3DMesh, WHEEL_CENTERS, type CarPartGroup, type MeshPart } from './f1CarMesh3D.js';

export type F1CameraPreset = 'top' | 'front' | 'front_triptych' | 'side' | 'orbit' | 'pit_stage';

export interface WheelTransformState {
  /** Outward pull distance along local Y (meters, 0 = mounted, ~0.48 = pulled off) */
  pullOutM: number;
  /** Wheel rotation angle (radians) */
  spinRad: number;
  /** RGB [0..1] sidewall compound accent or thermal tint */
  tintRgb: [number, number, number];
  /** Highlight intensity 0..1 */
  highlight?: number;
}

export interface F1WebGLRenderState {
  mode: 'xray' | 'studio';
  preset: F1CameraPreset;
  /** Orbit yaw & pitch in radians (used in 'orbit' preset) */
  orbitYaw?: number;
  orbitPitch?: number;
  /** DRS flap open 0..1 */
  drsOpen?: number;
  /** Team livery primary color hex (e.g. #00D2BE or #DC0000) */
  teamColorHex?: string;
  /** Subsystem damage/alert tint overrides */
  partTints?: Partial<Record<CarPartGroup, [number, number, number]>>;
  /** Pit-stage world car pose (meters in pit stage space: X = -6..+6, Y = -2.6..+2.6, yawRad, liftM) */
  pitCarPose?: {
    x: number;
    y: number;
    yawRad: number;
    liftM: number;
    pitchRad?: number;
  };
  /** Independent 4-wheel pull-out / spin / compound color */
  wheels?: Record<'FL' | 'FR' | 'RL' | 'RR', WheelTransformState>;
}

interface F1WebGLViewportProps {
  state: F1WebGLRenderState;
  className?: string;
  style?: React.CSSProperties;
  onPointerDrag?: (dx: number, dy: number) => void;
  testId?: string;
}

// ==================== COMPACT 4x4 MATRIX MATH (COLUMN-MAJOR FOR WEBGL) ====================
type Mat4 = Float32Array;

function mat4Identity(): Mat4 {
  const m = new Float32Array(16);
  m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1;
  return m;
}

function mat4Mul(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c += 1) {
    const b0 = b[c * 4]!, b1 = b[c * 4 + 1]!, b2 = b[c * 4 + 2]!, b3 = b[c * 4 + 3]!;
    out[c * 4] = a[0]! * b0 + a[4]! * b1 + a[8]! * b2 + a[12]! * b3;
    out[c * 4 + 1] = a[1]! * b0 + a[5]! * b1 + a[9]! * b2 + a[13]! * b3;
    out[c * 4 + 2] = a[2]! * b0 + a[6]! * b1 + a[10]! * b2 + a[14]! * b3;
    out[c * 4 + 3] = a[3]! * b0 + a[7]! * b1 + a[11]! * b2 + a[15]! * b3;
  }
  return out;
}

function mat4Translate(x: number, y: number, z: number): Mat4 {
  const m = mat4Identity();
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}

function mat4RotateX(rad: number): Mat4 {
  const m = mat4Identity();
  const c = Math.cos(rad), s = Math.sin(rad);
  m[5] = c; m[6] = s; m[9] = -s; m[10] = c;
  return m;
}

function mat4RotateY(rad: number): Mat4 {
  const m = mat4Identity();
  const c = Math.cos(rad), s = Math.sin(rad);
  m[0] = c; m[2] = -s; m[8] = s; m[10] = c;
  return m;
}

function mat4RotateZ(rad: number): Mat4 {
  const m = mat4Identity();
  const c = Math.cos(rad), s = Math.sin(rad);
  m[0] = c; m[1] = s; m[4] = -s; m[5] = c;
  return m;
}

function mat4Perspective(fovyRad: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovyRad / 2);
  const nf = 1 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = 2 * far * near * nf;
  return m;
}

function mat4Ortho(l: number, r: number, b: number, t: number, n: number, f: number): Mat4 {
  const m = new Float32Array(16);
  m[0] = 2 / (r - l);
  m[5] = 2 / (t - b);
  m[10] = -2 / (f - n);
  m[12] = -(r + l) / (r - l);
  m[13] = -(t + b) / (t - b);
  m[14] = -(f + n) / (f - n);
  m[15] = 1;
  return m;
}

function mat4LookAt(
  eye: [number, number, number],
  target: [number, number, number],
  up: [number, number, number],
): Mat4 {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  const m = new Float32Array(16);
  m[0] = xx; m[1] = yx; m[2] = zx; m[3] = 0;
  m[4] = xy; m[5] = yy; m[6] = zy; m[7] = 0;
  m[8] = xz; m[9] = yz; m[10] = zz; m[11] = 0;
  m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  m[15] = 1;
  return m;
}

export function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return [0.75, 0.78, 0.82];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// ==================== CINEMATIC GLSL SHADERS (X-RAY FRESNEL + STUDIO CARBON PBR) ====================
const VERT_SRC = `
attribute vec3 aPos;
attribute vec3 aNorm;
uniform mat4 uProj;
uniform mat4 uView;
uniform mat4 uModel;
varying vec3 vWorldPos;
varying vec3 vWorldNorm;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vWorldNorm = normalize(mat3(uModel) * aNorm);
  gl_Position = uProj * uView * wp;
}
`;

const FRAG_XRAY_SRC = `
precision mediump float;
varying vec3 vWorldPos;
varying vec3 vWorldNorm;
uniform vec3 uCamPos;
uniform vec3 uTint;
uniform float uAlpha;
uniform float uRimPower;
void main() {
  vec3 N = normalize(vWorldNorm);
  vec3 V = normalize(uCamPos - vWorldPos);
  float ndotv = abs(dot(N, V));
  // Authentic Territory Studio / F1 Movie X-Ray Fresnel Glass Edge Glow
  float fresnel = pow(clamp(1.0 - ndotv, 0.0, 1.0), uRimPower);
  float core = 0.07 + 0.14 * ndotv;
  vec3 col = uTint * (core + fresnel * 1.35);
  float a = clamp(uAlpha * (0.14 + fresnel * 0.92), 0.04, 0.95);
  gl_FragColor = vec4(col, a);
}
`;

const FRAG_STUDIO_SRC = `
precision mediump float;
varying vec3 vWorldPos;
varying vec3 vWorldNorm;
uniform vec3 uCamPos;
uniform vec3 uBaseColor;
uniform float uMetal;
uniform float uRough;
void main() {
  vec3 N = normalize(vWorldNorm);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L1 = normalize(vec3(2.8, 3.2, 6.5));
  vec3 L2 = normalize(vec3(-3.5, -2.2, 4.2));
  vec3 H1 = normalize(L1 + V);
  vec3 H2 = normalize(L2 + V);

  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0);
  float shininess = mix(18.0, 96.0, 1.0 - uRough);
  float spec1 = pow(max(dot(N, H1), 0.0), shininess) * (0.45 + uMetal * 0.55);
  float spec2 = pow(max(dot(N, H2), 0.0), shininess * 0.7) * 0.25;
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.32;

  vec3 ambient = uBaseColor * 0.28;
  vec3 diffuse = uBaseColor * (diff1 * 0.82 + diff2 * 0.34);
  vec3 specCol = mix(vec3(0.95, 0.96, 0.98), uBaseColor, uMetal * 0.45);
  vec3 col = ambient + diffuse + specCol * (spec1 + spec2 + fresnel);
  gl_FragColor = vec4(col, 1.0);
}
`;

const VERT_LINE_SRC = `
attribute vec3 aPos;
uniform mat4 uProj;
uniform mat4 uView;
uniform mat4 uModel;
void main() {
  gl_Position = uProj * uView * uModel * vec4(aPos, 1.0);
}
`;

const FRAG_LINE_SRC = `
precision mediump float;
uniform vec4 uColor;
void main() {
  gl_FragColor = uColor;
}
`;

interface GlResources {
  gl: WebGLRenderingContext;
  progXray: WebGLProgram;
  progStudio: WebGLProgram;
  progLine: WebGLProgram;
  parts: Array<{
    group: CarPartGroup;
    vbo: WebGLBuffer;
    ibo: WebGLBuffer;
    indexCount: number;
    lineVbo: WebGLBuffer;
    lineCount: number;
  }>;
}

function compileProgram(gl: WebGLRenderingContext, vsSrc: string, fsSrc: string): WebGLProgram | null {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  if (!vs || !fs) return null;
  gl.shaderSource(vs, vsSrc);
  gl.compileShader(vs);
  gl.shaderSource(fs, fsSrc);
  gl.compileShader(fs);
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function initGlResources(canvas: HTMLCanvasElement): GlResources | null {
  const gl = canvas.getContext('webgl', {
    antialias: true,
    alpha: true,
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
  });
  if (!gl) return null;
  // Enable 32-bit element indices (standard on Chrome/WebGL1 via OES_element_index_uint)
  const extUint = gl.getExtension('OES_element_index_uint');

  const progXray = compileProgram(gl, VERT_SRC, FRAG_XRAY_SRC);
  const progStudio = compileProgram(gl, VERT_SRC, FRAG_STUDIO_SRC);
  const progLine = compileProgram(gl, VERT_LINE_SRC, FRAG_LINE_SRC);
  if (!progXray || !progStudio || !progLine) return null;

  const meshParts: MeshPart[] = buildF1Car3DMesh();
  const gpuParts = meshParts.map((part) => {
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, part.vertices, gl.STATIC_DRAW);

    const ibo = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    if (extUint) {
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, part.indices, gl.STATIC_DRAW);
    } else {
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(part.indices), gl.STATIC_DRAW);
    }

    const lineVbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, lineVbo);
    gl.bufferData(gl.ARRAY_BUFFER, part.wireLines, gl.STATIC_DRAW);

    return {
      group: part.group,
      vbo,
      ibo,
      indexCount: part.indices.length,
      lineVbo,
      lineCount: part.wireLines.length / 3,
    };
  });

  return { gl, progXray, progStudio, progLine, parts: gpuParts };
}

function renderScenePass(
  res: GlResources,
  proj: Mat4,
  view: Mat4,
  camPos: [number, number, number],
  state: F1WebGLRenderState,
  useUint32: boolean,
): void {
  const { gl, progXray, progStudio, progLine, parts } = res;
  const indexType = useUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;

  // Base car world transform (for pit_stage smooth Bezier driving & jack lift)
  let carRoot = mat4Identity();
  if (state.pitCarPose) {
    const { x, y, yawRad, liftM, pitchRad = 0 } = state.pitCarPose;
    carRoot = mat4Mul(
      mat4Translate(x, y, liftM),
      mat4Mul(mat4RotateZ(yawRad), mat4RotateY(pitchRad)),
    );
  }

  const teamRgb = hexToRgb01(state.teamColorHex || '#c8ccd2');
  const drsRad = (state.drsOpen ?? 0) * 0.42;

  const getPartModel = (group: CarPartGroup): Mat4 => {
    if (group === 'drsFlap') {
      // Hinge at trailing edge (-2.74, 0, 0.92)
      const hinge = mat4Mul(
        mat4Translate(-2.74, 0, 0.92),
        mat4Mul(mat4RotateY(-drsRad), mat4Translate(2.74, 0, -0.92)),
      );
      return mat4Mul(carRoot, hinge);
    }
    const wMatch = /^(wheel|brake)(FL|FR|RL|RR)$/.exec(group);
    if (wMatch) {
      const kind = wMatch[1]!;
      const corner = wMatch[2] as 'FL' | 'FR' | 'RL' | 'RR';
      const [wx, wy, wz] = WHEEL_CENTERS[corner];
      const wState = state.wheels?.[corner];
      const sideSign = wy >= 0 ? 1 : -1;
      const pullY = kind === 'wheel' ? (wState?.pullOutM ?? 0) * sideSign : 0;
      const spin = kind === 'wheel' ? (wState?.spinRad ?? 0) : 0;
      const local = mat4Mul(mat4Translate(wx, wy + pullY, wz), mat4RotateY(spin));
      return mat4Mul(carRoot, local);
    }
    return carRoot;
  };

  if (state.mode === 'xray') {
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);

    gl.useProgram(progXray);
    const locPos = gl.getAttribLocation(progXray, 'aPos');
    const locNorm = gl.getAttribLocation(progXray, 'aNorm');
    gl.enableVertexAttribArray(locPos);
    gl.enableVertexAttribArray(locNorm);
    gl.uniformMatrix4fv(gl.getUniformLocation(progXray, 'uProj'), false, proj);
    gl.uniformMatrix4fv(gl.getUniformLocation(progXray, 'uView'), false, view);
    gl.uniform3fv(gl.getUniformLocation(progXray, 'uCamPos'), camPos);

    for (const part of parts) {
      const model = getPartModel(part.group);
      const overrideTint = state.partTints?.[part.group];
      let tint: [number, number, number] = overrideTint ?? [0.88, 0.91, 0.94];
      let alpha = 0.56;
      let rimPower = 2.0;

      if (part.group === 'internal') {
        tint = overrideTint ?? [0.72, 0.78, 0.84];
        alpha = 0.42;
        rimPower = 1.6;
      } else if (part.group.startsWith('brake')) {
        tint = overrideTint ?? [0.95, 0.48, 0.25];
        alpha = 0.72;
        rimPower = 1.5;
      } else if (part.group.startsWith('wheel')) {
        tint = overrideTint ?? [0.92, 0.94, 0.96];
        alpha = 0.62;
        rimPower = 2.15;
      } else if (part.group === 'frontWing' || part.group === 'rearWing' || part.group === 'drsFlap') {
        tint = overrideTint ?? [0.94, 0.96, 0.98];
        alpha = 0.66;
        rimPower = 1.9;
      }

      gl.uniformMatrix4fv(gl.getUniformLocation(progXray, 'uModel'), false, model);
      gl.uniform3fv(gl.getUniformLocation(progXray, 'uTint'), tint);
      gl.uniform1f(gl.getUniformLocation(progXray, 'uAlpha'), alpha);
      gl.uniform1f(gl.getUniformLocation(progXray, 'uRimPower'), rimPower);

      gl.bindBuffer(gl.ARRAY_BUFFER, part.vbo);
      gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, 24, 0);
      gl.vertexAttribPointer(locNorm, 3, gl.FLOAT, false, 24, 12);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.ibo);
      gl.drawElements(gl.TRIANGLES, part.indexCount, indexType, 0);
    }

    // Crisp CAD Wireframe Rib Overlay (gives unmistakable movie-grade engineering precision!)
    gl.useProgram(progLine);
    const lPos = gl.getAttribLocation(progLine, 'aPos');
    gl.enableVertexAttribArray(lPos);
    gl.uniformMatrix4fv(gl.getUniformLocation(progLine, 'uProj'), false, proj);
    gl.uniformMatrix4fv(gl.getUniformLocation(progLine, 'uView'), false, view);

    for (const part of parts) {
      if (part.lineCount === 0) continue;
      const model = getPartModel(part.group);
      const overrideTint = state.partTints?.[part.group];
      const lineCol = overrideTint
        ? [overrideTint[0], overrideTint[1], overrideTint[2], 0.52]
        : part.group === 'internal'
          ? [0.75, 0.78, 0.82, 0.22]
          : [0.95, 0.96, 0.98, 0.3];

      gl.uniformMatrix4fv(gl.getUniformLocation(progLine, 'uModel'), false, model);
      gl.uniform4fv(gl.getUniformLocation(progLine, 'uColor'), lineCol);
      gl.bindBuffer(gl.ARRAY_BUFFER, part.lineVbo);
      gl.vertexAttribPointer(lPos, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.LINES, 0, part.lineCount);
    }

    gl.depthMask(true);
    gl.disable(gl.BLEND);
    return;
  }

  // ==================== STUDIO CARBON PBR MODE (REALISTIC 3D PIT STOP CAR) ====================
  gl.disable(gl.BLEND);
  gl.enable(gl.DEPTH_TEST);
  gl.depthMask(true);
  gl.useProgram(progStudio);

  const locPos = gl.getAttribLocation(progStudio, 'aPos');
  const locNorm = gl.getAttribLocation(progStudio, 'aNorm');
  gl.enableVertexAttribArray(locPos);
  gl.enableVertexAttribArray(locNorm);
  gl.uniformMatrix4fv(gl.getUniformLocation(progStudio, 'uProj'), false, proj);
  gl.uniformMatrix4fv(gl.getUniformLocation(progStudio, 'uView'), false, view);
  gl.uniform3fv(gl.getUniformLocation(progStudio, 'uCamPos'), camPos);

  for (const part of parts) {
    if (part.group === 'internal') continue; // Hidden under opaque carbon bodywork in studio mode
    const model = getPartModel(part.group);
    let base: [number, number, number] = [0.16, 0.17, 0.19];
    let metal = 0.4;
    let rough = 0.45;

    if (part.group === 'body') {
      base = teamRgb;
      metal = 0.68;
      rough = 0.24;
    } else if (part.group === 'frontWing' || part.group === 'rearWing' || part.group === 'drsFlap') {
      base = [teamRgb[0] * 0.42 + 0.1, teamRgb[1] * 0.42 + 0.1, teamRgb[2] * 0.42 + 0.11];
      metal = 0.52;
      rough = 0.34;
    } else if (part.group === 'halo' || part.group === 'suspension') {
      base = [0.22, 0.23, 0.25];
      metal = 0.3;
      rough = 0.42;
    } else if (part.group === 'floor') {
      base = [0.11, 0.11, 0.13];
      metal = 0.18;
      rough = 0.65;
    } else if (part.group.startsWith('wheel')) {
      const corner = part.group.slice(5) as 'FL' | 'FR' | 'RL' | 'RR';
      const wTint = state.wheels?.[corner]?.tintRgb;
      const hi = state.wheels?.[corner]?.highlight ?? 0;
      base = wTint
        ? [0.12 + wTint[0] * (0.28 + hi * 0.35), 0.12 + wTint[1] * (0.28 + hi * 0.35), 0.13 + wTint[2] * (0.28 + hi * 0.35)]
        : [0.13, 0.13, 0.14];
      metal = 0.15;
      rough = 0.62;
    } else if (part.group.startsWith('brake')) {
      base = [0.65, 0.22, 0.12];
      metal = 0.5;
      rough = 0.35;
    }

    gl.uniformMatrix4fv(gl.getUniformLocation(progStudio, 'uModel'), false, model);
    gl.uniform3fv(gl.getUniformLocation(progStudio, 'uBaseColor'), base);
    gl.uniform1f(gl.getUniformLocation(progStudio, 'uMetal'), metal);
    gl.uniform1f(gl.getUniformLocation(progStudio, 'uRough'), rough);

    gl.bindBuffer(gl.ARRAY_BUFFER, part.vbo);
    gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, 24, 0);
    gl.vertexAttribPointer(locNorm, 3, gl.FLOAT, false, 24, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.ibo);
    gl.drawElements(gl.TRIANGLES, part.indexCount, indexType, 0);
  }

  // Subtle rim highlight edges on wings/body in studio mode so carbon details read sharply
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.useProgram(progLine);
  const lPos = gl.getAttribLocation(progLine, 'aPos');
  gl.enableVertexAttribArray(lPos);
  gl.uniformMatrix4fv(gl.getUniformLocation(progLine, 'uProj'), false, proj);
  gl.uniformMatrix4fv(gl.getUniformLocation(progLine, 'uView'), false, view);

  for (const part of parts) {
    if (part.group === 'internal' || part.lineCount === 0) continue;
    const model = getPartModel(part.group);
    let lineCol = [0.95, 0.96, 0.98, 0.16];
    if (part.group.startsWith('wheel')) {
      const corner = part.group.slice(5) as 'FL' | 'FR' | 'RL' | 'RR';
      const c = state.wheels?.[corner]?.tintRgb ?? [0.85, 0.85, 0.88];
      lineCol = [c[0], c[1], c[2], 0.72];
    }
    gl.uniformMatrix4fv(gl.getUniformLocation(progLine, 'uModel'), false, model);
    gl.uniform4fv(gl.getUniformLocation(progLine, 'uColor'), lineCol);
    gl.bindBuffer(gl.ARRAY_BUFFER, part.lineVbo);
    gl.vertexAttribPointer(lPos, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.LINES, 0, part.lineCount);
  }
  gl.disable(gl.BLEND);
}

export function F1WebGLViewport({
  state,
  className,
  style,
  onPointerDrag,
  testId,
}: F1WebGLViewportProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const resRef = useRef<GlResources | null>(null);
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    resRef.current = initGlResources(canvas);
    return () => {
      const res = resRef.current;
      if (res) {
        for (const p of res.parts) {
          res.gl.deleteBuffer(p.vbo);
          res.gl.deleteBuffer(p.ibo);
          res.gl.deleteBuffer(p.lineVbo);
        }
        res.gl.deleteProgram(res.progXray);
        res.gl.deleteProgram(res.progStudio);
        res.gl.deleteProgram(res.progLine);
      }
      resRef.current = null;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const res = resRef.current;
    if (!canvas || !res) return;
    const { gl } = res;
    const useUint32 = Boolean(gl.getExtension('OES_element_index_uint'));

    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(240, Math.round((rect.width || 600) * dpr));
    const h = Math.max(160, Math.round((rect.height || 360) * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const aspect = w / h;

    if (state.preset === 'front_triptych') {
      // EXACTLY MATCHES F1 MOVIE IMAGE 1:
      // Left 26%: Front-Left Wheel & Front Wing Side Elevation X-Ray
      // Center 48%: Front Wing, Nose & Double-Wishbone Top-Down X-Ray
      // Right 26%: Front-Right Wheel & Front Wing Side Elevation X-Ray
      const leftW = Math.round(w * 0.26);
      const midW = Math.round(w * 0.48);
      const rightW = w - leftW - midW;

      // 1) Left Side Elevation (Front-Left Wheel + Front Wing nose pointing UP!)
      gl.viewport(0, 0, leftW, h);
      const aL = leftW / h;
      const halfYL = 1.45;
      const projL = mat4Ortho(-halfYL * aL, halfYL * aL, -halfYL, halfYL, 0.1, 20);
      const eyeL: [number, number, number] = [1.55, 5.0, 0.42];
      // Up vector = (+1, 0, 0) puts nose pointing UP vertically, matching Image 1!
      const viewL = mat4LookAt(eyeL, [1.55, 0, 0.42], [1, 0, 0]);
      renderScenePass(res, projL, viewL, eyeL, state, useUint32);

      // 2) Center Top-Down Front Assembly (Front Wing + Nose + Front Tyres + Front Wishbones!)
      gl.viewport(leftW, 0, midW, h);
      const aM = midW / h;
      const halfYM = 1.38;
      const projM = mat4Ortho(-halfYM * aM, halfYM * aM, -halfYM, halfYM, 0.1, 20);
      const eyeM: [number, number, number] = [1.58, 0, 6.5];
      const viewM = mat4LookAt(eyeM, [1.58, 0, 0.2], [1, 0, 0]);
      renderScenePass(res, projM, viewM, eyeM, state, useUint32);

      // 3) Right Side Elevation (Front-Right Wheel + Front Wing nose pointing UP!)
      gl.viewport(leftW + midW, 0, rightW, h);
      const aR = rightW / h;
      const projR = mat4Ortho(-halfYL * aR, halfYL * aR, -halfYL, halfYL, 0.1, 20);
      const eyeR: [number, number, number] = [1.55, -5.0, 0.42];
      const viewR = mat4LookAt(eyeR, [1.55, 0, 0.42], [1, 0, 0]);
      renderScenePass(res, projR, viewR, eyeR, state, useUint32);
      return;
    }

    if (state.preset === 'front') {
      // EXACTLY MATCHES F1 MOVIE IMAGE 2: Straight-on low dramatic Front X-Ray perspective!
      const proj = mat4Perspective((28 * Math.PI) / 180, aspect, 0.2, 40);
      const eye: [number, number, number] = [5.85, 0, 0.56];
      const view = mat4LookAt(eye, [0.4, 0, 0.46], [0, 0, 1]);
      renderScenePass(res, proj, view, eye, state, useUint32);
      return;
    }

    if (state.preset === 'top') {
      // EXACTLY MATCHES F1 MOVIE IMAGE 3: Full vertical Top-Down X-Ray (Nose UP, Rear Wing DOWN)
      const halfH = 3.1;
      const halfW = halfH * aspect;
      const proj = mat4Ortho(-halfW, halfW, -halfH, halfH, 0.1, 20);
      const eye: [number, number, number] = [0.05, 0, 8.0];
      const view = mat4LookAt(eye, [0.05, 0, 0], [1, 0, 0]);
      renderScenePass(res, proj, view, eye, state, useUint32);
      return;
    }

    if (state.preset === 'side') {
      const halfH = 1.45;
      const halfW = halfH * aspect;
      const proj = mat4Ortho(-halfW, halfW, -halfH, halfH, 0.1, 20);
      const eye: [number, number, number] = [0.05, 6.5, 0.52];
      const view = mat4LookAt(eye, [0.05, 0, 0.52], [0, 0, 1]);
      renderScenePass(res, proj, view, eye, state, useUint32);
      return;
    }

    if (state.preset === 'pit_stage') {
      // Realistic top-slightly-angled 3D overhead pit-box camera covering X=-5.6..+5.6m, Y=-2.2..+2.2m
      const halfH = 2.45;
      const halfW = halfH * aspect;
      const proj = mat4Ortho(-halfW, halfW, -halfH, halfH, 0.1, 30);
      const eye: [number, number, number] = [0, -0.55, 11.5];
      const view = mat4LookAt(eye, [0, 0, 0], [0, 1, 0]);
      renderScenePass(res, proj, view, eye, state, useUint32);
      return;
    }

    // 'orbit' 3D interactive perspective camera
    const yaw = state.orbitYaw ?? 0.68;
    const pitch = state.orbitPitch ?? 0.34;
    const dist = 6.6;
    const eye: [number, number, number] = [
      Math.cos(pitch) * Math.cos(yaw) * dist,
      Math.cos(pitch) * Math.sin(yaw) * dist,
      0.42 + Math.sin(pitch) * dist,
    ];
    const proj = mat4Perspective((34 * Math.PI) / 180, aspect, 0.2, 40);
    const view = mat4LookAt(eye, [0.05, 0, 0.42], [0, 0, 1]);
    renderScenePass(res, proj, view, eye, state, useUint32);
  }, [state]);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      style={{
        width: '100%',
        height: '100%',
        display: 'block',
        cursor: onPointerDrag ? 'grab' : 'default',
        ...style,
      }}
      data-testid={testId}
      onPointerDown={(e) => {
        if (!onPointerDrag) return;
        dragRef.current = { active: true, x: e.clientX, y: e.clientY };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!onPointerDrag || !dragRef.current.active) return;
        const dx = e.clientX - dragRef.current.x;
        const dy = e.clientY - dragRef.current.y;
        dragRef.current.x = e.clientX;
        dragRef.current.y = e.clientY;
        onPointerDrag(dx, dy);
      }}
      onPointerUp={(e) => {
        if (!dragRef.current.active) return;
        dragRef.current.active = false;
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
    />
  );
}
