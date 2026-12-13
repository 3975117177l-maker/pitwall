# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（结构精简、统一模拟推进、隔离策略分支、离线工具独立、关卡聚合及多 AI 通用交接；保留 V0.3 研发路线）。
- 当前阶段：**Sprint 4 专项升级已完成（开放数据平台调研、双车联合策略预测、五维遥测图表与 MIT 摩纳哥实景轮廓），停于 Sprint 4 等待人工试玩与独立评审**；当前任务文档：[docs/sprints/SPRINT_4.md](docs/sprints/SPRINT_4.md)。
- 研究与审查报告：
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
  - Sprint 4 主基线检查点：`6bf828bf37626a2219f3d9b80fca17fca523d48f`（CI Run `49111581528` 通过）
  - **Sprint 4 策略预测、图表与开放数据专项升级（随本交接提交）**：
    1. **业界平台调研与 MIT/开放数据源落地**：
       - 由 Codex 联合调研 `f1-dash`（AGPL-3.0）、`TracingInsights`、`pitwall.info`（Apache-2.0）、`BoxThisLap`、`Pitwall.app`、`F1-Tempo`、`MultiViewer`、`OpenF1`（2023+，`CC BY-NC-SA 4.0`）、`Jolpica-F1`（Apache-2.0 服务 / `CC BY-NC-SA 4.0` 数据）、`F1DB`（`CC BY 4.0`）、`TUMFTM` 及 `bacinger/f1-circuits`（MIT），结论落盘于 [SPRINT_4_PLATFORMS_AND_DATA_RESEARCH.md](docs/reports/SPRINT_4_PLATFORMS_AND_DATA_RESEARCH.md)；
       - **MIT 几何坐标工程化接入**：新增 [import_mit_circuit_geojson.py](tools/data-pipeline/geometry/import_mit_circuit_geojson.py)，以 MIT 授权接入 `bacinger/f1-circuits` 的 `mc-1929.geojson`（54 个等距采样主赛道点 + 8 个内侧维修区坐标点）更新至隔离原型 [hist-2022-monaco-01/circuit.json](content/scenarios/hist-2022-monaco-01/circuit.json)，并修正 [scenario.json](content/scenarios/hist-2022-monaco-01/scenario.json) 文案为「第 16 圈接管时 7 台已换半雨胎」。`Jolpica-F1` 仅作离线核验参考，不进入公网打包产物。
    2. **严谨因果实时遥测流（`liveTelemetry`）**：
       - 在 [liveTelemetry.ts](packages/simulation/src/core/liveTelemetry.ts) 与 `engine.ts` / `pitModel.ts` / `raceControl.ts` 实现仅记录已发生完赛圈、同配不同套胎分段切分（按 `setId`）、红旗换胎标记与阶段旗况区间（`vsc / sc / red_flag`），接管快照标注 `takeover_snapshot` 不混入清洁配速统计，并在 `RivalObservation` 严格隔离。
    3. **双车独立预测与联合工位冲突分析**：
       - [predictor.ts](packages/strategy-analysis/src/predictor.ts) 与 [predictionWorker.ts](apps/web/src/app/predictionWorker.ts) 升级为单次 Worker 作业同步评估 **A/B 双车各自目标配方预测** 及 **联合工位排队分支（同圈双停 / A先B+1 / B先A+1）**，修复红旗免费换胎期间误判「禁止进站」的问题（直接输出 `0.0s` 免费换胎预测），同时在 [App.tsx](apps/web/src/App.tsx) 修复 `769–900px` 断点抑制预测缺陷与删除虚假兜底预测对象（改为诚实标注 `重算中 · 旧L?`）。
    4. **五维策略分析图表与全视口适配（[StrategySuite.tsx](apps/web/src/components/StrategySuite.tsx)、[StrategyCharts.tsx](apps/web/src/components/StrategyCharts.tsx)、[SettlementScreen.tsx](apps/web/src/components/SettlementScreen.tsx)）**：
       - 右栏策略台常驻显示 **A/B 双车对比卡 + 工位冲突提示栏**，下方提供 **「胎耗预测（历史点 | 现在 | 未来预测 + 5胎种表 + 干湿交叉点）」「车距轨迹（Race Trace：+领先↑/−落后↓ + 虚线预测）」「比赛节奏（Race Pace：5圈清洁中位数）」「胎段历史（Stint History）」「进站窗口协同表」** 与一键 **「放大台」** 高清对比浮层，赛后结算页亦集成全场 Race Trace / Pace / Stints 复盘。
