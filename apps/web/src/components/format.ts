import type { TyreCompound } from '@pitwall/contracts';

export const COMPOUND_META: Record<
  TyreCompound,
  { color: string; textColor: string; shortLabel: string }
> = {
  S: { color: '#E53935', textColor: '#FFFFFF', shortLabel: 'S 软胎' },
  M: { color: '#E8BC42', textColor: '#101318', shortLabel: 'M 中性' },
  H: { color: '#E4E7EC', textColor: '#101318', shortLabel: 'H 硬胎' },
  I: { color: '#3DBB78', textColor: '#101318', shortLabel: 'I 半雨' },
  W: { color: '#4E92DF', textColor: '#FFFFFF', shortLabel: 'W 全雨' },
};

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

export function formatGap(ms: number | null, lapsBehind: number, isLeader: boolean): string {
  if (isLeader) return 'LEADER';
  if (lapsBehind > 0) return `+${lapsBehind}L`;
  if (ms === null) return '--';
  return `+${(ms / 1000).toFixed(1)}s`;
}

export const FLAG_LABELS: Record<string, { label: string; tone: string }> = {
  green: { label: '绿旗 GREEN', tone: 'ok' },
  yellow: { label: '黄旗 YELLOW', tone: 'warn' },
  sc: { label: '安全车 SC', tone: 'warn' },
  vsc: { label: '虚拟安全车 VSC', tone: 'warn' },
  red: { label: '红旗 RED', tone: 'danger' },
  checkered: { label: '方格旗 FINISH', tone: 'info' },
};
