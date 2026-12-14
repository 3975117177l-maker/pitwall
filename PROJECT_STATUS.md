# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（结构精简、统一模拟推进、隔离策略分支、离线工具独立、关卡聚合及多 AI 通用交接；保留 V0.3 研发路线）。
- 当前阶段：**Sprint 6（性能优化、关卡生产标准化、版本化存档恢复、成绩分享、缺陷修复与发布准备）已完成并通过全量回归与发布门禁，停止于 Sprint 6，等待正式发布人工审批**；当前任务文档：[docs/sprints/SPRINT_6.md](docs/sprints/SPRINT_6.md)。
- 研究、规范与审查报告：
  - **Sprint 6 发布就绪与 Codex 性能/架构审查报告**：[docs/reports/SPRINT_6_RELEASE_READINESS.md](docs/reports/SPRINT_6_RELEASE_READINESS.md)
  - **标准化关卡生产与校准手册**：[docs/SCENARIO_PIPELINE.md](docs/SCENARIO_PIPELINE.md)
  - Sprint 5 收尾实证校准、接管前历史回填与反后见之明检验报告：[docs/reports/SPRINT_5_CALIBRATION_AND_CLOSING_REPORT.md](docs/reports/SPRINT_5_CALIBRATION_AND_CLOSING_REPORT.md)
  - Sprint 5 22 项变量核查与 2022 匈牙利/摩纳哥工程研究：[docs/reports/SPRINT_5_ENGINEERING_AND_HUNGARY_RESEARCH.md](docs/reports/SPRINT_5_ENGINEERING_AND_HUNGARY_RESEARCH.md)
  - Sprint 4 第三方 F1 实时计时/遥测平台与开放数据源调研：[docs/reports/SPRINT_4_PLATFORMS_AND_DATA_RESEARCH.md](docs/reports/SPRINT_4_PLATFORMS_AND_DATA_RESEARCH.md)
  - Sprint 4 历史事实、版权许可与 22 项变量盘点：[docs/reports/SPRINT_4_HISTORICAL_AND_LICENSE_AUDIT.md](docs/reports/SPRINT_4_HISTORICAL_AND_LICENSE_AUDIT.md)
  - Sprint 4 真引擎离线校准、留出验证与反事实基准：[docs/reports/SPRINT_4_CALIBRATION_AND_BENCHMARK.md](docs/reports/SPRINT_4_CALIBRATION_AND_BENCHMARK.md)
  - Sprint 3 研究与审计基线：[docs/reports/SPRINT_3_UI_REDESIGN.md](docs/reports/SPRINT_3_UI_REDESIGN.md)、[docs/reports/SPRINT_3_MONACO_DATA_AUDIT.md](docs/reports/SPRINT_3_MONACO_DATA_AUDIT.md)、[docs/reports/SPRINT_3_F1M24_TYRE_STRATEGY_AUDIT.md](docs/reports/SPRINT_3_F1M24_TYRE_STRATEGY_AUDIT.md)
