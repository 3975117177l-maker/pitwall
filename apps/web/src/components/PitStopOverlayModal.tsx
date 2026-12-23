import type { CarStandingView, PlayerObservation, TyreCompound } from '@pitwall/contracts';
import { useEffect, useState } from 'react';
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
const WHEEL_IDS: WheelId[] = ['FL', 'FR', 'RL', 'RR'];

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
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
  // Interactive demo animation when inspecting pit box outside an active pit stop
  const [demoActive, setDemoActive] = useState(false);
  const [demoProgress, setDemoProgress] = useState(0);
  // Manual wheel torque confirmation state
  const [lockedWheels, setLockedWheels] = useState<Record<WheelId, boolean>>({
    FL: false,
    FR: false,
    RL: false,
    RR: false,
  });

  useEffect(() => {
    if (!open) {
      setDemoActive(false);
      setDemoProgress(0);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // Reset manual wheel locks whenever a new manual release stop begins
  useEffect(() => {
    if (waitingManualRelease) {
      setLockedWheels({ FL: false, FR: false, RL: false, RR: false });
    }
  }, [waitingManualRelease]);

  // Smooth 60fps demo simulation loop (runs over ~6.5 seconds)
  useEffect(() => {
    if (!demoActive || !open) return;
    let last = performance.now();
    let rafId = 0;
    const step = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setDemoProgress((prev) => {
        const next = prev + dt / 6.5;
        if (next >= 1) {
          setDemoActive(false);
          return 1;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [demoActive, open]);

  if (!open) return null;

  const activePitCar =
    playerDriverIds
      .map((id) => observation.cars.find((c) => c.driverId === id))
      .find((c): c is CarStandingView => Boolean(c && c.path !== 'track')) ?? null;

  const displayCar =
    activePitCar ??
    observation.cars.find((c) => c.driverId === selectedDriverId) ??
    observation.cars.find((c) => c.driverId === playerDriverIds[0]) ??
    observation.cars[0];

  if (!displayCar) return null;

  const isLiveStop = Boolean(activePitCar);
  const queuedTeammate = observation.pitBoxStatus.queueDriverIds
    .map((id) => observation.cars.find((c) => c.driverId === id))
    .find(Boolean);

  // Compute unified normalized progress [0..1]:
  // 0.00 - 0.32: Approach & smoothly glide into angled pit box
  // 0.32 - 0.72: Stationary jack lift + 4-wheel removal & new tyre fitment
  // 0.72 - 1.00: Green light release & acceleration out into fast lane
  let animT = 0;
  let phaseLabel = '工位待命 · 可点击「演练进站动画」预览全流程';
  if (isLiveStop) {
    if (displayCar.path === 'pit_entry' || displayCar.path === 'pit_lane') {
      animT = 0.05 + Math.min(1, displayCar.pitProgressNorm) * 0.27;
      phaseLabel = '限速 80 km/h · 赛车正缓缓切入维修工位';
    } else if (displayCar.path === 'pit_box') {
      animT = waitingManualRelease
        ? 0.56
        : 0.32 + Math.min(1, displayCar.pitProgressNorm) * 0.4;
      phaseLabel = waitingManualRelease
        ? '手动作业中 · 请锁紧四轮并点击「绿灯放行」'
        : displayCar.pitBoxIsSlow
          ? '工位换胎中 · 检测到螺栓卡滞/备胎仓促！'
          : '千斤顶举升 · 四轮同步高速换胎中';
    } else {
      animT = 0.72 + Math.min(1, displayCar.pitProgressNorm) * 0.28;
      phaseLabel = '绿灯放行 · 赛车正全速驶离维修区通道';
    }
  } else if (demoActive || demoProgress > 0) {
    animT = demoProgress;
    phaseLabel =
      animT < 0.32
        ? '演练 · 限速 80 km/h 缓缓切入维修工位'
        : animT < 0.72
          ? '演练 · 双千斤顶举升 + 四轮同步换胎'
          : animT < 0.99
            ? '演练 · 绿灯亮起，赛车弹射驶出工位'
            : '演练完成 · 实际下达 BOX 进站时将自动弹出本界面';
  }

  // Smooth kinematic car position (x, y, headingDeg) along realistic curved pit-box trajectory
  let carX = 110;
  let carY = 232;
  let carAngleDeg = 0;
  if (animT <= 0.32) {
    const u = easeInOutCubic(animT / 0.32);
    carX = 72 + u * (370 - 72);
    // Smooth S-curve steering from fast lane (y=232) into pit box (y=146)
    const steer = u < 0.42 ? 0 : easeInOutCubic((u - 0.42) / 0.58);
    carY = 232 - steer * (232 - 146);
    carAngleDeg = u > 0.42 && u < 0.96 ? -Math.sin(((u - 0.42) / 0.54) * Math.PI) * 18 : 0;
  } else if (animT <= 0.72) {
    carX = 370;
    carY = 146;
    carAngleDeg = 0;
  } else {
    const u = easeInOutCubic((animT - 0.72) / 0.28);
    carX = 370 + u * (685 - 370);
    const steerOut = u < 0.55 ? easeInOutCubic(u / 0.55) : 1;
    carY = 146 + steerOut * (232 - 146);
    carAngleDeg = u < 0.55 ? Math.sin((u / 0.55) * Math.PI) * 18 : 0;
  }

  const inBox = animT >= 0.31 && animT <= 0.73;
  const serviceU = inBox ? Math.max(0, Math.min(1, (animT - 0.32) / 0.4)) : animT > 0.73 ? 1 : 0;
  const jacksEngaged = inBox && serviceU > 0.06 && serviceU < 0.92;
  const crewEngaged = inBox && serviceU > 0.04 && serviceU < 0.95;
  const tyresSwapped = waitingManualRelease
    ? WHEEL_IDS.every((w) => lockedWheels[w])
    : serviceU >= 0.56;
  const greenLight = (!waitingManualRelease && animT >= 0.70) || (waitingManualRelease && tyresSwapped);

  const oldCompound: TyreCompound = displayCar.pitFromCompound ?? displayCar.tyreCompound;
  const rawNewCompound: TyreCompound =
    displayCar.pendingPitCompound ?? selectedCompounds[displayCar.driverId] ?? displayCar.tyreCompound;
  const newCompound: TyreCompound =
    !isLiveStop && rawNewCompound === oldCompound
      ? oldCompound === 'S'
        ? 'M'
        : 'S'
      : rawNewCompound;
  const oldMeta = COMPOUND_META[oldCompound];
  const newMeta = COMPOUND_META[newCompound];
  const activeTyreColor = tyresSwapped ? newMeta.color : oldMeta.color;

  const serviceSec = displayCar.pitBoxServiceMs ? (displayCar.pitBoxServiceMs / 1000).toFixed(2) : '2.35';
  const allManualLocked = WHEEL_IDS.every((w) => lockedWheels[w]);

  const toggleWheel = (w: WheelId) => {
    setLockedWheels((prev) => ({ ...prev, [w]: !prev[w] }));
  };

  const lockAllWheels = () => {
    setLockedWheels({ FL: true, FR: true, RL: true, RR: true });
  };

  return (
    <div
      className={floating ? 'fui-floating-pit-host' : 'fui-overlay-backdrop'}
      data-testid="pit-stop-overlay-modal"
      role="dialog"
      aria-modal={!floating}
      aria-label="精密进站换胎实时监控"
      onClick={(e) => {
        if (!floating && e.target === e.currentTarget && !waitingManualRelease) onClose();
      }}
    >
      <div className="fui-overlay-panel is-pit-modal">
        <div className="fui-overlay-rail">
          <div className="fui-rail-left">
            <span className={`fui-rail-tag ${isLiveStop ? 'is-critical' : ''}`}>
              PIT BOX TELEMETRY // CH-03
            </span>
            <span>CAR #{displayCar.driverNumber} {displayCar.driverCode}</span>
            <span>{oldCompound} → {newCompound}</span>
          </div>
          <div className="fui-rail-right">
            <span>LIMITER 80 KM/H</span>
            <span>{displayCar.pitCallReadiness === 'hurried' ? '备胎仓促告警' : '车组就位'}</span>
          </div>
        </div>

        <header className="fui-overlay-header">
          <div className="fui-overlay-title-wrap">
            <h2>维修区工位精密换胎监控</h2>
            <span className="fui-overlay-subtitle">{phaseLabel}</span>
          </div>
          <div className="fui-overlay-actions">
            {!isLiveStop && (
              <button
                type="button"
                className="radar-play-btn"
                data-testid="pit-demo-btn"
                onClick={() => {
                  setDemoProgress(0);
                  setDemoActive(true);
                }}
              >
                {demoActive ? '演练运行中…' : '演练进站动画'}
              </button>
            )}
            <button type="button" className="fui-close-btn" data-testid="pit-overlay-close-btn" onClick={onClose}>
              收起 <kbd>Esc</kbd>
            </button>
          </div>
        </header>

        <div className="fui-overlay-body">
          <div className="pitbox-layout">
            <div className="pitbox-stage">
              <svg
                viewBox="0 0 740 296"
                className="pitbox-svg"
                role="img"
                aria-label="维修区工位俯视换胎实时动画"
                data-testid="pitbox-animation-svg"
              >
                {/* Garage Bay Apron */}
                <rect x="0" y="0" width="740" height="82" fill="#070f18" />
                <line x1="0" y1="82" x2="740" y2="82" stroke="rgba(123, 232, 228, 0.32)" strokeWidth="1.5" />
                <text x="20" y="24" fill="#6e8598" fontSize="10" fontFamily="var(--font-mono)" fontWeight={700}>
                  GARAGE BAY // {displayCar.teamShortName.toUpperCase()} PIT CREW
                </text>

                {/* Spare Tyre Racks inside garage */}
                <g>
                  {[240, 260, 480, 500].map((tx) => (
                    <g key={tx}>
                      <circle cx={tx} cy="48" r="10" fill="#05080c" stroke={newMeta.color} strokeWidth="2.5" />
                      <circle cx={tx} cy="48" r="3.5" fill="#7be8e4" fillOpacity="0.6" />
                    </g>
                  ))}
                  <text x="370" y="52" fill="#7be8e4" fontSize="10" fontFamily="var(--font-mono)" fontWeight={700} textAnchor="middle">
                    TARGET SET: {newMeta.shortLabel} ({newCompound})
                  </text>
                </g>

                {/* Working Lane + Fast Lane Tarmac */}
                <rect x="0" y="82" width="740" height="194" fill="#0a121b" />
                {/* Fast Lane Divider Line (80 KM/H Pit Limiter) */}
                <line x1="0" y1="196" x2="740" y2="196" stroke="#d9e6ee" strokeWidth="2" strokeDasharray="14 10" strokeOpacity="0.55" />
                <line x1="0" y1="276" x2="740" y2="276" stroke="#e10600" strokeWidth="3" />
                <text x="22" y="268" fill="#9eb2c2" fontSize="9.5" fontFamily="var(--font-mono)">
                  PIT WALL // FAST LANE 80 KM/H LIMITER →
                </text>

                {/* Pit Box Markings & Stop Chevrons */}
                <rect
                  x="278"
                  y="108"
                  width="184"
                  height="76"
                  fill={inBox ? 'rgba(123, 232, 228, 0.06)' : 'rgba(123, 232, 228, 0.025)'}
                  stroke={greenLight ? '#34d399' : inBox ? '#eab308' : 'rgba(123, 232, 228, 0.4)'}
                  strokeWidth="1.6"
                  strokeDasharray="6 4"
                />
                {/* Front Tyre Stop Marks */}
                <line x1="414" y1="112" x2="414" y2="180" stroke="#eab308" strokeWidth="2.2" strokeOpacity="0.8" />
                <text x="468" y="182" fill="#eab308" fontSize="8.5" fontFamily="var(--font-mono)" textAnchor="start">STOP MARK</text>

                {/* Overhead Gantry Release Light Bar */}
                <g transform="translate(468, 92)">
                  <rect x="0" y="0" width="76" height="22" fill="#04080e" stroke="rgba(123, 232, 228, 0.35)" strokeWidth="1" />
                  <circle cx="16" cy="11" r="5" fill={!greenLight && inBox ? '#ef4444' : '#2a1216'} />
                  <circle cx="38" cy="11" r="5" fill={inBox && !greenLight && serviceU > 0.35 ? '#eab308' : '#29220e'} />
                  <circle cx="60" cy="11" r="5.5" fill={greenLight ? '#22c55e' : '#0f2419'} />
                </g>

                {/* Pit Crew Figures (Front/Rear Jacks + 4 Corner Gun/Tyre Teams) */}
                <g opacity={crewEngaged ? 1 : 0.45}>
                  {/* Front Jack Crew */}
                  <g transform={`translate(${jacksEngaged ? 452 : 472}, 146)`}>
                    <circle cx="0" cy="0" r="6" fill="#17283a" stroke="#7be8e4" strokeWidth="1.2" />
                    <line x1="-6" y1="0" x2="-22" y2="0" stroke={jacksEngaged ? '#eab308' : '#7be8e4'} strokeWidth="2.4" />
                  </g>
                  {/* Rear Jack Crew */}
                  <g transform={`translate(${jacksEngaged ? 286 : 266}, 146)`}>
                    <circle cx="0" cy="0" r="6" fill="#17283a" stroke="#7be8e4" strokeWidth="1.2" />
                    <line x1="6" y1="0" x2="22" y2="0" stroke={jacksEngaged ? '#eab308' : '#7be8e4'} strokeWidth="2.4" />
                  </g>
                  {/* 4 Corner Crew Clusters */}
                  {[
                    { id: 'FL' as WheelId, x: 405, y: jacksEngaged ? 105 : 94 },
                    { id: 'FR' as WheelId, x: 405, y: jacksEngaged ? 187 : 198 },
                    { id: 'RL' as WheelId, x: 332, y: jacksEngaged ? 105 : 94 },
                    { id: 'RR' as WheelId, x: 332, y: jacksEngaged ? 187 : 198 },
                  ].map((crew) => {
                    const locked = waitingManualRelease ? lockedWheels[crew.id] : serviceU >= 0.74;
                    return (
                      <g key={crew.id} transform={`translate(${crew.x}, ${crew.y})`}>
                        <circle cx="-11" cy="0" r="4.5" fill="#0f2030" stroke="#9eb2c2" strokeWidth="1" />
                        <circle cx="0" cy="0" r="5.5" fill="#14293d" stroke={locked ? '#34d399' : '#eab308'} strokeWidth="1.4" />
                        <circle cx="11" cy="0" r="4.5" fill="#0f2030" stroke="#9eb2c2" strokeWidth="1" />
                        {inBox && (
                          <text
                            x="0"
                            y={crew.y < 146 ? -9 : 16}
                            fill={locked ? '#34d399' : '#eab308'}
                            fontSize="8.5"
                            fontFamily="var(--font-mono)"
                            fontWeight={700}
                            textAnchor="middle"
                          >
                            {crew.id} {locked ? 'OK' : 'GUN'}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>

                {/* Queued Teammate (if double-stacking) */}
                {queuedTeammate && (
                  <g transform="translate(150, 232)">
                    <rect x="-44" y="-14" width="88" height="28" rx="4" fill="#0b1724" stroke="#eab308" strokeWidth="1.3" strokeDasharray="4 2" />
                    <text x="0" y="4" fill="#facc15" fontSize="9.5" fontFamily="var(--font-mono)" fontWeight={700} textAnchor="middle">
                      排队等待: {queuedTeammate.driverCode}
                    </text>
                  </g>
                )}

                {/* HIGH-PRECISION TOP-DOWN F1 CAR (Facing Right →) */}
                <g transform={`translate(${carX}, ${carY}) rotate(${carAngleDeg})`}>
                  {/* Chassis Shadow (lifts subtly when jacks engaged!) */}
                  <ellipse
                    cx="0"
                    cy="2"
                    rx={jacksEngaged ? 62 : 58}
                    ry={jacksEngaged ? 23 : 20}
                    fill="rgba(0, 0, 0, 0.55)"
                  />
                  {/* Rear Wing */}
                  <rect x="-56" y="-18" width="12" height="36" rx="1.5" fill="#09131d" stroke="#edf5f7" strokeWidth="1.2" />
                  {/* Venturi Floor */}
                  <path d="M -42 -15 L 20 -15 L 30 -9 L 30 9 L 20 15 L -42 15 Z" fill="#081018" stroke="rgba(218, 236, 240, 0.55)" strokeWidth="1" />
                  {/* Sculpted Sidepods & Engine Cover in Team Livery Color */}
                  <path
                    d="M -44 -7 L -18 -13 L 14 -13 L 28 -7 L 54 -4 L 58 0 L 54 4 L 28 7 L 14 13 L -18 13 L -44 7 Z"
                    fill={displayCar.teamColor}
                    fillOpacity="0.88"
                    stroke="#f4f9fb"
                    strokeWidth="1.2"
                  />
                  {/* Front Wing */}
                  <path d="M 46 -21 L 57 -18 L 62 0 L 57 18 L 46 21 L 43 13 L 45 0 L 43 -13 Z" fill="#09131d" stroke="#edf5f7" strokeWidth="1.2" />
                  {/* Cockpit & Halo */}
                  <ellipse cx="4" cy="0" rx="11" ry="5" fill="#04080e" stroke="#7be8e4" strokeWidth="1.1" />
                  <circle cx="2" cy="0" r="3.6" fill="#edf5f7" />

                  {/* 4 Tyres (animate slightly outward mid-swap!) */}
                  {[
                    { x: 26, y: -23, w: 18, h: 8, dir: -1 },
                    { x: 26, y: 15, w: 18, h: 8, dir: 1 },
                    { x: -38, y: -24, w: 20, h: 9.5, dir: -1 },
                    { x: -38, y: 14.5, w: 20, h: 9.5, dir: 1 },
                  ].map((w, idx) => {
                    const swapLift = inBox && serviceU > 0.2 && serviceU < 0.75 ? Math.sin(((serviceU - 0.2) / 0.55) * Math.PI) * 7 : 0;
                    return (
                      <g key={idx} transform={`translate(0, ${w.dir * swapLift})`}>
                        <rect x={w.x} y={w.y} width={w.w} height={w.h} rx="2" fill="#05080c" stroke="#f4f9fb" strokeWidth="1" />
                        <line x1={w.x + 3} y1={w.y + w.h / 2} x2={w.x + w.w - 3} y2={w.y + w.h / 2} stroke={activeTyreColor} strokeWidth="2.4" />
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
                  <span>工位停站耗时</span>
                  <strong className={displayCar.pitBoxIsSlow ? 'eng-tone-critical' : 'eng-tone-nominal'}>
                    {serviceSec}s
                  </strong>
                </div>
                <div className="eng-kpi">
                  <span>车组备胎状态</span>
                  <strong className={displayCar.pitCallReadiness === 'hurried' ? 'eng-tone-caution' : 'eng-tone-nominal'}>
                    {displayCar.pitCallReadiness === 'hurried' ? '仓促加时' : '完全就绪'}
                  </strong>
                </div>
                <div className="eng-kpi">
                  <span>放行灯信号</span>
                  <strong className={greenLight ? 'eng-tone-nominal' : inBox ? 'eng-tone-critical' : ''}>
                    {greenLight ? 'GREEN GO' : inBox ? 'HOLD RED' : 'STANDBY'}
                  </strong>
                </div>
              </div>
            </div>

            <div className="pitbox-manual-panel">
              <section className="eng-block">
                <div className="eng-block-head">
                  <h3>换胎操控模式</h3>
                  <span className="eng-block-meta">{manualPitMode ? '手动放行' : '自动放行'}</span>
                </div>
                <div className="eng-kv-row">
                  <span>进站自动弹出监控</span>
                  <button
                    type="button"
                    className="fui-layer-btn"
                    data-testid="pit-autopopup-toggle"
                    aria-pressed={autoPopupEnabled}
                    onClick={onToggleAutoPopup}
                  >
                    {autoPopupEnabled ? '已开启' : '已关闭'}
                  </button>
                </div>
                <div className="eng-kv-row">
                  <span>手动锁紧四轮并放行</span>
                  <button
                    type="button"
                    className="fui-layer-btn"
                    data-testid="pit-manual-mode-toggle"
                    aria-pressed={manualPitMode}
                    onClick={onToggleManualPitMode}
                  >
                    {manualPitMode ? '手动接管' : '自动执行'}
                  </button>
                </div>
                <div className="eng-sub-note">
                  开启「手动接管」后，我方赛车停稳在工位时将自动暂停，由你逐轮确认扭矩锁紧并按下绿灯放行。
                </div>
              </section>

              <section className="eng-block" style={{ flex: 1 }}>
                <div className="eng-block-head">
                  <h3>四轮扭矩锁紧面板</h3>
                  <span className="eng-block-meta">
                    {waitingManualRelease ? '等待操作' : '实时联动'}
                  </span>
                </div>
                <div className="pitbox-wheel-grid">
                  {WHEEL_IDS.map((w) => {
                    const isLocked = waitingManualRelease ? lockedWheels[w] : serviceU >= 0.72;
                    return (
                      <button
                        key={w}
                        type="button"
                        className={`pitbox-wheel-btn ${isLocked ? 'is-locked' : waitingManualRelease ? 'is-active' : ''}`}
                        data-testid={`pit-wheel-btn-${w}`}
                        disabled={!waitingManualRelease}
                        onClick={() => toggleWheel(w)}
                      >
                        <strong>{w} 轮枪</strong>
                        <span>{isLocked ? '已锁紧 ✓' : waitingManualRelease ? '点击锁紧' : '待命'}</span>
                      </button>
                    );
                  })}
                </div>
                {waitingManualRelease && !allManualLocked && (
                  <button
                    type="button"
                    className="fui-layer-btn"
                    data-testid="pit-lock-all-btn"
                    onClick={lockAllWheels}
                    style={{ width: '100%', justifyContent: 'center', height: 32 }}
                  >
                    一键四轮同步锁紧
                  </button>
                )}
                <button
                  type="button"
                  className="pitbox-release-btn"
                  data-testid="pit-release-go-btn"
                  disabled={!waitingManualRelease || !allManualLocked}
                  onClick={onManualRelease}
                  style={{ marginTop: 'auto' }}
                >
                  {waitingManualRelease
                    ? allManualLocked
                      ? '绿灯放行 · RELEASE GO'
                      : '请先锁紧全部四轮'
                    : '工位放行键（手动进站时激活）'}
                </button>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
