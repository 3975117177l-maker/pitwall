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

type WheelId = 'FL' | 'FR' | 'RL' | 'RR';
type BeatStage = 'idle' | 'beat1_brake' | 'beat2_guns' | 'beat3_release' | 'exiting' | 'done';

interface WheelGameplayState {
  status: 'pending' | 'swapping' | 'locked' | 'jammed';
  phase: number;
  speed: number;
  pullPx: number;
  flash: number;
  jamTimer: number;
  feedback?: 'PERFECT' | 'GOOD' | 'JAM';
}

interface PitResultSummary {
  totalSec: number;
  brakePenaltySec: number;
  brakeLabel: string;
  perfectWheels: number;
  jams: number;
  releaseReactMs: number;
  unsafe: boolean;
  grade: string;
  isNewPb: boolean;
}

const WHEEL_IDS: WheelId[] = ['FL', 'FR', 'RL', 'RR'];
const WHEEL_KEYS: Record<WheelId, { num: string; letter: string; label: string }> = {
  FL: { num: '1', letter: 'Q', label: '左前 FL' },
  FR: { num: '2', letter: 'W', label: '右前 FR' },
  RL: { num: '3', letter: 'A', label: '左后 RL' },
  RR: { num: '4', letter: 'S', label: '右后 RR' },
};
const PB_STORAGE_KEY = 'pitwall_pitstop_pb_sec_v1';

// Realistic broadcast-scale pit-box stage (viewBox 740x300; photorealistic F1 car is 206x96px!)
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

/** Realistic physical ease-out quintic braking curve (feels like real 80 km/h -> 0 km/h carbon brakes!) */
function easeOutQuint(t: number): number {
  const u = clamp(t, 0, 1);
  return 1 - Math.pow(1 - u, 4.2);
}

function easeInCubic(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * u;
}

function playPitSfx(kind: 'brake' | 'gun_ok' | 'gun_jam' | 'drop' | 'go' | 'unsafe'): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (kind === 'gun_ok') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(1450, now);
      osc.frequency.exponentialRampToValueAtTime(2650, now + 0.08);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.14);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.start(now);
      osc.stop(now + 0.16);
    } else if (kind === 'gun_jam') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(210, now);
      osc.frequency.setValueAtTime(155, now + 0.08);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.22);
    } else if (kind === 'brake') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(280, now);
      osc.frequency.exponentialRampToValueAtTime(75, now + 0.16);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.18);
    } else if (kind === 'drop') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(130, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.14);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.start(now);
      osc.stop(now + 0.16);
    } else if (kind === 'go') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1046, now);
      osc.frequency.setValueAtTime(1318, now + 0.07);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.22);
    } else {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.setValueAtTime(220, now + 0.14);
      gain.gain.setValueAtTime(0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.start(now);
      osc.stop(now + 0.3);
    }
    setTimeout(() => void ctx.close().catch(() => {}), 380);
  } catch {
    // Ignore audio errors
  }
}

function createInitialWheels(): Record<WheelId, WheelGameplayState> {
  return {
    FL: { status: 'pending', phase: 0.14, speed: 0.68, pullPx: 0, flash: 0, jamTimer: 0 },
    FR: { status: 'pending', phase: 0.40, speed: 0.72, pullPx: 0, flash: 0, jamTimer: 0 },
    RL: { status: 'pending', phase: 0.64, speed: 0.66, pullPx: 0, flash: 0, jamTimer: 0 },
    RR: { status: 'pending', phase: 0.88, speed: 0.70, pullPx: 0, flash: 0, jamTimer: 0 },
  };
}

