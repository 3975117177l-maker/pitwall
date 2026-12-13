# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（结构精简、统一模拟推进、隔离策略分支、离线工具独立、关卡聚合及多 AI 通用交接；保留 V0.3 研发路线）。
- 当前阶段：**Sprint 5 已完成（22 项核心策略变量补全、摩纳哥因果赛控修复、第二赛事 2022 匈牙利 MIT 原型与公开「多瑙河谷」关卡、多停规划/车队指令/专业模式上线），停于 Sprint 5 阶段门等待人工试玩与独立评审**；当前任务文档：[docs/sprints/SPRINT_5.md](docs/sprints/SPRINT_5.md)。
- 研究与审查报告：
  - Sprint 5 22 项变量核查与 2022 匈牙利/摩纳哥工程研究：[docs/reports/SPRINT_5_ENGINEERING_AND_HUNGARY_RESEARCH.md](docs/reports/SPRINT_5_ENGINEERING_AND_HUNGARY_RESEARCH.md)
  - Sprint 4 第三方 F1 实时计时/遥测平台与开放数据源调研：[docs/reports/SPRINT_4_PLATFORMS_AND_DATA_RESEARCH.md](docs/reports/SPRINT_4_PLATFORMS_AND_DATA_RESEARCH.md)
  - Sprint 4 历史事实、版权许可与 22 项变量盘点：[docs/reports/SPRINT_4_HISTORICAL_AND_LICENSE_AUDIT.md](docs/reports/SPRINT_4_HISTORICAL_AND_LICENSE_AUDIT.md)
  - Sprint 4 真引擎离线校准、留出验证与反事实基准：[docs/reports/SPRINT_4_CALIBRATION_AND_BENCHMARK.md](docs/reports/SPRINT_4_CALIBRATION_AND_BENCHMARK.md)
  - Sprint 3 研究与审计基线：[docs/reports/SPRINT_3_UI_REDESIGN.md](docs/reports/SPRINT_3_UI_REDESIGN.md)、[docs/reports/SPRINT_3_MONACO_DATA_AUDIT.md](docs/reports/SPRINT_3_MONACO_DATA_AUDIT.md)、[docs/reports/SPRINT_3_F1M24_TYRE_STRATEGY_AUDIT.md](docs/reports/SPRINT_3_F1M24_TYRE_STRATEGY_AUDIT.md)
