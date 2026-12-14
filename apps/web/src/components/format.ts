import type {
  CarStandingView,
  PlayerObservation,
  SegmentPerfStatus,
  TyreCliffRisk,
  TyreCompound,
  TyreThermalDisplayState,
  TyreThermalStatus,
  TyreThermalZone,
} from '@pitwall/contracts';
import { evaluateTyreThermalStatus } from '@pitwall/simulation';

export const COMPOUND_META: Record<
  TyreCompound,
  { color: string; textColor: string; shortLabel: string; letterLabel: string }
> = {
  S: { color: '#EF4444', textColor: '#FFFFFF', shortLabel: 'S 软胎', letterLabel: '软' },
  M: { color: '#EAB308', textColor: '#090B0F', shortLabel: 'M 中性', letterLabel: '中' },
  H: { color: '#E5E7EB', textColor: '#090B0F', shortLabel: 'H 硬胎', letterLabel: '硬' },
  I: { color: '#22C55E', textColor: '#090B0F', shortLabel: 'I 半雨', letterLabel: '半雨' },
  W: { color: '#38BDF8', textColor: '#090B0F', shortLabel: 'W 全雨', letterLabel: '全雨' },
};

export const SEGMENT_COLORS: Record<SegmentPerfStatus, string> = {
  purple: '#C084FC',
  green: '#34D399',
  yellow: '#EAB308',
  none: '#262B36',
};

export const CLIFF_RISK_META: Record<TyreCliffRisk, { label: string; tone: string }> = {
  low: { label: '稳定', tone: 'ok' },
  medium: { label: '衰减', tone: 'info' },
  high: { label: '临近衰减', tone: 'warn' },
  cliff: { label: '严重衰减', tone: 'danger' },
};

export const THERMAL_ZONE_META: Record<TyreThermalZone, { label: string; tone: string }> = {
  cold: { label: '偏冷', tone: 'info' },
  optimal: { label: '理想', tone: 'ok' },
  hot: { label: '过热', tone: 'danger' },
};

export const THERMAL_DISPLAY_META: Record<
  TyreThermalDisplayState,
  { badge: string; tone: 'cold' | 'warming' | 'optimal' | 'hot' }
> = {
  cold: { badge: '偏冷', tone: 'cold' },
  warming: { badge: '升温中', tone: 'warming' },
  optimal: { badge: '理想', tone: 'optimal' },
  hot: { badge: '过热', tone: 'hot' },
};

export function getCarThermalStatus(
  car: CarStandingView,
  observation: PlayerObservation,
): TyreThermalStatus {
  const spec = observation.compounds[car.tyreCompound];
  return evaluateTyreThermalStatus({
    temperatureNorm: car.tyreTemperatureNorm,
    tyreAgeLaps: car.tyreAgeLaps,
    isOutLap: car.isOutLap,
    spec,
    paceMode: car.paceMode,
    avgWetness: observation.track.avgWetness,
    trackTempC: observation.weather.trackTempC,
    racePhase: observation.phase,
  });
}

export function formatThermalImpactShort(status: TyreThermalStatus): string | null {
  const sec = (status.lapTimePenaltyMs / 1000).toFixed(1);
  if (status.state === 'cold') {
    return status.lapTimePenaltyMs >= 50 ? `慢 +${sec}s/圈` : '慢 <0.1s/圈';
  }
  if (status.state === 'hot') {
    const paceStr = status.lapTimePenaltyMs >= 50 ? `慢 +${sec}s/圈` : '慢 <0.1s/圈';
    return status.overheatWearExtraPct > 0
      ? `${paceStr} · 磨损+${status.overheatWearExtraPct}%`
      : paceStr;
  }
  if (status.state === 'warming') {
    return status.lapTimePenaltyMs >= 50 ? `出站慢 +${sec}s/圈` : '即将入窗';
  }
  return null;
}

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
