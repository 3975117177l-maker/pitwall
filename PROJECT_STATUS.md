# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（结构精简、统一模拟推进、隔离策略分支、离线工具独立、关卡聚合及多 AI 通用交接；保留 V0.3 研发路线）。
- 当前阶段：**Sprint 5 已完成（22 项核心策略变量补全、摩纳哥因果赛控修复、第二赛事 2022 匈牙利 MIT 原型与公开「多瑙河谷」关卡、多停规划/车队指令/专业模式上线），停于 Sprint 5 阶段门等待人工试玩与独立评审**；当前任务文档：[docs/sprints/SPRINT_5.md](docs/sprints/SPRINT_5.md)。
- 研究与审查报告：
  - Sprint 5 收尾实证校准、接管前历史回填与反后见之明检验报告：[docs/reports/SPRINT_5_CALIBRATION_AND_CLOSING_REPORT.md](docs/reports/SPRINT_5_CALIBRATION_AND_CLOSING_REPORT.md)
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
  - **Sprint 5 完整交付**：
    - 功能基线检查点：`9a5f1988c788084dbaa8b1ad67f9c8fd3946e254`（22 项策略变量闭环、摩纳哥因果赛控、2022 匈牙利原型与「多瑙河谷」公开关卡、多停规划/车队指令/专业模式）。
    - **Sprint 5 收尾修复与实证校准（随本交接提交）**：
      1. **接管前真实历史与模拟边界明确分离**：经 [import_pre_takeover_history.py](tools/data-pipeline/history/import_pre_takeover_history.py) 接入 Jolpica-F1/FIA 2022 摩纳哥 `L1–L15`（300 条单圈、9 次停站、26 个胎段）与 2022 匈牙利 `L1–L37`（740 条单圈、23 次停站、43 个胎段），齐平匈牙利 L37 排名与双干胎合规记录（LEC/SAI/HAM 仅用 `M`、VER/RUS 已用 `M/S`），隔离 HAM 摩纳哥 L15 含进站脏圈（保留于历史回填、`initialCars` 使用 L14 洁净基准）。全链路以 `historical_pre_takeover` 与 `simulated` 隔离（胎耗回归仅拟合实测模拟段、单圈中位线接管后重建），并在 [StrategyCharts.tsx](apps/web/src/components/StrategyCharts.tsx)、[SettlementScreen.tsx](apps/web/src/components/SettlementScreen.tsx) 绘制琥珀色 `L16/L38 接管` 分界线与历史斜纹胎段 / `历史|模拟` 进站标签。
      2. **实证参数校准（区分 `[OBSERVED-DATA]` 与 `[ENGINEERING-ESTIMATE]`）**：
         - **P01 停站分布与双停复位（[pitModel.ts](packages/simulation/src/pit/pitModel.ts)）**：依据 68 场 DHL 2,239 次换胎实测（2.94 s 中位数、18.09% 轻慢、7.68% 严重偏慢），校准为常规正态 σ=220 ms（89.2%）、三角慢停 +0.9/+1.6/+3.4 s（10.0%）与严重故障 7.0–12.0 s（0.8%），并补充双停技师复位冷却 `+500 ms`（`boxReadyAtMs`）；
         - **R03/R04 赛控分级与时长（[incidentModel.ts](packages/simulation/src/race-control/incidentModel.ts)）**：拆出独立 `sc` 安全车并拟合 FIA 2022–2024 三角分布（黄旗 6/14/45 s、VSC 60/105/145 s、SC 220/310/390 s、红旗分级链路），显著分化街道赛（摩纳哥 `incidentRiskFactor: 1.55`）与常设赛道密度；
         - **25°C 低温硬胎升温惩罚（[tyreModel.ts](packages/simulation/src/tyres/tyreModel.ts)）**：以 2022 匈牙利 LEC L39 换 H 损失为锚点，低温硬胎增加 `+0.50` 圈升温与 `+1320 ms` 惩罚，真引擎对照匈牙利/多瑙河谷前 4 圈多损失 `+2534 ms`（-264 m）/ `+4950 ms`（-360 m）。
      3. **四场景 Python 离线校准与留出验证（[sprint5_calibration.py](tools/data-pipeline/calibration/sprint5_calibration.py)）**：`syn-riviera-gp-01`（MAE `1491.2 ms`）、`syn-danube-gp-01`（MAE `1084.3 ms`）、`hist-2022-monaco-01`（MAE `1237.2 ms`）、`hist-2022-hungary-01`（MAE `1152.2 ms`）均通过奇偶分段留出校验，进站耗时误差均 `< 570 ms`。
      4. **纯因果对手动态反制（[rivalAi.ts](packages/simulation/src/rivals/rivalAi.ts)）**：新增 Undercut 防切、Traffic Overcut 避堵、低温 H 胎避让与 Out/In-lap 动态 `SET_PACE`（严格禁止进站前窥探未执行队列），匈牙利多种子测试下玩家绕开 H 胎失误早换 S/M 时 VER 在 **4/4 种子**均动态应变，未出现单靠后见之明稳赢。
