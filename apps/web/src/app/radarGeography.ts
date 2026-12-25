/**
 * Verified WGS84 regional geography, official Doppler radar stations, and
 * meteorological color lookup tables (NWS WSR-88D / OPERA / Meteosat IR 10.8um)
 * for all 4 Pitwall F1 circuits.
 *
 * Coordinate convention: (dxKm, dyKm) relative to circuit origin (lat, lon)
 * where +x = East (km), +y = North (km).
 */

export interface GeoCity {
  name: string;
  dxKm: number;
  dyKm: number;
  major?: boolean;
}

export interface GeoPolyline {
  label?: string;
  points: Array<[number, number]>;
}

export interface GeoHillMass {
  dxKm: number;
  dyKm: number;
  rxKm: number;
  ryKm: number;
  rotRad: number;
  height: number; // 0..1 relative relief intensity
}

export interface CircuitRadarGeography {
  id: string;
  regionName: string;
  lat: number;
  lon: number;
  stationCode: string;
  stationName: string;
  stationOffsetKm?: [number, number];
  /** Prevailing storm motion direction in math degrees (0=East, 90=North) */
  defaultStormMotionDeg: number;
  defaultWindSpeedKph: number;
  /** Optional clockwise rotation in radians to align trackPoints with true North */
  trackNorthRotRad?: number;
  /** Optional closed sea/ocean polygon in (dxKm, dyKm) */
  seaPolygon?: Array<[number, number]>;
  /** Optional coastline polyline stroked along sea edge */
  coastline?: Array<[number, number]>;
  rivers: GeoPolyline[];
  highways: GeoPolyline[];
  hills: GeoHillMass[];
  cities: GeoCity[];
}