- 仓库：3975117177l-maker/pitwall，公开；默认分支 `main`（本交接随本次升级提交并推送 `origin/main`）。
- 真实完成：
  - Sprint 0 检查点：`e1f8f615f38da482713c58c4ea0d981cea3b8204`
  - Sprint 1 检查点：`f9a9c94b57e53e419cb221befb30235791b7e2c6`
  - Sprint 2 检查点：`d4bc8a82d81aa755e5b57ee414714cfbcd384c98`
  - Sprint 3 检查点：`acf797c` / `6b84abf` / `885bff8d8b3c21756624828876cd5f42b5050664`
  - Sprint 4 主基线检查点：`6bf828bf37626a2219f3d9b80fca17fca523d48f` / 配色升级基线：`d46106b84964847dced893f8245e437174bd6617`
  - **Sprint 5 完整交付（随本交接提交）**：
    1. **22 项核心策略变量闭环（P01 / D01 / W02 / S01 / S02 及动态事故/退赛）**：
       - **P01 停站耗时与 SC/VSC 折减（[pitModel.ts](packages/simulation/src/pit/pitModel.ts)）**：实现确定性可复现的停站操作分布（常规 ±220ms 波动、约 5.2% 慢停 +2~5.2s、约 0.8% 换胎枪故障 +8~13s 并触发 `PIT_STOP_ISSUE` 事件与赛后 `慢停` 标记），以及 VSC/SC 降速期等效通道时间抵扣；
       - **D01 分赛段赛道特性 × 车队性能权重（[paceModel.ts](packages/simulation/src/pace/paceModel.ts)、[content.ts](packages/contracts/src/content.ts)）**：引入 `circuit.sectorTraits`（`power / aero / traction`）与 `team.carProfile`（`powerDeltaMs / aeroDeltaMs / tractionDeltaMs`），实现高低速赛段差异化车速表达；
       - **W02 赛道橡胶化抓地演进与低温硬胎升温（[engine.ts](packages/simulation/src/core/engine.ts)、[tyreModel.ts](packages/simulation/src/tyres/tyreModel.ts)）**：干地走行累积 `track.rubberLevel` 并提升抓地力，强降雨（`> 0.25`）冲刷橡胶层；在 `trackTempC <= 27°C` 低温赛道增强硬胎 `H` 出站前两圈升温滞后惩罚；
       - **S01 多停规划与对手风险画像（[rivalAi.ts](packages/simulation/src/rivals/rivalAi.ts)、[analysis.ts](packages/strategy-analysis/src/analysis.ts)）**：实现有限域 `0/1/2` 停前瞻搜索与 `team.strategyRisk`（`aggressive / balanced / conservative`）驱动策略差异化，并在策略分析包导出 `computeMultiStopPlans`；
       - **S02 非瞬移双车车队指令（[trafficModel.ts](packages/simulation/src/traffic/trafficModel.ts)、[engine.ts](packages/simulation/src/core/engine.ts)）**：实现 `FREE / HOLD / SWAP` 指令：`HOLD` 阻断队友间超车，`SWAP` 在绿旗安全窗口（间距 `<= 110m` 且无对手夹击）由前车平滑收油完成无瞬移换位并自动复位 `FREE`。
    2. **2022 摩纳哥因果赛控修复与动态事件系统（[incidentModel.ts](packages/simulation/src/race-control/incidentModel.ts)、[hist-2022-monaco-01/scenario.json](content/scenarios/hist-2022-monaco-01/scenario.json)）**：
       - 移除固定时刻硬编码 VSC/红旗脚本，改用内生动态事件机（受 `minLapBeforeSevere: 24`、湿度、磨耗、稳定性与 `incidentRiskFactor` 驱动，支持局部黄旗 / VSC / 安全车 / 红旗停赛及退赛 `CAR_RETIRED`）；
       - 校准 FIA 第 16 圈接管基准时钟（`takeoverTimeMs: 1_560_000`、`initialTotalElapsedMs: 5_460_000`），验证第 19–20 圈不再过早触发脚本红旗。
    3. **第二赛事通用配置扩展（严格版权隔离）**：
       - 隔离历史原型 **2022 匈牙利大奖赛（[hist-2022-hungary-01](content/scenarios/hist-2022-hungary-01/scenario.json)）**：经 [import_mit_circuit_geojson.py](tools/data-pipeline/geometry/import_mit_circuit_geojson.py) 接入 MIT 授权 `bacinger/f1-circuits` 亨格罗宁 `hu-1986.geojson`（54 个赛道点 + 8 个维修区点，4.381 km），还原 L38 接管顺位、70 圈双停与 25.5°C 低温硬胎陷阱，`licenseStatus: pending` 默认公网构建严格剔除；
       - 原创公开新关卡 **多瑙河谷大奖赛（[syn-danube-gp-01](content/scenarios/syn-danube-gp-01/scenario.json)）**：纯虚构 20 车 68 圈低温干地双配方关卡，通过同一通用加载与模拟引擎验证上线公网。
    4. **前端指挥台与专业模式完善（[TopControlBar.tsx](apps/web/src/components/TopControlBar.tsx)、[DualCarCommands.tsx](apps/web/src/components/DualCarCommands.tsx)、[StrategySuite.tsx](apps/web/src/components/StrategySuite.tsx)、[TrackMap.tsx](apps/web/src/components/TrackMap.tsx)、[SettlementScreen.tsx](apps/web/src/components/SettlementScreen.tsx)、[gameController.ts](apps/web/src/app/gameController.ts)）**：
       - 新增「多停规划」标签、赛道 `橡胶` 遥测读数、双车 `自由 / 保持 / 换位` 控制、常驻 `总窗口` 倒计时、`20x` 倍速、可选 `关键暂停:开/关`（默认关闭以免干扰高速推演）与专业模式隐藏主观推荐高亮；
       - 结算报表支持 `慢停` 与 `RET 退赛` 状态标注，保持 `1440×900` 桌面零滚动与 `390×844` 移动端零溢出。
