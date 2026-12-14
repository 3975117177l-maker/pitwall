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
import { useEffect, useRef, useState } from 'react';
import { COMPOUND_META } from './format.js';

interface DualCarCommandsProps {
  observation: PlayerObservation;
  playerDriverIds: [string, string];
  selectedDriverId: string;
  selectedCompounds: Record<string, TyreCompound>;
  lastActionNotice: string | null;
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
const PACE_OPTIONS: Array<{ mode: PaceMode; label: string; shortLabel: string; title: string }> = [
  { mode: 'save', label: '省胎', shortLabel: '省', title: '省胎模式：降温减磨（+0.65s/圈）' },
  { mode: 'normal', label: '标准', shortLabel: '标', title: '标准胎耗节奏' },
  { mode: 'push', label: '推进', shortLabel: '推', title: '推进进攻：升温提速（-0.42s/圈，加剧磨损）' },
];
const ERS_OPTIONS: Array<{ mode: ErsMode; label: string; shortLabel: string; title: string }> = [
  { mode: 'harvest', label: '回收', shortLabel: '充', title: 'ERS 回收充电（+18%/圈，圈速 +0.34s）' },
  { mode: 'balanced', label: '常规', shortLabel: '平', title: '车手常规 ERS 管理（维持可持续电量）' },
  { mode: 'overtake', label: '进攻', shortLabel: '攻', title: 'ERS 进攻超车（-20%/圈，提速 0.52s/圈）' },
  { mode: 'deploy', label: '放电', shortLabel: '放', title: 'ERS 全力放电（-38%/圈，提速 0.95s/圈）' },
];
const FUEL_OPTIONS: Array<{ mode: FuelMode; label: string; shortLabel: string; title: string }> = [
  { mode: 'save', label: '省油', shortLabel: '省', title: '省油模式：低耗油（0.85x，+0.34s/圈）' },
  { mode: 'normal', label: '标准', shortLabel: '标', title: '标准燃油模式（1.0x 耗油）' },
  { mode: 'push', label: '推油', shortLabel: '推', title: '富油进攻：加浓动力（1.15x 耗油，-0.26s/圈）' },
];
const ORDER_OPTIONS: Array<{ mode: TeamOrderMode; label: string; shortLabel: string; title: string }> = [
  { mode: 'free', label: '自由', shortLabel: '自', title: '允许队友间正常竞争' },
  { mode: 'hold', label: '保持', shortLabel: '保', title: '保持当前位置，不主动超越前方队友' },
  { mode: 'swap', label: '换位', shortLabel: '换', title: '绿旗下安全窗口主动与相邻队友交换位置' },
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

function CarCommandCard({
  car,
  slotLabel,
  observation,
  selectedCompound,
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
  const pickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!tyreMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setTyreMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTyreMenuOpen(false);
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [tyreMenuOpen]);

  const selectedTyreMeta = COMPOUND_META[selectedCompound];
  const latestPitCmd = getLatestCarCommand(car, observation.playerCommands);
  const availableCount = (comp: TyreCompound) =>
    car.tyreInventory.filter((s) => s.compound === comp && s.available).length;
  const selectedCount = availableCount(selectedCompound);
  const selectedAvailable = selectedCount > 0;
  const canRedFlagSwap =
    observation.phase === 'red_flag' && observation.allowFreeTyreChangeUnderRedFlag;
  const canIssueBox =
    car.status === 'running' &&
    car.path === 'track' &&
    (!car.activePitCommandId || canRedFlagSwap) &&
    selectedAvailable &&
    observation.phase !== 'finished';

  let pitStatusLabel = '未计划进站';
  if (car.path !== 'track') {
    pitStatusLabel = '维修区换胎中';
  } else if (latestPitCmd && car.activePitCommandId) {
    if (latestPitCmd.status === 'accepted') {
      pitStatusLabel = `已排定进站换 ${car.pendingPitCompound} 胎（可取消）`;
    } else if (latestPitCmd.status === 'committed') {
      pitStatusLabel = `已过锁定点，本圈进站换 ${car.pendingPitCompound}`;
    } else {
      pitStatusLabel = `${latestPitCmd.status} (${car.pendingPitCompound ?? ''})`;
    }
  } else if (latestPitCmd?.status === 'cancelled') {
    pitStatusLabel = '已取消进站';
  } else if (latestPitCmd?.status === 'completed') {
    pitStatusLabel = `已完成 ${car.pitStops} 停`;
  }

  const ersTone =
    car.ersEnergyPct <= 18 ? 'low' : car.ersDeploying ? 'deploying' : car.ersMode === 'harvest' ? 'harvest' : 'normal';
  const fuelDeltaText =
    Math.abs(car.fuelDeltaLaps) < 0.05
      ? '0.0L'
      : car.fuelDeltaLaps > 0
        ? `+${car.fuelDeltaLaps.toFixed(1)}L`
        : `−${Math.abs(car.fuelDeltaLaps).toFixed(1)}L`;
  const fuelTone = car.fuelRemainingKg <= 0.1 || car.fuelDeltaLaps <= -0.2 ? 'low' : car.fuelDeltaLaps >= 0.2 ? 'ok' : 'normal';

  return (
    <div
      className={`car-cmd-card ${compact ? 'is-compact' : ''}`}
      data-testid={`car-card-${car.driverId}`}
      onClick={() => onSelectDriver(car.driverId)}
    >
      <div className="car-cmd-head">
        <div className="car-cmd-identity">
          <span className="slot-badge">{slotLabel}</span>
          <span className="team-bar" style={{ backgroundColor: car.teamColor }} />
          <strong>
            P{car.position} {car.driverCode}
          </strong>

          {/* Live ERS Battery Readout */}
          <span
            className={`ers-status-chip mono is-${ersTone}`}
            data-testid={`ers-bar-${car.driverId}`}
            title={`ERS 电量 ${car.ersEnergyPct}% · 本圈已用部署额度 ${car.ersLapDeployPct}% · 当前模式：${ERS_OPTIONS.find((o) => o.mode === car.ersMode)?.label ?? car.ersMode}`}
          >
            <span className="ers-bolt">⚡</span>
            <span className="ers-track">
              <span className="ers-fill" style={{ width: `${Math.max(0, Math.min(100, car.ersEnergyPct))}%` }} />
            </span>
            <strong data-testid={`ers-pct-${car.driverId}`}>{car.ersEnergyPct}%</strong>
          </span>

          {/* Live Fuel Remaining Delta */}
          <span
            className={`fuel-status-chip mono is-${fuelTone}`}
            data-testid={`fuel-delta-${car.driverId}`}
            title={`剩余油量 ${car.fuelRemainingKg.toFixed(1)} kg · 基准油耗 ${car.fuelBurnPerLapKg.toFixed(2)} kg/圈 · 相对完赛圈余量 ${fuelDeltaText}`}
          >
            <span>⛽</span>
            <strong>{fuelDeltaText}</strong>
          </span>

          {/* Live DRS Eligibility & Active State */}
          {car.drsActive ? (
            <span className="drs-car-badge is-active" data-testid={`drs-badge-${car.driverId}`}>
              DRS 开
            </span>
          ) : car.drsEligible ? (
            <span className="drs-car-badge is-eligible" data-testid={`drs-badge-${car.driverId}`}>
              DRS备
            </span>
          ) : null}

          {observation.mandatoryDryCompounds > 0 && (
            <span className="dry-rule-pill mono" data-testid={`dry-rule-${car.driverId}`}>
              干胎{car.usedDryCompounds.length}/{observation.mandatoryDryCompounds}
            </span>
          )}
        </div>
        <span className="cmd-status-pill" data-testid={`pit-status-${car.driverId}`}>
          {pitStatusLabel}
        </span>
      </div>

      <div className="car-cmd-controls">
        {/* Compact "Next Tyre ▾" Popover Picker + Independent BOX / Cancel */}
        <div className="pit-action-cluster">
          <div className="tyre-dropdown-wrap" ref={pickerRef}>
            <button
              type="button"
              className={`tyre-dropdown-btn ${tyreMenuOpen ? 'open' : ''} ${!selectedAvailable ? 'is-empty' : ''}`}
              data-testid={`tyre-picker-toggle-${car.driverId}`}
              aria-expanded={tyreMenuOpen}
              aria-haspopup="listbox"
              onClick={(e) => {
                e.stopPropagation();
                onSelectDriver(car.driverId);
                setTyreMenuOpen((v) => !v);
              }}
              title={`下次进站目标胎：${selectedTyreMeta.shortLabel}（剩余 ${selectedCount} 套），点击展开更换`}
            >
              <span
                className="tyre-dot"
                style={{ backgroundColor: selectedTyreMeta.color, color: selectedTyreMeta.textColor }}
              >
                {selectedCompound}
              </span>
              <span className="tyre-dropdown-text">下次用胎</span>
              <span className="mono tyre-count">×{selectedCount}</span>
              <span className="dropdown-caret">▾</span>
            </button>

            {tyreMenuOpen && (
              <div
                className="tyre-popover-menu"
                role="listbox"
                aria-label={`${car.driverCode} 选择下次进站轮胎`}
                data-testid={`tyre-picker-menu-${car.driverId}`}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="tyre-popover-head muted-xs">选择下次用胎（显示可用套数）</div>
                <div className="tyre-popover-grid">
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
                        data-testid={`tyre-${car.driverId}-${comp}`}
                        className={`tyre-pick-btn ${isSelected ? 'active' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectDriver(car.driverId);
                          onSelectCompound(comp);
                          setTyreMenuOpen(false);
                        }}
                        title={count === 0 ? `${meta.shortLabel} 库存已耗尽` : `${meta.shortLabel} 可用 ${count} 套`}
                      >
                        <span
                          className="tyre-dot"
                          style={{ backgroundColor: meta.color, color: meta.textColor }}
                        >
                          {comp}
                        </span>
                        <span className="tyre-btn-label">{meta.letterLabel}</span>
                        <span className="mono tyre-count">{count === 0 ? '0耗尽' : `${count}套`}</span>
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

        {/* High-Frequency Controls in Same Field of View: Tyre Pace + ERS + Fuel + Team Order */}
        <div className="action-btn-row">
          <div className="control-chip-group" role="group" aria-label={`${car.driverCode} 轮胎节奏`}>
            <span className="ctrl-prefix">胎</span>
            <div className="pace-group">
              {PACE_OPTIONS.map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  disabled={car.status !== 'running'}
                  title={opt.title}
                  data-testid={`pace-${car.driverId}-${opt.mode}`}
                  className={`btn-pace ${car.paceMode === opt.mode ? 'active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetPace(car.driverId, opt.mode);
                  }}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
          </div>

          <div className="control-chip-group" role="group" aria-label={`${car.driverCode} ERS 能量模式`}>
            <span className="ctrl-prefix">⚡</span>
            <div className="ers-group">
              {ERS_OPTIONS.map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  disabled={car.status !== 'running'}
                  title={opt.title}
                  data-testid={`ers-${car.driverId}-${opt.mode}`}
                  className={`btn-ers mode-${opt.mode} ${car.ersMode === opt.mode ? 'active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetErsMode(car.driverId, opt.mode);
                  }}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
          </div>

          <div className="control-chip-group" role="group" aria-label={`${car.driverCode} 燃油模式`}>
            <span className="ctrl-prefix">⛽</span>
            <div className="fuel-group">
              {FUEL_OPTIONS.map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  disabled={car.status !== 'running'}
                  title={opt.title}
                  data-testid={`fuel-${car.driverId}-${opt.mode}`}
                  className={`btn-fuel mode-${opt.mode} ${car.fuelMode === opt.mode ? 'active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetFuelMode(car.driverId, opt.mode);
                  }}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
          </div>

          <div className="control-chip-group" role="group" aria-label={`${car.driverCode} 车队指令`}>
            <span className="ctrl-prefix">令</span>
            <div className="order-group">
              {ORDER_OPTIONS.map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  disabled={car.status !== 'running'}
                  title={opt.title}
                  data-testid={`order-${car.driverId}-${opt.mode}`}
                  className={`btn-order ${car.teamOrder === opt.mode ? 'active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetTeamOrder(car.driverId, opt.mode);
                  }}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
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
  lastActionNotice,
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
      {lastActionNotice && (
        <div className="action-feedback" data-testid="action-feedback">
          指令反馈：{lastActionNotice}
        </div>
      )}

      {/* Desktop: side-by-side dual-car cards */}
      <div className="desktop-dual-commands">
        {playerCars.map((car, idx) => (
          <CarCommandCard
            key={car.driverId}
            car={car}
            slotLabel={idx === 0 ? 'A' : 'B'}
            observation={observation}
            selectedCompound={selectedCompounds[car.driverId] ?? 'I'}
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
            return (
              <button
                key={car.driverId}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-testid={`mobile-car-tab-${car.driverId}`}
                className={`mobile-car-tab ${isSelected ? 'active' : ''}`}
                onClick={() => onSelectDriver(car.driverId)}
              >
                <span>
                  {idx === 0 ? 'A' : 'B'} P{car.position} {car.driverCode} ⚡{car.ersEnergyPct}% ⛽
                  {car.fuelDeltaLaps >= 0 ? `+${car.fuelDeltaLaps.toFixed(1)}` : car.fuelDeltaLaps.toFixed(1)}L
                </span>
                {car.pendingPitCompound && (
                  <span className="pit-pending-tag">→{car.pendingPitCompound}</span>
                )}
              </button>
            );
          })}
        </div>
        {activeMobileCar && (
          <CarCommandCard
            car={activeMobileCar}
            slotLabel={activeMobileSlot}
            observation={observation}
            selectedCompound={selectedCompounds[activeMobileCar.driverId] ?? 'I'}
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