export const CIRCUIT_RADAR_GEO: Record<string, CircuitRadarGeography> = {
  'hist-2019-germany-01': {
    id: 'hist-2019-germany-01',
    regionName: 'OBERRHEIN · HOCKENHEIM',
    lat: 49.3278,
    lon: 8.5658,
    stationCode: 'DWD DEOFT (10629)',
    stationName: 'Offenthal C-Band · 73km N',
    defaultStormMotionDeg: 35, // SW -> NE along Rhine valley (compass 055° -> math 35°)
    defaultWindSpeedKph: 34,
    rivers: [
      {
        label: 'Rhein',
        points: [
          [-19.5, -24.0],
          [-16.2, -17.5],
          [-13.84, -12.58],
          [-9.49, -9.16],
          [-7.31, -6.94],
          [-8.55, -0.97],
          [-6.37, 1.57],
          [-4.19, 4.22],
          [-4.05, 7.76],
          [-4.77, 11.63],
          [-7.82, 16.39],
          [-9.49, 19.93],
          [-9.42, 24.35],
          [-13.63, 33.75],
          [-15.4, 45.0],
        ],
      },
      {
        label: 'Neckar',
        points: [
          [28.0, 12.0],
          [16.5, 9.8],
          [10.32, 9.42],
          [5.09, 10.97],
          [2.92, 15.61],
          [-0.28, 16.28],
          [-9.49, 19.93],
        ],
      },
    ],
    highways: [
      {
        label: 'A6',
        points: [
          [-34.0, 25.5],
          [-17.11, 24.57],
          [-9.42, 24.35],
          [-1.51, 25.12],
          [-2.02, 14.07],
          [-1.0, 6.66],
          [-0.49, 0.69],
          [4.0, -5.17],
          [22.65, -8.16],
          [38.0, -9.5],
        ],
      },
      {
        label: 'A61',
        points: [
          [-25.0, 38.0],
          [-17.11, 24.57],
          [-15.51, 17.16],
          [-13.26, 11.63],
          [-6.59, 1.57],
          [-0.49, 0.69],
        ],
      },
      {
        label: 'A5',
        points: [
          [1.8, 39.0],
          [1.03, 25.12],
          [5.09, 13.29],
          [5.17, 8.32],
          [4.0, -5.17],
          [-0.42, -22.53],
          [-4.2, -38.0],
        ],
      },
    ],
    hills: [
      // Odenwald highlands east of Heidelberg/Walldorf & Palatinate Forest far west
      { dxKm: 24, dyKm: 16, rxKm: 18, ryKm: 28, rotRad: 0.18, height: 0.9 },
      { dxKm: 28, dyKm: -14, rxKm: 16, ryKm: 18, rotRad: -0.2, height: 0.65 },
      { dxKm: -34, dyKm: 4, rxKm: 14, ryKm: 30, rotRad: 0.12, height: 0.8 },
    ],
    cities: [
      { name: 'Hockenheim', dxKm: -1.01, dyKm: -0.5 },
      { name: 'Walldorf', dxKm: 5.48, dyKm: -2.73 },
      { name: 'Schwetzingen', dxKm: 0.46, dyKm: 6.35 },
      { name: 'Speyer', dxKm: -9.77, dyKm: -0.93, major: true },
      { name: 'Heidelberg', dxKm: 7.73, dyKm: 7.85, major: true },
      { name: 'Philippsburg', dxKm: -8.24, dyKm: -9.4 },
      { name: 'Mannheim', dxKm: -7.24, dyKm: 17.66, major: true },
      { name: 'Germersheim', dxKm: -14.44, dyKm: -12.58 },
      { name: 'Sinsheim', dxKm: 22.71, dyKm: -8.2 },
      { name: 'Karlsruhe', dxKm: -12.5, dyKm: -34.2, major: true },
    ],
  },

  'hist-2022-monaco-01': {
    id: 'hist-2022-monaco-01',
    regionName: "CÔTE D'AZUR · MONACO",
    lat: 43.7347,
    lon: 7.4206,
    stationCode: 'MF FRMVI (X-BAND)',
    stationName: 'Mont Vial Dual-Pol · 28km NW',
    stationOffsetKm: [-21.8, 17.2],
    defaultStormMotionDeg: 35, // SW -> NE along Mediterranean coast
    defaultWindSpeedKph: 28,
    coastline: [
      [-48.0, -35.0],
      [-23.37, -21.09],
      [-23.86, -17.0],
      [-21.52, -8.81],
      [-16.54, -7.71],
      [-10.18, -5.16],
      [-8.65, -3.28],
      [-7.37, -6.49],
      [-7.05, -3.28],
      [-4.31, -1.85],
      [-1.17, -1.4],
      [-0.05, -0.74],
      [0.19, 0.03],
      [1.4, 1.36],
      [3.17, 2.8],
      [5.26, 1.8],
      [6.71, 4.57],
      [8.8, 5.56],
      [15.15, 6.11],
      [19.58, 4.79],
      [28.67, 9.1],
      [48.0, 16.0],
    ],
    seaPolygon: [
      [-48.0, -35.0],
      [-23.37, -21.09],
      [-23.86, -17.0],
      [-21.52, -8.81],
      [-16.54, -7.71],
      [-10.18, -5.16],
      [-8.65, -3.28],
      [-7.37, -6.49],
      [-7.05, -3.28],
      [-4.31, -1.85],
      [-1.17, -1.4],
      [-0.05, -0.74],
      [0.19, 0.03],
      [1.4, 1.36],
      [3.17, 2.8],
      [5.26, 1.8],
      [6.71, 4.57],
      [8.8, 5.56],
      [15.15, 6.11],
      [19.58, 4.79],
      [28.67, 9.1],
      [48.0, 16.0],
      [75.0, 16.0],
      [75.0, -70.0],
      [-75.0, -70.0],
      [-75.0, -35.0],
    ],
    rivers: [
      {
        label: 'Var',
        points: [
          [-22.0, 18.0],
          [-18.4, 7.5],
          [-17.2, -1.5],
          [-16.54, -7.71],
        ],
      },
    ],
    highways: [
      {
        label: 'A8',
        points: [
          [-40.0, -14.0],
          [-22.17, -6.93],
          [-14.12, -0.96],
          [-1.98, 2.02],
          [2.85, 3.68],
          [6.55, 6.56],
          [14.83, 7.44],
          [28.1, 9.98],
          [44.0, 15.0],
        ],
      },
    ],
    hills: [
      // Maritime Alps steeply rising NW & N of Monaco
      { dxKm: -12, dyKm: 18, rxKm: 28, ryKm: 14, rotRad: 0.42, height: 1.0 },
      { dxKm: 16, dyKm: 22, rxKm: 24, ryKm: 14, rotRad: 0.3, height: 0.92 },
    ],
    cities: [
      { name: 'Monte Carlo', dxKm: 0.53, dyKm: 0.59 },
      { name: "Cap-d'Ail", dxKm: -1.14, dyKm: -1.42 },
      { name: 'La Turbie', dxKm: -1.52, dyKm: 1.29 },
      { name: 'Roquebrune', dxKm: 3.42, dyKm: 3.11 },
      { name: 'Èze', dxKm: -4.76, dyKm: -0.74 },
      { name: 'Menton', dxKm: 6.74, dyKm: 4.62, major: true },
      { name: 'Villefranche', dxKm: -8.69, dyKm: -3.28 },
      { name: 'Nice', dxKm: -12.43, dyKm: -3.49, major: true },
      { name: 'Ventimiglia', dxKm: 15.13, dyKm: 6.07, major: true },
      { name: 'Antibes', dxKm: -23.86, dyKm: -17.02, major: true },
      { name: 'Sanremo', dxKm: 28.68, dyKm: 9.13, major: true },
    ],
  },

  'hist-2022-hungary-01': {
    id: 'hist-2022-hungary-01',
    regionName: 'DANUBE BASIN · HUNGARORING',
    lat: 47.5822,
    lon: 19.2511,
    stationCode: 'OMSZ HUBUD (12843)',
    stationName: 'Budapest-Pestszentlőrinc · 18km SSW',
    stationOffsetKm: [-5.2, -16.9],
    defaultStormMotionDeg: 135, // SE -> NW (2022 Hungarian GP race wind)
    defaultWindSpeedKph: 22,
    rivers: [
      {
        label: 'Danube',
        points: [
          [-16.0, 36.0],
          [-9.09, 21.43],
          [-8.94, 11.92],
          [-9.69, 5.95],
          [-11.95, 2.74],
          [-14.72, -4.89],
          [-15.55, -9.2],
          [-13.75, -12.52],
          [-18.48, -21.69],
          [-24.49, -29.55],
          [-26.0, -40.0],
        ],
      },
    ],
    highways: [
      {
        label: 'M3',
        points: [
          [-11.65, -6.55],
          [-8.72, -2.9],
          [-6.24, -0.8],
          [-0.68, 1.3],
          [7.28, 2.74],
          [17.04, 6.17],
          [31.83, 10.15],
          [46.0, 14.0],
        ],
      },
      {
        label: 'M0',
        points: [
          [-11.95, 2.74],
          [-7.89, 3.52],
          [-6.24, -0.8],
          [-0.46, -6.1],
          [4.05, -11.08],
          [0.29, -18.82],
          [-6.09, -21.81],
          [-18.48, -21.69],
        ],
      },
    ],
    hills: [
      // Buda Hills west of Danube & Gödöllő Hills east
      { dxKm: -26, dyKm: -3, rxKm: 14, ryKm: 18, rotRad: -0.25, height: 0.85 },
      { dxKm: 12, dyKm: 8, rxKm: 14, ryKm: 12, rotRad: 0.2, height: 0.55 },
    ],
    cities: [
      { name: 'Mogyoród', dxKm: -0.08, dyKm: 1.97 },
      { name: 'Kerepes', dxKm: 1.85, dyKm: -1.76 },
      { name: 'Fót', dxKm: -4.69, dyKm: 3.93 },
      { name: 'Gödöllő', dxKm: 7.82, dyKm: 1.59, major: true },
      { name: 'Dunakeszi', dxKm: -8.45, dyKm: 5.99 },
      { name: 'Szentendre', dxKm: -13.18, dyKm: 9.64 },
      { name: 'Budapest', dxKm: -15.84, dyKm: -9.32, major: true },
      { name: 'Aszód', dxKm: 17.51, dyKm: 7.87 },
      { name: 'Vác', dxKm: -8.64, dyKm: 21.42, major: true },
      { name: 'Hatvan', dxKm: 31.96, dyKm: 9.23 },
    ],
  },

  'hist-2022-silverstone-01': {
    id: 'hist-2022-silverstone-01',
    regionName: 'MIDLANDS · SILVERSTONE',
    lat: 52.071,
    lon: -1.016,
    stationCode: 'UKMO UKCHE',
    stationName: 'Chenies C-Band · 54km SE',
    defaultStormMotionDeg: 28, // SW -> NE Atlantic flow
    defaultWindSpeedKph: 38,
    trackNorthRotRad: (-70 * Math.PI) / 180,
    rivers: [
      {
        label: 'Great Ouse',
        points: [
          [-16.0, -5.5],
          [-8.96, -4.31],
          [2.05, -8.07],
          [11.15, -1.55],
          [13.69, -0.55],
          [20.12, 1.77],
          [21.49, 9.18],
          [32.0, 14.0],
        ],
      },
    ],
    highways: [
      {
        label: 'A43',
        points: [
          [-18.0, -20.0],
          [-13.0, -13.49],
          [-12.59, -11.83],
          [-7.94, -4.75],
          [-4.04, -1.11],
          [-0.41, 1.11],
          [1.78, 6.86],
          [5.0, 15.26],
          [6.57, 17.58],
          [12.0, 26.0],
        ],
      },
      {
        label: 'M1',
        points: [
          [38.0, -12.0],
          [28.05, -4.98],
          [21.62, -1.66],
          [18.34, 1.44],
          [8.35, 15.26],
          [5.0, 15.26],
          [0.0, 17.58],
          [-7.39, 26.1],
          [-14.0, 36.0],
        ],
      },
      {
        label: 'M40',
        points: [
          [-8.0, -34.0],
          [-12.93, -21.67],
          [-13.0, -13.49],
          [-21.62, 0.11],
          [-32.71, 12.05],
          [-44.0, 24.0],
        ],
      },
    ],
    hills: [
      { dxKm: -24, dyKm: 8, rxKm: 16, ryKm: 18, rotRad: 0.25, height: 0.6 },
      { dxKm: 18, dyKm: -18, rxKm: 18, ryKm: 14, rotRad: -0.15, height: 0.45 },
    ],
    cities: [
      { name: 'Silverstone', dxKm: -0.83, dyKm: 2.27 },
      { name: 'Towcester', dxKm: 1.81, dyKm: 6.83 },
      { name: 'Buckingham', dxKm: 2.05, dyKm: -8.4 },
      { name: 'Brackley', dxKm: -8.96, dyKm: -4.31 },
      { name: 'Milton Keynes', dxKm: 17.8, dyKm: -3.24, major: true },
      { name: 'Bicester', dxKm: -9.42, dyKm: -18.91 },
      { name: 'Northampton', dxKm: 9.08, dyKm: 19.79, major: true },
      { name: 'Banbury', dxKm: -22.32, dyKm: -0.86, major: true },
      { name: 'Daventry', dxKm: -9.9, dyKm: 20.56 },
    ],
  },
};