- 仓库：3975117177l-maker/pitwall，公开；默认分支 `main`（本交接随本次提交并推送 `origin/main`）。
- 真实完成：
  - Sprint 0 检查点：`e1f8f615f38da482713c58c4ea0d981cea3b8204`
  - Sprint 1 检查点：`f9a9c94b57e53e419cb221befb30235791b7e2c6`
  - Sprint 2 检查点：`d4bc8a82d81aa755e5b57ee414714cfbcd384c98`
  - Sprint 3 检查点：`acf797c` / `6b84abf` / `885bff8d8b3c21756624828876cd5f42b5050664`
  - Sprint 4 主基线检查点：`6bf828bf37626a2219f3d9b80fca17fca523d48f` / 配色升级基线：`d46106b84964847dced893f8245e437174bd6617`
  - Sprint 5 + V0.5 攻防与纵向布局收口检查点：`9a5f1988c788084dbaa8b1ad67f9c8fd3946e254` … `9682626021327bce37329eedc9d58c92ba4eb6cd` / `933aff5c9025c6f4a6617a9cf9ae9458d85f8f3b`
  - **Sprint 6 完整交付（性能优化、关卡生产标准化、存档恢复、战报分享与发布准备）**：
    1. **高倍速与界面性能优化 + 隐藏缺陷修复**：
       - 基于 Codex 独立审计重构策略预测 Worker（[predictionWorker.ts](apps/web/src/app/predictionWorker.ts)、[App.tsx](apps/web/src/App.tsx)）：单在途 + 单可覆盖槽位有界背压（实测 `maxQueueDepth = 1`）、`INIT_META` 静态元数据单次传输、`raceGeneration` 过期响应隔离及高倍速自适应节拍；
       - [gameController.ts](apps/web/src/app/gameController.ts) 直播步进改用统一内核 `advanceBranchUntil` 批推进并复用 `lastObservation` 作为 `prevObservation`（保持 `autoPauseOnCritical` 即时中断与 RNG 逐位一致），20 车 20x 单次 8 步中位耗时在 `syn-riviera-gp-01` 从 `4.47ms → 1.24ms`（**3.60×**）、`syn-danube-gp-01` 从 `11.84ms → 2.77ms`（**4.27×**）；
       - [observation.ts](packages/simulation/src/core/observation.ts) 缓存折线分段长度（`WeakMap`）、[rivalAi.ts](packages/simulation/src/rivals/rivalAi.ts) 每步仅计算一次排位、[StrategyCharts.tsx](apps/web/src/components/StrategyCharts.tsx) 记忆化曲线构造、[TrackMap.tsx](apps/web/src/components/TrackMap.tsx) 暂停态跳过 DOM 重绘；
       - 修复 Codex 检出的车距轨迹参考车手静音漂移缺陷：在 `PlayerObservation` 增加稳定 `playerDriverIds`，锁定 `buildRaceTraceData` 与图例的 A/B 车归属。
    2. **关卡生产、校验与版本管理标准化**：
       - 新增统一校验器 [validate-scenarios.mjs](scripts/validate-scenarios.mjs)（`npm run scenarios:validate`，已接入 `npm run verify` 与 CI）、一键脚手架 [scaffold-scenario.mjs](scripts/scaffold-scenario.mjs)（`npm run scenarios:scaffold`）与操作手册 [SCENARIO_PIPELINE.md](docs/SCENARIO_PIPELINE.md)；
       - [loader.ts](packages/scenarios/src/loader.ts) 新增跨起终点线 DRS/超车区边界校验与纯函数内容哈希 `computeBundleContentHash`。
    3. **版本化存档、确定性恢复、双模式重开与战报分享**：
       - 定义 `SaveSlotEnvelope`（`ENGINE_VERSION = '0.6.0'`、`SAVE_FORMAT_VERSION = 1`、`contentHash`、权威 `RaceState`），实现 IndexedDB 原子存储 + `localStorage` 降级（[saveManager.ts](apps/web/src/app/saveManager.ts)）；
       - 顶栏增加 `存档` 按钮、每领跑换圈/返回简报自动保存，简报页支持「继续上次比赛 / 删除存档」及版本/哈希不兼容安全拦截提示；
       - 结算页（[SettlementScreen.tsx](apps/web/src/components/SettlementScreen.tsx)、[resultShare.ts](apps/web/src/app/resultShare.ts)）新增「同种子重新挑战 / 新种子重新挑战」及「复制战报文本 / 导出战报图卡 (SVG)」，突出我方策略与参考基准对比并附带数据溯源声明。
    4. **发布门禁、零隐私漏斗统计与回退保护**：
       - 新增一键发布门禁 [release-check.mjs](scripts/release-check.mjs)（`npm run release:check`）并接入 [.github/workflows/ci.yml](.github/workflows/ci.yml)，自动校验边界、公开模式构建隔离（0 待授权历史关卡与 `jolpica` 泄漏）、产物体积预算、6 关卡 schema 及 Python 离线校准单测；
       - 新增零 PII 本地转化漏斗 [telemetryFunnel.ts](apps/web/src/app/telemetryFunnel.ts)（`window.__pitwallFunnel`）、运行时功能回退开关 [releaseConfig.ts](apps/web/src/app/releaseConfig.ts)（`?ff_20x=0` / `ff_predict=0` / `ff_save=0` / `ff_share=0`）与根级 [ErrorBoundary.tsx](apps/web/src/components/ErrorBoundary.tsx)。
- 遗留与风险：
  1. **商业版权与隔离数据延续**：2022 摩纳哥、2022 匈牙利仍为 `licenseStatus: pending`，仅限研发预览构建（`VITE_ENABLE_PENDING_SCENARIOS=true`），公开产物已由 `release:check` 自动强制隔离剔除。
  2. **产物体积优化空间**：公开主包 JS 当前 `743 KB`（gzip `189.6 KB`），符合 `< 950 KB` 发布预算，但尚未对静态关卡 JSON 做按需动态分包，后续如新增多站可拆分为动态导入。
  3. **待人工审批项**：正式公开部署、域名与发布窗口待人工试玩与评审确认；碰撞损伤与前翼维修机制仍属后续版本范围。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-14 / Antigravity（联同本机 Codex 独立性能与架构审查完成 Pitwall Sprint 6 全部交付与发布门禁验证）。
