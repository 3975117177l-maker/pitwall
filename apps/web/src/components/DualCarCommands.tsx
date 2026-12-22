import type {
  CarStandingView,
  CommandRecord,
  ErsMode,
  FuelMode,
  PaceMode,
  PlayerObservation,
  TeamOrderMode,
  TyreCompound,
} from '@pitwall/contracts';
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import type { DriverActionFeedback } from '../app/gameController.js';
import { COMPOUND_META } from './format.js';

interface DualCarCommandsProps {
  observation: PlayerObservation;
  playerDriverIds: [string, string];
  selectedDriverId: string;
  selectedCompounds: Record<string, TyreCompound>;
  lastActionByDriver: Record<string, DriverActionFeedback>;
  onSelectDriver: (driverId: string) => void;
  onSelectCompound: (driverId: string, compound: TyreCompound) => void;
  onBox: (driverId: string, compound: TyreCompound) => void;
  onCancelPit: (driverId: string) => void;
  onSetPace: (driverId: string, paceMode: PaceMode) => void;
  onSetErsMode: (driverId: string, ersMode: ErsMode) => void;
  onSetFuelMode: (driverId: string, fuelMode: FuelMode) => void;
  onSetTeamOrder: (driverId: string, teamOrder: TeamOrderMode) => void;
}

const COMPOUNDS: TyreCompound[] = ['S', 'M', 'H', 'I', 'W'];
const COMPOUND_NAMES: Record<TyreCompound, string> = {
  S: '软胎',
  M: '中性胎',
  H: '硬胎',
  I: '半雨胎',
  W: '全雨胎',
};

function TyreIcon() {
  return (
    <svg className="ctrl-svg-icon" viewBox="0 0 14 14" width="12" height="12" aria-hidden="true">
      <circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" strokeWidth="1.9" />
      <circle cx="7" cy="7" r="1.8" fill="currentColor" />
    </svg>
  );
}

function ErsIcon() {
  return (
    <svg className="ctrl-svg-icon" viewBox="0 0 14 14" width="11" height="11" aria-hidden="true">
      <path d="M8.1 1.2L3.2 7.6h3.3l-0.6 5.2 4.9-6.4H7.5l0.6-5.2z" fill="currentColor" />
    </svg>
  );
}

function FuelIcon() {
  return (
    <svg className="ctrl-svg-icon" viewBox="0 0 14 14" width="11" height="11" aria-hidden="true">
      <path
        d="M2.5 2.4c0-.7.5-1.2 1.2-1.2h4.2c.7 0 1.2.5 1.2 1.2v9.4h.8v1H1.7v-1h.8V2.4zm1.4.4v3h3.8v-3H3.9zm5.9.9l1.7 1.6c.3.3.5.7.5 1.1v3.8c0 1-.8 1.7-1.7 1.7-.7 0-1.2-.4-1.4-1v-1c.2.4.5.7 1 .7.5 0 .9-.4.9-.9V6.5c0-.2-.1-.4-.2-.5l-.8-.8V3.7z"
        fill="currentColor"
      />
    </svg>
  );
}
const PACE_OPTIONS: Array<{ mode: PaceMode; label: string; title: string }> = [
  { mode: 'save', label: '省胎', title: '省胎模式：降温减磨（+0.65s/圈）' },
  { mode: 'normal', label: '标准', title: '标准胎耗节奏' },
  { mode: 'push', label: '推进', title: '推进进攻：升温提速（-0.42s/圈，加剧磨损）' },
];
const ERS_OPTIONS: Array<{ mode: ErsMode; label: string; title: string }> = [
  { mode: 'harvest', label: '回收', title: 'ERS 回收充电（+18%/圈，圈速 +0.34s）' },
  { mode: 'balanced', label: '常规', title: '车手常规 ERS 管理（维持可持续电量）' },
  { mode: 'overtake', label: '进攻', title: 'ERS 进攻超车（-20%/圈，提速 0.52s/圈）' },
  { mode: 'deploy', label: '放电', title: 'ERS 全力放电（-38%/圈，提速 0.95s/圈）' },
];
const FUEL_OPTIONS: Array<{ mode: FuelMode; label: string; title: string }> = [
  { mode: 'save', label: '省油', title: '省油模式：低耗油（0.85x，+0.34s/圈）' },
  { mode: 'normal', label: '标准', title: '标准燃油模式（1.0x 耗油）' },
  { mode: 'push', label: '推进', title: '燃油推进：加浓动力（1.15x 耗油，-0.26s/圈）' },
];
const ORDER_OPTIONS: Array<{ mode: TeamOrderMode; label: string; fullLabel: string; title: string }> = [
  { mode: 'free', label: '自由', fullLabel: '自由竞争', title: '允许队友间正常竞争' },
  { mode: 'hold', label: '保持', fullLabel: '保持位置', title: '保持当前位置，不主动超越前方队友' },
  { mode: 'swap', label: '换位', fullLabel: '主动换位', title: '绿旗下安全窗口主动与相邻队友交换位置' },
];