- 遗留与风险：
  1. **商业版权隔离延续**：2022 摩纳哥与 2022 匈牙利仍为 `licenseStatus: pending`（性能/胎耗参数系公开事实推演估算值），仅限研发预览构建（`VITE_ENABLE_PENDING_SCENARIOS=true`），默认公网产物仅含 4 个合规原创关卡。
  2. **停站故障与动态退赛样本范围**：随机慢停与内生事故概率基于工程经验参数，若后续对接商业/授权真实遥测需复核失误率与事故密度分布；此外本次新增的 `hist-2022-hungary-01` / `syn-danube-gp-01` 尚未纳入 Python 离线分裂校准曲线脚本，由 Vitest 单元测试与反事实测试独立覆盖。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-13 / Antigravity（完成 Sprint 5 全量开发、多赛事验证与 CI 对齐）。
- 接收方：用户人工试玩与 Sprint 5 阶段门评审。
- 工作分支/上一代码检查点：main / `d46106b84964847dced893f8245e437174bd6617`。
- 关键代码定位：
  - 模拟引擎 Sprint 5 核心：`packages/simulation/src/{core/engine.ts,core/branching.ts,pit/pitModel.ts,pace/paceModel.ts,tyres/tyreModel.ts,traffic/trafficModel.ts,rivals/rivalAi.ts,race-control/incidentModel.ts,sprint5.test.ts}`
  - 策略规划与场景门禁：`packages/strategy-analysis/src/analysis.ts`、`packages/scenarios/src/{pendingScenarios.ts,pendingScenarios.disabled.ts,registry.ts}`
  - 新增场景与几何管道：`content/scenarios/{hist-2022-hungary-01,syn-danube-gp-01,hist-2022-monaco-01,syn-riviera-gp-01}/`、`tools/data-pipeline/geometry/import_mit_circuit_geojson.py`
  - 前端指挥台：`apps/web/src/app/{gameController.ts,radioFeed.ts}`、`apps/web/src/components/{TopControlBar,DualCarCommands,TrackMap,StrategySuite,SettlementScreen}.tsx`、`apps/web/src/styles/pitwall.css`
- 验证（全部改动完成后实测通过）：
  - `npm run verify`：通过（`tsc -b`、`node scripts/check-boundaries.mjs`、`vitest run` **9 文件 / 61 测试**全通过、`vite build` 通过）。
  - `python3 -m unittest discover -s tools/data-pipeline/tests`：**8/8** 测试通过（MIT 摩纳哥/亨格罗宁几何加载与分段校准回归全通过）。
  - 真实 Chrome 浏览器端到端回归（全部 **7 项**测试通过，`consoleErrorCount=0` / `pageErrorCount=0`）：
    - [sprint0-browser.mjs](tests/e2e/sprint0-browser.mjs)、[sprint1-browser.mjs](tests/e2e/sprint1-browser.mjs)、[sprint2-browser.mjs](tests/e2e/sprint2-browser.mjs)、[sprint3-browser.mjs](tests/e2e/sprint3-browser.mjs)、[sprint4-charts-browser.mjs](tests/e2e/sprint4-charts-browser.mjs)、[sprint4-browser.mjs](tests/e2e/sprint4-browser.mjs)、[sprint5-browser.mjs](tests/e2e/sprint5-browser.mjs)；
    - 实测验证：`1440×900` 桌面零滚动、`390×844` 移动端零溢出（含修复多停卡片窄屏堆叠后截图复检）、`20x` 倍速 `16.67ms` 帧时零卡顿、专业模式隐藏推荐高亮、`hist-2022-hungary-01` 70 圈与 `hist-2022-monaco-01` 无 L19 假红旗。
  - 公开构建门禁校验：`npm --workspace @pitwall/web run build` 产物校验包含 `circuit-riviera-harbor` 与 `circuit-danube-valley`，严格排除 `circuit-monaco-2022` 与 `circuit-hungary-2022`；本地开发服务器 `http://localhost:5173` 返回 HTTP `200`。
- 明确下一步：
  1. 停止于 Sprint 5 阶段门等待用户人工试玩及评审（含 `syn-danube-gp-01` 与隔离预览态 `hist-2022-hungary-01` / `hist-2022-monaco-01`）。
  2. 评审通过后按 `ROADMAP.md` 进入 Sprint 6（或根据评审意见微调停站故障率/赛事参数）。