export function getCircuitRadarGeo(scenarioId: string): CircuitRadarGeography {
  return CIRCUIT_RADAR_GEO[scenarioId] ?? CIRCUIT_RADAR_GEO['hist-2019-germany-01']!;
}

/** Official 12-band NWS WSR-88D / OPERA Reflectivity Palette (dBZ -> RGBA) */
export const NEXRAD_BANDS: Array<{
  dbz: number;
  mmh: string;
  color: string;
  rgba: [number, number, number, number];
}> = [
  { dbz: 10, mmh: '0.1', color: '#04e9e7', rgba: [4, 215, 224, 118] },
  { dbz: 15, mmh: '0.3', color: '#019ff4', rgba: [1, 152, 238, 146] },
  { dbz: 20, mmh: '0.6', color: '#0344f4', rgba: [18, 92, 240, 168] },
  { dbz: 25, mmh: '1.3', color: '#02fd02', rgba: [18, 224, 48, 186] },
  { dbz: 30, mmh: '2.7', color: '#01c501', rgba: [12, 188, 24, 204] },
  { dbz: 35, mmh: '5.6', color: '#008e00', rgba: [6, 146, 18, 218] },
  { dbz: 40, mmh: '11.5', color: '#fdf802', rgba: [250, 238, 16, 228] },
  { dbz: 45, mmh: '23.7', color: '#e5bc00', rgba: [238, 182, 0, 236] },
  { dbz: 50, mmh: '48.6', color: '#fd9500', rgba: [253, 132, 0, 244] },
  { dbz: 55, mmh: '99.8', color: '#fd0000', rgba: [246, 22, 22, 248] },
  { dbz: 60, mmh: '180+', color: '#c40038', rgba: [196, 0, 56, 252] },
  { dbz: 65, mmh: 'HAIL', color: '#f800fd', rgba: [236, 36, 248, 255] },
];