- 接收方：用户人工试玩与正式发布审批。
- 工作分支/上一代码检查点：main / `933aff5c9025c6f4a6617a9cf9ae9458d85f8f3b`。
- 关键代码定位：
  - 性能优化与 Worker 背压：`apps/web/src/app/{predictionWorker.ts,gameController.ts}`、`apps/web/src/App.tsx`、`apps/web/src/components/{StrategyCharts.tsx,TrackMap.tsx}`、`packages/simulation/src/{core/observation.ts,rivals/rivalAi.ts}`、`packages/strategy-analysis/src/charts.ts`
  - 关卡生产与校验流水线：`scripts/{validate-scenarios.mjs,scaffold-scenario.mjs,release-check.mjs}`、`packages/scenarios/src/loader.ts`、`docs/SCENARIO_PIPELINE.md`、`.github/workflows/ci.yml`
  - 存档恢复、战报分享、漏斗与回退保护：`packages/contracts/src/simulation.ts`、`apps/web/src/app/{saveManager.ts,resultShare.ts,telemetryFunnel.ts,releaseConfig.ts,sprint6.test.ts}`、`apps/web/src/components/{ErrorBoundary.tsx,TopControlBar.tsx,BriefingScreen.tsx,SettlementScreen.tsx}`、`tests/e2e/sprint6-browser.mjs`
- 验证（全部实测通过，无未运行跳过项）：
  - `npm run verify`：通过（`tsc -b` 0 错、`node scripts/check-boundaries.mjs` 通过、`vitest run` **11 文件 / 82 测试**全通过、`npm run build` 通过、`npm run scenarios:validate` **6/6 关卡**通过）。
  - `npm run release:check`：通过（公开构建 `VITE_ENABLE_PENDING_SCENARIOS=false` 零待授权场景/零 `jolpica` 泄漏；主包 JS `743,348 B` / Worker `99,275 B` / CSS `41,786 B`；Python 离线管线 & 4 场景留出校准单测全通过）。
  - 关卡脚手架冒烟：`scaffold-scenario.mjs` -> `validate-scenarios.mjs` 通过（临时目录已清理）。
  - Node 20x 批步进基准（480 rev，RNG 逐位一致）：`syn-riviera-gp-01` `4.47ms → 1.24ms`（3.60×），`syn-danube-gp-01` `11.84ms → 2.77ms`（4.27×）。
  - 真实 Chrome 浏览器 5 套 E2E 全量回归通过（`consoleErrorCount=0` / `pageErrorCount=0`）：
    - [sprint6-browser.mjs](tests/e2e/sprint6-browser.mjs)：20x 队列深度 `maxQueueDepth=1`、`lastTickMs=2.7ms`、`avgFrameMs=16.72ms`、`stallsOver250ms=0`；手动存档 -> 完整重载恢复至第 `37/68` 圈 -> 不兼容版本安全拦截 -> 完赛战报复制/SVG 导出 -> 新种子重开 -> 漏斗统计 -> `?ff_20x=0&ff_save=0` 回退开关 -> 移动端 `390×844` 零溢出。
    - [sprint5-browser.mjs](tests/e2e/sprint5-browser.mjs)、[sprint4-charts-browser.mjs](tests/e2e/sprint4-charts-browser.mjs)、[sprint0-browser.mjs](tests/e2e/sprint0-browser.mjs)、[v05-drs-map-browser.mjs](tests/e2e/v05-drs-map-browser.mjs)：全部 `PASSED`（`1440×900` 与 `390×844` 零裁切零溢出，20x 帧时 `16.67ms`，匈牙利/摩纳哥 DRS 地图与实车亮标 0 错配）。
  - 本地服务复核：`http://localhost:5173/` 返回 HTTP `200`。
- 明确下一步：
  1. 在 `http://localhost:5173/` 人工试玩核验 Sprint 6 存档/恢复、20x 流畅度与战报导出效果，审阅 [SPRINT_6_RELEASE_READINESS.md](docs/reports/SPRINT_6_RELEASE_READINESS.md)。
  2. 获得正式发布审批后再按发布流程部署公开版本（不在本阶段自动对外发布）。
