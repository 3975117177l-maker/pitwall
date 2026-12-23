import type { CarStandingView, PlayerObservation, TyreCompound } from '@pitwall/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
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
/** 0 = old tyre bolted, 1 = old tyre removed (ready to fit new), 2 = new tyre torqued & locked */
type WheelStage = 0 | 1 | 2;
type InteractiveStage = 'idle' | 'approaching' | 'await_lift' | 'changing_tyres' | 'await_release' | 'exiting' | 'done';

const WHEEL_IDS: WheelId[] = ['FL', 'FR', 'RL', 'RR'];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Smooth cubic Bezier point & tangent angle (deg) for ZERO-teleport continuous car motion */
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

/** Smooth deceleration curve (ease-out quint) for natural pit-box braking into stop marks */
function easeOutCubic(t: number): number {
  const u = clamp(t, 0, 1);
  return 1 - Math.pow(1 - u, 3);
}

function easeInCubic(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * u;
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

  // Continuous 60fps kinematic state (eliminates tick-jump teleportation completely!)
  const [stage, setStage] = useState<InteractiveStage>('idle');
  const [approachU, setApproachU] = useState(0); // 0..1 smooth Bezier entry into box
  const [exitU, setExitU] = useState(0); // 0..1 smooth Bezier exit out of box
  const [jackLift, setJackLift] = useState(0); // 0..1 mechanical jack raise progress
  const [wheelStages, setWheelStages] = useState<Record<WheelId, WheelStage>>({ FL: 0, FR: 0, RL: 0, RR: 0 });
  const [gunFlash, setGunFlash] = useState<Record<WheelId, number>>({ FL: 0, FR: 0, RL: 0, RR: 0 });
  const [stationaryMs, setStationaryMs] = useState(0);
  const [lastResult, setLastResult] = useState<{ sec: string; grade: string; unsafe: boolean } | null>(null);
  const [trafficCarX, setTrafficCarX] = useState(-140); // Passing rival car in fast lane!
  const [isPracticeInteractive, setIsPracticeInteractive] = useState(false);

  const stageRef = useRef(stage);
  stageRef.current = stage;
  const stationaryStartRef = useRef<number | null>(null);

  const activePitCar =
    playerDriverIds
      .map((id) => observation.cars.find((c) => c.driverId === id))
      .find((c): c is CarStandingView => Boolean(c && c.path !== 'track')) ?? null;

  const isLiveStop = Boolean(activePitCar);

  const startInteractivePractice = useCallback(() => {
    setIsPracticeInteractive(true);
    setLastResult(null);
    setApproachU(0);
    setExitU(0);
    setJackLift(0);
    setWheelStages({ FL: 0, FR: 0, RL: 0, RR: 0 });
    setStationaryMs(0);
    stationaryStartRef.current = null;
    setTrafficCarX(-140);
    setStage('approaching');
  }, []);

  // Sync live simulation pit stop entry seamlessly into smooth 60fps spline stages
  useEffect(() => {
    if (!open) {
      setIsPracticeInteractive(false);
      setStage('idle');
      return;
    }
    if (!isLiveStop) return;
    setIsPracticeInteractive(false);
    if (waitingManualRelease) {
      if (stageRef.current === 'idle' || stageRef.current === 'approaching') {
        setApproachU(1);
        setWheelStages({ FL: 0, FR: 0, RL: 0, RR: 0 });
        setJackLift(0);
        stationaryStartRef.current = performance.now();
        setStage('await_lift');
      }
      return;
    }
    if (activePitCar?.path === 'pit_entry' || activePitCar?.path === 'pit_lane') {
      if (stageRef.current === 'idle') {
        setApproachU(0);
        setExitU(0);
        setJackLift(0);
        setWheelStages({ FL: 0, FR: 0, RL: 0, RR: 0 });
        setStage('approaching');
      }
    } else if (activePitCar?.path === 'pit_exit') {
      if (stageRef.current !== 'exiting' && stageRef.current !== 'done') {
        setJackLift(0);
        setWheelStages({ FL: 2, FR: 2, RL: 2, RR: 2 });
        setStage('exiting');
      }
    }
  }, [open, isLiveStop, activePitCar?.path, waitingManualRelease]);

  // Master 60fps smooth kinematic animation loop (zero snap/teleport!)
  useEffect(() => {
    if (!open) return;
    let last = performance.now();
    let rafId = 0;

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      // Fast-lane traffic car sweeps periodically when awaiting release
      setTrafficCarX((prev) => {
        if (stageRef.current === 'changing_tyres' || stageRef.current === 'await_release') {
          const next = prev + dt * 210;
          return next > 960 ? -240 : next;
        }
        return -240;
      });

      // Decay pneumatic wheel-gun flashes smoothly
      setGunFlash((prev) => {
        if (prev.FL === 0 && prev.FR === 0 && prev.RL === 0 && prev.RR === 0) return prev;
        return {
          FL: Math.max(0, prev.FL - dt * 4),
          FR: Math.max(0, prev.FR - dt * 4),
          RL: Math.max(0, prev.RL - dt * 4),
          RR: Math.max(0, prev.RR - dt * 4),
        };
      });

      const cur = stageRef.current;
      if (cur === 'approaching') {
        setApproachU((u) => {
          const next = u + dt / 2.2; // Smooth 2.2-second gliding turn-in & deceleration
          if (next >= 1) {
            stationaryStartRef.current = now;
            if (isPracticeInteractive || waitingManualRelease) {
              setStage('await_lift');
            } else {
              // Auto crew mode smoothly runs jack lift -> wheel swap
              setStage('changing_tyres');
            }
            return 1;
          }
          return next;
        });
      } else if (cur === 'await_lift') {
        if (stationaryStartRef.current !== null) {
          setStationaryMs(now - stationaryStartRef.current);
        }
      } else if (cur === 'changing_tyres') {
        setJackLift((j) => Math.min(1, j + dt * 4.5));
        if (stationaryStartRef.current !== null) {
          const elapsed = now - stationaryStartRef.current;
          setStationaryMs(elapsed);
          // Automatic crew choreography when NOT in manual/interactive mode
          if (!isPracticeInteractive && !waitingManualRelease) {
            if (elapsed > 650 && elapsed < 1450) {
              setWheelStages({ FL: 1, FR: 1, RL: 1, RR: 1 });
            } else if (elapsed >= 1450) {
              setWheelStages({ FL: 2, FR: 2, RL: 2, RR: 2 });
              if (!isLiveStop || activePitCar?.path === 'pit_exit') {
                setStage('exiting');
              }
            }
          }
        }
      } else if (cur === 'await_release') {
        setJackLift((j) => Math.min(1, j + dt * 4.5));
        if (stationaryStartRef.current !== null) {
          setStationaryMs(now - stationaryStartRef.current);
        }
      } else if (cur === 'exiting') {
        setJackLift((j) => Math.max(0, j - dt * 6));
        setExitU((u) => {
          const next = u + dt / 1.85; // Smooth 1.85-second launch & merge back onto fast lane
          if (next >= 1) {
            setStage('done');
            return 1;
          }
          return next;
        });
      }

      rafId = window.requestAnimationFrame(frame);
    };
    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [open, isPracticeInteractive, waitingManualRelease, isLiveStop, activePitCar?.path]);

  // Interactive manual controls
  const isInteractiveActive = isPracticeInteractive || waitingManualRelease;
  const allWheelsLocked = WHEEL_IDS.every((w) => wheelStages[w] === 2);
  const trafficConflict = trafficCarX > 210 && trafficCarX < 590;

  const handleEngageJacks = useCallback(() => {
    if (stageRef.current !== 'await_lift') return;
    setJackLift(0.2);
    setStage('changing_tyres');
  }, []);

  const handleWheelInteract = useCallback((w: WheelId) => {
    if (stageRef.current !== 'changing_tyres' && stageRef.current !== 'await_release') return;
    setGunFlash((prev) => ({ ...prev, [w]: 1 }));
    setWheelStages((prev) => {
      const cur = prev[w];
      const nextStage: WheelStage = cur === 0 ? 1 : 2;
      const updated = { ...prev, [w]: nextStage };
      if (WHEEL_IDS.every((id) => updated[id] === 2)) {
        setStage('await_release');
      }
      return updated;
    });
  }, []);

  const handleCompleteAllWheels = useCallback(() => {
    if (stageRef.current !== 'changing_tyres') return;
    setGunFlash({ FL: 1, FR: 1, RL: 1, RR: 1 });
    setWheelStages({ FL: 2, FR: 2, RL: 2, RR: 2 });
    setStage('await_release');
  }, []);

  const handleReleaseCar = useCallback(() => {
    if (stageRef.current !== 'await_release' || !WHEEL_IDS.every((w) => wheelStages[w] === 2)) return;
    const totalSec = (stationaryMs / 1000).toFixed(2);
    const unsafe = trafficCarX > 210 && trafficCarX < 590;
    const grade = unsafe
      ? '危险放行！快车道有来车 (+5s 风险)'
      : stationaryMs < 2400
        ? '世界级换胎！媲美红牛/法拉利顶配车组'
        : stationaryMs < 3200
          ? '干净利落 · 职业级标准换胎'
          : '稳妥完成 · 可尝试按 1/2/3/4 提速';
    setLastResult({ sec: totalSec, grade, unsafe });
    setExitU(0);
    setStage('exiting');
    if (waitingManualRelease) {
      onManualRelease();
    }
  }, [wheelStages, stationaryMs, trafficCarX, waitingManualRelease, onManualRelease]);

  // Keyboard shortcuts during interactive pit stop (Space = lift/release, 1/2/3/4 = FL/FR/RL/RR!)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (!isInteractiveActive) return;
      if (e.key === '1') {
        e.preventDefault();
        handleWheelInteract('FL');
      } else if (e.key === '2') {
        e.preventDefault();
        handleWheelInteract('FR');
      } else if (e.key === '3') {
        e.preventDefault();
        handleWheelInteract('RL');
      } else if (e.key === '4') {
        e.preventDefault();
        handleWheelInteract('RR');
      } else if (e.code === 'Space') {
        e.preventDefault();
        if (stageRef.current === 'await_lift') handleEngageJacks();
        else if (stageRef.current === 'await_release') handleReleaseCar();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, isInteractiveActive, onClose, handleWheelInteract, handleEngageJacks, handleReleaseCar]);

  if (!open) return null;

  const displayCar =
    activePitCar ??
    observation.cars.find((c) => c.driverId === selectedDriverId) ??
    observation.cars.find((c) => c.driverId === playerDriverIds[0]) ??
    observation.cars[0];

  if (!displayCar) return null;

  const queuedTeammate = observation.pitBoxStatus.queueDriverIds
    .map((id) => observation.cars.find((c) => c.driverId === id))
    .find(Boolean);

  const oldCompound: TyreCompound = displayCar.pitFromCompound ?? displayCar.tyreCompound;
  const rawNewCompound: TyreCompound =
    displayCar.pendingPitCompound ?? selectedCompounds[displayCar.driverId] ?? displayCar.tyreCompound;
  const newCompound: TyreCompound =
    !isLiveStop && rawNewCompound === oldCompound ? (oldCompound === 'S' ? 'M' : 'S') : rawNewCompound;
  const oldMeta = COMPOUND_META[oldCompound];
  const newMeta = COMPOUND_META[newCompound];

  // Continuous Bezier position & steering yaw (ZERO jumps!)
  let carPose: { x: number; y: number; angleDeg: number };
  if (stage === 'idle') {
    carPose = { x: 96, y: 234, angleDeg: 0 };
  } else if (stage === 'approaching') {
    // Smooth S-curve Bezier from Fast Lane (42, 234) gliding gently into Pit Box (370, 146)
    carPose = evalCubicBezier([42, 234], [195, 234], [250, 146], [370, 146], easeOutCubic(approachU));
  } else if (stage === 'exiting') {
    // Smooth acceleration Bezier from Pit Box (370, 146) back onto Fast Lane (720, 234)
    carPose = evalCubicBezier([370, 146], [492, 146], [538, 234], [725, 234], easeInCubic(exitU));
  } else if (stage === 'done') {
    carPose = { x: 725, y: 234, angleDeg: 0 };
  } else {
    carPose = { x: 370, y: 146, angleDeg: 0 };
  }

  const inBox = stage === 'await_lift' || stage === 'changing_tyres' || stage === 'await_release';
  const jacksUp = jackLift > 0.25;
  const greenGantry = stage === 'exiting' || stage === 'done' || (stage === 'await_release' && !trafficConflict);

  const stepBanner = (() => {
    if (stage === 'idle') return { tone: '', text: '工位待命 · 点击右上「亲手换胎演练」立刻体验完整进站交互' };
    if (stage === 'approaching') return { tone: '', text: '限速 80 km/h · 赛车正沿入站曲线缓缓滑入工位刹停…' };
    if (stage === 'await_lift') return { tone: 'is-action', text: '步骤 1/3 · 赛车已压住停位线！请点击「举升前后千斤顶」或按空格键' };
    if (stage === 'changing_tyres') {
      return isInteractiveActive
        ? { tone: 'is-action', text: '步骤 2/3 · 点击车上或右侧 4 个轮位（或按 1/2/3/4）各按两次：拆旧胎 → 装新胎打紧扭矩' }
        : { tone: '', text: '车组自动作业中 · 正在同步换装新胎…' };
    }
    if (stage === 'await_release') {
      return trafficConflict
        ? { tone: 'is-danger', text: '步骤 3/3 · 警告！快车道有对手车辆通过，请稍等半秒再按绿灯放行！' }
        : { tone: 'is-go', text: '步骤 3/3 · 四轮扭矩全部锁定且快车道安全！立即点击「绿灯放行」或按空格键！' };
    }
    if (stage === 'exiting') return { tone: 'is-go', text: '绿灯亮起！千斤顶撤离，赛车全速驶回赛道！' };
    return {
      tone: lastResult?.unsafe ? 'is-danger' : 'is-go',
      text: lastResult ? `本次静止换胎 ${lastResult.sec}s · ${lastResult.grade}` : '进站作业完成',
    };
  })();

  // Individual 4-wheel visual offset & color during swap!
  const carWheelSpecs: Array<{ id: WheelId; x: number; y: number; w: number; h: number; dir: -1 | 1 }> = [
    { id: 'FL', x: 26, y: -23, w: 18, h: 8, dir: -1 },
    { id: 'FR', x: 26, y: 15, w: 18, h: 8, dir: 1 },
    { id: 'RL', x: -38, y: -24, w: 20, h: 9.5, dir: -1 },
    { id: 'RR', x: -38, y: 14.5, w: 20, h: 9.5, dir: 1 },
  ];

  const crewPositions: Array<{ id: WheelId; x: number; y: number; keyNum: string }> = [
    { id: 'FL', x: 405, y: jacksUp ? 105 : 94, keyNum: '1' },
    { id: 'FR', x: 405, y: jacksUp ? 187 : 198, keyNum: '2' },
    { id: 'RL', x: 332, y: jacksUp ? 105 : 94, keyNum: '3' },
    { id: 'RR', x: 332, y: jacksUp ? 187 : 198, keyNum: '4' },
  ];

  return (
    <div
      className={`fui-dock-host is-pit-stage ${expanded ? 'is-expanded' : ''}`}
      data-testid="pit-stop-overlay-modal"
      role="dialog"
      aria-modal="false"
      aria-label="精密进站换胎实时监控与手动操作台"
    >
      <div className="fui-overlay-panel">
        <div className="fui-overlay-rail">
          <div className="fui-rail-left">
            <span className={`fui-rail-tag ${isLiveStop || inBox ? 'is-critical' : ''}`}>
              PIT BOX INTERACTIVE // CH-03
            </span>
            <span>#{displayCar.driverNumber} {displayCar.driverCode} ({oldCompound} → {newCompound})</span>
          </div>
          <div className="fui-rail-right">
            <span>{floating ? '自动悬浮监测' : '工位控制台'} · 静止计时 {(stationaryMs / 1000).toFixed(2)}s</span>
          </div>
        </div>

        <header className="fui-overlay-header">
          <div className="fui-overlay-title-wrap">
            <h2>维修区精密换胎 · 亲手交互控制台</h2>
            <span className="fui-overlay-subtitle">连续样条入位零瞬移 · 可直接点击车轮或按 1/2/3/4 + 空格完成换胎</span>
          </div>
          <div className="fui-overlay-actions">
            {!isLiveStop && (
              <button
                type="button"
                className="radar-play-btn"
                data-testid="pit-demo-btn"
                onClick={startInteractivePractice}
              >
                {stage === 'idle' || stage === 'done' ? '亲手换胎演练' : '重新演练'}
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
              <div className={`pitbox-step-banner ${stepBanner.tone}`} data-testid="pit-step-banner">
                <span>{stepBanner.text}</span>
                <strong className="mono" style={{ fontSize: 15 }}>{(stationaryMs / 1000).toFixed(2)}s</strong>
              </div>

              <svg
                viewBox="0 0 740 292"
                className="pitbox-svg"
                role="img"
                aria-label="维修区工位连续曲线入位与四轮交互换胎动画"
                data-testid="pitbox-animation-svg"
              >
                {/* Garage Bay & Tyre Racks */}
                <rect x="0" y="0" width="740" height="78" fill="#060e17" />
                <line x1="0" y1="78" x2="740" y2="78" stroke="rgba(123, 232, 228, 0.34)" strokeWidth="1.4" />
                <text x="16" y="22" fill="#6e8598" fontSize="9.5" fontFamily="var(--font-mono)" fontWeight={700}>
                  GARAGE BAY // {displayCar.teamShortName.toUpperCase()} · TARGET: {newMeta.shortLabel} ({newCompound})
                </text>
                {[256, 278, 462, 484].map((tx) => (
                  <g key={tx}>
                    <circle cx={tx} cy="46" r="10" fill="#04080d" stroke={newMeta.color} strokeWidth="2.5" />
                    <circle cx={tx} cy="46" r="3.2" fill="#7be8e4" fillOpacity="0.65" />
                  </g>
                ))}

                {/* Pit Working Lane & Fast Lane */}
                <rect x="0" y="78" width="740" height="196" fill="#0a121b" />
                {/* Entry & Exit Guide Spline Dashed Traces */}
                <path
                  d="M 42 234 C 195 234, 250 146, 370 146 C 492 146, 538 234, 725 234"
                  fill="none"
                  stroke="rgba(123, 232, 228, 0.16)"
                  strokeWidth="1.4"
                  strokeDasharray="6 6"
                />
                <line x1="0" y1="196" x2="740" y2="196" stroke="#d9e6ee" strokeWidth="1.8" strokeDasharray="14 10" strokeOpacity="0.52" />
                <line x1="0" y1="274" x2="740" y2="274" stroke="#e10600" strokeWidth="3" />
                <text x="18" y="266" fill="#9eb2c2" fontSize="9.5" fontFamily="var(--font-mono)">
                  FAST LANE · 80 KM/H LIMITER → {trafficConflict ? '⚠ TRAFFIC APPROACHING' : 'CLEAR'}
                </text>

                {/* Pit Box Markings & Stop Line */}
                <rect
                  x="278"
                  y="108"
                  width="184"
                  height="76"
                  fill={inBox ? 'rgba(123, 232, 228, 0.06)' : 'rgba(123, 232, 228, 0.02)'}
                  stroke={greenGantry ? '#34d399' : inBox ? '#eab308' : 'rgba(123, 232, 228, 0.4)'}
                  strokeWidth="1.6"
                  strokeDasharray="6 4"
                />
                <line x1="414" y1="112" x2="414" y2="180" stroke="#eab308" strokeWidth="2.2" />
                <text x="468" y="182" fill="#eab308" fontSize="8.5" fontFamily="var(--font-mono)">STOP MARK</text>

                {/* Overhead Gantry Traffic Light */}
                <g transform="translate(476, 88)">
                  <rect x="0" y="0" width="84" height="22" fill="#04080e" stroke="rgba(123, 232, 228, 0.4)" strokeWidth="1" />
                  <circle cx="18" cy="11" r="5.2" fill={!greenGantry && inBox ? '#ef4444' : '#2a1216'} />
                  <circle cx="42" cy="11" r="5.2" fill={trafficConflict && inBox ? '#eab308' : '#29220e'} />
                  <circle cx="66" cy="11" r="5.5" fill={greenGantry ? '#22c55e' : '#0f2419'} />
                </g>

                {/* Passing Rival Car in Fast Lane (Safe-Release Traffic Check!) */}
                {trafficCarX > -120 && trafficCarX < 840 && (
                  <g transform={`translate(${trafficCarX}, 234)`}>
                    <rect x="-46" y="-12" width="92" height="24" rx="5" fill="#1e3a5f" stroke="#f59e0b" strokeWidth="1.5" />
                    <text x="0" y="3.5" fill="#fde68a" fontSize="8.5" fontFamily="var(--font-mono)" fontWeight={700} textAnchor="middle">
                      RIVAL 80km/h
                    </text>
                  </g>
                )}

                {/* Queued Teammate */}
                {queuedTeammate && (
                  <g transform="translate(132, 234)">
                    <rect x="-44" y="-13" width="88" height="26" rx="4" fill="#0b1724" stroke="#eab308" strokeWidth="1.3" strokeDasharray="4 2" />
                    <text x="0" y="3.5" fill="#facc15" fontSize="9" fontFamily="var(--font-mono)" fontWeight={700} textAnchor="middle">
                      排队: {queuedTeammate.driverCode}
                    </text>
                  </g>
                )}

                {/* Front & Rear Jack Mechanics (Smoothly swing in on jackLift) */}
                <g opacity={inBox ? 1 : 0.45}>
                  <g transform={`translate(${474 - jackLift * 22}, 146)`}>
                    <circle cx="0" cy="0" r="6" fill="#17283a" stroke="#7be8e4" strokeWidth="1.2" />
                    <line x1="-6" y1="0" x2="-22" y2="0" stroke={jacksUp ? '#eab308' : '#7be8e4'} strokeWidth="2.6" />
                  </g>
                  <g transform={`translate(${264 + jackLift * 22}, 146)`}>
                    <circle cx="0" cy="0" r="6" fill="#17283a" stroke="#7be8e4" strokeWidth="1.2" />
                    <line x1="6" y1="0" x2="22" y2="0" stroke={jacksUp ? '#eab308' : '#7be8e4'} strokeWidth="2.6" />
                  </g>
                </g>

                {/* 4 Clickable Pit Crew Corner Clusters */}
                {crewPositions.map((crew) => {
                  const ws = wheelStages[crew.id];
                  const color = ws === 2 ? '#34d399' : ws === 1 ? '#38bdf8' : '#eab308';
                  const clickable = isInteractiveActive && stage === 'changing_tyres' && ws < 2;
                  return (
                    <g
                      key={crew.id}
                      transform={`translate(${crew.x}, ${crew.y})`}
                      opacity={inBox ? 1 : 0.45}
                      style={{ cursor: clickable ? 'pointer' : 'default' }}
                      onClick={() => clickable && handleWheelInteract(crew.id)}
                    >
                      <circle cx="-11" cy="0" r="4.5" fill="#0f2030" stroke="#9eb2c2" strokeWidth="1" />
                      <circle cx="0" cy="0" r="6" fill="#14293d" stroke={color} strokeWidth="1.6" />
                      <circle cx="11" cy="0" r="4.5" fill="#0f2030" stroke="#9eb2c2" strokeWidth="1" />
                      {gunFlash[crew.id] > 0.05 && (
                        <circle cx="0" cy="0" r={8 + (1 - gunFlash[crew.id]) * 12} fill="none" stroke="#7be8e4" strokeOpacity={gunFlash[crew.id]} strokeWidth="2" />
                      )}
                      {inBox && (
                        <text
                          x="0"
                          y={crew.y < 146 ? -13 : 22}
                          fill={color}
                          fontSize="8.5"
                          fontFamily="var(--font-mono)"
                          fontWeight={700}
                          textAnchor="middle"
                        >
                          [{crew.keyNum}] {crew.id} {ws === 2 ? 'OK' : ws === 1 ? '装胎' : '松栓'}
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* CONTINUOUS 60FPS SMOOTH-SPLINE TOP-DOWN F1 CAR */}
                <g transform={`translate(${carPose.x.toFixed(1)}, ${carPose.y.toFixed(1)}) rotate(${carPose.angleDeg.toFixed(2)}) scale(${(1 + jackLift * 0.035).toFixed(4)})`}>
                  <ellipse cx="0" cy={2 + jackLift * 4} rx={58 + jackLift * 4} ry={20 + jackLift * 3} fill="rgba(0, 0, 0, 0.56)" />
                  <rect x="-56" y="-18" width="12" height="36" rx="1.5" fill="#09131d" stroke="#edf5f7" strokeWidth="1.2" />
                  <path d="M -42 -15 L 20 -15 L 30 -9 L 30 9 L 20 15 L -42 15 Z" fill="#081018" stroke="rgba(218, 236, 240, 0.55)" strokeWidth="1" />
                  <path
                    d="M -44 -7 L -18 -13 L 14 -13 L 28 -7 L 54 -4 L 58 0 L 54 4 L 28 7 L 14 13 L -18 13 L -44 7 Z"
                    fill={displayCar.teamColor}
                    fillOpacity="0.9"
                    stroke="#f4f9fb"
                    strokeWidth="1.2"
                  />
                  <path d="M 46 -21 L 57 -18 L 62 0 L 57 18 L 46 21 L 43 13 L 45 0 L 43 -13 Z" fill="#09131d" stroke="#edf5f7" strokeWidth="1.2" />
                  <ellipse cx="4" cy="0" rx="11" ry="5" fill="#04080e" stroke="#7be8e4" strokeWidth="1.1" />
                  <circle cx="2" cy="0" r="3.5" fill="#edf5f7" />
                  {/* Rear rain/pit-limiter blinking LED */}
                  <rect x="-59" y="-2" width="3" height="4" fill="#ef4444" />

                  {/* Individual 4 Tyres: physically pull off on stage 1 and mount new colored compound on stage 2! */}
                  {carWheelSpecs.map((w) => {
                    const ws = wheelStages[w.id];
                    const pullOffset = ws === 1 ? 10 : 0;
                    const wheelColor = ws === 2 ? newMeta.color : oldMeta.color;
                    const clickable = isInteractiveActive && stage === 'changing_tyres' && ws < 2;
                    return (
                      <g
                        key={w.id}
                        transform={`translate(0, ${w.dir * pullOffset})`}
                        style={{ cursor: clickable ? 'pointer' : 'default' }}
                        onClick={() => clickable && handleWheelInteract(w.id)}
                      >
                        <rect
                          x={w.x}
                          y={w.y}
                          width={w.w}
                          height={w.h}
                          rx="2"
                          fill="#05080c"
                          stroke={ws === 2 ? '#34d399' : '#f4f9fb'}
                          strokeWidth={ws === 2 ? 1.3 : 1}
                          opacity={ws === 1 ? 0.55 : 1}
                        />
                        <line x1={w.x + 3} y1={w.y + w.h / 2} x2={w.x + w.w - 3} y2={w.y + w.h / 2} stroke={wheelColor} strokeWidth="2.5" />
                      </g>
                    );
                  })}
                </g>
              </svg>

              <div className="pitbox-telemetry-strip">
                <div className="eng-kpi">
                  <span>换胎配方</span>
                  <strong style={{ color: newMeta.color }}>{oldCompound} → {newCompound}</strong>
                </div>
                <div className="eng-kpi">
                  <span>静止计时</span>
                  <strong className="eng-tone-nominal">{(stationaryMs / 1000).toFixed(2)}s</strong>
                </div>
                <div className="eng-kpi">
                  <span>四轮锁紧</span>
                  <strong>{WHEEL_IDS.filter((w) => wheelStages[w] === 2).length}/4</strong>
                </div>
                <div className="eng-kpi">
                  <span>放行灯</span>
                  <strong className={greenGantry ? 'eng-tone-nominal' : 'eng-tone-critical'}>
                    {greenGantry ? 'GREEN GO' : 'HOLD RED'}
                  </strong>
                </div>
              </div>
            </div>

            <div className="eng-col">
              <section className="eng-block">
                <div className="eng-block-head">
                  <h3>亲手换胎操作面板（1/2/3/4 + 空格）</h3>
                  <span className="eng-block-meta">{stage === 'await_lift' ? '举升' : stage === 'changing_tyres' ? '换胎' : stage === 'await_release' ? '放行' : '待命'}</span>
                </div>

                {stage === 'await_lift' && (
                  <button
                    type="button"
                    className="pitbox-action-btn"
                    data-testid="pit-jack-lift-btn"
                    onClick={handleEngageJacks}
                  >
                    举升前后千斤顶 · JACK LIFT [Space]
                  </button>
                )}

                <div className="pitbox-wheel-grid">
                  {WHEEL_IDS.map((w, idx) => {
                    const ws = wheelStages[w];
                    const canClick = isInteractiveActive && stage === 'changing_tyres' && ws < 2;
                    const cls = ws === 2 ? 'is-locked' : ws === 1 ? 'is-ready-fit' : canClick ? 'is-ready-unlock' : '';
                    return (
                      <button
                        key={w}
                        type="button"
                        className={`pitbox-wheel-btn ${cls}`}
                        data-testid={`pit-wheel-btn-${w}`}
                        disabled={!canClick}
                        onClick={() => handleWheelInteract(w)}
                      >
                        <strong>[{idx + 1}] {w} 轮枪</strong>
                        <span>
                          {ws === 2
                            ? '新胎锁紧 ✓'
                            : ws === 1
                              ? `点击装 ${newCompound} 胎`
                              : canClick
                                ? '点击松栓拆旧胎'
                                : '待命'}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {isInteractiveActive && stage === 'changing_tyres' && !allWheelsLocked && (
                  <button
                    type="button"
                    className="fui-layer-btn"
                    data-testid="pit-lock-all-btn"
                    onClick={handleCompleteAllWheels}
                    style={{ width: '100%', justifyContent: 'center', height: 28 }}
                  >
                    车组协同 · 一键完成四轮换装
                  </button>
                )}

                <button
                  type="button"
                  className={`pitbox-release-btn ${trafficConflict && stage === 'await_release' ? 'is-traffic-warn' : ''}`}
                  data-testid="pit-release-go-btn"
                  disabled={!isInteractiveActive || stage !== 'await_release' || !allWheelsLocked}
                  onClick={handleReleaseCar}
                >
                  {stage === 'await_release'
                    ? trafficConflict
                      ? '⚠ 快车道有来车（强行放行）'
                      : '绿灯放行 · RELEASE GO [Space]'
                    : '绿灯放行键（锁紧四轮后激活）'}
                </button>
              </section>

              <section className="eng-block">
                <div className="eng-two-col">
                  <div className="eng-kv-row">
                    <span>自动弹出</span>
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