/** Marshall-Palmer Z-R relationship: Z = 200 * R^1.6 */
export function dbzToMmH(dbz: number): number {
  if (dbz < 9) return 0;
  const z = Math.pow(10, Math.min(dbz, 62) / 10);
  const r = Math.pow(z / 200, 1 / 1.6);
  return Math.round(r * 10) / 10;
}

/** Smoothly interpolated NWS Level-II RGBA lookup with crisp sub-9 dBZ cutoff */
export function lookupNexradRgba(dbz: number): [number, number, number, number] {
  if (dbz < 9) return [0, 0, 0, 0];
  if (dbz >= NEXRAD_BANDS[NEXRAD_BANDS.length - 1]!.dbz) {
    return NEXRAD_BANDS[NEXRAD_BANDS.length - 1]!.rgba;
  }
  for (let i = 0; i < NEXRAD_BANDS.length - 1; i += 1) {
    const a = NEXRAD_BANDS[i]!;
    const b = NEXRAD_BANDS[i + 1]!;
    if (dbz >= a.dbz && dbz < b.dbz) {
      const t = (dbz - a.dbz) / (b.dbz - a.dbz);
      return [
        Math.round(a.rgba[0] + (b.rgba[0] - a.rgba[0]) * t),
        Math.round(a.rgba[1] + (b.rgba[1] - a.rgba[1]) * t),
        Math.round(a.rgba[2] + (b.rgba[2] - a.rgba[2]) * t),
        Math.round(a.rgba[3] + (b.rgba[3] - a.rgba[3]) * t),
      ];
    }
  }
  return NEXRAD_BANDS[0]!.rgba;
}

