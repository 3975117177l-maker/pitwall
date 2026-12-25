import type { CarStandingView, PlayerObservation, TyreCompound } from '@pitwall/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../styles/pitwall/fui-overlays.css';
import {
  BRAKING_DURATION_SEC,
  PIT_LIMITER_PX_PER_SEC,
  canBrake,
  getReleaseEvasion,
  stepPitTraffic,
  type PitEvasion,
  type PitPhase,
  type PitTraffic,
} from '../app/pitStopPhysics.js';
import { COMPOUND_META } from './format.js';

interface PitStopOverlayModalProps {
  open: boolean;
  floating?: boolean;
  observation: PlayerObservation;
  playerDriverIds: [string, string];
  selectedDriverId: string;
  preferredPitDriverId?: string | null;
  selectedCompounds: Record<string, TyreCompound>;
  autoPopupEnabled: boolean;
  manualPitMode: boolean;
  waitingManualRelease: boolean;
  soundEnabled?: boolean;
  onToggleAutoPopup: () => void;
  onToggleManualPitMode: () => void;
  onManualRelease: (result: {
    driverId: string;
    serviceMs: number;
    unsafeRelease: boolean;
    pitStops: number;
  }) => void;
  onClose: () => void;
}

type WheelId = 'FL' | 'FR' | 'RR' | 'RL';

interface SweetZone {
  start: number;
  width: number;
}

interface WheelRecord {
  status: 'wait' | 'active' | 'done';
  /** Realistic concurrent F1 wheel-crew time (~1.82-1.92s bullseye, ~2.08-2.28s good, ~2.80s+ over) */
  sec: number | null;
  quality: 'PERFECT' | 'GOOD' | 'OVER' | null;
  pullPx: number;
  retryPenaltySec: number;
  zone: SweetZone;
}

interface PitResultSummary {
  totalSec: number;
  crewMaxSec: number;
  bottleneckWheel: WheelId;
  brakeLabel: string;
  brakePenaltySec: number;
  wheelTimes: Record<WheelId, number>;
  releaseReactMs: number;
  unsafe: boolean;
  grade: string;
  isNewPb: boolean;
}

const WHEEL_ORDER: WheelId[] = ['FL', 'FR', 'RR', 'RL'];
const WHEEL_LABELS: Record<WheelId, string> = {
  FL: '左前 FL',
  FR: '右前 FR',
  RR: '右后 RR',
  RL: '左后 RL',
};
const PB_STORAGE_KEY = 'pitwall_pitstop_pb_sec_v4';

const CAR_W = 206;
const CAR_H = 96;
const BOX_CENTER_X = 370;
const BOX_CENTER_Y = 128;
const FAST_LANE_Y = 248;

// Comfortable readable F1 air-gun charge rate (118%/s) + 17% random green zone with 5% inner bullseye
const GUN_CHARGE_PCT_PER_SEC = 118;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function evalCubicBezier(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number],
  tRaw: number,
): { x: number; y: number; angleDeg: number } {
  const t = clamp(tRaw, 0, 1);
  const mt = 1 - t;
  const x = mt * mt * mt * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t * t * t * p3[0];
  const y = mt * mt * mt * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t * t * t * p3[1];
  const dx = 3 * mt * mt * (p1[0] - p0[0]) + 6 * mt * t * (p2[0] - p1[0]) + 3 * t * t * (p3[0] - p2[0]);
  const dy = 3 * mt * mt * (p1[1] - p0[1]) + 6 * mt * t * (p2[1] - p1[1]) + 3 * t * t * (p3[1] - p2[1]);
  const angleDeg = Math.hypot(dx, dy) > 0.001 ? (Math.atan2(dy, dx) * 180) / Math.PI : 0;
  return { x, y, angleDeg };
}

function easeInCubic(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * u;
}

/** Generate 4 challenging, non-repetitive 15%-wide random sweet spots (between 34%..79%) */
function rollRandomWheelZones(): Record<WheelId, SweetZone> {
  let prev = 52;
  const pick = (): SweetZone => {
    let start = 34 + Math.floor(Math.random() * 44); // 34..77
    if (Math.abs(start - prev) < 15) {
      start = prev > 55 ? 34 + Math.floor(Math.random() * 14) : 62 + Math.floor(Math.random() * 16);
    }
    prev = start;
    return { start, width: 17 };
  };
  return { FL: pick(), FR: pick(), RR: pick(), RL: pick() };
}

function rollBrakeZone(): SweetZone {
  return { start: 64 + Math.floor(Math.random() * 14), width: 18 };
}

export type PitSfxKind = 'brake' | 'gun_start' | 'gun_lock' | 'gun_over' | 'drop' | 'go' | 'unsafe';

export class PitSfxPlayer {
  private ctx: AudioContext | null = null;
  private readonly getAudioContextCtor: () => typeof AudioContext | undefined;

  constructor(getAudioContextCtor?: () => typeof AudioContext | undefined) {
    this.getAudioContextCtor =
      getAudioContextCtor ??
      (() => {
        if (typeof window === 'undefined') return undefined;
        return (
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        );
      });
  }

  play(kind: PitSfxKind, enabled = true): void {
    if (!enabled) return;
    try {
      if (!this.ctx || this.ctx.state === 'closed') {
        const AudioCtx = this.getAudioContextCtor();
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
      }
      const ctx = this.ctx;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      if (kind === 'gun_start') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(1060, now);
        osc.frequency.exponentialRampToValueAtTime(2150, now + 0.11);
        gain.gain.setValueAtTime(0.055, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
        osc.start(now);
        osc.stop(now + 0.13);
      } else if (kind === 'gun_lock') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1780, now);
        osc.frequency.setValueAtTime(2440, now + 0.045);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        osc.start(now);
        osc.stop(now + 0.11);
      } else if (kind === 'gun_over') {
        osc.type = 'square';
        osc.frequency.setValueAtTime(210, now);
        osc.frequency.setValueAtTime(150, now + 0.07);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        osc.start(now);
        osc.stop(now + 0.16);
      } else if (kind === 'brake') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(420, now);
        osc.frequency.exponentialRampToValueAtTime(125, now + 0.14);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        osc.start(now);
        osc.stop(now + 0.15);
      } else if (kind === 'drop') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(120, now);
        osc.frequency.exponentialRampToValueAtTime(46, now + 0.12);
        gain.gain.setValueAtTime(0.11, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        osc.start(now);
        osc.stop(now + 0.14);
      } else if (kind === 'go') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(260, now);
        osc.frequency.exponentialRampToValueAtTime(660, now + 0.24);
        gain.gain.setValueAtTime(0.075, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.start(now);
        osc.stop(now + 0.28);
      } else {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(190, now);
        osc.frequency.setValueAtTime(145, now + 0.12);
        gain.gain.setValueAtTime(0.1, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.start(now);
        osc.stop(now + 0.28);
      }
      osc.onended = () => {
        try {
          osc.disconnect();
        } catch {
          // Ignore disconnect errors
        }
        try {
          gain.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      };
    } catch {
      // Ignore audio errors
    }
  }

  reset(): void {
    this.ctx = null;
  }
}

export const pitSfxPlayer = new PitSfxPlayer();

export function resetPitSfxForTests(): void {
  pitSfxPlayer.reset();
}

