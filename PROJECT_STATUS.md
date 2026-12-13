# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（用户批准结构精简、统一模拟推进、离线工具隔离、关卡聚合及通用多AI交接；保留 V0.3 研发路线）。
- 当前阶段：Sprint 1 已完成验收，进入 Sprint 2；当前任务：[docs/sprints/SPRINT_1.md](docs/sprints/SPRINT_1.md)。
- 连续推进授权：用户在本轮明确授权连续自主推进 **Sprint 0—2**（替代 Sprint 0—2 逐阶段人工审批），完成 Sprint 2 并验收后停止等待评审；重大架构变更、付费、数据授权或阻碍问题仍按规则报告并停止。
- 已确认：历史赛事挑战、22项策略变量、多关卡通用引擎、Sprint 1 双场景验收、八阶段路线。
- 仓库：3975117177l-maker/pitwall，公开；默认分支 main。当前仅提交至本地 `main`（未推送远端）。
- 真实完成：
  - Sprint 0 已完成并提交检查点 `e1f8f615f38da482713c58c4ea0d981cea3b8204`。
  - Sprint 1 全部交付物已完成：
    1. 确定性优先级事件调度器（`packages/simulation/src/core/scheduler.ts`）与规则引擎（`packages/simulation/src/race-control/rulesEngine.ts`），支持局部赛段黄旗、全局 VSC/SC/红旗状态分离与强制双干胎校验。
    2. 严格观测隔离接口：`buildPlayerObservation` 与 `buildRivalObservation` 屏蔽 `rngState`、未来天气/赛控时间线、未公开指令及 `historicalReference`。
    3. 第二合成场景 `content/scenarios/syn-dry-highspeed-01/`（干地高速环道 + 局部黄旗 + VSC + 双干胎规则），与 `syn-wet-street-01` 共用同一加载器（`packages/scenarios`）与零特例纯内核（`packages/simulation`）。
    4. 前端支持简报切换双场景与 `?scenario=` URL 参数定位，实时展示局部黄旗与干胎合规计数（`apps/web`）。
- 阻碍与限制：2022 摩纳哥真实数据授权与历史校准尚未获取；Sprint 0—2 继续使用明确标注 `synthetic: true` 的独立合成数据验证架构与机制。远端 GitHub Actions 需待推送后在云端运行。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-13 / Antigravity（Sprint 1 实施与验收）。
- 接收方：Antigravity（按授权连续推进至 Sprint 2）。
- 工作分支/上一检查点：main / `e1f8f615f38da482713c58c4ea0d981cea3b8204`（Sprint 0 检查点）；本交接随 Sprint 1 检查点一并提交于本地 `main`。
- 工作区与同步：本地 `main` 仅本地提交（未推送至 `origin/main`）。
- 本次变更：新增 `docs/sprints/SPRINT_1.md`、`content/scenarios/syn-dry-highspeed-01/*`、`packages/simulation/src/core/scheduler.ts`、`packages/simulation/src/race-control/rulesEngine.ts`、`packages/simulation/src/sprint1.test.ts` 与 `tests/e2e/sprint1-browser.mjs`；升级契约、加载器、赛控、观测隔离、边界检查及前端双场景交互。
- 验证：
  - `npm run verify`（`tsc -b` + `node scripts/check-boundaries.mjs` + `vitest run` + `npm run build --workspaces`）：通过（EXIT 0；3 个测试文件共 18 项测试通过：loader 7 项、engine 7 项、sprint1 4 项；4 个 workspace 构建成功）。
  - `python3 -m unittest discover -s tools/data-pipeline/tests`：通过（Ran 2 tests, OK）。
  - `node tests/e2e/sprint0-browser.mjs`：通过（`PASSED`，`consoleErrorCount=0`，`pageErrorCount=0`，桌面 `1440<=1440`、手机 `390<=390`）。
  - `node tests/e2e/sprint1-browser.mjs`：通过（`PASSED`，`consoleErrorCount=0`，`pageErrorCount=0`，桌面 `1440<=1440`、手机 `390<=390`；覆盖干地切换、URL 查询参数、干胎 1/2 标记、BOX→10x 完赛结算→切回湿地场景状态重置）。
- 下一步：规划并实施 Sprint 2（赛车行为与交通：基础速度、车手特性、超车难度、套圈与蓝旗让车、交通阻塞、黄旗/SC/VSC 约束与重启行为、双场景回归与 Chrome 端到端验收）。
- 需用户决策：暂无阻断决策；Sprint 2 全部验收通过后停止并提交用户评审。
