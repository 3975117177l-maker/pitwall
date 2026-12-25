import type { CommandValidationResult, RaceCommand, RaceState } from '@pitwall/contracts';

export interface CommandValidationOptions {
  allowRivalSource?: boolean;
}

export function validateCommand(
  state: RaceState,
  command: RaceCommand,
  options: CommandValidationOptions = {},
): CommandValidationResult {
  if (state.phase === 'finished') {
    return { valid: false, reason: '比赛已结束，无法下达新指令' };
  }

  if (state.processedCommandIds.includes(command.id)) {
    return { valid: false, reason: '重复指令 ID，已幂等忽略' };
  }

  const car = state.cars.find((c) => c.driverId === command.driverId);
  if (!car) {
    return { valid: false, reason: `未找到车手 ${command.driverId}` };
  }
  const source = command.source ?? 'player';
  if (source === 'rival' && !options.allowRivalSource) {
    return { valid: false, reason: '外部接口禁止提交对手策略指令' };
  }
  if (source === 'player' && !car.isPlayer) {
    return { valid: false, reason: `车手 ${command.driverId} 不在玩家控制范围内` };
  }
  if (source === 'rival' && car.isPlayer) {
    return { valid: false, reason: `对手策略模块无权操控玩家车手 ${command.driverId}` };
  }
  if (car.status !== 'running') {
    return { valid: false, reason: '赛车已完赛或退赛，无法执行指令' };
  }

  if (command.type === 'BOX') {
    const canPitFlag =
      Boolean(state.ruleset.allowPitUnderFlags[state.globalFlag]) ||
      (state.phase === 'red_flag' && Boolean(state.ruleset.allowFreeTyreChangeUnderRedFlag));
    if (!canPitFlag) {
      return { valid: false, reason: `当前旗帜状态 (${state.globalFlag}) 不允许进站` };
    }
    if (car.path !== 'track') {
      return { valid: false, reason: '赛车已在维修区流程中，无法重复进站' };
    }
    if (car.activePitCommandId && state.phase !== 'red_flag') {
      const existing = state.commandRecords[car.activePitCommandId];
      if (existing && (existing.status === 'accepted' || existing.status === 'committed')) {
        return { valid: false, reason: '已有待执行进站指令，如需更改请先在锁定点前取消' };
      }
    }
    const compoundSpec = state.season.compounds[command.compound];
    if (!compoundSpec) {
      return { valid: false, reason: `未知轮胎配方 ${command.compound}` };
    }
    const availableSet = car.tyreInventory.find(
      (s) => s.compound === command.compound && s.available,
    );
    if (!availableSet) {
      return { valid: false, reason: `没有可用的 ${compoundSpec.label} (${command.compound}) 轮胎库存` };
    }
    return { valid: true, reason: 'ok' };
  }

  if (command.type === 'CANCEL_PIT') {
    if (car.path !== 'track' || !car.activePitCommandId) {
      return { valid: false, reason: '当前没有可取消的待执行进站指令' };
    }
    const record = state.commandRecords[car.activePitCommandId];
    if (!record || record.status !== 'accepted') {
      return { valid: false, reason: '赛车已越过进站锁定点，无法取消进站' };
    }
    return { valid: true, reason: 'ok' };
  }

  if (command.type === 'SET_PACE') {
    if (command.paceMode !== 'save' && command.paceMode !== 'normal' && command.paceMode !== 'push') {
      return { valid: false, reason: `非法节奏模式 ${String(command.paceMode)}` };
    }
    return { valid: true, reason: 'ok' };
  }

  if (command.type === 'SET_ERS') {
    if (
      command.ersMode !== 'harvest' &&
      command.ersMode !== 'balanced' &&
      command.ersMode !== 'overtake' &&
      command.ersMode !== 'deploy'
    ) {
      return { valid: false, reason: `非法 ERS 模式 ${String(command.ersMode)}` };
    }
    return { valid: true, reason: 'ok' };
  }

  if (command.type === 'SET_FUEL') {
    if (command.fuelMode !== 'save' && command.fuelMode !== 'normal' && command.fuelMode !== 'push') {
      return { valid: false, reason: `非法燃油模式 ${String(command.fuelMode)}` };
    }
    return { valid: true, reason: 'ok' };
  }

  if (command.type === 'SET_TEAM_ORDER') {
    if (
      command.teamOrder !== 'free' &&
      command.teamOrder !== 'hold' &&
      command.teamOrder !== 'swap'
    ) {
      return { valid: false, reason: `非法车队指令 ${String(command.teamOrder)}` };
    }
    return { valid: true, reason: 'ok' };
  }

  if (command.type === 'COMPLETE_MANUAL_PIT') {
    if (car.path !== 'pit_entry' && car.path !== 'pit_lane' && car.path !== 'pit_box') {
      return { valid: false, reason: '赛车当前不在维修区换胎流程中，无法写入手动换胎结果' };
    }
    if (car.manualPitServiceMs !== undefined || car.manualPitUnsafeRelease !== undefined) {
      return { valid: false, reason: '本次进站已记录手动换胎结果，不可重复提交' };
    }
    if (!Number.isFinite(command.serviceMs) || command.serviceMs < 1000 || command.serviceMs > 60_000) {
      return { valid: false, reason: `非法的手动换胎耗时 ${String(command.serviceMs)}` };
    }
    return { valid: true, reason: 'ok' };
  }

  return { valid: false, reason: '未知指令类型' };
}
