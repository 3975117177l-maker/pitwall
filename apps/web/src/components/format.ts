import type {
  SegmentPerfStatus,
  TyreCliffRisk,
  TyreCompound,
  TyreThermalZone,
} from '@pitwall/contracts';

export const COMPOUND_META: Record<
  TyreCompound,
  { color: string; textColor: string; shortLabel: string; letterLabel: string }
> = {
  S: { color: '#E53935', textColor: '#FFFFFF', shortLabel: 'S 软胎', letterLabel: '软' },
  M: { color: '#E8BC42', textColor: '#101318', shortLabel: 'M 中性', letterLabel: '中' },
  H: { color: '#E4E7EC', textColor: '#101318', shortLabel: 'H 硬胎', letterLabel: '硬' },
  I: { color: '#3DBB78', textColor: '#101318', shortLabel: 'I 半雨', letterLabel: '半雨' },
  W: { color: '#4E92DF', textColor: '#FFFFFF', shortLabel: 'W 全雨', letterLabel: '全雨' },
};

export const SEGMENT_COLORS: Record<SegmentPerfStatus, string> = {
  purple: '#C89BFF',
  green: '#51D995',
  yellow: '#F4CB59',
  none: '#343D4B',
};

export const CLIFF_RISK_META: Record<TyreCliffRisk, { label: string; tone: string }> = {
  low: { label: '稳定', tone: 'ok' },
  medium: { label: '衰减', tone: 'info' },
  high: { label: '临近衰减', tone: 'warn' },
  cliff: { label: '严重衰减', tone: 'danger' },
};

export const THERMAL_ZONE_META: Record<TyreThermalZone, { label: string; tone: string }> = {
  cold: { label: '胎温偏低', tone: 'info' },
  optimal: { label: '胎温理想', tone: 'ok' },
  hot: { label: '胎温过热', tone: 'danger' },
};

export function formatThermalZoneLabel(tempNorm: number): { zone: TyreThermalZone; label: string; tone: string } {
  const zone: TyreThermalZone = tempNorm < 0.92 ? 'cold' : tempNorm <= 1.05 ? 'optimal' : 'hot';
  return { zone, ...THERMAL_ZONE_META[zone] };
}

export function formatRaceClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatLapTime(ms: number | null): string {
  if (ms === null || ms <= 0) return '--:--.--';
  const totalSeconds = ms / 1000;
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toFixed(2).padStart(5, '0')}`;
}

export function formatSectorTime(ms: number | null): string {
  if (ms === null || ms <= 0) return '--.-';
  return (ms / 1000).toFixed(1);
}

export function formatGap(ms: number | null, lapsBehind: number, isLeader: boolean): string {
  if (isLeader) return 'LDR';
  if (lapsBehind > 0) return `+${lapsBehind}L`;
  if (ms === null) return '—';
  return `+${(ms / 1000).toFixed(1)}`;
}

export function formatInterval(ms: number | null, isLeader: boolean): string {
  if (isLeader || ms === null) return '—';
  return `+${(ms / 1000).toFixed(1)}`;
}

export function formatDelta(delta: number): { text: string; tone: 'up' | 'down' | 'flat' } {
  if (delta > 0) return { text: `▲${delta}`, tone: 'up' };
  if (delta < 0) return { text: `▼${Math.abs(delta)}`, tone: 'down' };
  return { text: '—', tone: 'flat' };
}

export const FLAG_LABELS: Record<string, { label: string; tone: string }> = {
  green: { label: '绿旗 GREEN', tone: 'ok' },
  yellow: { label: '黄旗 YELLOW', tone: 'warn' },
  sc: { label: '安全车 SC', tone: 'warn' },
  vsc: { label: '虚拟安全车 VSC', tone: 'warn' },
  red: { label: '红旗 RED', tone: 'danger' },
  checkered: { label: '方格旗 FINISH', tone: 'info' },
};
