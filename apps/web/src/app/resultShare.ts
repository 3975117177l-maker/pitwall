import type { CarStandingView, GameDifficulty, PlayerObservation } from '@pitwall/contracts';
import { COMPOUND_META, formatRaceClock } from '../components/format.js';

export interface ShareReportBundle {
  plainText: string;
  svgCard: string;
  fileName: string;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function formatSharePosition(position: number, status?: CarStandingView['status']): string {
  return `P${position}${status === 'retired' ? ' · DNF' : ''}`;
}

export function buildShareReport(
  observation: PlayerObservation,
  seed: number,
  difficulty: GameDifficulty,
): ShareReportBundle {
  const summary = observation.summary;
  const playerIds =
    observation.playerDriverIds && observation.playerDriverIds.length >= 2
      ? observation.playerDriverIds
      : observation.cars.filter((c) => c.isPlayer).map((c) => c.driverId);
  const playerCars = playerIds
    .map((id) => observation.cars.find((c) => c.driverId === id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  const ref = summary?.referenceComparison;
  const playerPoints = summary?.playerPoints ?? 0;
  const refPoints = ref?.playerTeamPoints;
  const pointsDelta = refPoints !== undefined ? playerPoints - refPoints : null;

  const stintsByDriver = (driverId: string): string => {
    const segs = observation.liveTelemetry.stints
      .filter((s) => s.driverId === driverId)
      .map((s) => `${s.compound}(L${s.startLap}-${s.endLap})`);
    return segs.length > 0 ? segs.join(' → ') : '—';
  };

  const carLines = playerCars.map((c, idx) => {
    const slot = idx === 0 ? 'A' : 'B';
    const refPos = ref?.driverFinishPositions?.[c.driverId];
    const refPart = refPos !== undefined ? `（参考 P${refPos}）` : ref && c.status === 'retired' ? '（参考 —）' : '';
    return `- [${slot}] ${c.driverCode}：${formatSharePosition(c.position, c.status)}${refPart} · ${c.pitStops}停 · 胎段 ${stintsByDriver(c.driverId)}`;
  });

  const deltaText =
    pointsDelta !== null
      ? `（对比参考 ${refPoints} 分：${pointsDelta >= 0 ? '+' : ''}${pointsDelta} 分）`
      : '';
  const modeLabel = difficulty === 'pro' ? '专业模式' : '休闲模式';
  const provenanceLabel = observation.synthetic
    ? '原创合成赛事'
    : observation.licenseStatus === 'licensed'
      ? '历史经典赛事（模拟策略推演）'
      : '历史参考原型（非官方遥测）';

  const plainText = [
    `【Pitwall 策略墙战报】${observation.scenarioTitle}`,
    `模式：${modeLabel} · 种子：#${seed} · 完赛：第 ${summary?.completedLeaderLaps ?? observation.leaderLap}/${observation.scheduledLaps} 圈 · 净赛时 ${formatRaceClock(observation.raceClock.elapsedMs)}`,
    `分站冠军：${summary?.winnerName ?? '—'} · 我方总积分：${playerPoints} 分${deltaText}`,
    ...carLines,
    ...(ref?.keyMoments?.slice(0, 2).map((m: string) => `亮点：${m}`) ?? []),
    `说明：${provenanceLabel} · Pitwall V0.6`,
  ].join('\n');

  // Build crisp 760x400 SVG share card (dark pitwall theme, zero external fonts/images)
  const carA = playerCars[0];
  const carB = playerCars[1];
  const refPosA = carA ? ref?.driverFinishPositions?.[carA.driverId] : undefined;
  const refPosB = carB ? ref?.driverFinishPositions?.[carB.driverId] : undefined;
  const badgeColorA = carA ? COMPOUND_META[carA.tyreCompound].color : '#EAB308';
  const badgeColorB = carB ? COMPOUND_META[carB.tyreCompound].color : '#EF4444';
  const deltaColor =
    pointsDelta === null ? '#94A3B8' : pointsDelta >= 0 ? '#34D399' : '#FB923C';

  const svgCard = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="760" height="400" viewBox="0 0 760 400">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#090a0c"/>
      <stop offset="100%" stop-color="#16191e"/>
    </linearGradient>
  </defs>
  <rect width="760" height="400" rx="14" fill="url(#bg)" stroke="#2A3346" stroke-width="2"/>
  <rect x="0" y="0" width="760" height="5" fill="#e10600"/>
  <text x="28" y="40" fill="#94A3B8" font-family="system-ui, -apple-system, sans-serif" font-size="13" font-weight="700">PITWALL 策略墙 · 赛后策略复盘战报</text>
  <text x="732" y="40" text-anchor="end" fill="#64748B" font-family="ui-monospace, monospace" font-size="12">${escapeXml(modeLabel)} · SEED #${seed}</text>

  <text x="28" y="76" fill="#F8FAFC" font-family="system-ui, -apple-system, sans-serif" font-size="24" font-weight="800">${escapeXml(observation.scenarioTitle)}</text>
  <text x="28" y="100" fill="#94A3B8" font-family="system-ui, -apple-system, sans-serif" font-size="13">冠军：${escapeXml(summary?.winnerName ?? '—')} · 第 ${summary?.completedLeaderLaps ?? observation.leaderLap}/${observation.scheduledLaps} 圈 · 净赛时 ${escapeXml(formatRaceClock(observation.raceClock.elapsedMs))}</text>

  <!-- Team Points Comparison Hero -->
  <rect x="28" y="118" width="704" height="72" rx="8" fill="#16191e" stroke="#263042"/>
  <text x="48" y="142" fill="#94A3B8" font-family="system-ui, -apple-system, sans-serif" font-size="12">我方双车总积分</text>
  <text x="48" y="176" fill="#F8FAFC" font-family="ui-monospace, monospace" font-size="30" font-weight="800">${playerPoints} 分</text>
  <text x="270" y="142" fill="#94A3B8" font-family="system-ui, -apple-system, sans-serif" font-size="12">历史 / 参考基准对比</text>
  <text x="270" y="174" fill="${deltaColor}" font-family="ui-monospace, monospace" font-size="22" font-weight="800">${pointsDelta !== null ? `${pointsDelta >= 0 ? '+' : ''}${pointsDelta} 分（基准 ${refPoints} 分）` : '合成赛事独立计分'}</text>

  <!-- Car A & Car B Cards -->
  <rect x="28" y="206" width="342" height="114" rx="8" fill="#16191e" stroke="#263042"/>
  <rect x="28" y="206" width="4" height="114" rx="2" fill="${badgeColorA}"/>
  <text x="46" y="232" fill="#F8FAFC" font-family="system-ui, -apple-system, sans-serif" font-size="16" font-weight="800">A · ${escapeXml(carA?.driverCode ?? '—')}  ${carA ? formatSharePosition(carA.position, carA.status) : '—'}</text>
  <text x="352" y="232" text-anchor="end" fill="#94A3B8" font-family="ui-monospace, monospace" font-size="12">${refPosA !== undefined ? `参考 P${refPosA}` : ref && carA?.status === 'retired' ? '参考 —' : `${carA?.pitStops ?? 0} 停`}</text>
  <text x="46" y="258" fill="#CBD5E1" font-family="ui-monospace, monospace" font-size="12">停站：${carA?.pitStops ?? 0} 次 · 最终胎 ${escapeXml(carA?.tyreCompound ?? '-')}</text>
  <text x="46" y="286" fill="#94A3B8" font-family="ui-monospace, monospace" font-size="11">胎段：${escapeXml(carA ? stintsByDriver(carA.driverId).slice(0, 38) : '—')}</text>

  <rect x="390" y="206" width="342" height="114" rx="8" fill="#16191e" stroke="#263042"/>
  <rect x="390" y="206" width="4" height="114" rx="2" fill="${badgeColorB}"/>
  <text x="408" y="232" fill="#F8FAFC" font-family="system-ui, -apple-system, sans-serif" font-size="16" font-weight="800">B · ${escapeXml(carB?.driverCode ?? '—')}  ${carB ? formatSharePosition(carB.position, carB.status) : '—'}</text>
  <text x="714" y="232" text-anchor="end" fill="#94A3B8" font-family="ui-monospace, monospace" font-size="12">${refPosB !== undefined ? `参考 P${refPosB}` : ref && carB?.status === 'retired' ? '参考 —' : `${carB?.pitStops ?? 0} 停`}</text>
  <text x="408" y="258" fill="#CBD5E1" font-family="ui-monospace, monospace" font-size="12">停站：${carB?.pitStops ?? 0} 次 · 最终胎 ${escapeXml(carB?.tyreCompound ?? '-')}</text>
  <text x="408" y="286" fill="#94A3B8" font-family="ui-monospace, monospace" font-size="11">胎段：${escapeXml(carB ? stintsByDriver(carB.driverId).slice(0, 38) : '—')}</text>

  <!-- Footer -->
  <text x="28" y="354" fill="#CBD5E1" font-family="system-ui, -apple-system, sans-serif" font-size="12">${escapeXml(ref?.keyMoments?.[0]?.slice(0, 62) ?? '双车策略模拟复盘完成')}</text>
  <text x="28" y="378" fill="#64748B" font-family="system-ui, -apple-system, sans-serif" font-size="11">${escapeXml(provenanceLabel)} · 仅含公开赛果摘要，无未授权遥测或个人数据</text>
</svg>`;

  const safeId = observation.scenarioId.replace(/[^a-zA-Z0-9_-]/g, '');
  return {
    plainText,
    svgCard,
    fileName: `pitwall-${safeId}-seed${seed}.svg`,
  };
}

/** Rasterize the self-contained card at twice its native dimensions. */
export async function rasterizeShareCard(svg: string): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Unable to load share card'));
      image.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth * 2;
    canvas.height = image.naturalHeight * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx || !canvas.width || !canvas.height) throw new Error('Canvas unavailable');
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('PNG encoding failed'));
      }, 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
