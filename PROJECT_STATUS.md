# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（结构精简、统一模拟推进、隔离策略分支、离线工具独立、关卡聚合及多 AI 通用交接；保留 V0.3 研发路线）。
- 当前阶段：**Sprint 3 已完成研发与全量验收**（停止等待实际试玩与独立评审）；当前任务文档：[docs/sprints/SPRINT_3.md](docs/sprints/SPRINT_3.md)。
- 研究与审查报告：
  - Codex 独立 UI 参考研究与重设计规范：[docs/reports/SPRINT_3_UI_REDESIGN.md](docs/reports/SPRINT_3_UI_REDESIGN.md)
  - Codex 2022 摩纳哥历史数据与版权授权审计：[docs/reports/SPRINT_3_MONACO_DATA_AUDIT.md](docs/reports/SPRINT_3_MONACO_DATA_AUDIT.md)
- 仓库：3975117177l-maker/pitwall，公开；默认分支 `main`（将在本次收口提交并推送至 `origin/main` 触发远端 CI）。
- 真实完成：
  - Sprint 0 检查点：`e1f8f615f38da482713c58c4ea0d981cea3b8204`
  - Sprint 1 检查点：`f9a9c94b57e53e419cb221befb30235791b7e2c6`
  - Sprint 2 检查点：`d4bc8a82d81aa755e5b57ee414714cfbcd384c98`
  - **Sprint 3 核心交付（随本交接提交）**：
    1. **独立工作区 `@pitwall/strategy-analysis` & 隔离分支预测**：实现基于严格隔离观察态 `buildIsolatedBranchStateFromObservation` 的多分支出站位置与净损失预测（`predictPitRejoin`，对比停赛留场基准、`nominal` 与 `-700ms/+1800ms` 区间；单次克隆原地推进 `advanceBranchUntil`），提供库存/承诺点不可进站显式校验、轮胎衰减斜率与交叉点提示（`computeTyreDegradationCurveForCar`、`computeTyreCrossover`）。
    2. **动态对手策略 AI 与引擎增强**：在 `packages/simulation/src/rivals/rivalAi.ts` 实现仅读取 `buildRivalObservation` 的动态对手决策；外部 `step()` 调用禁用 `source: 'rival'` 伪造指令；完善非线性二次衰退＋性能断崖＋胎温、9 微赛段与 S1–S3 紫/绿/黄状态判定。
    3. **60fps 平滑弯道追踪与专业策略台重构（`apps/web`）**：采用 Catmull-Rom 平滑曲线采样（`trackGeometry.ts`）、跨维修区/主赛道无缝线性过渡、Ref 驱动零闪烁 60fps SVG 动画（实测 1x/10x 均稳定 `16.66–16.67ms`、`maxFrameMs 16.8ms`、`0` 次 >250ms 卡顿）、异步 `setTimeout(0)` 防阻塞预测调度、固定 A/B 车手槽位与 1440×900 零滚动 20 车完整计时塔 + 390×844 四分页移动端。
    4. **2022 摩纳哥历史原型与合规隔离（`hist-2022-monaco-01`）**：通过通用关卡配置接入 20 位真实车手、永久车号、3 字母缩写、10 支车队配色与 3.337km 蒙特卡洛布局及 T1–T19 弯号（`provenance: estimated`，`licenseStatus: pending`）；通过 `apps/web/vite.config.ts` 预编译插件与 `pendingScenarios.disabled.ts` 确保**默认公网生产构建**（`npm run build`）完全剔除未授权历史包，仅本地开发或 `VITE_ENABLE_PENDING_SCENARIOS=true` 预览可用；同时完整保留 `syn-wet-street-01` 与 `syn-dry-highspeed-01` 合成场景。
