import type { CarStandingView, PlayerObservation, TyreCompound } from '@pitwall/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COMPOUND_META } from './format.js';

interface PitStopOverlayModalProps {
  open: boolean;
  floating?: boolean;
  observation: PlayerObservation;
  playerDriverIds: [string, string];
  selectedDriverId: string;
  selectedCompounds: Record<string, TyreCompound>;
  autoPopupEnabled: boolean;
  manualPitMode: boolean;
  waitingManualRelease: boolean;
  onToggleAutoPopup: () => void;
  onToggleManualPitMode: () => void;
  onManualRelease: () => void;
  onClose: () => void;
}

type WheelId = 'FL' | 'FR' | 'RR' | 'RL';
type PitPhase = 'idle' | 'approach' | 'torque' | 'release' | 'exit' | 'done';

interface WheelRecord {
  status: 'wait' | 'active' | 'done';
  sec: number | null;
  quality: 'PERFECT' | 'GOOD' | 'OVER' | null;
  pullPx: number;
}

interface PitResultSummary {
  totalSec: number;
  brakeLabel: string;
  brakePenaltySec: number;
  wheelTimes: Record<WheelId, number>;
  releaseReactMs: number;
  unsafe: boolean;
  grade: string;
  isNewPb: boolean;
}

// Clockwise single-focus pit sequence: FL -> FR -> RR -> RL (zero chaotic multi-flashing!)
const WHEEL_ORDER: WheelId[] = ['FL', 'FR', 'RR', 'RL'];
const WHEEL_LABELS: Record<WheelId, string> = {
  FL: '左前 FL',
  FR: '右前 FR',
  RR: '右后 RR',
  RL: '左后 RL',
};
const PB_STORAGE_KEY = 'pitwall_pitstop_pb_sec_v2';

// Realistic broadcast overhead scale (740x300 bay, photorealistic F1 car = 206x96px)
const CAR_W = 206;
const CAR_H = 96;
const BOX_CENTER_X = 370;
const BOX_CENTER_Y = 128;
const FAST_LANE_Y = 248;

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

function easeOutQuint(t: number): number {
  const u = clamp(t, 0, 1);
  return 1 - Math.pow(1 - u, 3.8);
}

function easeInCubic(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * u;
}

function playPitSfx(kind: 'brake' | 'gun_start' | 'gun_lock' | 'gun_over' | 'drop' | 'go' | 'unsafe'): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (kind === 'gun_start') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(980, now);
      osc.frequency.exponentialRampToValueAtTime(1950, now + 0.14);
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.start(now);
      osc.stop(now + 0.16);
    } else if (kind === 'gun_lock') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1760, now);
      osc.frequency.setValueAtTime(2340, now + 0.045);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.start(now);
      osc.stop(now + 0.12);
    } else if (kind === 'gun_over') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.setValueAtTime(160, now + 0.07);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      osc.start(now);
      osc.stop(now + 0.2);
    } else if (kind === 'brake') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(260, now);
      osc.frequency.exponentialRampToValueAtTime(82, now + 0.15);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      osc.start(now);
      osc.stop(now + 0.17);
    } else if (kind === 'drop') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(125, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.12);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.start(now);
      osc.stop(now + 0.14);
    } else if (kind === 'go') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1046, now);
      osc.frequency.setValueAtTime(1318, now + 0.06);
      gain.gain.setValueAtTime(0.085, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      osc.start(now);
      osc.stop(now + 0.2);
    } else {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(320, now);
      osc.frequency.setValueAtTime(210, now + 0.12);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.start(now);
      osc.stop(now + 0.28);
    }
    setTimeout(() => void ctx.close().catch(() => {}), 360);
  } catch {
    // Ignore audio errors
  }
}

function makeFreshWheels(): Record<WheelId, WheelRecord> {
  return {
    FL: { status: 'wait', sec: null, quality: null, pullPx: 0 },
    FR: { status: 'wait', sec: null, quality: null, pullPx: 0 },
    RR: { status: 'wait', sec: null, quality: null, pullPx: 0 },
    RL: { status: 'wait', sec: null, quality: null, pullPx: 0 },
  };
}