function readPbSec(): number | null {
  try {
    const raw = window.localStorage.getItem(PB_STORAGE_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 1.6 && n < 20 ? n : null;
  } catch {
    return null;
  }
}

function makeFreshWheels(): Record<WheelId, WheelRecord> {
  const zones = rollRandomWheelZones();
  return {
    FL: { status: 'wait', sec: null, quality: null, pullPx: 0, retryPenaltySec: 0, zone: zones.FL },
    FR: { status: 'wait', sec: null, quality: null, pullPx: 0, retryPenaltySec: 0, zone: zones.FR },
    RR: { status: 'wait', sec: null, quality: null, pullPx: 0, retryPenaltySec: 0, zone: zones.RR },
    RL: { status: 'wait', sec: null, quality: null, pullPx: 0, retryPenaltySec: 0, zone: zones.RL },
  };
}

export function PitStopOverlayModal({
  open,
  floating = false,
  observation,
  playerDriverIds,
  selectedDriverId,
  preferredPitDriverId = null,
  selectedCompounds,
  autoPopupEnabled,
  manualPitMode,
  waitingManualRelease,
  soundEnabled = true,
  onToggleAutoPopup,
  onToggleManualPitMode,
  onManualRelease,
  onClose,
}: PitStopOverlayModalProps) {
  const [expanded, setExpanded] = useState(false);
  const [phase, setPhase] = useState<PitPhase>('idle');
  const [practiceCompound, setPracticeCompound] = useState<TyreCompound>('S');

  const [approachU, setApproachU] = useState(0);
  const [stopOffsetPx, setStopOffsetPx] = useState(0);
  const [brakeZone, setBrakeZone] = useState<SweetZone>(() => rollBrakeZone());
  const [exitU, setExitU] = useState(0);
  const [jackLift, setJackLift] = useState(0);
  const [traffic, setTraffic] = useState<PitTraffic>({
    x: -220, speed: PIT_LIMITER_PX_PER_SEC, yOffset: 0, evading: 'none',
  });
  const trafficX = traffic.x;
  const brakeMotionRef = useRef({ startU: 0, elapsedSec: 0 });
  const releaseEvasionRef = useRef<PitEvasion>('none');

  const [activeWheelIdx, setActiveWheelIdx] = useState(0);
  const [wheels, setWheels] = useState<Record<WheelId, WheelRecord>>(makeFreshWheels);
  const [torquePct, setTorquePct] = useState(0);
  const [holdingGun, setHoldingGun] = useState(false);
  const [statusNotice, setStatusNotice] = useState('点击开始或等赛车进站开始换胎');
  const [crewEstSec, setCrewEstSec] = useState(0);
  const [result, setResult] = useState<PitResultSummary | null>(null);
  const [pbSec, setPbSec] = useState<number | null>(() => readPbSec());
  const [isPractice, setIsPractice] = useState(false);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const holdingGunRef = useRef(holdingGun);
  holdingGunRef.current = holdingGun;
  const activeIdxRef = useRef(activeWheelIdx);
  activeIdxRef.current = activeWheelIdx;
  const wheelsRef = useRef(wheels);
  wheelsRef.current = wheels;
  const brakeZoneRef = useRef(brakeZone);
  brakeZoneRef.current = brakeZone;
  const approachURef = useRef(approachU);
  approachURef.current = approachU;
  const torquePctRef = useRef(torquePct);
  torquePctRef.current = torquePct;
  const exitURef = useRef(exitU);
  exitURef.current = exitU;
  const jackLiftRef = useRef(jackLift);
  jackLiftRef.current = jackLift;
  const trafficRef = useRef(traffic);
  const trafficConflictRef = useRef(false);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const releaseEnteredAtRef = useRef<number>(0);

  const setPhaseSync = useCallback((next: PitPhase) => {
    if (next === 'release') {
      releaseEnteredAtRef.current = performance.now();
    }
    phaseRef.current = next;
    setPhase(next);
  }, []);
  const setApproachUSync = useCallback((next: number) => {
    approachURef.current = next;
    setApproachU(next);
  }, []);
  const setTorquePctSync = useCallback((next: number) => {
    torquePctRef.current = next;
    setTorquePct(next);
  }, []);
  const setExitUSync = useCallback((next: number) => {
    exitURef.current = next;
    setExitU(next);
  }, []);
  const setJackLiftSync = useCallback((next: number) => {
    jackLiftRef.current = next;
    setJackLift(next);
  }, []);
  const setTrafficSync = useCallback((next: PitTraffic) => {
    trafficRef.current = next;
    trafficConflictRef.current = next.x > 250 && next.x < 530;
    setTraffic(next);
  }, []);
  const setWheelsSync = useCallback((next: Record<WheelId, WheelRecord>) => {
    wheelsRef.current = next;
    setWheels(next);
  }, []);
  const setActiveWheelIdxSync = useCallback((next: number) => {
    activeIdxRef.current = next;
    setActiveWheelIdx(next);
  }, []);
  const setHoldingGunSync = useCallback((next: boolean) => {
    holdingGunRef.current = next;
    setHoldingGun(next);
  }, []);
  const setBrakeZoneSync = useCallback((next: SweetZone) => {
    brakeZoneRef.current = next;
    setBrakeZone(next);
  }, []);

  const holdStartRef = useRef<number>(0);
  const releaseReadyAtRef = useRef<number | null>(null);
  const brakeStatsRef = useRef({ label: '完美压线', penaltySec: 0 });
  const wheelTimesRef = useRef<Record<WheelId, number>>({ FL: 2.15, FR: 2.15, RR: 2.15, RL: 2.15 });
  const liveStopCompoundsRef = useRef<{
    driverId: string;
    pitStops: number;
    oldCompound: TyreCompound;
  } | null>(null);
  const activeLiveStopKeyRef = useRef<string | null>(null);

  const playerPitCars = playerDriverIds
    .map((id) => observation.cars.find((c) => c.driverId === id))
    .filter((c): c is CarStandingView => Boolean(c && c.path !== 'track'));
  const preferredPitCar = preferredPitDriverId
    ? playerPitCars.find((c) => c.driverId === preferredPitDriverId) ?? null
    : null;
  const activePitCar =
    preferredPitCar ??
    playerPitCars.find((c) => c.path !== 'pit_exit') ??
    playerPitCars[0] ??
    null;

  const isLiveStop = Boolean(activePitCar);
  const waitingAtEntry = activePitCar?.path === 'pit_entry' && !waitingManualRelease;
  // Respect manualPitMode in BOTH practice AND live race! Switching to Auto hands control to AI crew seamlessly!
  const isInteractive = manualPitMode && (isPractice || isLiveStop || waitingManualRelease);

  useEffect(() => {
    if (isLiveStop && activePitCar && activePitCar.path !== 'pit_exit') {
      liveStopCompoundsRef.current = {
        driverId: activePitCar.driverId,
        pitStops: activePitCar.pitStops,
        oldCompound: activePitCar.tyreCompound,
      };
    }
  }, [
    isLiveStop,
    activePitCar?.driverId,
    activePitCar?.path,
    activePitCar?.pitStops,
    activePitCar?.tyreCompound,
  ]);

  const startChallenge = useCallback(() => {
    if (isLiveStop) return;
    const bz = rollBrakeZone();
    const fresh = makeFreshWheels();
    setIsPractice(true);
    setResult(null);
    setBrakeZoneSync(bz);
    setStopOffsetPx(0);
    setApproachUSync(0);
    setExitUSync(0);
    setJackLiftSync(0);
    setActiveWheelIdxSync(0);
    setWheelsSync(fresh);
    setTorquePctSync(0);
    setHoldingGunSync(false);
    setCrewEstSec(0);
    releaseEvasionRef.current = 'none';
    setTrafficSync({ x: -260, speed: PIT_LIMITER_PX_PER_SEC, yOffset: 0, evading: 'none' });
    releaseReadyAtRef.current = null;
    brakeStatsRef.current = { label: '完美压线 (+0.00s)', penaltySec: 0 };
    wheelTimesRef.current = { FL: 2.15, FR: 2.15, RR: 2.15, RL: 2.15 };
    setStatusNotice(
      manualPitMode
        ? `步骤 1/3 · 指针进入绿区（${bz.start}%–${bz.start + bz.width}%）点击刹停`
        : '自动换胎中…',
    );
    setPhaseSync('approach');
  }, [
    isLiveStop,
    manualPitMode,
    setActiveWheelIdxSync,
    setApproachUSync,
    setBrakeZoneSync,
    setExitUSync,
    setHoldingGunSync,
    setJackLiftSync,
    setPhaseSync,
    setTorquePctSync,
    setTrafficSync,
    setWheelsSync,
  ]);

  // Sync live simulation pit stop seamlessly
  useEffect(() => {
    if (!open) {
      activeLiveStopKeyRef.current = null;
      setIsPractice(false);
      setPhaseSync('idle');
      return;
    }
    if (!isLiveStop) return;
    setIsPractice(false);
    if (activePitCar && activePitCar.path !== 'pit_exit') {
      const liveStopKey = `${activePitCar.driverId}:${activePitCar.pitStops}`;
      if (activeLiveStopKeyRef.current !== liveStopKey) {
        activeLiveStopKeyRef.current = liveStopKey;
        setResult(null);
        setHoldingGunSync(false);
        setTorquePctSync(0);
        setActiveWheelIdxSync(0);
        setStopOffsetPx(0);
        setCrewEstSec(0);
        releaseEvasionRef.current = 'none';
        releaseReadyAtRef.current = null;
        brakeStatsRef.current = { label: '完美压线 (+0.00s)', penaltySec: 0 };
        wheelTimesRef.current = { FL: 2.15, FR: 2.15, RR: 2.15, RL: 2.15 };
        setPhaseSync('idle');
      }
    }
    if (waitingAtEntry) {
      setJackLiftSync(0);
      setPhaseSync('idle');
      return;
    }
    if (waitingManualRelease || activePitCar?.path === 'pit_lane' || activePitCar?.path === 'pit_box') {
      if (phaseRef.current !== 'idle') return;
      const bz = rollBrakeZone();
      setBrakeZoneSync(bz);
      setApproachUSync(0);
      setStopOffsetPx(0);
      setExitUSync(0);
      setJackLiftSync(0);
      setWheelsSync(makeFreshWheels());
      setCrewEstSec(0);
      setStatusNotice(
        manualPitMode
          ? `实赛进站！步骤 1/3 · 指针进绿区（${bz.start}%–${bz.start + bz.width}%）点击刹停`
          : '自动换胎中…',
      );
      setPhaseSync('approach');
    } else if (activePitCar?.path === 'pit_exit' && phaseRef.current === 'idle') {
      releaseEvasionRef.current = 'none';
      setExitUSync(0);
      setPhaseSync('exit');
    }
  }, [
    open,
    isLiveStop,
    waitingManualRelease,
    waitingAtEntry,
    manualPitMode,
    activePitCar?.driverId,
    activePitCar?.pitStops,
    activePitCar?.path,
    setActiveWheelIdxSync,
    setApproachUSync,
    setBrakeZoneSync,
    setExitUSync,
    setHoldingGunSync,
    setJackLiftSync,
    setPhaseSync,
    setTorquePctSync,
    setWheelsSync,
  ]);

  const beginBraking = useCallback((automatic: boolean) => {
    pitSfxPlayer.play('brake', soundEnabledRef.current);

    const bz = brakeZoneRef.current;
    const pct = approachURef.current * 100;
    let penalty = 0;
    let label = '完美压线 (+0.00s)';
    let offset = 0;
    if (automatic) {
      label = 'AI 压线刹停 (+0.00s)';
    } else if (pct >= 100) {
      penalty = 0.45;
      label = '冲过停位线 (+0.45s)';
      offset = 18;
    } else if (pct >= bz.start && pct <= bz.start + bz.width) {
      penalty = 0;
      label = '完美压线 (+0.00s)';
      offset = 0;
    } else if (pct < bz.start) {
      const diff = bz.start - pct;
      penalty = diff < 14 ? 0.16 : 0.34;
      label = diff < 14 ? '略微偏早 (+0.16s)' : '刹停偏早 (+0.34s)';
      offset = diff < 14 ? -10 : -17;
    } else {
      penalty = 0.32;
      label = '冲过停位线 (+0.32s)';
      offset = 14;
    }
    brakeStatsRef.current = { label, penaltySec: penalty };
    setStopOffsetPx(offset);

    brakeMotionRef.current = { startU: approachURef.current, elapsedSec: 0 };
    setCrewEstSec(penalty);
    setStatusNotice(`${label} · 刹停中… 等待赛车停稳`);
    setPhaseSync('braking');
  }, [setPhaseSync]);

  const triggerBrake = useCallback(() => {
    if (waitingAtEntry || !isInteractive || !canBrake(phaseRef.current, approachURef.current)) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    beginBraking(false);
  }, [beginBraking, isInteractive, waitingAtEntry]);

  // Step 2: Challenging Realistic F1 Scoring (~2.1-2.2s average, ~1.82-1.92s pro bullseye!)
  const commitWheelRelease = useCallback((finalTorque: number) => {
    if (phaseRef.current !== 'torque') return;
    setHoldingGunSync(false);
    const idx = activeIdxRef.current;
    const wId = WHEEL_ORDER[idx]!;
    const curRec = wheelsRef.current[wId];
    const zone = curRec.zone;
    const zEnd = zone.start + zone.width;

    // Released before green zone -> gun re-grip retry (+0.22s penalty on this corner)
    if (finalTorque < zone.start - 2) {
      const curWheels = wheelsRef.current;
      setWheelsSync({
        ...curWheels,
        [wId]: { ...curWheels[wId], retryPenaltySec: curWheels[wId].retryPenaltySec + 0.22 },
      });
      setStatusNotice(
        `${WHEEL_LABELS[wId]} 扭矩不足（${Math.round(finalTorque)}% < ${zone.start}%），重新拧紧（+0.22s）`,
      );
      return;
    }

    const center = zone.start + zone.width * 0.5;
    const distFromCenter = Math.abs(finalTorque - center);
    const halfW = zone.width * 0.5; // 7.5%

    let quality: 'PERFECT' | 'GOOD' | 'OVER';
    let cornerBaseSec: number;
    if (finalTorque > zEnd + 2) {
      // Over-torqued past green zone -> realistic wheel-nut jam (2.72s - 3.12s)
      quality = 'OVER';
      cornerBaseSec = 2.72 + clamp((finalTorque - zEnd) / 24, 0, 0.42);
    } else if (distFromCenter <= 2.6) {
      // Inner 5% bullseye core -> World-class 1.82s - 1.94s!
      quality = 'PERFECT';
      cornerBaseSec = 1.82 + (distFromCenter / 2.6) * 0.12;
    } else {
      // Regular green zone -> Authentic modern F1 average 2.04s - 2.30s!
      quality = 'GOOD';
      cornerBaseSec = 2.04 + clamp((distFromCenter - 2.6) / Math.max(1, halfW - 2.2), 0, 1) * 0.26;
    }

    const finalWheelSec = Number((cornerBaseSec + curRec.retryPenaltySec).toFixed(2));
    wheelTimesRef.current[wId] = finalWheelSec;
    pitSfxPlayer.play(quality === 'OVER' ? 'gun_over' : 'gun_lock', soundEnabledRef.current);

    const nextIdx = idx + 1;
    const curWheels = wheelsRef.current;
    const nextWheels: Record<WheelId, WheelRecord> = { ...curWheels };
    nextWheels[wId] = { ...curWheels[wId], status: 'done', sec: finalWheelSec, quality, pullPx: 0 };
    if (nextIdx < WHEEL_ORDER.length) {
      const nextWId = WHEEL_ORDER[nextIdx]!;
      nextWheels[nextWId] = { ...curWheels[nextWId], status: 'active', pullPx: 14 };
    }
    setWheelsSync(nextWheels);
    setTorquePctSync(0);

    const lockedSecs = WHEEL_ORDER.slice(0, nextIdx).map((id) => wheelTimesRef.current[id]);
    const currentCrewMax = Math.max(...lockedSecs);
    setCrewEstSec(Number((currentCrewMax + brakeStatsRef.current.penaltySec).toFixed(2)));

    if (nextIdx < WHEEL_ORDER.length) {
      const nextW = WHEEL_ORDER[nextIdx]!;
      const nextZone = nextWheels[nextW].zone;
      setActiveWheelIdxSync(nextIdx);
      setStatusNotice(
        `${WHEEL_LABELS[wId]} ${quality === 'PERFECT' ? '靶心 ★' : quality === 'OVER' ? '过扭卡顿 !' : '锁紧 ✓'}（${finalWheelSec.toFixed(2)}s）→ 下一轮【${WHEEL_LABELS[nextW]}】绿区 ${nextZone.start}%–${nextZone.start + nextZone.width}%`,
      );
    } else {
      pitSfxPlayer.play('drop', soundEnabledRef.current);
      releaseReadyAtRef.current = performance.now();
      setStatusNotice('步骤 3/3 · 四轮换胎完成！请观察快车道来车，自行决定时机点击「确认放行 · 驶出维修区」');
      setPhaseSync('release');
    }
  }, [setActiveWheelIdxSync, setHoldingGunSync, setPhaseSync, setTorquePctSync, setWheelsSync]);

  const startHoldGun = useCallback(() => {
    if (phaseRef.current !== 'torque' || !isInteractive || holdingGunRef.current) return;
    holdStartRef.current = performance.now();
    pitSfxPlayer.play('gun_start', soundEnabledRef.current);
    setHoldingGunSync(true);
  }, [isInteractive, setHoldingGunSync]);

  const endHoldGun = useCallback(() => {
    if (phaseRef.current !== 'torque' || !holdingGunRef.current) return;
    const elapsedHoldSec = Math.max(0, (performance.now() - holdStartRef.current) / 1000);
    const exactTorque = clamp(elapsedHoldSec * GUN_CHARGE_PCT_PER_SEC, 0, 100);
    commitWheelRelease(exactTorque);
  }, [commitWheelRelease]);

  const trafficConflict = trafficX > 250 && trafficX < 530;

  // Step 3: Explicit Player Release Decision (Car waits until player clicks Release button!)
  const triggerRelease = useCallback(() => {
    if (phaseRef.current !== 'release') return;
    // Synchronously lock phase before state updates to prevent double-click / double-Space re-entry
    phaseRef.current = 'exit';
    const unsafe = trafficConflictRef.current;
    releaseEvasionRef.current = getReleaseEvasion(unsafe, trafficRef.current.x);
    pitSfxPlayer.play(unsafe ? 'unsafe' : 'go', soundEnabledRef.current);

    const reactMs = releaseReadyAtRef.current
      ? Math.max(40, Math.round(performance.now() - releaseReadyAtRef.current))
      : 200;
    const reactPenaltySec =
      reactMs <= 180
        ? Number(((reactMs - 80) * 0.0004).toFixed(2))
        : Number(clamp((reactMs - 160) / 1400, 0.04, 0.48).toFixed(2));
    const safeReactPenalty = Math.max(0, reactPenaltySec);

    let bottleneckWheel: WheelId = 'FL';
    let crewMaxSec = 0;
    for (const w of WHEEL_ORDER) {
      if (wheelTimesRef.current[w] > crewMaxSec) {
        crewMaxSec = wheelTimesRef.current[w];
        bottleneckWheel = w;
      }
    }

    const totalSec = Number(Math.max(1.80, crewMaxSec + brakeStatsRef.current.penaltySec + safeReactPenalty).toFixed(2));
    const grade = unsafe
      ? 'UNSAFE · 危险放行 (+5s 罚时)'
      : totalSec <= 1.92
        ? 'WR · 顶尖世界纪录水准!'
        : totalSec <= 2.15
          ? 'S · 冠军车组节奏'
          : totalSec <= 2.40
            ? 'A · F1 标准平均水准'
            : totalSec <= 2.85
              ? 'B · 进站略慢'
              : 'C · 轮枪卡顿失误';

    let isNewPb = false;
    if (!unsafe && (pbSec === null || totalSec < pbSec)) {
      isNewPb = true;
      setPbSec(totalSec);
      try {
        window.localStorage.setItem(PB_STORAGE_KEY, totalSec.toFixed(2));
      } catch {
        // Ignore storage error
      }
    }

    setCrewEstSec(totalSec);
    setResult({
      totalSec,
      crewMaxSec,
      bottleneckWheel,
      brakeLabel: brakeStatsRef.current.label,
      brakePenaltySec: brakeStatsRef.current.penaltySec,
      wheelTimes: { ...wheelTimesRef.current },
      releaseReactMs: reactMs,
      unsafe,
      grade,
      isNewPb,
    });
    setStatusNotice(unsafe ? '⚠ 危险放行！快车道来车紧急避让，将面临 +5s 罚时' : `确认放行！赛车驶出维修区，最终用时 ${totalSec.toFixed(2)}s`);
    setPhaseSync('exit');
    if (isLiveStop && manualPitMode && activePitCar) {
      onManualRelease({
        driverId: activePitCar.driverId,
        serviceMs: Math.round(totalSec * 1000),
        unsafeRelease: unsafe,
        pitStops: activePitCar.pitStops,
      });
    }
  }, [activePitCar, isLiveStop, manualPitMode, onManualRelease, pbSec, setPhaseSync]);

  const commitWheelReleaseRef = useRef(commitWheelRelease);
  commitWheelReleaseRef.current = commitWheelRelease;
  const triggerReleaseRef = useRef(triggerRelease);
  triggerReleaseRef.current = triggerRelease;
  const triggerBrakeRef = useRef(triggerBrake);
  triggerBrakeRef.current = triggerBrake;
  const startHoldGunRef = useRef(startHoldGun);
  startHoldGunRef.current = startHoldGun;
  const endHoldGunRef = useRef(endHoldGun);
  endHoldGunRef.current = endHoldGun;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Smooth 60fps loop (handles BOTH Manual Mode AND Auto AI Crew Mode!)
  useEffect(() => {
    if (!open) return;
    let rafId = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const cur = phaseRef.current;

      if (cur === 'approach') {
        const approachRate = isInteractive ? 0.36 : 0.65;
        const next = approachURef.current + dt * approachRate;
        setApproachUSync(Math.min(1, next));
        if (!isInteractive && next >= (brakeZoneRef.current.start + 8) / 100) {
          beginBraking(true);
        } else if (next >= 1) {
          beginBraking(false);
        }
      } else if (cur === 'braking') {
        const motion = brakeMotionRef.current;
        motion.elapsedSec += dt;
        const t = Math.min(1, motion.elapsedSec / BRAKING_DURATION_SEC);
        setApproachUSync(1 - (1 - motion.startU) * (1 - t) ** 2);
        if (t === 1) {
          const fresh = makeFreshWheels();
          fresh.FL.status = 'active';
          fresh.FL.pullPx = 14;
          setWheelsSync(fresh);
          setActiveWheelIdxSync(0);
          setTorquePctSync(0);
          setStatusNotice(isInteractive
            ? `步骤 2/3 · 按住拧紧【左前 FL】，进随机绿区（${fresh.FL.zone.start}%–${fresh.FL.zone.start + fresh.FL.zone.width}%）松手`
            : '自动换胎中…');
          setPhaseSync('torque');
        }
      } else if (cur === 'torque') {
        const nextJack = clamp(jackLiftRef.current + dt * 6.0, 0, 1);
        if (nextJack !== jackLiftRef.current) {
          setJackLiftSync(nextJack);
        }

        const activeId = WHEEL_ORDER[activeIdxRef.current];
        if (activeId) {
          const curWheels = wheelsRef.current;
          const st = curWheels[activeId];
          const activeZ = st.zone;
          const progress = clamp(
            (holdingGunRef.current ? ((now - holdStartRef.current) / 1000) * GUN_CHARGE_PCT_PER_SEC : 0) /
              Math.max(20, activeZ.start),
            0,
            1,
          );
          const targetPull = holdingGunRef.current ? Math.max(0, 14 * (1 - progress)) : 14;
          if (Math.abs(st.pullPx - targetPull) >= 0.2) {
            setWheelsSync({
              ...curWheels,
              [activeId]: { ...st, pullPx: st.pullPx + (targetPull - st.pullPx) * Math.min(1, dt * 15) },
            });
          }
        }

        if (isInteractive) {
          if (holdingGunRef.current) {
            const elapsedHoldSec = Math.max(0, (now - holdStartRef.current) / 1000);
            const next = clamp(elapsedHoldSec * GUN_CHARGE_PCT_PER_SEC, 0, 100);
            setTorquePctSync(next);
            if (next >= 100) {
              commitWheelReleaseRef.current(100);
            }
          } else if (torquePctRef.current > 0) {
            setTorquePctSync(Math.max(0, torquePctRef.current - dt * 170));
          }
        } else {
          // Automatic AI pit crew: reliably hits realistic F1 average (~2.10-2.22s!)
          const activeZ = activeId ? wheelsRef.current[activeId].zone : { start: 55, width: 15 };
          const targetAi = activeZ.start + activeZ.width * 0.72; // realistic ~2.12s F1 crew pace
          const next = torquePctRef.current + dt * 165;
          if (next >= targetAi) {
            setTorquePctSync(0);
            commitWheelReleaseRef.current(targetAi);
          } else {
            setTorquePctSync(next);
          }
        }
      } else if (cur === 'release') {
        const nextJack = clamp(jackLiftRef.current - dt * 6.5, 0, 1);
        if (nextJack !== jackLiftRef.current) {
          setJackLiftSync(nextJack);
        }
        // Auto mode waits safely for clear Fast Lane and launches automatically!
        // Manual mode NEVER auto-launches: waits for player to judge traffic & click Release button!
        if (!isInteractive && !trafficConflictRef.current) {
          triggerReleaseRef.current();
        }
      } else if (cur === 'exit') {
        const nextJack = clamp(jackLiftRef.current - dt * 7, 0, 1);
        if (nextJack !== jackLiftRef.current) {
          setJackLiftSync(nextJack);
        }
        const hesitating = releaseEvasionRef.current === 'near_miss' &&
          exitURef.current >= 0.55 && exitURef.current <= 0.73 && trafficRef.current.x < 800;
        const nextExit = exitURef.current + dt * (hesitating ? 0.24 : 0.62);
        if (nextExit >= 1) {
          setExitUSync(1);
          setPhaseSync('done');
        } else {
          setExitUSync(nextExit);
        }
      }

      if (cur !== 'idle') {
        setTrafficSync(stepPitTraffic(trafficRef.current, phaseRef.current, dt, exitURef.current, releaseEvasionRef.current));
      }

      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [
    open,
    beginBraking,
    isInteractive,
    setActiveWheelIdxSync,
    setApproachUSync,
    setExitUSync,
    setJackLiftSync,
    setPhaseSync,
    setTorquePctSync,
    setTrafficSync,
    setWheelsSync,
  ]);

  // Unified ONE-KEY [Space] control
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.code === 'Space' && !e.repeat) {
        if (phaseRef.current === 'approach' && isInteractive) {
          e.preventDefault();
          triggerBrakeRef.current();
        } else if (phaseRef.current === 'torque' && isInteractive) {
          e.preventDefault();
          startHoldGunRef.current();
        } else if (phaseRef.current === 'release' && isInteractive) {
          e.preventDefault();
          triggerReleaseRef.current();
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && phaseRef.current === 'torque' && holdingGunRef.current) {
        e.preventDefault();
        endHoldGunRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [open, isInteractive]);

  const fallbackCar =
    observation.cars.find((c) => c.driverId === selectedDriverId) ??
    observation.cars.find((c) => c.driverId === playerDriverIds[0]) ??
    observation.cars[0];
  const displayCar = activePitCar ?? fallbackCar;

  let oldCompound: TyreCompound = displayCar?.tyreCompound ?? 'I';
  let newCompound: TyreCompound = isLiveStop
    ? (selectedCompounds[displayCar?.driverId ?? ''] ?? oldCompound)
    : practiceCompound;
  if (isLiveStop && activePitCar) {
    if (activePitCar.path === 'pit_exit') {
      const ref = liveStopCompoundsRef.current;
      const matchedRef =
        ref && ref.driverId === activePitCar.driverId && ref.pitStops === activePitCar.pitStops - 1
          ? ref
          : null;
      oldCompound =
        activePitCar.pitFromCompound ??
        (matchedRef ? matchedRef.oldCompound : activePitCar.tyreCompound);
      newCompound = activePitCar.tyreCompound;
    } else {
      oldCompound = activePitCar.tyreCompound;
      newCompound =
        activePitCar.pendingPitCompound ??
        selectedCompounds[activePitCar.driverId] ??
        oldCompound;
    }
  }
  const oldMeta = COMPOUND_META[oldCompound];
  const newMeta = COMPOUND_META[newCompound];

  const boxStopX = BOX_CENTER_X + stopOffsetPx;
  const carPose = useMemo(() => {
    if (phase === 'idle') return { x: 112, y: FAST_LANE_Y, angleDeg: 0 };
    if (phase === 'approach' || phase === 'braking') {
      return evalCubicBezier(
        [-90, FAST_LANE_Y],
        [120, FAST_LANE_Y],
        [200, BOX_CENTER_Y],
        [boxStopX, BOX_CENTER_Y],
        approachU,
      );
    }
    if (phase === 'exit') {
      return evalCubicBezier(
        [boxStopX, BOX_CENTER_Y],
        [520, BOX_CENTER_Y],
        [580, FAST_LANE_Y],
        [860, FAST_LANE_Y],
        easeInCubic(exitU),
      );
    }
    if (phase === 'done') return { x: 860, y: FAST_LANE_Y, angleDeg: 0 };
    return { x: boxStopX, y: BOX_CENTER_Y, angleDeg: 0 };
  }, [phase, approachU, exitU, boxStopX]);

  if (!open || !displayCar) return null;

  const inBox = phase === 'torque' || phase === 'release';
  const greenGantry = phase === 'exit' || phase === 'done' || (phase === 'release' && !trafficConflict);
  const doneCount = WHEEL_ORDER.filter((w) => wheels[w].status === 'done').length;
  const activeWheelId = WHEEL_ORDER[activeWheelIdx] ?? 'FL';
  const activeZone = phase === 'approach' || phase === 'braking' ? brakeZone : wheels[activeWheelId].zone;

  const wheelLocalPos: Record<WheelId, { dx: number; dy: number; dir: -1 | 1 }> = {
    FL: { dx: 53, dy: -36, dir: -1 },
    FR: { dx: 53, dy: 36, dir: 1 },
    RL: { dx: -68, dy: -37, dir: -1 },
    RR: { dx: -68, dy: 37, dir: 1 },
  };

  const meterValPct = phase === 'approach' || phase === 'braking' ? approachU * 100 : phase === 'torque' ? torquePct : phase === 'release' ? 100 : 0;
  const inSweetSpot = meterValPct >= activeZone.start && meterValPct <= activeZone.start + activeZone.width;

  return (
    <div
      className={`fui-dock-host is-pit-stage ${expanded ? 'is-expanded' : ''}`}
      data-testid="pit-stop-overlay-modal"
      role="dialog"
      aria-modal="false"
      aria-label="维修区换胎控制台"
    >
      <div className="fui-overlay-panel">
        <div className="fui-overlay-rail">
          <div className="fui-rail-left">
            <span className={`fui-rail-tag ${isLiveStop || inBox ? 'is-critical' : ''}`}>
              PIT BOX // {!isLiveStop && phase === 'idle' ? '练习模式（正赛无车进站）' : manualPitMode ? '手动' : '自动'}
            </span>
            <span>#{displayCar.driverNumber} {displayCar.driverCode} ({oldCompound} → {newCompound})</span>
            {pbSec !== null && <span style={{ color: '#22c55e' }}>PB {pbSec.toFixed(2)}s</span>}
          </div>
          <div className="fui-rail-right">
            <span>{crewEstSec.toFixed(2)}s</span>
          </div>
        </div>

        <header className="fui-overlay-header">
          <div className="fui-overlay-title-wrap">
            <h2>维修区换胎</h2>
            <span className="fui-overlay-subtitle">{
              waitingAtEntry ? '赛车刚进入维修通道入口，正在驶向本队工位…'
                : !isLiveStop && phase === 'idle'
                  ? '当前正赛无赛车进站（赛车仍在赛道上）· 可进行换胎手感练习，不影响比赛'
                  : statusNotice
            }</span>
          </div>
          <div className="fui-overlay-actions">
            {/* Prominent 1-Click Manual / Auto Mode Switch right in header! */}
            <div className="fui-seg-switch" role="group" aria-label="换胎操控模式">
              <button
                type="button"
                data-testid="pit-mode-manual"
                aria-pressed={manualPitMode}
                onClick={() => !manualPitMode && onToggleManualPitMode()}
              >
                手动
              </button>
              <button
                type="button"
                data-testid="pit-mode-auto"
                aria-pressed={!manualPitMode}
                onClick={() => manualPitMode && onToggleManualPitMode()}
              >
                自动
              </button>
            </div>
            {!isLiveStop && (
              <button type="button" className="pit-start-btn" data-testid="pit-demo-btn" onClick={startChallenge}>
                {phase === 'idle' || phase === 'done' ? '开始挑战' : '重开'}
              </button>
            )}
            <button
              type="button"
              className="fui-close-btn"
              data-testid="pit-expand-toggle"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? '侧栏' : '全览'}
            </button>
            <button type="button" className="fui-close-btn" data-testid="pit-overlay-close-btn" onClick={onClose}>
              收起 <kbd>Esc</kbd>
            </button>
          </div>
        </header>

        <div className="fui-overlay-body">
          <div className="pitbox-stack">
            <div className="pitbox-stage">
              <div className="pit3d-stage-wrap" data-testid="pitbox-animation-svg">
                <svg viewBox="0 0 740 300" className="pit3d-bg-svg">
                  <rect x="0" y="0" width="740" height="52" fill="#101013" />
                  <rect x="0" y="52" width="740" height="156" fill="#1b1b1e" />
                  <rect x="0" y="208" width="740" height="92" fill="#151518" />
                  <line x1="0" y1="52" x2="740" y2="52" stroke="rgba(255,255,255,0.14)" strokeWidth="1.2" />

                  <text x="14" y="20" fill="#71717a" fontSize="9" fontFamily="var(--font-mono)" fontWeight={700}>
                    {displayCar.teamShortName.toUpperCase()} PIT BOX · {newMeta.shortLabel} ({newCompound})
                  </text>

                  <path
                    d={`M -40 ${FAST_LANE_Y} C 120 ${FAST_LANE_Y}, 200 ${BOX_CENTER_Y}, ${BOX_CENTER_X} ${BOX_CENTER_Y} C 520 ${BOX_CENTER_Y}, 580 ${FAST_LANE_Y}, 820 ${FAST_LANE_Y}`}
                    fill="none"
                    stroke="rgba(255,255,255,0.08)"
                    strokeWidth="22"
                  />

                  <rect
                    x={BOX_CENTER_X - 116}
                    y={BOX_CENTER_Y - 54}
                    width="232"
                    height="108"
                    fill="none"
                    stroke={greenGantry ? '#22c55e' : inBox ? '#eab308' : 'rgba(255,255,255,0.26)'}
                    strokeWidth="1.6"
                    strokeDasharray="8 5"
                  />
                  <line x1={BOX_CENTER_X + 53} y1={BOX_CENTER_Y - 52} x2={BOX_CENTER_X + 53} y2={BOX_CENTER_Y + 52} stroke="#eab308" strokeWidth="2.4" />
                  <text x={BOX_CENTER_X + 60} y={BOX_CENTER_Y + 50} fill="#eab308" fontSize="8.5" fontFamily="var(--font-mono)" fontWeight={700}>STOP MARK</text>

                  <line x1="0" y1="208" x2="740" y2="208" stroke="#e4e4e7" strokeWidth="1.8" strokeDasharray="16 10" strokeOpacity="0.45" />
                  <line x1="0" y1="296" x2="740" y2="296" stroke="#e10600" strokeWidth="3.5" />
                  <text x="14" y="288" fill="#a1a1aa" fontSize="9" fontFamily="var(--font-mono)">
                    FAST LANE 80 KM/H · {trafficConflict ? '⚠ 快车道有来车，建议暂缓放行！' : '✓ 快车道无来车，可安全驶出'}
                  </text>

                  <g transform="translate(576, 14)">
                    <rect x="0" y="0" width="144" height="22" rx="2" fill="#09090b" stroke="rgba(255,255,255,0.22)" />
                    {[0, 1, 2, 3, 4].map((i) => (
                      <circle
                        key={i}
                        cx={18 + i * 27}
                        cy="11"
                        r="6"
                        fill={greenGantry ? '#22c55e' : inBox && i < doneCount ? '#eab308' : inBox ? '#e10600' : '#27272a'}
                      />
                    ))}
                  </g>

                  <g opacity={inBox ? 0.96 : 0.52}>
                    <g transform={`translate(${boxStopX + 120 - jackLift * 14}, ${BOX_CENTER_Y})`}>
                      <circle cx="0" cy="0" r="6" fill="#27272a" stroke="#d4d4d8" strokeWidth="1.2" />
                      <line x1="-6" y1="0" x2="-19" y2="0" stroke={jackLift > 0.2 ? '#eab308' : '#a1a1aa'} strokeWidth="2.4" />
                    </g>
                    <g transform={`translate(${boxStopX - 118 + jackLift * 14}, ${BOX_CENTER_Y})`}>
                      <circle cx="0" cy="0" r="6" fill="#27272a" stroke="#d4d4d8" strokeWidth="1.2" />
                      <line x1="6" y1="0" x2="19" y2="0" stroke={jackLift > 0.2 ? '#eab308' : '#a1a1aa'} strokeWidth="2.4" />
                    </g>
                    {WHEEL_ORDER.map((w) => {
                      const lp = wheelLocalPos[w];
                      const cx = boxStopX + lp.dx;
                      const cy = BOX_CENTER_Y + lp.dy + lp.dir * (24 - jackLift * 5);
                      const col = wheels[w].status === 'done' ? '#22c55e' : wheels[w].status === 'active' ? '#f4f4f5' : '#71717a';
                      return (
                        <g key={w} transform={`translate(${cx}, ${cy})`}>
                          <circle cx="-11" cy="0" r="4.5" fill="#1c1c20" stroke="#71717a" strokeWidth="1" />
                          <circle cx="0" cy="0" r="5.5" fill="#27272a" stroke={col} strokeWidth="1.4" />
                          <circle cx="11" cy="0" r="4.5" fill="#1c1c20" stroke="#71717a" strokeWidth="1" />
                        </g>
                      );
                    })}
                  </g>

                  {trafficX > -140 && trafficX < 880 && (
                    <g transform={`translate(${trafficX}, ${FAST_LANE_Y + traffic.yOffset})`}>
                      <image href="images/f1-pitbox-car.webp" x={-CAR_W / 2} y={-CAR_H / 2} width={CAR_W} height={CAR_H} opacity="0.88" />
                      {traffic.evading === 'braking' && (
                        <ellipse cx={-CAR_W / 2 + 15} cy="0" rx="18" ry="9" fill="#ff2525" style={{ filter: 'drop-shadow(0 0 8px #ff2525)' }} />
                      )}
                      <rect x="-55" y="-44" width="110" height="14" rx="2" fill="rgba(9,9,11,0.88)" stroke="#e10600" strokeWidth="1" />
                      <text x="0" y="-34" fill="#fca5a5" fontSize="8" fontFamily="var(--font-mono)" fontWeight={700} textAnchor="middle">
                        {traffic.evading === 'near_miss' ? '⚠ 险些擦碰'
                          : `${traffic.evading === 'braking' ? '⚠ 急刹避让' : 'RIVAL'} ${Math.round(traffic.speed * 80 / PIT_LIMITER_PX_PER_SEC)} km/h`}
                      </text>
                    </g>
                  )}

                  <g transform={`translate(${carPose.x.toFixed(1)}, ${carPose.y.toFixed(1)}) rotate(${carPose.angleDeg.toFixed(2)}) scale(${(1 + jackLift * 0.045).toFixed(4)})`}>
                    <image href="images/f1-pitbox-car.webp" x={-CAR_W / 2} y={-CAR_H / 2} width={CAR_W} height={CAR_H} />
                    {WHEEL_ORDER.map((w) => {
                      const lp = wheelLocalPos[w];
                      const st = wheels[w];
                      const col = st.status === 'done' || (st.status === 'active' && holdingGun) ? newMeta.color : oldMeta.color;
                      return (
                        <g key={w} transform={`translate(${lp.dx}, ${lp.dy + lp.dir * st.pullPx})`}>
                          {st.pullPx > 1 && <rect x="-15" y="-8" width="30" height="16" rx="3" fill="#121215" stroke={col} strokeWidth="1.8" />}
                          <line x1="-11" y1={lp.dir * 8} x2="11" y2={lp.dir * 8} stroke={col} strokeWidth="2.8" strokeLinecap="round" />
                        </g>
                      );
                    })}
                  </g>

                  {phase === 'torque' && (
                    <g transform={`translate(${boxStopX + wheelLocalPos[activeWheelId].dx}, ${BOX_CENTER_Y + wheelLocalPos[activeWheelId].dy})`}>
                      <rect
                        x="-22"
                        y="-14"
                        width="44"
                        height="28"
                        rx="3"
                        fill="none"
                        stroke={inSweetSpot ? '#22c55e' : '#f4f4f5'}
                        strokeWidth="2"
                      />
                    </g>
                  )}

                  {phase === 'done' && result && (
                    <g transform="translate(136, 72)">
                      <rect x="0" y="0" width="468" height="110" rx="2" fill="rgba(9,9,11,0.94)" stroke={result.unsafe ? '#e10600' : '#22c55e'} strokeWidth="2" />
                      <text x="234" y="34" fill={result.unsafe ? '#fca5a5' : '#4ade80'} fontSize="20" fontFamily="var(--font-mono)" fontWeight={800} textAnchor="middle">
                        {result.totalSec.toFixed(2)}s · {result.grade}
                      </text>
                      <text x="234" y="58" fill="#e4e4e7" fontSize="10.5" fontFamily="var(--font-mono)" textAnchor="middle">
                        最慢轮 {result.bottleneckWheel} ({result.crewMaxSec.toFixed(2)}s) · {result.brakeLabel} · 放行 {result.releaseReactMs}ms
                      </text>
                      <text x="234" y="82" fill="#a1a1aa" fontSize="10.5" fontFamily="var(--font-mono)" textAnchor="middle">
                        FL {result.wheelTimes.FL.toFixed(2)}s · FR {result.wheelTimes.FR.toFixed(2)}s · RR {result.wheelTimes.RR.toFixed(2)}s · RL {result.wheelTimes.RL.toFixed(2)}s {result.isNewPb ? '· ★ 新纪录!' : ''}
                      </text>
                    </g>
                  )}
                </svg>
              </div>
            </div>

            <div className="eng-col">
              <section className="eng-block">
                <div className="eng-block-head">
                  <h3>{manualPitMode ? '手动换胎' : '自动换胎'}</h3>
                  {!isLiveStop && (
                    <div className="pit-compound-picker" role="group" aria-label="练习目标配方">
                      {(['S', 'M', 'H', 'I', 'W'] as TyreCompound[]).map((c) => (
                        <button
                          key={c}
                          type="button"
                          className={`pit-comp-chip ${practiceCompound === c ? 'is-selected' : ''}`}
                          style={{ borderColor: practiceCompound === c ? COMPOUND_META[c].color : undefined, color: COMPOUND_META[c].color }}
                          onClick={() => setPracticeCompound(c)}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pit-wheel-strip">
                  {WHEEL_ORDER.map((w) => {
                    const st = wheels[w];
                    const badge =
                      st.status === 'done'
                        ? `${st.sec?.toFixed(2)}s ${st.quality === 'PERFECT' ? '★' : st.quality === 'OVER' ? '!' : '✓'}`
                        : st.status === 'active'
                          ? `${st.zone.start}–${st.zone.start + st.zone.width}%`
                          : '待命';
                    return (
                      <div key={w} className={`pit-ws-item is-${st.status}`}>
                        <span>{WHEEL_LABELS[w]}</span>
                        <strong>{badge}</strong>
                      </div>
                    );
                  })}
                </div>

                <div className="pit-single-gauge" data-testid="pit-single-gauge">
                  <div className="pit-gauge-head">
                    <span>
                      {phase === 'approach'
                        ? `压线刹停 · 目标区 ${activeZone.start}%–${activeZone.start + activeZone.width}%`
                        : phase === 'braking'
                          ? '压线刹停 · 正在减速停稳…'
                          : phase === 'torque'
                          ? `${WHEEL_LABELS[activeWheelId]} · 目标区 ${activeZone.start}%–${activeZone.start + activeZone.width}%`
                          : phase === 'release'
                            ? trafficConflict
                              ? '⚠ 快车道有来车，注意避让'
                              : '✓ 快车道安全，点击下方按钮驶出'
                            : '换胎进度'}
                    </span>
                    <strong className="mono">
                      {phase === 'torque' ? `${Math.round(torquePct * 12)} Nm` : `${crewEstSec.toFixed(2)}s`}
                    </strong>
                  </div>
                  <div className="pit-gauge-track">
                    <div
                      className="pit-gauge-sweet"
                      data-testid="pit-gauge-sweet"
                      data-start={activeZone.start}
                      data-width={activeZone.width}
                      style={{ left: `${activeZone.start}%`, width: `${activeZone.width}%` }}
                    >
                      {phase === 'torque' && <div className="pit-gauge-bullseye" />}
                    </div>
                    <div
                      className={`pit-gauge-fill ${inSweetSpot ? 'is-sweet' : meterValPct > activeZone.start + activeZone.width ? 'is-over' : ''}`}
                      style={{ width: `${clamp(meterValPct, 0, 100)}%` }}
                    />
                  </div>
                </div>

                {/* Primary Control Button */}
                {waitingAtEntry || phase === 'idle' || phase === 'done' ? (
                  <button
                    key="pit-idle-btn"
                    type="button"
                    className="pit-primary-trigger is-go"
                    data-testid="pit-main-trigger-btn"
                    disabled={isLiveStop}
                    onClick={startChallenge}
                  >
                    {waitingAtEntry ? '赛车正在驶入维修道…'
                      : isLiveStop ? '等待比赛推进…' : phase === 'done' ? '再来一次' : '换胎练习（不影响正赛）'}
                  </button>
                ) : phase === 'exit' ? (
                  <button
                    key="pit-exit-btn"
                    type="button"
                    className="pit-primary-trigger"
                    data-testid="pit-main-trigger-btn"
                    disabled
                  >
                    驶离维修区…
                  </button>
                ) : !isInteractive || phase === 'braking' ? (
                  <button
                    key="pit-auto-btn"
                    type="button"
                    className="pit-primary-trigger"
                    data-testid="pit-main-trigger-btn"
                    disabled
                  >
                    {phase === 'braking' ? '刹停中… 等待赛车停稳' : '自动换胎中…'}
                  </button>
                ) : phase === 'approach' ? (
                  <button
                    key="pit-approach-btn"
                    type="button"
                    className="pit-primary-trigger is-brake"
                    data-testid="pit-main-trigger-btn"
                    disabled={!canBrake(phase, approachU)}
                    onClick={triggerBrake}
                  >
                    {canBrake(phase, approachU) ? '点击压线刹停 [Space]' : '赛车驶入工位中… 待接近停位线'}
                  </button>
                ) : phase === 'torque' ? (
                  <button
                    key="pit-torque-btn"
                    type="button"
                    className={`pit-primary-trigger ${inSweetSpot ? 'is-go' : holdingGun ? 'is-brake' : ''}`}
                    data-testid="pit-main-trigger-btn"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      startHoldGun();
                    }}
                    onPointerUp={endHoldGun}
                    onPointerLeave={() => holdingGun && endHoldGun()}
                  >
                    {holdingGun
                      ? inSweetSpot
                        ? `松手锁紧 ${WHEEL_LABELS[activeWheelId]}`
                        : `拧紧中 ${Math.round(torquePct)}%`
                      : `按住拧紧 ${WHEEL_LABELS[activeWheelId]} [Space]`}
                  </button>
                ) : phase === 'release' ? (
                  <button
                    key="pit-release-btn"
                    type="button"
                    className={`pit-primary-trigger ${trafficConflict ? 'is-danger' : 'is-go'}`}
                    data-testid="pit-release-confirm-btn"
                    onClick={() => {
                      if (performance.now() - releaseEnteredAtRef.current < 180) return;
                      triggerRelease();
                    }}
                  >
                    {trafficConflict
                      ? '⚠ 快车道有来车 · 强行放行 (+5s)'
                      : '✓ 确认放行 · 驶出维修区 [Space]'}
                  </button>
                ) : (
                  <button
                    key="pit-exit-btn"
                    type="button"
                    className="pit-primary-trigger"
                    data-testid="pit-main-trigger-btn"
                    disabled
                  >
                    驶离维修区…
                  </button>
                )}
              </section>

              <section className="eng-block">
                <div className="eng-two-col">
                  <div className="eng-kv-row">
                    <span>进站通道自动弹开</span>
                    <button type="button" className="fui-layer-btn" data-testid="pit-autopopup-toggle" aria-pressed={autoPopupEnabled} onClick={onToggleAutoPopup}>
                      {autoPopupEnabled ? '已开' : '已关'}
                    </button>
                  </div>
                  <div className="eng-kv-row">
                    <span>换胎操控方式</span>
                    <button type="button" className="fui-layer-btn" data-testid="pit-manual-mode-toggle" aria-pressed={manualPitMode} onClick={onToggleManualPitMode}>
                      {manualPitMode ? '玩家手动' : 'AI 自动'}
                    </button>
                  </div>
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