- 阻碍与未完成：
  1. **商业版权授权仍为 `pending`**：未获 FOM/FIA 商业数据包分发许可及 F1TV Access 付费订阅（OpenF1 仅覆盖 2023+ 赛道），因此 2022 摩纳哥仅接入公开历史事实（阵容/缩写/车号/队色/布局概要）与洁净室估算物理参数，严禁直接作为已授权商业数据公开发布。
  2. 原定 Sprint 3 UI/AI 研究未接入 `chrome_devtools` MCP（持续依赖 `playwright-core` 驱动本地真实 Chrome 浏览器完成像素级截图与性能核验）。
  3. 尚待人工实玩体验与外部策略平衡性反馈（如 16–22 圈湿转干窗口的 AI 换胎激进程度微调）。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-13 / Antigravity（协作者：本机 Codex CLI 0.177.4 执行 UI 研究、历史版权审计与代码边界审查）。
- 接收方：用户试玩评审 / 下一阶段（Sprint 4）研发工具。
- 工作分支/上一代码检查点：main / `d4bc8a82d81aa755e5b57ee414714cfbcd384c98`（Sprint 2 检查点）。
- 代码与构建定位：
  - 契约与分析：`packages/contracts/src/{content,simulation,strategy}.ts`、`packages/strategy-analysis/src/{predictor,analysis}.ts`
  - 纯模拟内核：`packages/simulation/src/{core/engine,core/branching,core/validation,core/observation,rivals/rivalAi,tyres/tyreModel,pit/pitModel}.ts`
  - 关卡加载与隔离：`packages/scenarios/src/{loader,registry,pendingScenarios,pendingScenarios.disabled}.ts`、`apps/web/vite.config.ts`
  - 界面与追踪：`apps/web/src/App.tsx`、`apps/web/src/app/{gameController,trackGeometry}.ts`、`apps/web/src/components/{BriefingScreen,TopControlBar,TimingTower,TrackMap,StrategySuite,DualCarCommands}.tsx`、`apps/web/src/styles/pitwall.css`
  - 边界与测试：`scripts/check-boundaries.mjs`、`packages/simulation/src/sprint3.test.ts`、`packages/strategy-analysis/src/strategy.test.ts`、`tests/e2e/sprint3-browser.mjs`
- 验证（全部在最终代码修改之后实测通过）：
  - `npm run verify && ! grep -q "circuit-monaco-2022" apps/web/dist/assets/*.js && echo "GATE_CLEAN_OK"`：通过（EXIT 0；`tsc -b`、`node scripts/check-boundaries.mjs`、`vitest run` 6 个测试文件共 35 项测试耗时 `1.02s` 全部通过；标准全工作区构建通过且确认公网产物 `apps/web/dist/assets/index-*.js` 不含 `circuit-monaco-2022`）。
  - `python3 -m unittest discover -s tools/data-pipeline/tests`：通过（Ran 4 tests, OK）。
  - `node tests/e2e/sprint0-browser.mjs`：通过（`PASSED`，`consoleErrorCount=0`，`pageErrorCount=0`，`1440<=1440`、`390<=390`）。
  - `node tests/e2e/sprint1-browser.mjs`：通过（`PASSED`，`consoleErrorCount=0`，`pageErrorCount=0`）。
  - `node tests/e2e/sprint2-browser.mjs`：通过（`PASSED`，`consoleErrorCount=0`，`pageErrorCount=0`）。
  - `node tests/e2e/sprint3-browser.mjs`（以 `VITE_ENABLE_PENDING_SCENARIOS=true` 预览构建实测真实 Chrome）：通过（`PASSED`，`desktopSize: 1440x900` 全 20 行可见且零溢出、`animStats1x: avgFrameMs=16.67ms, maxFrameMs=16.8ms, perCarMoves=94, stallsOver250ms=0`、`animStats10x: avgFrameMs=16.66ms, maxFrameMs=16.8ms, perCarMoves=90, stallsOver250ms=0`、暂停零漂移、4 个手机端分页容器 `right<=390, bottom<=844`、全部截图目视无错位/遮挡）。
- 明确下一步（等待人工评审后决定）：
  1. 用户试玩本地工作台（`http://localhost:5173/?scenario=hist-2022-monaco-01`），确认交互手感、字体可读性与 AI 换胎节奏。
  2. 决定 2022 摩纳哥真实历史数据源授权路径（或维持洁净室原型隔离并拓展自主原创长局关卡）。
  3. 评审通过后规划并启动 Sprint 4（多车队历史/原创完整正赛平衡、进站策略博弈深化与历史复盘对比视图）。