function getLatestCarCommand(
  car: CarStandingView,
  commands: CommandRecord[],
): CommandRecord | undefined {
  if (car.activePitCommandId) {
    return commands.find((c) => c.commandId === car.activePitCommandId);
  }
  return commands.find((c) => c.driverId === car.driverId && c.type === 'BOX');
}

function canBox(car: CarStandingView, observation: PlayerObservation, compound: TyreCompound): boolean {
  return car.status === 'running' && car.path === 'track' &&
    (!car.activePitCommandId || (observation.phase === 'red_flag' && observation.allowFreeTyreChangeUnderRedFlag)) &&
    car.tyreInventory.some(set => set.compound === compound && set.available) && observation.phase !== 'finished';
}

function CarCommandCard({
  car,
  slotLabel,
  observation,
  selectedCompound,
  driverFeedback,
  onSelectDriver,
  onSelectCompound,
  onBox,
  onCancelPit,
  onSetPace,
  onSetErsMode,
  onSetFuelMode,
  onSetTeamOrder,
  compact,
}: {
  car: CarStandingView;
  slotLabel: 'A' | 'B';
  observation: PlayerObservation;
  selectedCompound: TyreCompound;
  driverFeedback?: DriverActionFeedback;
  onSelectDriver: (driverId: string) => void;
  onSelectCompound: (compound: TyreCompound) => void;
  onBox: (driverId: string, compound: TyreCompound) => void;
  onCancelPit: (driverId: string) => void;
  onSetPace: (driverId: string, paceMode: PaceMode) => void;
  onSetErsMode: (driverId: string, ersMode: ErsMode) => void;
  onSetFuelMode: (driverId: string, fuelMode: FuelMode) => void;
  onSetTeamOrder: (driverId: string, teamOrder: TeamOrderMode) => void;
  compact?: boolean;
}) {
  const [tyreMenuOpen, setTyreMenuOpen] = useState(false);
  const [orderMenuOpen, setOrderMenuOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const tyreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const tyreListRef = useRef<HTMLDivElement | null>(null);
  const tyreListId = useId();
  const orderRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!tyreMenuOpen) return;
    const list = tyreListRef.current;
    const option = list?.querySelector<HTMLButtonElement>('[aria-selected="true"]:enabled')
      ?? list?.querySelector<HTMLButtonElement>('button:enabled');
    (option ?? list)?.focus({ preventScroll: true });
  }, [tyreMenuOpen]);

  useEffect(() => {
    if (!tyreMenuOpen && !orderMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (tyreMenuOpen && pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setTyreMenuOpen(false);
      }
      if (orderMenuOpen && orderRef.current && !orderRef.current.contains(e.target as Node)) {
        setOrderMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      const trigger = tyreMenuOpen ? tyreTriggerRef.current : orderRef.current?.querySelector('button');
      trigger?.focus();
      setTyreMenuOpen(false);
      setOrderMenuOpen(false);
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKey, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKey, true);
    };
  }, [tyreMenuOpen, orderMenuOpen]);

  const selectedTyreMeta = COMPOUND_META[selectedCompound];
  const latestPitCmd = getLatestCarCommand(car, observation.playerCommands);
  const availableCount = (comp: TyreCompound) =>
    car.tyreInventory.filter((s) => s.compound === comp && s.available).length;
  const selectedCount = availableCount(selectedCompound);
  const selectedAvailable = selectedCount > 0;
  const canRedFlagSwap = observation.phase === 'red_flag' && observation.allowFreeTyreChangeUnderRedFlag;
  const canIssueBox = canBox(car, observation, selectedCompound);

  let pitStatusLabel = '未计划进站';
  if (car.path !== 'track') {
    pitStatusLabel = '换胎中';
  } else if (latestPitCmd && car.activePitCommandId) {
    if (latestPitCmd.status === 'accepted') {
      pitStatusLabel = `已排定进站换${car.pendingPitCompound}`;
    } else if (latestPitCmd.status === 'committed') {
      pitStatusLabel = `锁定进站换${car.pendingPitCompound}`;
    } else {
      pitStatusLabel = `${latestPitCmd.status}(${car.pendingPitCompound ?? ''})`;
    }
  } else if (latestPitCmd?.status === 'cancelled') {
    pitStatusLabel = '已取消进站';
  } else if (latestPitCmd?.status === 'completed') {
    pitStatusLabel = `已完成 ${car.pitStops} 停`;
  }

  // Integrate per-driver command feedback directly into this driver's status chip without adding extra rows
  const hasDistinctFeedback =
    Boolean(driverFeedback?.text) &&
    driverFeedback!.text !== pitStatusLabel &&
    !pitStatusLabel.includes(driverFeedback!.text);
  const combinedStatusText = hasDistinctFeedback
    ? pitStatusLabel === '未计划进站'
      ? driverFeedback!.text
      : `${pitStatusLabel} · ${driverFeedback!.text}`
    : pitStatusLabel;
  const statusToneClass =
    driverFeedback?.tone === 'warn'
      ? 'is-warn-feedback'
      : car.activePitCommandId
        ? 'is-pending'
        : hasDistinctFeedback
          ? 'is-ok-feedback'
          : '';

  const currentOrder = ORDER_OPTIONS.find((o) => o.mode === car.teamOrder) ?? ORDER_OPTIONS[0]!;

  const ersTone = car.ersEnergyPct <= 18 ? 'low' : car.ersDeploying ? 'deploying' : 'normal';
  const isFuelDeficit = car.fuelRemainingKg <= 0.1 || car.fuelDeltaLaps <= -0.05;
  const fuelAbsLaps = Math.abs(car.fuelDeltaLaps).toFixed(1);
  const fuelDeltaText = isFuelDeficit ? `预计缺 ${fuelAbsLaps} 圈` : `预计富余 ${fuelAbsLaps} 圈`;
  const fuelTone = isFuelDeficit ? 'deficit' : 'surplus';

  return (
    <div
      className={`car-cmd-card ${compact ? 'is-compact' : ''}`}
      data-slot={slotLabel}
      data-testid={`car-card-${car.driverId}`}
      onClick={() => onSelectDriver(car.driverId)}
    >
      {/* Row 1: Driver + ERS/Fuel Status + Single Team Order Entry + Next Tyre Picker + BOX / Cancel */}
      <div className="car-cmd-head">
        <div className="car-cmd-identity">
          <span className="slot-badge">{slotLabel}</span>
          <span className="team-bar" style={{ backgroundColor: car.teamColor }} />
          <strong className="car-driver-tag mono">
            P{car.position} {car.driverCode}
          </strong>

          {/* Live ERS Battery Readout (Blue theme) */}
          <span
            className={`ers-status-chip mono is-${ersTone}`}
            data-testid={`ers-bar-${car.driverId}`}
            title={`ERS 电量 ${car.ersEnergyPct}% · 本圈已用部署额度 ${car.ersLapDeployPct}% · 当前模式：${ERS_OPTIONS.find((o) => o.mode === car.ersMode)?.label ?? car.ersMode}`}
          >
            <span className="ers-bolt">
              <ErsIcon />
            </span>
            <span className="ers-track">
              <span className="ers-fill" style={{ width: `${Math.max(0, Math.min(100, car.ersEnergyPct))}%` }} />
            </span>
            <strong data-testid={`ers-pct-${car.driverId}`}>{car.ersEnergyPct}%</strong>
          </span>

          {/* Live Fuel Surplus / Deficit Readout (Orange theme, Red on deficit) */}
          <span
            className={`fuel-status-chip mono is-${fuelTone}`}
            data-testid={`fuel-delta-${car.driverId}`}
            data-fuel-deficit={isFuelDeficit ? 'true' : 'false'}
            title={`剩余油量 ${car.fuelRemainingKg.toFixed(1)} kg · 基准油耗 ${car.fuelBurnPerLapKg.toFixed(2)} kg/圈 · ${fuelDeltaText}`}
          >
            <span className="fuel-icon">
              <FuelIcon />
            </span>
            <strong>{fuelDeltaText}</strong>
          </span>

          {/* Live DRS Eligibility & Active State */}
          {car.drsActive ? (
            <span className="drs-car-badge is-active" data-testid={`drs-badge-${car.driverId}`}>
              DRS开
            </span>
          ) : car.drsEligible ? (
            <span className="drs-car-badge is-eligible" data-testid={`drs-badge-${car.driverId}`}>
              DRS备
            </span>
          ) : null}

          {observation.mandatoryDryCompounds > 0 && (
            <span className="dry-rule-pill mono" data-testid={`dry-rule-${car.driverId}`}>
              干{car.usedDryCompounds.length}/{observation.mandatoryDryCompounds}
            </span>
          )}

          <span
            className={`cmd-status-pill ${statusToneClass}`}
            data-testid={`pit-status-${car.driverId}`}
            title={combinedStatusText}
          >
            {combinedStatusText}
          </span>
        </div>

        <div className="pit-action-cluster">
          {/* Single Team Order Entry */}
          <div className="order-dropdown-wrap" ref={orderRef}>
            <button
              type="button"
              disabled={car.status !== 'running'}
              className={`order-dropdown-btn ${orderMenuOpen ? 'open' : ''} ${car.teamOrder !== 'free' ? 'is-active-order' : ''}`}
              data-testid={`order-picker-toggle-${car.driverId}`}
              aria-expanded={orderMenuOpen}
              aria-haspopup="listbox"
              title={`队内指令：${currentOrder.fullLabel}（点击切换）`}
              onClick={(e) => {
                e.stopPropagation();
                onSelectDriver(car.driverId);
                setTyreMenuOpen(false);
                setOrderMenuOpen((v) => !v);
              }}
            >
              <span>队内·{currentOrder.label}</span>
              <span className="dropdown-caret" aria-hidden="true" />
            </button>

            {orderMenuOpen && (
              <div
                className="order-popover-menu"
                role="listbox"
                aria-label={`${car.driverCode} 队内指令`}
                data-testid={`order-picker-menu-${car.driverId}`}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="tyre-popover-head muted-xs">队内指令</div>
                {ORDER_OPTIONS.map((opt) => {
                  const isSelected = car.teamOrder === opt.mode;
                  return (
                    <button
                      key={opt.mode}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={car.status !== 'running'}
                      data-testid={`order-${car.driverId}-${opt.mode}`}
                      className={`order-pick-btn ${isSelected ? 'active' : ''}`}
                      title={opt.title}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSetTeamOrder(car.driverId, opt.mode);
                        setOrderMenuOpen(false);
                      }}
                    >
                      <span className="order-pick-title">{opt.fullLabel}</span>
                      <span className="order-pick-mark">{isSelected ? '当前' : ''}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Next Tyre Popover Picker (Real Compound Color) */}
          <div
            className="tyre-dropdown-wrap"
            ref={pickerRef}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setTyreMenuOpen(false);
            }}
          >
            <button
              ref={tyreTriggerRef}
              type="button"
              className={`tyre-dropdown-btn ${tyreMenuOpen ? 'open' : ''} ${!selectedAvailable ? 'is-empty' : ''}`}
              style={{ '--compound-color': selectedTyreMeta.color } as CSSProperties}
              data-testid={`tyre-picker-toggle-${car.driverId}`}
              aria-expanded={tyreMenuOpen}
              aria-haspopup="listbox"
              aria-controls={tyreMenuOpen ? tyreListId : undefined}
              onClick={(e) => {
                e.stopPropagation();
                setOrderMenuOpen(false);
                setTyreMenuOpen((v) => !v);
              }}
              title={`下次进站目标胎：${selectedTyreMeta.shortLabel}（剩余 ${selectedCount} 套），点击展开更换`}
            >
              <span className="tyre-dot">{selectedCompound}</span>
              <span className="tyre-dropdown-text">下次用胎</span>
              <span className="mono tyre-count">×{selectedCount}</span>
              <span className="dropdown-caret" aria-hidden="true" />
            </button>

            {tyreMenuOpen && (
              <div
                className="tyre-popover-menu"
                data-testid={`tyre-picker-menu-${car.driverId}`}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="tyre-popover-head">
                  <strong>{car.driverCode} <span>下次用胎</span></strong>
                  <span>可用套数</span>
                </div>
                <div
                  ref={tyreListRef}
                  id={tyreListId}
                  className="tyre-popover-list"
                  role="listbox"
                  aria-label={`${car.driverCode} 选择下次进站轮胎`}
                  tabIndex={-1}
                  onKeyDown={(event) => {
                    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
                    const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')];
                    if (!options.length) return;
                    event.preventDefault();
                    const current = options.indexOf(document.activeElement as HTMLButtonElement);
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
                      : current + (event.key === 'ArrowDown' ? 1 : -1);
                    options[Math.max(0, Math.min(next, options.length - 1))]?.focus();
                  }}
                >
                  {COMPOUNDS.map((comp) => {
                    const count = availableCount(comp);
                    const meta = COMPOUND_META[comp];
                    const isSelected = selectedCompound === comp;
                    return (
                      <button
                        key={comp}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={count === 0}
                        tabIndex={-1}
                        data-testid={`tyre-${car.driverId}-${comp}`}
                        className={`tyre-pick-btn ${isSelected ? 'active' : ''}`}
                        style={{ '--compound-color': meta.color } as CSSProperties}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectCompound(comp);
                          tyreTriggerRef.current?.focus();
                          setTyreMenuOpen(false);
                        }}
                        title={count === 0 ? `${meta.shortLabel} 库存已耗尽` : `${meta.shortLabel} 可用 ${count} 套`}
                      >
                        <span className="tyre-dot">{comp}</span>
                        <span className="tyre-btn-label">{COMPOUND_NAMES[comp]}</span>
                        <span className="tyre-pick-current">{isSelected ? '✓ 已选' : ''}</span>
                        <span className="tyre-pick-stock">
                          <strong className="mono">{count}</strong> 套
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn-box"
            disabled={!canIssueBox}
            data-testid={`box-btn-${car.driverId}`}
            onClick={(e) => {
              e.stopPropagation();
              onBox(car.driverId, selectedCompound);
            }}
          >
            {canRedFlagSwap ? `红旗换(${selectedCompound})` : `BOX(${selectedCompound})`}
          </button>
          <button
            type="button"
            className="btn-cancel-pit"
            disabled={!car.canCancelPit}
            data-testid={`cancel-btn-${car.driverId}`}
            onClick={(e) => {
              e.stopPropagation();
              onCancelPit(car.driverId);
            }}
          >
            取消
          </button>
        </div>
      </div>

      {car.status === 'running' && car.path === 'track' && !canRedFlagSwap &&
            (car.pitCallReadiness === 'hurried' || car.pitCallReadiness === 'next_lap') && (
              <span className={`pit-crew-hint is-${car.pitCallReadiness}`} data-testid={`pit-crew-${car.driverId}`}>
                {car.pitCallReadiness === 'hurried'
                  ? `备胎仓促 +${((car.pitCrewEstimatedPenaltyMs ?? 0) / 1000).toFixed(1)}s`
                  : '已过锁定点 · 下圈进站'}
              </span>
            )}

      {/* Row 2: Three Equal-Aligned Mode Groups — Tyre Pace (Silver) | ERS (Blue) | Fuel (Orange) */}
      <div className="car-cmd-controls car-cmd-modes-grid" data-testid={`mode-groups-${car.driverId}`}>
        <div className="mode-group-box mode-box-pace" role="group" aria-label={`${car.driverCode} 轮胎节奏`}>
          <span className="mode-group-label is-tyre">
            <TyreIcon />
            <span>轮胎</span>
          </span>
          <div className="pace-group">
            {PACE_OPTIONS.map((opt) => {
              const isActive = car.paceMode === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  disabled={car.status !== 'running'}
                  aria-pressed={isActive}
                  title={opt.title}
                  data-testid={`pace-${car.driverId}-${opt.mode}`}
                  className={`btn-pace mode-${opt.mode} ${isActive ? 'active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetPace(car.driverId, opt.mode);
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mode-group-box mode-box-ers" role="group" aria-label={`${car.driverCode} ERS 能量模式`}>
          <span className="mode-group-label is-ers">
            <ErsIcon />
            <span>ERS</span>
          </span>
          <div className="ers-group">
            {ERS_OPTIONS.map((opt) => {
              const isActive = car.ersMode === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  disabled={car.status !== 'running'}
                  aria-pressed={isActive}
                  title={opt.title}
                  data-testid={`ers-${car.driverId}-${opt.mode}`}
                  className={`btn-ers mode-${opt.mode} ${isActive ? 'active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetErsMode(car.driverId, opt.mode);
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mode-group-box mode-box-fuel" role="group" aria-label={`${car.driverCode} 燃油模式`}>
          <span className={`mode-group-label is-fuel ${isFuelDeficit ? 'is-deficit' : ''}`}>
            <FuelIcon />
            <span>燃油</span>
          </span>
          <div className="fuel-group">
            {FUEL_OPTIONS.map((opt) => {
              const isActive = car.fuelMode === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  disabled={car.status !== 'running'}
                  aria-pressed={isActive}
                  title={opt.title}
                  data-testid={`fuel-${car.driverId}-${opt.mode}`}
                  className={`btn-fuel mode-${opt.mode} ${isActive ? 'active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetFuelMode(car.driverId, opt.mode);
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export function DualCarCommands({
  observation,
  playerDriverIds,
  selectedDriverId,
  selectedCompounds,
  lastActionByDriver,
  onSelectDriver,
  onSelectCompound,
  onBox,
  onCancelPit,
  onSetPace,
  onSetErsMode,
  onSetFuelMode,
  onSetTeamOrder,
}: DualCarCommandsProps) {
  const playerCars = playerDriverIds
    .map((id) => observation.cars.find((c) => c.driverId === id))
    .filter((c): c is CarStandingView => Boolean(c));
  const activeMobileCar =
    playerCars.find((c) => c.driverId === selectedDriverId) ?? playerCars[0];
  const activeMobileSlot: 'A' | 'B' =
    activeMobileCar?.driverId === playerDriverIds[1] ? 'B' : 'A';

  return (
    <footer className="command-dock" aria-label="双车策略指令台">
      {/* Desktop: side-by-side equal-width dual-car cards (feedback integrated per driver) */}
      <div className="desktop-dual-commands">
        {playerCars.map((car, idx) => (
          <CarCommandCard
            key={car.driverId}
            car={car}
            slotLabel={idx === 0 ? 'A' : 'B'}
            observation={observation}
            selectedCompound={selectedCompounds[car.driverId] ?? 'I'}
            driverFeedback={lastActionByDriver[car.driverId]}
            onSelectDriver={onSelectDriver}
            onSelectCompound={(comp) => onSelectCompound(car.driverId, comp)}
            onBox={onBox}
            onCancelPit={onCancelPit}
            onSetPace={onSetPace}
            onSetErsMode={onSetErsMode}
            onSetFuelMode={onSetFuelMode}
            onSetTeamOrder={onSetTeamOrder}
          />
        ))}
      </div>

      {/* Mobile: switcher tabs showing both cars + single thumb-reachable active card */}
      <div className="mobile-commands">
        <div className="mobile-car-switcher" role="tablist" aria-label="切换控制车手">
          {playerCars.map((car, idx) => {
            const isSelected = car.driverId === activeMobileCar?.driverId;
            const compound = selectedCompounds[car.driverId] ?? 'I';
            return (
              <div className="mobile-car-summary" key={car.driverId}>
              <button
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-testid={`mobile-car-tab-${car.driverId}`}
                className={`mobile-car-tab ${isSelected ? 'active' : ''}`}
                onClick={() => onSelectDriver(car.driverId)}
              >
                <span className="mobile-tab-metrics">
                  <span>
                    {idx === 0 ? 'A' : 'B'} P{car.position} {car.driverCode}
                  </span>
                  <span className="mobile-tab-ers mono">
                    <ErsIcon />
                    {car.ersEnergyPct}%
                  </span>
                  <span
                    className={`mobile-tab-fuel mono ${car.fuelRemainingKg <= 0.1 || car.fuelDeltaLaps <= -0.05 ? 'is-deficit' : ''}`}
                  >
                    <FuelIcon />
                    {car.fuelRemainingKg <= 0.1 || car.fuelDeltaLaps <= -0.05
                      ? `缺${Math.abs(car.fuelDeltaLaps).toFixed(1)}圈`
                      : `富余${Math.abs(car.fuelDeltaLaps).toFixed(1)}圈`}
                  </span>
                </span>
                {car.pendingPitCompound && (
                  <span className="pit-pending-tag">→{car.pendingPitCompound}</span>
                )}
              </button>
              <button type="button" className="btn-box compact-quick-box" data-testid={`quick-box-${car.driverId}`}
                aria-label={`${car.driverCode} ${observation.phase === 'red_flag' && observation.allowFreeTyreChangeUnderRedFlag ? '红旗换胎' : 'BOX'} ${compound}`}
                disabled={!canBox(car, observation, compound)} onClick={() => onBox(car.driverId, compound)}>
                {observation.phase === 'red_flag' && observation.allowFreeTyreChangeUnderRedFlag ? '换胎' : 'BOX'}({compound})
              </button>
              </div>
            );
          })}
        </div>
        {activeMobileCar && (
          <CarCommandCard
            key={activeMobileCar.driverId}
            car={activeMobileCar}
            slotLabel={activeMobileSlot}
            observation={observation}
            selectedCompound={selectedCompounds[activeMobileCar.driverId] ?? 'I'}
            driverFeedback={lastActionByDriver[activeMobileCar.driverId]}
            onSelectDriver={onSelectDriver}
            onSelectCompound={(comp) => onSelectCompound(activeMobileCar.driverId, comp)}
            onBox={onBox}
            onCancelPit={onCancelPit}
            onSetPace={onSetPace}
            onSetErsMode={onSetErsMode}
            onSetFuelMode={onSetFuelMode}
            onSetTeamOrder={onSetTeamOrder}
            compact
          />
        )}
      </div>
    </footer>
  );
}
