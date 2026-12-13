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
    4. **工作台布局、地图放大与全站中文术语审查升级（随本交接提交）**：
       - **右栏双车全量同屏策略与拆分分析（[StrategySuite.tsx](apps/web/src/components/StrategySuite.tsx)、[StrategyCharts.tsx](apps/web/src/components/StrategyCharts.tsx)）**：右栏无需切换即可同时展示 **A 车与 B 车完整进站预测及各自 3 圈进站窗口（`本圈停 / +1圈 / +2圈`）**，保留联合工位冲突与 3 组错峰方案对比；拆分重组为「双车进站策略预测」「轮胎性能与换胎窗口（双车余命+曲线/五胎对比+交叉点）」「赛况趋势与胎段（车距轨迹/单圈节奏 + 永久常驻胎段历史）」三区，大幅减少标签切换；统一完善全部图表的标题、坐标轴单位（`秒`、`秒/圈`、`圈`）、图例与参考基准（如 `0.0秒 = 现用胎当前圈速`、`0秒 = 领跑者`）。
       - **关键无线电下沉与摩纳哥赛道放大（[RadioPanel.tsx](apps/web/src/components/RadioPanel.tsx)、[TrackMap.tsx](apps/web/src/components/TrackMap.tsx)、[import_mit_circuit_geojson.py](tools/data-pipeline/geometry/import_mit_circuit_geojson.py)、[App.tsx](apps/web/src/App.tsx)、[pitwall.css](apps/web/src/styles/pitwall.css)）**：将「车队无线电」拆分为独立组件移至赛道地图正下方，保留手机端（`<= 768px`）四标签独立架构；`TrackMap` 改为根据赛道与弯道真实包围盒动态计算紧凑 `viewBox` 并自适应缩放标记，摩纳哥赛道经 `+28°` 旋转投影后在地图区域横向占比达 **86%**，赛车标记、弯道编号与维修区虚线清晰易读；桌面三列重新标定至 `1440×900` 全 10 列计时塔不裁剪、零滚动。
       - **全站中文专业术语统一（[format.ts](apps/web/src/components/format.ts)、[TimingTower.tsx](apps/web/src/components/TimingTower.tsx)、[TopControlBar.tsx](apps/web/src/components/TopControlBar.tsx)、[DualCarCommands.tsx](apps/web/src/components/DualCarCommands.tsx)、[BriefingScreen.tsx](apps/web/src/components/BriefingScreen.tsx)、[SettlementScreen.tsx](apps/web/src/components/SettlementScreen.tsx)、[radioFeed.ts](apps/web/src/app/radioFeed.ts)、[engine.ts](packages/simulation/src/core/engine.ts)、[analysis.ts](packages/strategy-analysis/src/analysis.ts)、[predictor.ts](packages/strategy-analysis/src/predictor.ts)）**：全面清除「断崖16L」「已发生清洁圈」「同源分支预测」「内部日志」「静默归档」「草案」「清空/脏流」等开发术语，统一为自然易懂的中文 F1 策略表达（「约16圈后衰减」「实测有效圈」「策略计算中」「车队无线电」「洁净/尾流/受阻」「进站锁定点」「进站耗时」「省X.Xs / 慢X.Xs」）。
- 遗留与下一阶段（Sprint 5 衔接）：
  1. **商业版权边界维持不变**：2022 摩纳哥仍标记 `licenseStatus: 'pending'` 且未获商用授权，默认公网打包严格剔除（主公开玩法继续以原创 `syn-riviera-gp-01` 承载）。
  2. **Sprint 5 增量规划**：继续围绕 22 项变量补齐 `P01`（停站失误随机分布）、`D01`（分赛段车辆特征权重）、`W02`（赛道橡胶化抓地力演化）、`S01`（多停规划搜索）与 `S02`（双车 `FREE/HOLD/SWAP` 协同指令）。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-13 / Antigravity（协同整合 Codex 调研结论并完成工作台布局、地图与中文语义重整）。
- 接收方：用户试玩评审 / 下一阶段（Sprint 5）研发工具。
- 工作分支/上一代码检查点：main / `bef8d33f2d3fdde36db60c08b86b25052689af53`。
- 关键代码定位：
  - 遥测记录与契约：`packages/contracts/src/{simulation,strategy}.ts`、`packages/simulation/src/core/{liveTelemetry,engine,validation}.ts`
  - 策略分析与图表模型：`packages/strategy-analysis/src/{predictor,analysis,charts,index}.ts`、`packages/strategy-analysis/src/strategy.test.ts`
  - 工作台与图表组件：`apps/web/src/{App.tsx,app/predictionWorker.ts,app/gameController.ts,app/radioFeed.ts}`、`apps/web/src/components/{RadioPanel,TrackMap,TimingTower,TopControlBar,DualCarCommands,StrategySuite,StrategyCharts,BriefingScreen,SettlementScreen,format}.tsx`、`apps/web/src/styles/pitwall.css`
  - 摩纳哥几何投影工具：`tools/data-pipeline/geometry/import_mit_circuit_geojson.py`、`tools/data-pipeline/tests/test_mit_geometry_import.py`、`content/scenarios/hist-2022-monaco-01/circuit.json`
  - 全套浏览器端到端验证：`tests/e2e/sprint{0,1,2,3,4,4-charts}-browser.mjs`
- 验证（最终代码修改后清洁全量执行通过）：
  - `npm run verify`：通过（`tsc -b`、`node scripts/check-boundaries.mjs`、`vitest run` **8 文件 / 51 测试**全通过、`vite build` 通过）。
  - `python3 -m unittest discover -s tools/data-pipeline/tests`：通过（**Ran 8 tests, OK**，含旋转投影单测）。
  - 全部 6 套真实 Chrome E2E 回归（最新代码清洁跑通 `sprint0`–`sprint4` + `sprint4-charts`）：
    - `sprint0`–`sprint2` 全场景流程、规则校验与零溢出通过；
    - `sprint3-browser.mjs` 20 车计时塔全显、`1440×900` 零滚动、`1x / 10x` 帧耗时 `16.67ms`（60fps、0 次 >=250ms 卡顿）、移动端 4 标签切换通过；
    - `sprint4-browser.mjs` 公网原创赛事与受控摩纳哥完整长赛收车对比通过；
    - `sprint4-charts-browser.mjs` 验证双车预测与双进站窗口同屏显示、无线电位于赛道地图下方、计时塔最右列零裁剪、无禁用开发术语泄漏、摩纳哥主赛道占比 `0.86` 宽，且 `1440×900` / `840×900` / `390×844` 均零控制台与页面报错。
  - 公开构建门禁校验：`npm run build --workspace=@pitwall/web` 产物包含 `circuit-riviera-harbor` 且物理排除 `circuit-monaco-2022`；本地开发服务器 `5173` 端口返回 HTTP `200`。
- 明确下一步：
  1. 用户试玩并评审新版工作台布局、放大后的摩纳哥赛道地图与全新中文策略表达。
  2. 人工评审确认后按 `ROADMAP.md` 进入 Sprint 5。
