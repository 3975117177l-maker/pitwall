import type {
  CarStandingView,
  CommandRecord,
  PaceMode,
  PlayerObservation,
  TeamOrderMode,
  TyreCompound,
} from '@pitwall/contracts';
import {
  CLIFF_RISK_META,
  COMPOUND_META,
  formatThermalImpactShort,
  getCarThermalStatus,
  THERMAL_DISPLAY_META,
} from './format.js';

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
  onSetTeamOrder: (driverId: string, teamOrder: TeamOrderMode) => void;
}

const COMPOUNDS: TyreCompound[] = ['S', 'M', 'H', 'I', 'W'];
const PACE_OPTIONS: Array<{ mode: PaceMode; label: string }> = [
  { mode: 'save', label: '省胎' },
  { mode: 'normal', label: '标准' },
  { mode: 'push', label: '推进' },
];
const ORDER_OPTIONS: Array<{ mode: TeamOrderMode; label: string; title: string }> = [
  { mode: 'free', label: '自由', title: '允许队友间正常竞争' },
  { mode: 'hold', label: '保持', title: '保持当前位置，不主动超越前方队友' },
  { mode: 'swap', label: '换位', title: '绿旗下安全窗口主动与相邻队友交换位置' },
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
  onSetTeamOrder: (driverId: string, teamOrder: TeamOrderMode) => void;
  compact?: boolean;
}) {
  const currentTyre = COMPOUND_META[car.tyreCompound];
  const cliffMeta = CLIFF_RISK_META[car.tyreCliffRisk];
  const thermalStatus = getCarThermalStatus(car, observation);
  const thermalMeta = THERMAL_DISPLAY_META[thermalStatus.state];
  const thermalImpact = formatThermalImpactShort(thermalStatus);
  const latestPitCmd = getLatestCarCommand(car, observation.playerCommands);
  const availableCount = (comp: TyreCompound) =>
    car.tyreInventory.filter((s) => s.compound === comp && s.available).length;
  const selectedAvailable = availableCount(selectedCompound) > 0;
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
          <span
            className="tyre-badge-xs"
            style={{ backgroundColor: currentTyre.color, color: currentTyre.textColor }}
          >
            {car.tyreCompound}
          </span>
          <span className="mono muted-xs">磨损{car.tyreWearPct}%</span>
          <span
            className={`thermal-corner-badge is-${thermalMeta.tone}`}
            data-testid={`cmd-thermal-${car.driverId}`}
            title={
              thermalImpact
                ? `当前胎温 ${thermalMeta.badge}（${thermalImpact}，温标 ${Math.round(thermalStatus.temperatureNorm * 100)}%）`
                : `当前胎温 ${thermalMeta.badge}（工作窗内，温标 ${Math.round(thermalStatus.temperatureNorm * 100)}%）`
            }
          >
            {thermalMeta.badge}
          </span>
          {(thermalStatus.state === 'cold' || thermalStatus.state === 'hot') && thermalImpact && (
            <span className={`mono cmd-thermal-impact is-${thermalMeta.tone}`}>
              {thermalImpact}
            </span>
          )}
          {(car.tyreCliffRisk === 'high' || car.tyreCliffRisk === 'cliff') && (
            <span className={`pill pill-${cliffMeta.tone}`}>{cliffMeta.label}</span>
          )}
          {observation.mandatoryDryCompounds > 0 && (
            <span className="dry-rule-pill mono" data-testid={`dry-rule-${car.driverId}`}>
              干胎 {car.usedDryCompounds.length}/{observation.mandatoryDryCompounds}
            </span>
          )}
        </div>
        <span className="cmd-status-pill" data-testid={`pit-status-${car.driverId}`}>
          {pitStatusLabel}
        </span>
      </div>

      <div className="car-cmd-controls">
        <div className="tyre-selector" role="group" aria-label={`${car.driverCode} 选择进站轮胎`}>
          {COMPOUNDS.map((comp) => {
            const count = availableCount(comp);
            const meta = COMPOUND_META[comp];
            const isSelected = selectedCompound === comp;
            return (
              <button
                key={comp}
                type="button"
                disabled={count === 0}
                data-testid={`tyre-${car.driverId}-${comp}`}
                className={`tyre-pick-btn ${isSelected ? 'active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectDriver(car.driverId);
                  onSelectCompound(comp);
                }}
                title={count === 0 ? `${meta.shortLabel} 库存已耗尽` : `${meta.shortLabel} 可用 ${count} 套`}
              >
                <span
                  className="tyre-dot"
                  style={{ backgroundColor: meta.color, color: meta.textColor }}
                >
                  {comp}
                </span>
                <span className="tyre-btn-text">{meta.letterLabel}</span>
                <span className="mono tyre-count">{count}</span>
              </button>
            );
          })}
        </div>

        <div className="action-btn-row">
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
            {canRedFlagSwap ? `红旗免费换胎 (${selectedCompound})` : `进站 BOX (${selectedCompound})`}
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
          <div className="pace-group" role="group" aria-label={`${car.driverCode} 节奏模式`}>
            {PACE_OPTIONS.map((opt) => (
              <button
                key={opt.mode}
                type="button"
                disabled={car.status !== 'running'}
                data-testid={`pace-${car.driverId}-${opt.mode}`}
                className={`btn-pace ${car.paceMode === opt.mode ? 'active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSetPace(car.driverId, opt.mode);
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="order-group" role="group" aria-label={`${car.driverCode} 车队指令`}>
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
                {opt.label}
              </button>
            ))}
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
                  {idx === 0 ? 'A' : 'B'} P{car.position} {car.driverCode} ({car.tyreCompound})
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
            onSetTeamOrder={onSetTeamOrder}
            compact
          />
        )}
      </div>
    </footer>
  );
}