function readPbSec(): number | null {
  try {
    const raw = window.localStorage.getItem(PB_STORAGE_KEY);
    if (!raw) return null;
    const val = Number(raw);
    return Number.isFinite(val) && val > 1.2 && val < 20 ? val : null;
  } catch {
    return null;
  }
}

export function PitStopOverlayModal({
  open,
  floating = false,
  observation,
  playerDriverIds,
  selectedDriverId,
  selectedCompounds,
  autoPopupEnabled,
  manualPitMode,
  waitingManualRelease,
  onToggleAutoPopup,
  onToggleManualPitMode,
  onManualRelease,
  onClose,
}: PitStopOverlayModalProps) {
  const [expanded, setExpanded] = useState(false);
  const [phase, setPhase] = useState<PitPhase>('idle');
  const [practiceCompound, setPracticeCompound] = useState<TyreCompound>('S');

  // Calm, smooth continuous physics state (zero jitter, zero snapping!)
  const [approachU, setApproachU] = useState(0);
  const [stopOffsetPx, setStopOffsetPx] = useState(0);
  const [brakePressed, setBrakePressed] = useState(false);
  const [exitU, setExitU] = useState(0);
  const [jackLift, setJackLift] = useState(0);
  const [trafficX, setTrafficX] = useState(-220);

  // Single-focus clockwise wheel torque mechanic (HOLD to tighten -> RELEASE in green 72%-94%!)
  const [activeWheelIdx, setActiveWheelIdx] = useState(0);
  const [wheels, setWheels] = useState<Record<WheelId, WheelRecord>>(makeFreshWheels);
  const [torquePct, setTorquePct] = useState(0); // 0..100 single steady gauge!
  const [holdingGun, setHoldingGun] = useState(false);
  const [statusNotice, setStatusNotice] = useState('点击下方「开始换胎挑战」，体验真实 F1 三步进站操作');
  const [stationaryMs, setStationaryMs] = useState(0);
  const [result, setResult] = useState<PitResultSummary | null>(null);
  const [pbSec, setPbSec] = useState<number | null>(() => readPbSec());
  const [isPractice, setIsPractice] = useState(false);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const brakePressedRef = useRef(brakePressed);
  brakePressedRef.current = brakePressed;
  const holdingGunRef = useRef(holdingGun);
  holdingGunRef.current = holdingGun;
  const activeIdxRef = useRef(activeWheelIdx);
  activeIdxRef.current = activeWheelIdx;
  const torqueRef = useRef(torquePct);
  torqueRef.current = torquePct;

  const stationaryStartRef = useRef<number | null>(null);
  const wheelStartRef = useRef<number>(0);
  const holdStartRef = useRef<number>(0);
  const releaseReadyAtRef = useRef<number | null>(null);
  const brakeStatsRef = useRef({ label: '完美压线', penaltySec: 0 });
  const wheelTimesRef = useRef<Record<WheelId, number>>({ FL: 0.45, FR: 0.45, RR: 0.45, RL: 0.45 });

  const activePitCar =
    playerDriverIds
      .map((id) => observation.cars.find((c) => c.driverId === id))
      .find((c): c is CarStandingView => Boolean(c && c.path !== 'track')) ?? null;

  const isLiveStop = Boolean(activePitCar);
  const isInteractive = isPractice || (isLiveStop && (manualPitMode || waitingManualRelease));

  const startChallenge = useCallback(() => {
    setIsPractice(true);
    setResult(null);
    setBrakePressed(false);
    setStopOffsetPx(0);
    setApproachU(0);
    setExitU(0);
    setJackLift(0);
    setActiveWheelIdx(0);
    setWheels(makeFreshWheels());
    setTorquePct(0);
    setHoldingGun(false);
    setStationaryMs(0);
    setTrafficX(-220);
    stationaryStartRef.current = null;
    releaseReadyAtRef.current = null;
    brakeStatsRef.current = { label: '完美压线', penaltySec: 0 };
    wheelTimesRef.current = { FL: 0.45, FR: 0.45, RR: 0.45, RL: 0.45 };
    setStatusNotice('步骤 1/3 · 赛车驶入工位：指针进入绿色压线区时点击「压线刹停」或按空格');
    setPhase('approach');
  }, []);

  // Sync live simulation pit stop seamlessly
  useEffect(() => {
    if (!open) {
      setIsPractice(false);
      setPhase('idle');
      return;
    }
    if (!isLiveStop) return;
    setIsPractice(false);
    if (waitingManualRelease) {
      if (phaseRef.current === 'idle' || phaseRef.current === 'approach') {
        setApproachU(1);
        const w = makeFreshWheels();
        w.FL.status = 'active';
        setWheels(w);
        setActiveWheelIdx(0);
        setTorquePct(0);
        stationaryStartRef.current = performance.now();
        wheelStartRef.current = performance.now();
        setStatusNotice('步骤 2/3 · 按住按钮或空格拧紧左前轮，指针进绿区松手锁紧');
        setPhase('torque');
      }
      return;
    }
    if (activePitCar?.path === 'pit_entry' || activePitCar?.path === 'pit_lane') {
      if (phaseRef.current === 'idle') {
        setApproachU(0);
        setBrakePressed(false);
        setStopOffsetPx(0);
        setExitU(0);
        setJackLift(0);
        setWheels(makeFreshWheels());
        setPhase('approach');
      }
    } else if (activePitCar?.path === 'pit_box') {
      if (phaseRef.current === 'idle' || phaseRef.current === 'approach') {
        setApproachU(1);
        const w = makeFreshWheels();
        w.FL.status = 'active';
        setWheels(w);
        setActiveWheelIdx(0);
        stationaryStartRef.current = performance.now();
        wheelStartRef.current = performance.now();
        setPhase('torque');
      }
    } else if (activePitCar?.path === 'pit_exit') {
      if (phaseRef.current !== 'exit' && phaseRef.current !== 'done') {
        setPhase('exit');
      }
    }
  }, [open, isLiveStop, waitingManualRelease, activePitCar?.path]);

  // Step 1: Smooth non-teleporting Brake Command
  const triggerBrake = useCallback(() => {
    if (phaseRef.current !== 'approach' || !isInteractive || brakePressedRef.current) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    playPitSfx('brake');
    brakePressedRef.current = true;
    setBrakePressed(true);
    let penalty = 0;
    let label = '完美压线 (+0.00s)';
    let offset = 0;
    if (approachU >= 0.68 && approachU <= 0.92) {
      penalty = 0;
      label = '完美压线 (+0.00s)';
      offset = 0;
    } else if (approachU < 0.68) {
      penalty = approachU >= 0.48 ? 0.25 : 0.45;
      label = approachU >= 0.48 ? '略微偏早 (+0.25s)' : '刹停过早 (+0.45s)';
      offset = approachU >= 0.48 ? -11 : -18;
    } else {
      penalty = 0.40;
      label = '略微冲线 (+0.40s)';
      offset = 14;
    }
    brakeStatsRef.current = { label, penaltySec: penalty };
    setStopOffsetPx(offset);
    setStatusNotice(`已下达刹停：${label}，等待车身停稳举升…`);
  }, [approachU, isInteractive]);

  // Step 2: Lock current focused wheel & cleanly advance to next wheel
  const commitWheelRelease = useCallback((finalTorque: number) => {
    if (phaseRef.current !== 'torque') return;
    holdingGunRef.current = false;
    setHoldingGun(false);
    const idx = activeIdxRef.current;
    const wId = WHEEL_ORDER[idx]!;

    // Under-torqued (<68%): gently prompt to hold longer without chaotic reset!
    if (finalTorque < 68) {
      setStatusNotice(`${WHEEL_LABELS[wId]} 扭矩不足（${Math.round(finalTorque)}%），请按住直到进入绿色锁紧区再松手`);
      return;
    }

    const now = performance.now();
    const elapsedSec = Math.max(0.28, (now - wheelStartRef.current) / 1000);
    const isOver = finalTorque > 95;
    const quality: 'PERFECT' | 'GOOD' | 'OVER' = isOver ? 'OVER' : finalTorque <= 86 ? 'PERFECT' : 'GOOD';
    const finalWheelSec = Number((elapsedSec + (isOver ? 0.28 : 0)).toFixed(2));
    wheelTimesRef.current[wId] = finalWheelSec;
    playPitSfx(isOver ? 'gun_over' : 'gun_lock');

    const nextIdx = idx + 1;
    setWheels((prev) => {
      const next = { ...prev };
      next[wId] = { status: 'done', sec: finalWheelSec, quality, pullPx: 0 };
      if (nextIdx < WHEEL_ORDER.length) {
        next[WHEEL_ORDER[nextIdx]!] = { ...next[WHEEL_ORDER[nextIdx]!], status: 'active', pullPx: 14 };
      }
      return next;
    });
    setTorquePct(0);

    if (nextIdx < WHEEL_ORDER.length) {
      setActiveWheelIdx(nextIdx);
      wheelStartRef.current = now;
      setStatusNotice(
        `${WHEEL_LABELS[wId]} ${quality === 'PERFECT' ? '完美锁紧' : quality === 'OVER' ? '过扭微卡' : '已锁紧'}（${finalWheelSec.toFixed(2)}s）→ 下一轮：按住拧紧 ${WHEEL_LABELS[WHEEL_ORDER[nextIdx]!]}`,
      );
    } else {
      playPitSfx('drop');
      releaseReadyAtRef.current = now;
      setStatusNotice('步骤 3/3 · 四轮全部锁紧！确认快车道无来车后点击「绿灯放行」或按空格');
      setPhase('release');
    }
  }, []);

  const startHoldGun = useCallback(() => {
    if (phaseRef.current !== 'torque' || !isInteractive || holdingGunRef.current) return;
    holdingGunRef.current = true;
    holdStartRef.current = performance.now();
    playPitSfx('gun_start');
    setHoldingGun(true);
  }, [isInteractive]);

  const endHoldGun = useCallback(() => {
    if (phaseRef.current !== 'torque' || !holdingGunRef.current) return;
    const elapsedHoldSec = Math.max(0, (performance.now() - holdStartRef.current) / 1000);
    const exactTorque = clamp(elapsedHoldSec * 165, 0, 100);
    commitWheelRelease(exactTorque);
  }, [commitWheelRelease]);

  const trafficConflict = trafficX > 250 && trafficX < 530;

  // Step 3: Safe Release on Green Gantry
  const triggerRelease = useCallback(() => {
    if (phaseRef.current !== 'release') return;
    const unsafe = trafficConflict;
    playPitSfx(unsafe ? 'unsafe' : 'go');

    const rawSec = stationaryMs / 1000;
    const totalSec = Number(Math.max(1.76, rawSec + brakeStatsRef.current.penaltySec).toFixed(2));
    const reactMs = releaseReadyAtRef.current ? Math.max(40, Math.round(performance.now() - releaseReadyAtRef.current)) : 160;
    const grade = unsafe
      ? 'UNSAFE · 危险放行 (+5s)'
      : totalSec <= 2.15
        ? 'S+ · 世界纪录级换胎'
        : totalSec <= 2.65
          ? 'S · 冠军车组水准'
          : totalSec <= 3.3
            ? 'A · 稳健无失误'
            : 'B · 进站偏慢';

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

    setResult({
      totalSec,
      brakeLabel: brakeStatsRef.current.label,
      brakePenaltySec: brakeStatsRef.current.penaltySec,
      wheelTimes: { ...wheelTimesRef.current },
      releaseReactMs: reactMs,
      unsafe,
      grade,
      isNewPb,
    });
    setStatusNotice(unsafe ? '警告：快车道有来车强行放行！' : `绿灯弹射！本次换胎静止用时 ${totalSec.toFixed(2)}s`);
    setPhase('exit');
    if (waitingManualRelease) onManualRelease();
  }, [trafficConflict, stationaryMs, pbSec, waitingManualRelease, onManualRelease]);

  // Smooth 60fps physics + single-gauge charge loop (calm, predictable, 0 erratic flashing!)
  useEffect(() => {
    if (!open) return;
    let rafId = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const cur = phaseRef.current;

      if (cur === 'approach') {
        const speed = brakePressedRef.current ? 0.95 : 0.42;
        setApproachU((u) => {
          const next = u + dt * speed;
          if (next >= 1) {
            if (isInteractive && !brakePressedRef.current) {
              brakeStatsRef.current = { label: '冲过停位线 (+0.55s)', penaltySec: 0.55 };
              setStopOffsetPx(18);
              playPitSfx('brake');
            }
            const fresh = makeFreshWheels();
            fresh.FL.status = 'active';
            fresh.FL.pullPx = 14;
            setWheels(fresh);
            setActiveWheelIdx(0);
            setTorquePct(0);
            stationaryStartRef.current = now;
            wheelStartRef.current = now;
            setStatusNotice('步骤 2/3 · 按住按钮或空格拧紧【左前 FL】，指针进入绿色区松手锁紧');
            setPhase('torque');
            return 1;
          }
          return next;
        });
      }

      if (cur === 'torque') {
        setJackLift((j) => clamp(j + dt * 5.0, 0, 1));
        if (stationaryStartRef.current) setStationaryMs(now - stationaryStartRef.current);

        // Animate active wheel tyre smoothly sliding back onto hub as torque charges!
        const activeId = WHEEL_ORDER[activeIdxRef.current];
        if (activeId) {
          setWheels((prev) => {
            const st = prev[activeId];
            const targetPull = holdingGunRef.current ? Math.max(0, 14 * (1 - torqueRef.current / 72)) : 14;
            if (Math.abs(st.pullPx - targetPull) < 0.2) return prev;
            return { ...prev, [activeId]: { ...st, pullPx: st.pullPx + (targetPull - st.pullPx) * Math.min(1, dt * 14) } };
          });
        }

        if (isInteractive) {
          if (holdingGunRef.current) {
            const elapsedHoldSec = Math.max(0, (now - holdStartRef.current) / 1000);
            const next = clamp(elapsedHoldSec * 165, 0, 100); // Framerate-independent ~0.48s steady climb to 80% sweet spot!
            setTorquePct(next);
            if (next >= 100) {
              commitWheelRelease(100);
            }
          } else {
            // Smooth gentle bleed-down if user released too early
            setTorquePct((p) => (p > 0 ? Math.max(0, p - dt * 140) : 0));
          }
        } else {
          // Automatic crew mode (for non-manual live races)
          setTorquePct((p) => {
            const next = p + dt * 195;
            if (next >= 82) {
              queueMicrotask(() => commitWheelRelease(82));
              return 0;
            }
            return next;
          });
        }
      }

      if (cur === 'release') {
        setJackLift((j) => clamp(j - dt * 6.5, 0, 1));
        if (stationaryStartRef.current) setStationaryMs(now - stationaryStartRef.current);
      }

      if (cur === 'exit') {
        setJackLift((j) => clamp(j - dt * 7, 0, 1));
        setExitU((u) => {
          const next = u + dt * 0.62;
          if (next >= 1) {
            setPhase('done');
            return 1;
          }
          return next;
        });
      }

      if (cur === 'torque' || cur === 'release') {
        setTrafficX((tx) => {
          const next = tx + dt * 240;
          return next > 920 ? -240 : next;
        });
      }

      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [open, isInteractive, commitWheelRelease]);

  // Unified ONE-KEY [Space] control: tap to Brake -> Hold/Release x4 for 4 Wheels -> tap to Release!
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.code === 'Space' && !e.repeat) {
        if (phaseRef.current === 'approach' && isInteractive) {
          e.preventDefault();
          triggerBrake();
        } else if (phaseRef.current === 'torque' && isInteractive) {
          e.preventDefault();
          startHoldGun();
        } else if (phaseRef.current === 'release' && isInteractive) {
          e.preventDefault();
          triggerRelease();
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && phaseRef.current === 'torque' && holdingGunRef.current) {
        e.preventDefault();
        endHoldGun();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [open, isInteractive, triggerBrake, startHoldGun, endHoldGun, triggerRelease, onClose]);

  const fallbackCar =
    observation.cars.find((c) => c.driverId === selectedDriverId) ??
    observation.cars.find((c) => c.driverId === playerDriverIds[0]) ??
    observation.cars[0];
  const displayCar = activePitCar ?? fallbackCar;

  const oldCompound: TyreCompound = displayCar?.tyreCompound ?? 'I';
  const newCompound: TyreCompound = isLiveStop
    ? (selectedCompounds[displayCar?.driverId ?? ''] ?? oldCompound)
    : practiceCompound;
  const oldMeta = COMPOUND_META[oldCompound];
  const newMeta = COMPOUND_META[newCompound];

  const boxStopX = BOX_CENTER_X + stopOffsetPx;
  const carPose = useMemo(() => {
    if (phase === 'idle') return { x: 112, y: FAST_LANE_Y, angleDeg: 0 };
    if (phase === 'approach') {
      return evalCubicBezier(
        [-90, FAST_LANE_Y],
        [120, FAST_LANE_Y],
        [200, BOX_CENTER_Y],
        [boxStopX, BOX_CENTER_Y],
        easeOutQuint(approachU),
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

  const wheelLocalPos: Record<WheelId, { dx: number; dy: number; dir: -1 | 1 }> = {
    FL: { dx: 53, dy: -36, dir: -1 },
    FR: { dx: 53, dy: 36, dir: 1 },
    RL: { dx: -68, dy: -37, dir: -1 },
    RR: { dx: -68, dy: 37, dir: 1 },
  };

  // Unified single meter value (Approach braking gauge OR Wheel torque gauge — ZERO layout shift!)
  const meterValPct = phase === 'approach' ? approachU * 100 : phase === 'torque' ? torquePct : phase === 'release' ? 100 : 0;
  const meterGreenStart = phase === 'approach' ? 68 : 72;
  const meterGreenWidth = phase === 'approach' ? 24 : 23;
  const inSweetSpot = meterValPct >= meterGreenStart && meterValPct <= meterGreenStart + meterGreenWidth;

  return (
    <div
      className={`fui-dock-host is-pit-stage ${expanded ? 'is-expanded' : ''}`}
      data-testid="pit-stop-overlay-modal"
      role="dialog"
      aria-modal="false"
      aria-label="写实维修区极速换胎控制台"
    >
      <div className="fui-overlay-panel">
        <div className="fui-overlay-rail">
          <div className="fui-rail-left">
            <span className={`fui-rail-tag ${isLiveStop || inBox ? 'is-critical' : ''}`}>
              PIT BOX // CH-03
            </span>
            <span>#{displayCar.driverNumber} {displayCar.driverCode} ({oldCompound} → {newCompound})</span>
            {pbSec !== null && <span style={{ color: '#22c55e' }}>PB {pbSec.toFixed(2)}s</span>}
          </div>
          <div className="fui-rail-right">
            <span>{floating ? '实赛悬浮' : '换胎控制台'} · 静止 {(stationaryMs / 1000).toFixed(2)}s</span>
          </div>
        </div>

        <header className="fui-overlay-header">
          <div className="fui-overlay-title-wrap">
            <h2>F1 维修区换胎 · 单键扭矩操控</h2>
            <span className="fui-overlay-subtitle">{statusNotice}</span>
          </div>
          <div className="fui-overlay-actions">
            {!isLiveStop && (
              <button type="button" className="pit-start-btn" data-testid="pit-demo-btn" onClick={startChallenge}>
                {phase === 'idle' || phase === 'done' ? '开始换胎挑战' : '重新开始'}
              </button>
            )}
            <button
              type="button"
              className="fui-close-btn"
              data-testid="pit-expand-toggle"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? '侧栏停靠' : '展开全览'}
            </button>
            <button type="button" className="fui-close-btn" data-testid="pit-overlay-close-btn" onClick={onClose}>
              收起 <kbd>Esc</kbd>
            </button>
          </div>
        </header>

        <div className="fui-overlay-body">
          <div className="pitbox-stack">
            <div className="pitbox-stage">
              {/* REALISTIC BROADCAST OVERHEAD PIT LANE VIEW (CALM & CLEAN — ONLY ONE FOCUSED WHEEL!) */}
              <div className="pit3d-stage-wrap" data-testid="pitbox-animation-svg">
                <svg viewBox="0 0 740 300" className="pit3d-bg-svg">
                  <rect x="0" y="0" width="740" height="52" fill="#101013" />
                  <rect x="0" y="52" width="740" height="156" fill="#1b1b1e" />
                  <rect x="0" y="208" width="740" height="92" fill="#151518" />
                  <line x1="0" y1="52" x2="740" y2="52" stroke="rgba(255,255,255,0.14)" strokeWidth="1.2" />

                  <text x="14" y="20" fill="#71717a" fontSize="9" fontFamily="var(--font-mono)" fontWeight={700}>
                    GARAGE BAY // {displayCar.teamShortName.toUpperCase()} · TARGET: {newMeta.shortLabel} ({newCompound})
                  </text>

                  {/* Entry/Exit Rubber Track Marks */}
                  <path
                    d={`M -40 ${FAST_LANE_Y} C 120 ${FAST_LANE_Y}, 200 ${BOX_CENTER_Y}, ${BOX_CENTER_X} ${BOX_CENTER_Y} C 520 ${BOX_CENTER_Y}, 580 ${FAST_LANE_Y}, 820 ${FAST_LANE_Y}`}
                    fill="none"
                    stroke="rgba(255,255,255,0.08)"
                    strokeWidth="22"
                  />

                  {/* Painted Pit Box & Yellow STOP MARK */}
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
                    FAST LANE 80 KM/H · {trafficConflict ? '⚠ 快车道有来车，请稍等！' : '快车道安全 CLEAR'}
                  </text>

                  {/* FIA 5-Light Overhead Gantry */}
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

                  {/* Pit Crew Silhouettes */}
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

                  {/* Passing Photorealistic Rival Car in Fast Lane */}
                  {trafficX > -140 && trafficX < 880 && (
                    <g transform={`translate(${trafficX}, ${FAST_LANE_Y})`}>
                      <image href="images/f1-pitbox-car.webp" x={-CAR_W / 2} y={-CAR_H / 2} width={CAR_W} height={CAR_H} opacity="0.88" />
                      <rect x="-36" y="-44" width="72" height="14" rx="2" fill="rgba(9,9,11,0.88)" stroke="#e10600" strokeWidth="1" />
                      <text x="0" y="-34" fill="#fca5a5" fontSize="8" fontFamily="var(--font-mono)" fontWeight={700} textAnchor="middle">RIVAL 80km/h</text>
                    </g>
                  )}

                  {/* PHOTOREALISTIC STUDIO F1 CAR */}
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

                  {/* Calm Single Focus Reticle ONLY on the 1 Currently Active Wheel (Zero Multi-Flashing!) */}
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

                  {/* Post-Stop Clean Scoreboard */}
                  {phase === 'done' && result && (
                    <g transform="translate(150, 74)">
                      <rect x="0" y="0" width="440" height="106" rx="2" fill="rgba(9,9,11,0.94)" stroke={result.unsafe ? '#e10600' : '#22c55e'} strokeWidth="2" />
                      <text x="220" y="34" fill={result.unsafe ? '#fca5a5' : '#4ade80'} fontSize="21" fontFamily="var(--font-mono)" fontWeight={800} textAnchor="middle">
                        {result.totalSec.toFixed(2)}s · {result.grade}
                      </text>
                      <text x="220" y="58" fill="#e4e4e7" fontSize="11" fontFamily="var(--font-mono)" textAnchor="middle">
                        刹停: {result.brakeLabel} · 放行反应: {result.releaseReactMs}ms
                      </text>
                      <text x="220" y="80" fill="#a1a1aa" fontSize="10.5" fontFamily="var(--font-mono)" textAnchor="middle">
                        FL {result.wheelTimes.FL}s · FR {result.wheelTimes.FR}s · RR {result.wheelTimes.RR}s · RL {result.wheelTimes.RL}s {result.isNewPb ? '· ★ 新纪录!' : ''}
                      </text>
                    </g>
                  )}
                </svg>
              </div>
            </div>

            {/* FIXED-HEIGHT, ZERO-JUMP SINGLE-FOCUS CONTROL DECK */}
            <div className="eng-col">
              <section className="eng-block">
                <div className="eng-block-head">
                  <h3>单焦点扭矩操控台（全程仅需空格或按住主按钮）</h3>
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

                {/* Fixed 4-Wheel Quiet Progress Bar (Never jumps or flickers!) */}
                <div className="pit-wheel-strip">
                  {WHEEL_ORDER.map((w) => {
                    const st = wheels[w];
                    return (
                      <div key={w} className={`pit-ws-item is-${st.status}`}>
                        <span>{WHEEL_LABELS[w]}</span>
                        <strong>{st.status === 'done' ? `${st.sec?.toFixed(2)}s ✓` : st.status === 'active' ? '作业中' : '待命'}</strong>
                      </div>
                    );
                  })}
                </div>

                {/* Single Calm High-Precision Gauge (Brake Marker in Step 1 -> Torque 0..1200 Nm in Step 2!) */}
                <div className="pit-single-gauge" data-testid="pit-single-gauge">
                  <div className="pit-gauge-head">
                    <span>
                      {phase === 'approach'
                        ? '压线刹停标尺（指针进绿区点按）'
                        : phase === 'torque'
                          ? `当前风炮：${WHEEL_LABELS[activeWheelId]}（按住充能 → 绿区松手锁紧）`
                          : phase === 'release'
                            ? trafficConflict
                              ? '⚠ 快车道有来车！等待空档放行'
                              : '✓ 快车道安全！立即绿灯放行'
                            : '风炮扭矩与刹停综合仪'}
                    </span>
                    <strong className="mono">
                      {phase === 'torque' ? `${Math.round(torquePct * 12)} Nm` : `${(stationaryMs / 1000).toFixed(2)}s`}
                    </strong>
                  </div>
                  <div className="pit-gauge-track">
                    <div
                      className="pit-gauge-sweet"
                      style={{ left: `${meterGreenStart}%`, width: `${meterGreenWidth}%` }}
                    />
                    <div
                      className={`pit-gauge-fill ${inSweetSpot ? 'is-sweet' : meterValPct > meterGreenStart + meterGreenWidth ? 'is-over' : ''}`}
                      style={{ width: `${clamp(meterValPct, 0, 100)}%` }}
                    />
                  </div>
                </div>

                {/* SINGLE FIXED PRIMARY ACTION BUTTON (Position & Height NEVER Jump!) */}
                {phase === 'idle' || phase === 'done' ? (
                  <button type="button" className="pit-primary-trigger is-go" data-testid="pit-main-trigger-btn" onClick={startChallenge}>
                    {phase === 'done' ? '再来一局 · 刷新换胎纪录' : '开始 F1 换胎挑战'}
                  </button>
                ) : phase === 'approach' ? (
                  <button
                    type="button"
                    className="pit-primary-trigger is-brake"
                    data-testid="pit-main-trigger-btn"
                    disabled={brakePressed}
                    onClick={triggerBrake}
                  >
                    {brakePressed ? `${brakeStatsRef.current.label} · 平滑减速停稳中…` : '点击压线刹停 · BRAKE [Space]'}
                  </button>
                ) : phase === 'torque' ? (
                  <button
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
                        ? `★ 绿区已达额定扭矩！立即松手锁紧 ${WHEEL_LABELS[activeWheelId]}`
                        : `风炮拧紧中 ${Math.round(torquePct)}%…（进绿区松手）`
                      : `按住拧紧 ${WHEEL_LABELS[activeWheelId]} · 绿区松手 [按住 Space]`}
                  </button>
                ) : phase === 'release' ? (
                  <button
                    type="button"
                    className={`pit-primary-trigger ${trafficConflict ? 'is-danger' : 'is-go'}`}
                    data-testid="pit-main-trigger-btn"
                    onClick={triggerRelease}
                  >
                    {trafficConflict ? '⚠ 快车道有来车（强行放行将受罚）' : '绿灯弹射放行 · RELEASE GO [Space]'}
                  </button>
                ) : (
                  <button type="button" className="pit-primary-trigger" data-testid="pit-main-trigger-btn" disabled>
                    赛车加速驶离维修区…
                  </button>
                )}
              </section>

              <section className="eng-block">
                <div className="eng-two-col">
                  <div className="eng-kv-row">
                    <span>进站自动弹出</span>
                    <button type="button" className="fui-layer-btn" data-testid="pit-autopopup-toggle" aria-pressed={autoPopupEnabled} onClick={onToggleAutoPopup}>
                      {autoPopupEnabled ? '已开' : '已关'}
                    </button>
                  </div>
                  <div className="eng-kv-row">
                    <span>实赛亲手控</span>
                    <button type="button" className="fui-layer-btn" data-testid="pit-manual-mode-toggle" aria-pressed={manualPitMode} onClick={onToggleManualPitMode}>
                      {manualPitMode ? '手动' : '自动'}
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