- 遗留与下一阶段（Sprint 5 衔接）：
  1. **商业版权边界维持不变**：2022 摩纳哥仍标记 `licenseStatus: 'pending'` 且未获商用授权，默认公网打包严格剔除（主公开玩法继续以原创 `syn-riviera-gp-01` 承载）。
  2. **Sprint 5 增量规划**：继续围绕 22 项变量补齐 `P01`（停站失误随机分布）、`D01`（分赛段车辆特征权重）、`W02`（赛道橡胶化抓地力演化）、`S01`（多停规划搜索）与 `S02`（双车 `FREE/HOLD/SWAP` 协同指令）。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-13 / Antigravity（协作者：Codex CLI 完成业界可视化/遥测/数据源深度调研）。
- 接收方：用户试玩评审 / 下一阶段（Sprint 5）研发工具。
- 工作分支/上一代码检查点：main / `6bf828bf37626a2219f3d9b80fca17fca523d48f`。
- 关键代码定位：
  - 遥测记录与契约：`packages/contracts/src/{simulation,strategy}.ts`、`packages/simulation/src/core/liveTelemetry.ts`
  - 策略分析与图表模型：`packages/strategy-analysis/src/{predictor,analysis,charts,index}.ts`、`packages/strategy-analysis/src/strategy.test.ts`
  - 前端双车预测台与图表：`apps/web/src/{App.tsx,app/predictionWorker.ts,app/gameController.ts}`、`apps/web/src/components/{StrategySuite,StrategyCharts,SettlementScreen}.tsx`、`apps/web/src/styles/pitwall.css`
  - MIT 几何导入与调研：`tools/data-pipeline/geometry/import_mit_circuit_geojson.py`、`tools/data-pipeline/tests/test_mit_geometry_import.py`、`docs/reports/SPRINT_4_PLATFORMS_AND_DATA_RESEARCH.md`
  - 专项浏览器端到端验证：`tests/e2e/sprint4-charts-browser.mjs`
- 验证（最终 CSS 微调后清洁执行通过）：
  - `npm run verify`：通过（`tsc -b`、`node scripts/check-boundaries.mjs`、`vitest run` **8 文件 / 51 测试**全通过、`vite build` 通过）。
  - `python3 tools/data-pipeline/calibration/sprint4_calibration.py && python3 -m unittest discover -s tools/data-pipeline/tests`：通过（**Ran 7 tests, OK**）。
  - 真实 Chrome E2E：最新代码下运行通过 [sprint3-browser.mjs](tests/e2e/sprint3-browser.mjs) 与 [sprint4-charts-browser.mjs](tests/e2e/sprint4-charts-browser.mjs)（`1440×900` 零溢出、`840×900` 中宽预测激活、`390×844` 手机端策略页零溢出零裁切、`hist-2022-monaco-01` MIT 实景轮廓预览及 `consoleErrorCount=0` / `pageErrorCount=0`），并确认升级前完整全套 `sprint0–sprint4` 回归在主变更后通过；公开产物确认包含 `circuit-riviera-harbor` 且物理排除 `circuit-monaco-2022`。
- 明确下一步：
  1. 用户试玩并评审新版双车策略台、五维遥测图表与 MIT 摩纳哥赛道轮廓。
  2. 人工评审确认后按 `ROADMAP.md` 进入 Sprint 5。
