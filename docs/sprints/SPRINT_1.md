# Sprint 1 — 比赛核心、规则框架、观测隔离与双场景验证（V0.4）

基于 `docs/ROADMAP.md`、`docs/ARCHITECTURE.md`、`docs/TEST_PLAN.md` 与 `docs/adr/0003-structure-and-kernel.md` 制定。

## 交付内容
1. **统一时钟与确定性事件调度器**：
   - 在 `packages/simulation/src/core/scheduler.ts` 定义显式事件优先级（`RACE_CONTROL < WEATHER < COMMAND < RIVAL < PIT < TIMING < FINISH`）与稳定序号排序 `(simulationTimeMs, priority, seq)`。
   - 支持同帧多事件按确定性顺序提交并可跨次运行复现。
2. **规则引擎与局部旗帜 / 全局阶段分离**：
   - 新增 `packages/simulation/src/race-control/rulesEngine.ts`，由 `RulesetSchema` 能力标识与规则系数驱动行为（`speedLimitFactorByPhase`、`localYellowSpeedFactor`、`allowOvertakeByPhase`、`allowPitUnderFlags`、`mandatoryDryCompounds`、`pauseRaceClockUnderRedFlag`）。
   - 局部赛段黄旗（`LOCAL_YELLOW_ON/OFF`）仅影响对应赛段车辆速度与超车许可，不覆盖全局阶段；全局阶段（`running` / `vsc` / `safety_car` / `red_flag` / `finished`）与局部旗帜独立组合。
   - 未支持规则能力（如 `refueling_2008`）在场景加载期显式拒绝，不静默降级。
3. **严格观测层隔离与结构化诊断**：
   - 完善 `buildPlayerObservation` 并新增 `buildRivalObservation`，严格过滤 `rngState`、未来 `weatherSchedule`、未来 `raceControlSchedule`、对手未公开进站指令及 `historicalReference`。
   - 结构化诊断日志覆盖命令、规则/旗帜切换、进站与天气，且不泄露进玩家决策视图。
4. **双合成场景共用统一加载器与内核**：
   - 保留 Sprint 0 湿地街道合成场景 `syn-wet-street-01`，新增干地高速合成场景 `content/scenarios/syn-dry-highspeed-01/`（`synthetic: true`），覆盖双干胎规则（`mandatoryDryCompounds: 2`）、局部黄旗与 VSC 事件时间线。
   - 校验引擎与加载器不含任何赛事 ID 或车手名称特例；支持大厅/简报切换场景与 URL `?scenario=<id>` 定位，无状态或随机流串扰。
5. **双场景回归与端到端验证**：
   - 全量类型检查、边界检查、双场景模拟回归与隔离测试、历史契约兼容性合成测试及真实 Chrome 桌面/移动端双场景 E2E。

## 完成标准
- 同一引擎无赛事特例加载并完整跑通 `syn-wet-street-01` 与 `syn-dry-highspeed-01`；
- 切换场景无状态与随机流污染；不支持的规则能力明确拒绝；
- 未来天气、未来赛控、对手未公开命令与隐藏参考绝不出现在玩家/对手观测中；
- 局部黄旗、VSC、红旗规则边界与事件排序可复现；
- 桌面端与移动端浏览器均完成双场景切换、进站操作与完赛验收，无控制台报错与横向溢出。