/** Fast deterministic 2D value noise & 4-octave fractal Brownian motion (fBM) */
function hash2d(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

export function valueNoise2d(x: number, y: number): number {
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
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbm4(x: number, y: number): number {
  let sum = 0;
  let amp = 0.52;
  let freq = 1;
  for (let i = 0; i < 4; i += 1) {
    sum += amp * valueNoise2d(x * freq, y * freq);
    // Rotate octave slightly to break grid alignment
    const nx = x * 0.8 - y * 0.6;
    const ny = x * 0.6 + y * 0.8;
    x = nx + 7.13;
    y = ny - 3.71;
    freq *= 2.04;
    amp *= 0.48;
  }
  return sum;
}

export function ridgedNoise3(x: number, y: number): number {
  let sum = 0;
  let amp = 0.56;
  let freq = 1;
  for (let i = 0; i < 3; i += 1) {
    const n = 1 - Math.abs(valueNoise2d(x * freq, y * freq) * 2 - 1);
    sum += amp * n * n;
    freq *= 2.15;
    amp *= 0.45;
  }
  return sum;
}

export function formatLatLon(lat: number, lon: number): string {
  const latH = lat >= 0 ? 'N' : 'S';
  const lonH = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(3)}°${latH} ${Math.abs(lon).toFixed(3)}°${lonH}`;
}

export interface TileImageLike {
  crossOrigin: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onload: ((this: any, ev?: any) => any) | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onerror: ((this: any, ev?: any) => any) | null;
  src: string;
  naturalWidth: number;
}

export interface TileCacheEntry {
  url: string;
  img: TileImageLike;
  loaded: boolean;
  failed: boolean;
  retryCount: number;
  nextRetryAt: number;
  lastAccessAt: number;
}

export interface BoundedTileCacheOptions {
  maxEntries?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  createImage?: () => TileImageLike;
  nowMs?: () => number;
}

export class BoundedTileCache {
  static readonly MAX_ENTRIES = 160;
  static readonly MAX_RETRIES = 4;
  static readonly BASE_BACKOFF_MS = 2000;

  private readonly maxEntries: number;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly createImage: () => TileImageLike;
  private readonly nowMsFn: () => number;
  private readonly entries = new Map<string, TileCacheEntry>();

  constructor(options: BoundedTileCacheOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? BoundedTileCache.MAX_ENTRIES);
    this.maxRetries = Math.max(0, options.maxRetries ?? BoundedTileCache.MAX_RETRIES);
    this.baseBackoffMs = Math.max(0, options.baseBackoffMs ?? BoundedTileCache.BASE_BACKOFF_MS);
    this.createImage = options.createImage ?? (() => new Image());
    this.nowMsFn = options.nowMs ?? (() => Date.now());
  }

  get size(): number {
    return this.entries.size;
  }

  has(url: string): boolean {
    return this.entries.has(url);
  }

  get(url: string): TileCacheEntry | undefined {
    return this.entries.get(url);
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      entry.img.onload = null;
      entry.img.onerror = null;
      entry.img.src = '';
    }
    this.entries.clear();
  }

  private attachImage(entry: TileCacheEntry, url: string): void {
    const img = this.createImage();
    img.crossOrigin = 'anonymous';
    entry.img = img;
    entry.loaded = false;
    entry.failed = false;

    img.onload = () => {
      if (entry.img !== img) return;
      entry.loaded = true;
      entry.failed = false;
      entry.retryCount = 0;
      entry.nextRetryAt = 0;
    };

    img.onerror = () => {
      if (entry.img !== img) return;
      entry.loaded = false;
      entry.failed = true;
      const delayMs = this.baseBackoffMs * 2 ** entry.retryCount;
      entry.nextRetryAt = this.nowMsFn() + delayMs;
    };

    img.src = url;
  }

  requestTile(url: string, nowMs?: number): TileCacheEntry {
    const now = nowMs ?? this.nowMsFn();
    const existing = this.entries.get(url);
    if (existing) {
      this.entries.delete(url);
      this.entries.set(url, existing);
      existing.lastAccessAt = now;

      if (
        existing.failed &&
        !existing.loaded &&
        existing.retryCount < this.maxRetries &&
        now >= existing.nextRetryAt
      ) {
        existing.retryCount += 1;
        const oldImg = existing.img;
        oldImg.onload = null;
        oldImg.onerror = null;
        oldImg.src = '';
        this.attachImage(existing, url);
      }

      return existing;
    }

    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const evicted = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (evicted) {
        evicted.img.onload = null;
        evicted.img.onerror = null;
        evicted.img.src = '';
      }
    }

    const entry: TileCacheEntry = {
      url,
      img: undefined as unknown as TileImageLike,
      loaded: false,
      failed: false,
      retryCount: 0,
      nextRetryAt: 0,
      lastAccessAt: now,
    };
    this.entries.set(url, entry);
    this.attachImage(entry, url);
    return entry;
  }
}

export const REAL_MAP_TILE_CACHE = new BoundedTileCache();

export const RADAR_CANVAS_WIDTH = 680;
export const RADAR_CANVAS_HEIGHT = 390;
export const DEFAULT_RADAR_RANGE_KM = 35;

const ESRI_RADAR_SERVICES = [
  'Canvas/World_Dark_Gray_Base',
  'World_Shaded_Relief',
  'Canvas/World_Dark_Gray_Reference',
] as const;

export function getRadarTileLayout(geo: CircuitRadarGeography, zoomKm: 15 | 35 | 65) {
  const z = zoomKm === 15 ? 11 : zoomKm === DEFAULT_RADAR_RANGE_KM ? 10 : 9;
  const n = 2 ** z;
  const latRad = (geo.lat * Math.PI) / 180;
  const txCenter = ((geo.lon + 180) / 360) * n;
  const tyCenter = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const tilePx = (40075.016686 * Math.cos(latRad) / n) * (RADAR_CANVAS_HEIGHT * 0.47 / zoomKm);
  const halfWidthTiles = RADAR_CANVAS_WIDTH / 2 / tilePx;
  const halfHeightTiles = RADAR_CANVAS_HEIGHT / 2 / tilePx;
  const minTx = Math.floor(txCenter - halfWidthTiles) - 1;
  const maxTx = Math.ceil(txCenter + halfWidthTiles);
  const minTy = Math.max(0, Math.floor(tyCenter - halfHeightTiles) - 1);
  const maxTy = Math.min(n - 1, Math.ceil(tyCenter + halfHeightTiles));
  return { z, n, txCenter, tyCenter, tilePx, minTx, maxTx, minTy, maxTy };
}

export function getRadarTileUrl(layer: 0 | 1 | 2, z: number, ty: number, wx: number): string {
  return `https://server.arcgisonline.com/ArcGIS/rest/services/${ESRI_RADAR_SERVICES[layer]}/MapServer/tile/${z}/${ty}/${wx}`;
}

export function prewarmRadarTiles(scenarioId: string): void {
  if (typeof Image === 'undefined') return;
  const { z, n, minTx, maxTx, minTy, maxTy } = getRadarTileLayout(
    getCircuitRadarGeo(scenarioId), DEFAULT_RADAR_RANGE_KM,
  );
  for (const layer of [0, 1, 2] as const) {
    for (let ty = minTy; ty <= maxTy; ty += 1) {
      for (let tx = minTx; tx <= maxTx; tx += 1) {
        const url = getRadarTileUrl(layer, z, ty, ((tx % n) + n) % n);
        if (!REAL_MAP_TILE_CACHE.has(url)) REAL_MAP_TILE_CACHE.requestTile(url);
      }
    }
  }
}