function readPbSec(): number | null {
  try {
    const raw = window.localStorage.getItem(PB_STORAGE_KEY);
    if (!raw) return null;
    const val = Number(raw);
    return Number.isFinite(val) && val > 1.0 && val < 20 ? val : null;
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
  const [stage, setStage] = useState<BeatStage>('idle');
  const [practiceCompound, setPracticeCompound] = useState<TyreCompound>('S');
  /** Smooth physical approach 0..1 (NEVER teleported on brake click!) */
  const [approachU, setApproachU] = useState(0);
  /** Target stop offset along X (0 = perfect on STOP MARK, -14 = early, +16 = overshoot) */
  const [stopOffsetPx, setStopOffsetPx] = useState(0);
  const [brakePressed, setBrakePressed] = useState(false);
  const [exitU, setExitU] = useState(0);
  const [jackLift, setJackLift] = useState(0);
  const [wheels, setWheels] = useState<Record<WheelId, WheelGameplayState>>(createInitialWheels);
  const [trafficX, setTrafficX] = useState(-160);
  const [stationaryMs, setStationaryMs] = useState(0);
  const [brakeFeedback, setBrakeFeedback] = useState<{ label: string; penaltySec: number } | null>(null);
  const [result, setResult] = useState<PitResultSummary | null>(null);
  const [pbSec, setPbSec] = useState<number | null>(() => readPbSec());
  const [isPractice, setIsPractice] = useState(false);

  const stageRef = useRef(stage);
  stageRef.current = stage;
  const brakePressedRef = useRef(brakePressed);
  brakePressedRef.current = brakePressed;
  const stationaryStartRef = useRef<number | null>(null);
  const releaseReadyAtRef = useRef<number | null>(null);
  const statsRef = useRef({ brakePenaltySec: 0, brakeLabel: '精准压线', perfectWheels: 0, jams: 0 });

  const activePitCar =
    playerDriverIds
      .map((id) => observation.cars.find((c) => c.driverId === id))
      .find((c): c is CarStandingView => Boolean(c && c.path !== 'track')) ?? null;

  const isLiveStop = Boolean(activePitCar);
  const isInteractive = isPractice || (isLiveStop && (manualPitMode || waitingManualRelease));

  const startChallenge = useCallback(() => {
    setIsPractice(true);
    setResult(null);
    setBrakeFeedback(null);
    setBrakePressed(false);
    setStopOffsetPx(0);
    setApproachU(0);
    setExitU(0);
    setJackLift(0);
    setWheels(createInitialWheels());
    setStationaryMs(0);
    setTrafficX(-180);
    stationaryStartRef.current = null;
    releaseReadyAtRef.current = null;
    statsRef.current = { brakePenaltySec: 0, brakeLabel: '精准压线', perfectWheels: 0, jams: 0 };
    setStage('beat1_brake');
  }, []);

  useEffect(() => {
    if (!open) {
      setIsPractice(false);
      setStage('idle');
      return;
    }
    if (!isLiveStop) return;
    setIsPractice(false);
    if (waitingManualRelease) {
      if (stageRef.current === 'idle' || stageRef.current === 'beat1_brake') {
        setApproachU(1);
        setWheels(createInitialWheels());
        stationaryStartRef.current = performance.now();
        setStage('beat2_guns');
      }
      return;
    }
    if (activePitCar?.path === 'pit_entry' || activePitCar?.path === 'pit_lane') {
      if (stageRef.current === 'idle') {
        setApproachU(0);
        setBrakePressed(false);
        setStopOffsetPx(0);
        setExitU(0);
        setJackLift(0);
        setWheels(createInitialWheels());
        setStage('beat1_brake');
      }
    } else if (activePitCar?.path === 'pit_box') {
      if (stageRef.current === 'idle' || stageRef.current === 'beat1_brake') {
        setApproachU(1);
        stationaryStartRef.current = performance.now();
        setStage('beat2_guns');
      }
    } else if (activePitCar?.path === 'pit_exit') {
      if (stageRef.current !== 'exiting' && stageRef.current !== 'done') {
        setWheels((prev) => {
          const locked = { ...prev };
          for (const w of WHEEL_IDS) locked[w] = { ...locked[w], status: 'locked', pullPx: 0 };
          return locked;
        });
        setStage('exiting');
      }
    }
  }, [open, isLiveStop, waitingManualRelease, activePitCar?.path]);

  // Beat 1: ZERO-TELEPORT physical brake command! Sets target stopping offset while car finishes gliding smoothly to halt!
  const handleBrakeToMarks = useCallback(() => {
    if (stageRef.current !== 'beat1_brake' || !isInteractive || brakePressedRef.current) return;
    playPitSfx('brake');
    setBrakePressed(true);
    let penaltySec = 0;
    let label = 'PERFECT · 完美压线 (+0.00s)';
    let offset = 0;
    if (approachU >= 0.70 && approachU <= 0.94) {
      penaltySec = 0;
      label = 'PERFECT · 完美压线 (+0.00s)';
      offset = 0;
    } else if (approachU >= 0.50 && approachU < 0.70) {
      penaltySec = 0.25;
      label = 'GOOD · 略微偏早 (+0.25s)';
      offset = -12;
    } else if (approachU < 0.50) {
      penaltySec = 0.50;
      label = 'EARLY · 刹停过早 (+0.50s)';
      offset = -20;
    } else {
      penaltySec = 0.45;
      label = 'LATE · 略微冲线 (+0.45s)';
      offset = 14;
    }
    statsRef.current.brakePenaltySec = penaltySec;
    statsRef.current.brakeLabel = label;
    setStopOffsetPx(offset);
    setBrakeFeedback({ label, penaltySec });
  }, [approachU, isInteractive]);

  const handleWheelGun = useCallback(
    (w: WheelId) => {
      if (stageRef.current !== 'beat2_guns' || !isInteractive) return;
      setWheels((prev) => {
        const cur = prev[w];
        if (cur.status === 'locked' || cur.status === 'swapping') return prev;
        const inPerfect = cur.phase >= 0.60 && cur.phase <= 0.88;
        const inGood = cur.phase >= 0.45 && cur.phase <= 0.96;
        if (inPerfect || inGood) {
          playPitSfx('gun_ok');
          if (inPerfect) statsRef.current.perfectWheels += 1;
          return {
            ...prev,
            [w]: {
              ...cur,
              status: 'swapping',
              pullPx: 20,
              flash: 1,
              jamTimer: 0,
              feedback: inPerfect ? 'PERFECT' : 'GOOD',
            },
          };
        }
        playPitSfx('gun_jam');
        statsRef.current.jams += 1;
        return {
          ...prev,
          [w]: {
            ...cur,
            status: 'jammed',
            jamTimer: 0.42,
            flash: 1,
            phase: 0.16,
            feedback: 'JAM',
          },
        };
      });
    },
    [isInteractive],
  );

  const handleCrewAssistAll = useCallback(() => {
    if (stageRef.current !== 'beat2_guns') return;
    playPitSfx('gun_ok');
    setWheels((prev) => {
      const next = { ...prev };
      for (const w of WHEEL_IDS) {
        if (next[w].status !== 'locked') {
          next[w] = { ...next[w], status: 'swapping', pullPx: 18, flash: 1, feedback: 'GOOD' };
        }
      }
      return next;
    });
  }, []);

  const allWheelsLocked = WHEEL_IDS.every((w) => wheels[w].status === 'locked');
  const trafficConflict = trafficX > 250 && trafficX < 530;

  useEffect(() => {
    if (stage === 'beat2_guns' && allWheelsLocked) {
      playPitSfx('drop');
      releaseReadyAtRef.current = performance.now();
      if (isInteractive) {
        setStage('beat3_release');
      } else {
        setStage('exiting');
      }
    }
  }, [stage, allWheelsLocked, isInteractive]);

  const handleRelease = useCallback(() => {
    if (stageRef.current !== 'beat3_release' || !allWheelsLocked) return;
    const unsafe = trafficConflict;
    playPitSfx(unsafe ? 'unsafe' : 'go');

    const rawSec = stationaryMs / 1000;
    const totalSec = Number(Math.max(1.78, rawSec + statsRef.current.brakePenaltySec).toFixed(2));
    const reactMs = releaseReadyAtRef.current ? Math.max(40, Math.round(performance.now() - releaseReadyAtRef.current)) : 180;
    const grade = unsafe
      ? 'UNSAFE · 危险放行 (+5s 罚时)'
      : totalSec <= 2.05
        ? 'S+ · 世界纪录级换胎'
        : totalSec <= 2.45
          ? 'S · 冠军车组水准'
          : totalSec <= 3.1
            ? 'A · 稳健无失误'
            : 'B · 进站偏慢';

    let isNewPb = false;
    if (!unsafe && (pbSec === null || totalSec < pbSec)) {
      isNewPb = true;
      setPbSec(totalSec);
      try {
        window.localStorage.setItem(PB_STORAGE_KEY, totalSec.toFixed(2));
      } catch {
        // Ignore storage errors
      }
    }

    setResult({
      totalSec,
      brakePenaltySec: statsRef.current.brakePenaltySec,
      brakeLabel: statsRef.current.brakeLabel,
      perfectWheels: statsRef.current.perfectWheels,
      jams: statsRef.current.jams,
      releaseReactMs: reactMs,
      unsafe,
      grade,
      isNewPb,
    });
    setStage('exiting');
    if (waitingManualRelease) onManualRelease();
  }, [allWheelsLocked, trafficConflict, stationaryMs, pbSec, waitingManualRelease, onManualRelease]);

  // Smooth 60fps physical trajectory & wheel-gun rhythm loop (ZERO teleportation!)
  useEffect(() => {
    if (!open) return;
    let rafId = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.12, (now - last) / 1000);
      last = now;
      const curStage = stageRef.current;

      if (curStage === 'beat1_brake') {
        // Car smoothly glides all the way to u=1 (faster finish if brake already pressed, zero snapping!)
        const rate = brakePressedRef.current ? 0.92 : 0.42;
        setApproachU((u) => {
          const next = u + dt * rate;
          if (next >= 1) {
            if (isInteractive && !brakePressedRef.current) {
              statsRef.current.brakePenaltySec = 0.65;
              statsRef.current.brakeLabel = 'OVERSHOOT · 冲过停位线 (+0.65s)';
              setStopOffsetPx(18);
              setBrakeFeedback({ label: 'OVERSHOOT · 冲过停位线 (+0.65s)', penaltySec: 0.65 });
              playPitSfx('brake');
            }
            stationaryStartRef.current = now;
            setStage('beat2_guns');
            return 1;
          }
          return next;
        });
      }

      if (curStage === 'beat2_guns') {
        setJackLift((j) => clamp(j + dt * 5.2, 0, 1));
        if (stationaryStartRef.current) setStationaryMs(now - stationaryStartRef.current);
        setWheels((prev) => {
          const next = { ...prev };
          let changed = false;
          for (const w of WHEEL_IDS) {
            const st = prev[w];
            if (st.status === 'pending') {
              next[w] = { ...st, phase: (st.phase + dt * st.speed) % 1, flash: Math.max(0, st.flash - dt * 3) };
              changed = true;
            } else if (st.status === 'jammed') {
              const jt = Math.max(0, st.jamTimer - dt);
              next[w] = { ...st, jamTimer: jt, status: jt <= 0 ? 'pending' : 'jammed', flash: Math.max(0, st.flash - dt * 3) };
              changed = true;
            } else if (st.status === 'swapping') {
              const pull = Math.max(0, st.pullPx - dt * 115);
              next[w] = { ...st, pullPx: pull, flash: Math.max(0, st.flash - dt * 2.8), status: pull <= 0.4 ? 'locked' : 'swapping' };
              changed = true;
            } else if (st.flash > 0) {
              next[w] = { ...st, flash: Math.max(0, st.flash - dt * 3) };
              changed = true;
            }
          }
          return changed ? next : prev;
        });

        if (!isInteractive) {
          setWheels((prev) => {
            const next = { ...prev };
            for (const w of WHEEL_IDS) {
              if (next[w].status === 'pending' && next[w].phase > 0.72) {
                next[w] = { ...next[w], status: 'swapping', pullPx: 18, flash: 1 };
              }
            }
            return next;
          });
        }
      }

      if (curStage === 'beat3_release') {
        setJackLift((j) => clamp(j - dt * 6.5, 0, 1));
        if (stationaryStartRef.current) setStationaryMs(now - stationaryStartRef.current);
      }

      if (curStage === 'exiting') {
        setJackLift((j) => clamp(j - dt * 7, 0, 1));
        setExitU((u) => {
          const next = u + dt * 0.62;
          if (next >= 1) {
            setStage('done');
            return 1;
          }
          return next;
        });
      }

      if (curStage === 'beat2_guns' || curStage === 'beat3_release') {
        setTrafficX((tx) => {
          const next = tx + dt * 270;
          return next > 920 ? -240 : next;
        });
      }

      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [open, isInteractive]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (!isInteractive) return;
      const k = e.key.toLowerCase();
      if (k === '1' || k === 'q') { e.preventDefault(); handleWheelGun('FL'); }
      else if (k === '2' || k === 'w') { e.preventDefault(); handleWheelGun('FR'); }
      else if (k === '3' || k === 'a') { e.preventDefault(); handleWheelGun('RL'); }
      else if (k === '4' || k === 's') { e.preventDefault(); handleWheelGun('RR'); }
      else if (e.code === 'Space') {
        if (stageRef.current === 'beat1_brake') { e.preventDefault(); handleBrakeToMarks(); }
        else if (stageRef.current === 'beat3_release') { e.preventDefault(); handleRelease(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, isInteractive, handleWheelGun, handleBrakeToMarks, handleRelease, onClose]);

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

  // Realistic gradual shallow-angle F1 pit-box entry & exit spline (like real F1 broadcast overhead!)
  const boxStopX = BOX_CENTER_X + stopOffsetPx;
  const carPose = useMemo(() => {
    if (stage === 'idle') return { x: 112, y: FAST_LANE_Y, angleDeg: 0 };
    if (stage === 'beat1_brake') {
      return evalCubicBezier(
        [-90, FAST_LANE_Y],
        [120, FAST_LANE_Y],
        [200, BOX_CENTER_Y],
        [boxStopX, BOX_CENTER_Y],
        easeOutQuint(approachU),
      );
    }
    if (stage === 'exiting') {
      return evalCubicBezier(
        [boxStopX, BOX_CENTER_Y],
        [520, BOX_CENTER_Y],
        [580, FAST_LANE_Y],
        [860, FAST_LANE_Y],
        easeInCubic(exitU),
      );
    }
    if (stage === 'done') return { x: 860, y: FAST_LANE_Y, angleDeg: 0 };
    return { x: boxStopX, y: BOX_CENTER_Y, angleDeg: 0 };
  }, [stage, approachU, exitU, boxStopX]);

  if (!open || !displayCar) return null;

  const inBox = stage === 'beat2_guns' || stage === 'beat3_release';
  const greenGantry = stage === 'exiting' || stage === 'done' || (stage === 'beat3_release' && !trafficConflict);
  const lockedCount = WHEEL_IDS.filter((w) => wheels[w].status === 'locked').length;

  // Exact wheel hub offsets relative to the 206x96px photorealistic F1 car center!
  const wheelLocalPos: Record<WheelId, { dx: number; dy: number; dir: -1 | 1 }> = {
    FL: { dx: 53, dy: -36, dir: -1 },
    FR: { dx: 53, dy: 36, dir: 1 },
    RL: { dx: -68, dy: -37, dir: -1 },
    RR: { dx: -68, dy: 37, dir: 1 },
  };

  return (
    <div
      className={`fui-dock-host is-pit-stage ${expanded ? 'is-expanded' : ''}`}
      data-testid="pit-stop-overlay-modal"
      role="dialog"
      aria-modal="false"
      aria-label="写实维修区极速换胎挑战与实赛控制台"
    >
      <div className="fui-overlay-panel">
        <div className="fui-overlay-rail">
          <div className="fui-rail-left">
            <span className={`fui-rail-tag ${isLiveStop || inBox ? 'is-critical' : ''}`}>
              PIT BOX LIVE // CH-03
            </span>
            <span>#{displayCar.driverNumber} {displayCar.driverCode} ({oldCompound} → {newCompound})</span>
            {pbSec !== null && <span style={{ color: '#22c55e' }}>个人纪录 PB {pbSec.toFixed(2)}s</span>}
          </div>
          <div className="fui-rail-right">
            <span>{floating ? '实赛悬浮' : '极速挑战'} · 静止 {(stationaryMs / 1000).toFixed(2)}s</span>
          </div>
        </div>

        <header className="fui-overlay-header">
          <div className="fui-overlay-title-wrap">
            <h2>F1 维修区实景 · 极速进站三连击</h2>
            <span className="fui-overlay-subtitle">① 绿区压线刹停 [空格] → ② 四轮风炮踩绿点 [1/2/3/4 或点轮] → ③ 避车绿灯弹射 [空格]</span>
          </div>
          <div className="fui-overlay-actions">
            {!isLiveStop && (
              <button type="button" className="pit-start-btn" data-testid="pit-demo-btn" onClick={startChallenge}>
                {stage === 'idle' || stage === 'done' ? '开始换胎挑战' : '重新挑战'}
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
              <div className="pit-beats-bar">
                <div className={`pit-beat-pill ${stage === 'beat1_brake' ? 'is-active' : brakeFeedback ? 'is-done' : ''}`}>
                  <span>1. 压线刹停</span>
                  <strong>{brakeFeedback ? (brakeFeedback.penaltySec === 0 ? 'PERFECT' : `+${brakeFeedback.penaltySec}s`) : 'Space'}</strong>
                </div>
                <div className={`pit-beat-pill ${stage === 'beat2_guns' ? 'is-active' : allWheelsLocked ? 'is-done' : ''}`}>
                  <span>2. 风炮锁紧</span>
                  <strong>{lockedCount}/4</strong>
                </div>
                <div className={`pit-beat-pill ${stage === 'beat3_release' ? (trafficConflict ? 'is-danger' : 'is-go') : stage === 'exiting' || stage === 'done' ? 'is-done' : ''}`}>
                  <span>3. 绿灯弹射</span>
                  <strong>{stage === 'beat3_release' ? (trafficConflict ? '有来车!' : 'GO!') : result ? `${result.totalSec}s` : '待命'}</strong>
                </div>
              </div>

              {/* REALISTIC BROADCAST-SCALE OVERHEAD PIT LANE STAGE */}
              <div className="pit3d-stage-wrap" data-testid="pitbox-animation-svg">
                <svg viewBox="0 0 740 300" className="pit3d-bg-svg">
                  {/* Garage Apron, Working Lane (#1b1b1e matches studio car asphalt!), Fast Lane */}
                  <rect x="0" y="0" width="740" height="52" fill="#101013" />
                  <rect x="0" y="52" width="740" height="156" fill="#1b1b1e" />
                  <rect x="0" y="208" width="740" height="92" fill="#151518" />
                  <line x1="0" y1="52" x2="740" y2="52" stroke="rgba(255,255,255,0.14)" strokeWidth="1.2" />

                  <text x="14" y="20" fill="#71717a" fontSize="9" fontFamily="var(--font-mono)" fontWeight={700}>
                    GARAGE BAY // {displayCar.teamShortName.toUpperCase()} · NEXT TYRE: {newMeta.shortLabel} ({newCompound})
                  </text>

                  {/* Entry/Exit Faint Tire Rubber Marks on Asphalt */}
                  <path
                    d={`M -40 ${FAST_LANE_Y} C 120 ${FAST_LANE_Y}, 200 ${BOX_CENTER_Y}, ${BOX_CENTER_X} ${BOX_CENTER_Y} C 520 ${BOX_CENTER_Y}, 580 ${FAST_LANE_Y}, 820 ${FAST_LANE_Y}`}
                    fill="none"
                    stroke="rgba(255,255,255,0.09)"
                    strokeWidth="22"
                  />
                  <path
                    d={`M -40 ${FAST_LANE_Y} C 120 ${FAST_LANE_Y}, 200 ${BOX_CENTER_Y}, ${BOX_CENTER_X} ${BOX_CENTER_Y} C 520 ${BOX_CENTER_Y}, 580 ${FAST_LANE_Y}, 820 ${FAST_LANE_Y}`}
                    fill="none"
                    stroke="rgba(255,255,255,0.16)"
                    strokeWidth="1.2"
                    strokeDasharray="6 6"
                  />

                  {/* Painted Pit Box & Yellow Front-Axle STOP MARK */}
                  <rect
                    x={BOX_CENTER_X - 116}
                    y={BOX_CENTER_Y - 54}
                    width="232"
                    height="108"
                    fill="none"
                    stroke={greenGantry ? '#22c55e' : inBox ? '#eab308' : 'rgba(255,255,255,0.28)'}
                    strokeWidth="1.6"
                    strokeDasharray="8 5"
                  />
                  <line x1={BOX_CENTER_X + 53} y1={BOX_CENTER_Y - 52} x2={BOX_CENTER_X + 53} y2={BOX_CENTER_Y + 52} stroke="#eab308" strokeWidth="2.4" />
                  <text x={BOX_CENTER_X + 60} y={BOX_CENTER_Y + 50} fill="#eab308" fontSize="8.5" fontFamily="var(--font-mono)" fontWeight={700}>STOP MARK</text>

                  {/* Fast Lane White Line + Pit Wall Red Boundary */}
                  <line x1="0" y1="208" x2="740" y2="208" stroke="#e4e4e7" strokeWidth="1.8" strokeDasharray="16 10" strokeOpacity="0.48" />
                  <line x1="0" y1="296" x2="740" y2="296" stroke="#e10600" strokeWidth="3.5" />
                  <text x="14" y="288" fill="#a1a1aa" fontSize="9" fontFamily="var(--font-mono)">
                    FAST LANE 80 KM/H · {trafficConflict ? '⚠ 快车道有对手车辆通过！' : '快车道安全 CLEAR'}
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
                        fill={greenGantry ? '#22c55e' : inBox && i < lockedCount ? '#eab308' : inBox ? '#e10600' : '#27272a'}
                      />
                    ))}
                  </g>

                  {/* Realistic 18-Person Pit Crew Silhouettes around the Box */}
                  <g opacity={inBox ? 0.96 : 0.55}>
                    {/* Front & Rear Jackmen */}
                    <g transform={`translate(${boxStopX + 120 - jackLift * 14}, ${BOX_CENTER_Y})`}>
                      <circle cx="0" cy="0" r="6" fill="#27272a" stroke="#d4d4d8" strokeWidth="1.2" />
                      <line x1="-6" y1="0" x2="-19" y2="0" stroke={jackLift > 0.2 ? '#eab308' : '#a1a1aa'} strokeWidth="2.4" />
                    </g>
                    <g transform={`translate(${boxStopX - 118 + jackLift * 14}, ${BOX_CENTER_Y})`}>
                      <circle cx="0" cy="0" r="6" fill="#27272a" stroke="#d4d4d8" strokeWidth="1.2" />
                      <line x1="6" y1="0" x2="19" y2="0" stroke={jackLift > 0.2 ? '#eab308' : '#a1a1aa'} strokeWidth="2.4" />
                    </g>
                    {/* 4 Corner 3-Man Wheel Crews */}
                    {WHEEL_IDS.map((w) => {
                      const lp = wheelLocalPos[w];
                      const cx = boxStopX + lp.dx;
                      const cy = BOX_CENTER_Y + lp.dy + lp.dir * (24 - jackLift * 5);
                      const col = wheels[w].status === 'locked' ? '#22c55e' : wheels[w].status === 'jammed' ? '#ef4444' : '#d4d4d8';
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
                      <image
                        href="images/f1-pitbox-car.webp"
                        x={-CAR_W / 2}
                        y={-CAR_H / 2}
                        width={CAR_W}
                        height={CAR_H}
                        opacity="0.88"
                      />
                      <rect x="-36" y="-44" width="72" height="14" rx="2" fill="rgba(9,9,11,0.88)" stroke="#e10600" strokeWidth="1" />
                      <text x="0" y="-34" fill="#fca5a5" fontSize="8" fontFamily="var(--font-mono)" fontWeight={700} textAnchor="middle">
                        RIVAL 80km/h
                      </text>
                    </g>
                  )}

                  {/* PHOTOREALISTIC STUDIO TOP-DOWN F1 CAR (TRUE BROADCAST SCALE!) */}
                  <g
                    transform={`translate(${carPose.x.toFixed(1)}, ${carPose.y.toFixed(1)}) rotate(${carPose.angleDeg.toFixed(2)}) scale(${(1 + jackLift * 0.045).toFixed(4)})`}
                  >
                    <image
                      href="images/f1-pitbox-car.webp"
                      x={-CAR_W / 2}
                      y={-CAR_H / 2}
                      width={CAR_W}
                      height={CAR_H}
                    />
                    {/* Compound Sidewall Indicator Strips + Detached Swapping Tyre Animation */}
                    {WHEEL_IDS.map((w) => {
                      const lp = wheelLocalPos[w];
                      const st = wheels[w];
                      const isNew = st.status === 'swapping' || st.status === 'locked';
                      const col = isNew ? newMeta.color : oldMeta.color;
                      return (
                        <g key={w} transform={`translate(${lp.dx}, ${lp.dy + lp.dir * st.pullPx})`}>
                          {st.pullPx > 1 && (
                            <rect x="-15" y="-8" width="30" height="16" rx="3" fill="#121215" stroke={col} strokeWidth="1.8" />
                          )}
                          <line x1="-11" y1={lp.dir * 8} x2="11" y2={lp.dir * 8} stroke={col} strokeWidth="2.8" strokeLinecap="round" />
                        </g>
                      );
                    })}
                  </g>

                  {/* Beat 1 Braking Target Timing Bar */}
                  {stage === 'beat1_brake' && isInteractive && (
                    <g transform="translate(185, 14)">
                      <rect x="0" y="0" width="360" height="22" rx="2" fill="#09090b" stroke="rgba(255,255,255,0.28)" />
                      <rect x={360 * 0.70} y="2" width={360 * 0.24} height="18" fill="#22c55e" fillOpacity="0.45" />
                      <rect x={clamp(approachU, 0, 1) * 354} y="1" width="6" height="20" fill="#f4f4f5" />
                      <text x="180" y="14" fill="#f4f4f5" fontSize="9.5" fontFamily="var(--font-mono)" fontWeight={700} textAnchor="middle">
                        {brakePressed ? (brakeFeedback?.label ?? '减速压线中…') : '进站减速区 · 指针进绿区按 [空格] 压线！'}
                      </text>
                    </g>
                  )}

                  {/* Beat 2 Clickable Wheel-Gun Rhythm Target Rings right over the 4 Real Wheels */}
                  {stage === 'beat2_guns' &&
                    WHEEL_IDS.map((w) => {
                      const lp = wheelLocalPos[w];
                      const px = boxStopX + lp.dx;
                      const py = BOX_CENTER_Y + lp.dy;
                      const st = wheels[w];
                      const km = WHEEL_KEYS[w];
                      const outerR = 13 + (1 - st.phase) * 24;
                      const inGreen = st.phase >= 0.52 && st.phase <= 0.94;
                      const ringCol =
                        st.status === 'locked' ? '#22c55e' : st.status === 'jammed' ? '#ef4444' : inGreen ? '#22c55e' : '#f4f4f5';
                      return (
                        <g
                          key={w}
                          transform={`translate(${px}, ${py})`}
                          style={{ cursor: st.status === 'locked' ? 'default' : 'pointer' }}
                          onClick={() => handleWheelGun(w)}
                        >
                          <circle
                            cx="0"
                            cy="0"
                            r="18"
                            fill={st.status === 'locked' ? 'rgba(34,197,94,0.26)' : 'rgba(9,9,11,0.58)'}
                            stroke={st.status === 'jammed' ? '#ef4444' : '#22c55e'}
                            strokeWidth={st.status === 'locked' ? 2.6 : 1.8}
                            strokeDasharray={st.status === 'locked' ? undefined : '4 3'}
                          />
                          {st.status === 'pending' && <circle cx="0" cy="0" r={outerR} fill="none" stroke={ringCol} strokeWidth="2.2" />}
                          {st.flash > 0.1 && (
                            <circle
                              cx="0"
                              cy="0"
                              r={18 + (1 - st.flash) * 20}
                              fill="none"
                              stroke={st.status === 'jammed' ? '#ef4444' : '#fde047'}
                              strokeWidth="2.4"
                              strokeOpacity={st.flash}
                            />
                          )}
                          <text x="0" y="3.5" fill="#f4f4f5" fontSize="10" fontFamily="var(--font-mono)" fontWeight={800} textAnchor="middle">
                            {st.status === 'locked' ? 'OK' : st.status === 'jammed' ? '滑丝' : `[${km.num}]`}
                          </text>
                        </g>
                      );
                    })}

                  {/* Post-Stop Scoreboard */}
                  {stage === 'done' && result && (
                    <g transform="translate(150, 74)">
                      <rect x="0" y="0" width="440" height="106" rx="2" fill="rgba(9,9,11,0.92)" stroke={result.unsafe ? '#e10600' : '#22c55e'} strokeWidth="2" />
                      <text x="220" y="34" fill={result.unsafe ? '#fca5a5' : '#4ade80'} fontSize="21" fontFamily="var(--font-mono)" fontWeight={800} textAnchor="middle">
                        {result.totalSec.toFixed(2)}s · {result.grade}
                      </text>
                      <text x="220" y="58" fill="#e4e4e7" fontSize="11" fontFamily="var(--font-mono)" textAnchor="middle">
                        刹停: {result.brakeLabel} · 完美风炮: {result.perfectWheels}/4 · 滑丝: {result.jams}次
                      </text>
                      <text x="220" y="80" fill="#a1a1aa" fontSize="10.5" fontFamily="var(--font-mono)" textAnchor="middle">
                        放行反应: {result.releaseReactMs}ms {result.isNewPb ? ' · ★ 刷新个人最快纪录!' : ''}
                      </text>
                    </g>
                  )}
                </svg>
              </div>
            </div>

            <div className="eng-col">
              <section className="eng-block">
                <div className="eng-block-head">
                  <h3>极速换胎操控台</h3>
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

                {stage === 'idle' || stage === 'done' ? (
                  <button type="button" className="pitbox-release-btn" data-testid="pit-jack-lift-btn" onClick={startChallenge}>
                    {stage === 'done' ? '再来一局 · 冲击 1.8s 世界纪录' : '开始极速换胎挑战'}
                  </button>
                ) : stage === 'beat1_brake' ? (
                  <button
                    type="button"
                    className="pitbox-action-btn"
                    data-testid="pit-brake-btn"
                    disabled={brakePressed}
                    onClick={handleBrakeToMarks}
                  >
                    {brakePressed ? (brakeFeedback?.label ?? '正在平滑刹停…') : '压线刹停 · BRAKE TO MARKS [Space]'}
                  </button>
                ) : null}

                <div className="pitbox-wheel-grid">
                  {WHEEL_IDS.map((w) => {
                    const st = wheels[w];
                    const km = WHEEL_KEYS[w];
                    const inGreen = stage === 'beat2_guns' && st.status === 'pending' && st.phase >= 0.52 && st.phase <= 0.94;
                    const cls =
                      st.status === 'locked'
                        ? 'is-locked'
                        : st.status === 'jammed'
                          ? 'is-jammed'
                          : inGreen
                            ? 'is-ready-fit'
                            : stage === 'beat2_guns'
                              ? 'is-ready-unlock'
                              : '';
                    return (
                      <button
                        key={w}
                        type="button"
                        className={`pitbox-wheel-btn ${cls}`}
                        data-testid={`pit-wheel-btn-${w}`}
                        disabled={!isInteractive || stage !== 'beat2_guns' || st.status === 'locked'}
                        onClick={() => handleWheelGun(w)}
                      >
                        <strong>[{km.num}/{km.letter}] {km.label}</strong>
                        <span>
                          {st.status === 'locked'
                            ? `${st.feedback === 'PERFECT' ? 'PERFECT' : 'OK'} 已锁紧 ✓`
                            : st.status === 'jammed'
                              ? '滑丝卡壳！再按重打'
                              : inGreen
                                ? '★ 绿区！立即点按'
                                : stage === 'beat2_guns'
                                  ? '等圆环缩进绿圈…'
                                  : '待命'}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {stage === 'beat2_guns' && !allWheelsLocked && (
                  <button
                    type="button"
                    className="fui-layer-btn"
                    data-testid="pit-lock-all-btn"
                    onClick={handleCrewAssistAll}
                    style={{ width: '100%', justifyContent: 'center', height: 26 }}
                  >
                    车组协同 · 一键锁紧剩余车轮
                  </button>
                )}

                <button
                  type="button"
                  className={`pitbox-release-btn ${trafficConflict && stage === 'beat3_release' ? 'is-traffic-warn' : ''}`}
                  data-testid="pit-release-go-btn"
                  disabled={!isInteractive || stage !== 'beat3_release' || !allWheelsLocked}
                  onClick={handleRelease}
                >
                  {stage === 'beat3_release'
                    ? trafficConflict
                      ? '⚠ 快车道有来车！（强行放行将受罚）'
                      : '绿灯弹射放行 · RELEASE GO [Space]'
                    : '绿灯放行键（锁紧四轮后激活）'}
                </button>
              </section>

              <section className="eng-block">
                <div className="eng-two-col">
                  <div className="eng-kv-row">
                    <span>进站自动弹出</span>
                    <button
                      type="button"
                      className="fui-layer-btn"
                      data-testid="pit-autopopup-toggle"
                      aria-pressed={autoPopupEnabled}
                      onClick={onToggleAutoPopup}
                    >
                      {autoPopupEnabled ? '已开' : '已关'}
                    </button>
                  </div>
                  <div className="eng-kv-row">
                    <span>实赛亲手控</span>
                    <button
                      type="button"
                      className="fui-layer-btn"
                      data-testid="pit-manual-mode-toggle"
                      aria-pressed={manualPitMode}
                      onClick={onToggleManualPitMode}
                    >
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