- 遗留与风险：
  1. **商业版权与隔离数据延续**：2022 摩纳哥、2022 匈牙利（含新增 `preTakeoverHistory` Jolpica/FIA 历史分段）仍标记为 `licenseStatus: pending`，仅限研发预览构建（`VITE_ENABLE_PENDING_SCENARIOS=true`），默认公网产物严禁包含。
  2. **实证参数与游戏体验平衡**：部分长尾概率与权重系数仍在实测锚点外保留 `[ENGINEERING-ESTIMATE]`（例如为保持玩家决策可控性，模拟慢停尾翼略收窄于现实、硬胎低温偏移在多场低温赛上采用统一连续曲线），后续接入商业或官方遥测时仍可按赛道独立精调。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-13 / Antigravity（完成 Sprint 5 收尾修复、接管前真实历史回填、四场景离线校准与反后见之明验证）。
- 接收方：用户人工试玩与 Sprint 5 阶段门评审。
- 工作分支/上一代码检查点：main / `9a5f1988c788084dbaa8b1ad67f9c8fd3946e254`。
- 关键代码定位：
  - 模拟与合约：`packages/contracts/src/{content,simulation,strategy}.ts`、`packages/simulation/src/{core/engine.ts,core/liveTelemetry.ts,pit/pitModel.ts,race-control/incidentModel.ts,race-control/raceControl.ts,tyres/tyreModel.ts,rivals/rivalAi.ts,sprint5.test.ts}`
  - 策略图表与界面：`packages/strategy-analysis/src/{charts.ts,strategy.test.ts}`、`apps/web/src/components/{StrategyCharts,SettlementScreen}.tsx`、`apps/web/src/styles/pitwall.css`
  - 离线历史与校准：`tools/data-pipeline/history/import_pre_takeover_history.py`、`tools/data-pipeline/calibration/sprint5_calibration.py`、`tools/data-pipeline/tests/{test_pre_takeover_history,test_sprint5_calibration}.py`、`scripts/{export-calibration-rollout,export-sprint5-batch-eval}.mjs`
- 验证（全部改动完成后实测通过）：
  - `npm run verify`：通过（`tsc -b`、`node scripts/check-boundaries.mjs`、`vitest run` **9 文件 / 65 测试**全通过、`vite build` 通过）。
  - `python3 -m unittest discover -s tools/data-pipeline/tests`：**12/12** 测试通过（四场景奇偶分段留出 MAE `1.08–1.49 s`、600 次停站统计、8 种子摩纳哥 vs 匈牙利事故密度、低温 H 胎对比与匈牙利 `4/4` 种子反制）。
  - 真实 Chrome 浏览器端到端回归（全部 **7 项**测试通过，`consoleErrorCount=0` / `pageErrorCount=0`）：
    - [sprint0-browser.mjs](tests/e2e/sprint0-browser.mjs)、[sprint1-browser.mjs](tests/e2e/sprint1-browser.mjs)、[sprint2-browser.mjs](tests/e2e/sprint2-browser.mjs)、[sprint3-browser.mjs](tests/e2e/sprint3-browser.mjs)、[sprint4-charts-browser.mjs](tests/e2e/sprint4-charts-browser.mjs)、[sprint4-browser.mjs](tests/e2e/sprint4-browser.mjs)、[sprint5-browser.mjs](tests/e2e/sprint5-browser.mjs)；
    - 实测验证：`1440×900` 桌面零滚动、`390×844` 移动端零溢出、`20x` 倍速 `16.67ms` 帧时零卡顿、匈牙利 L38（8 个接管前历史斜纹胎段、`L38接管` 虚线及 `25.5°C` 低温提示）与摩纳哥 L16 接管分界线均正常渲染。
  - 公开构建门禁校验：`apps/web/dist/assets/*.js` 含 `circuit-riviera-harbor` 与 `circuit-danube-valley`，严格排除 `circuit-monaco-2022`、`circuit-hungary-2022` 与 `Jolpica-F1`/接管前历史文案；本地 `http://localhost:5173/` 返回 HTTP `200`。
- 明确下一步：
  1. 停止于 Sprint 5 阶段门等待用户人工试玩及评审（含公开 `syn-danube-gp-01` 与隔离预览态 `hist-2022-hungary-01` / `hist-2022-monaco-01`）。
  2. 评审通过后按 `ROADMAP.md` 启动下一阶段研发。
