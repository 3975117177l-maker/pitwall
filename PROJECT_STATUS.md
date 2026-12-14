# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（结构精简、统一模拟推进、隔离策略分支、离线工具独立、关卡聚合及多 AI 通用交接；保留 V0.3 研发路线）。
- 当前阶段：**Sprint 6（性能优化、关卡生产标准化、版本化存档恢复、成绩分享、缺陷修复与发布准备）已完成并通过全量回归与发布门禁，停止于 Sprint 6，等待正式发布人工审批**；当前任务文档：[docs/sprints/SPRINT_6.md](docs/sprints/SPRINT_6.md)。
- 研究、规范与审查报告：
  - **全流程 UI/UX、菜单、过渡与顶栏重构报告（Codex High）**：[docs/reports/UI_UX_FLOW_AND_MENU_REDESIGN.md](docs/reports/UI_UX_FLOW_AND_MENU_REDESIGN.md)
  - **赛车大厅与赛前简报视觉重构研究报告（Codex）**：[docs/reports/LOBBY_AND_BRIEFING_REDESIGN.md](docs/reports/LOBBY_AND_BRIEFING_REDESIGN.md)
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
    4. **一体化赛车大厅、引擎同步过场、菜单与顶栏统一升级、精简双真实赛事与发布准备**：
       - 将原首页与关卡选择合并为一体化赛车大厅（[RaceLobby.tsx](apps/web/src/components/RaceLobby.tsx)、[RaceEntryShared.tsx](apps/web/src/components/RaceEntryShared.tsx)、[raceEntry.ts](apps/web/src/app/raceEntry.ts)、[race-entry.css](apps/web/src/styles/race-entry.css)），采用用户提供的 2022 摩纳哥与 2022 匈牙利实拍主视觉（`apps/web/public/images/{monaco,hungary}-hero.jpg`），并针对 `1280×720`、`1366×768`、`1440×900`、`1920×1080` 全覆盖优化响应式首屏，有无存档均严格零纵向滚动，移动端 `390×844` 零横向溢出不裁切；
       - 建立全流程统一动效与真实引擎同步入场过渡（[RaceLaunchOverlay.tsx](apps/web/src/components/RaceLaunchOverlay.tsx)、[predictionWorker.ts](apps/web/src/app/predictionWorker.ts)）：开赛、续赛与重开均与引擎初始化/恢复、预测 Worker `META_READY` 回执及浏览器首帧绘制实际同步（兼容 `?ff_predict=0` 与 Worker 异常超时兜底）；
       - 统一重做暂停菜单、系统设置与通用模态层（[PauseMenuModal.tsx](apps/web/src/components/PauseMenuModal.tsx)、[SettingsModal.tsx](apps/web/src/components/SettingsModal.tsx)、[RaceDialog.tsx](apps/web/src/components/RaceDialog.tsx)），集中管理手动保存（含精确保存时间戳与写失败留场重试）、保存返回大厅、同/新种子重开、设置与放弃比赛；
       - 重构比赛工作台顶栏（[TopControlBar.tsx](apps/web/src/components/TopControlBar.tsx)）：大号斜体暖金 `L38 / 70` 成为核心焦点，左上角提供高辨识度 `≡ 菜单 [ESC]` 入口，彻底移除冗余的 `LEC / SAI` 双车名次芯片与独立散落存档按钮，同时保持 `1440×900` 视口下 20 名车手计时塔完整零裁切；
       - 公开目录与网页产物精简为**仅保留已授权公开的 2022 摩纳哥（`hist-2022-monaco-01`）与 2022 匈牙利（`hist-2022-hungary-01`）两场现实赛事**，4 个虚构合成关卡移出 `content/scenarios/` 与公开注册表（仅保留测试专用夹具 `@pitwall/scenarios/fixtures`，并由边界检查禁止网页代码引用）；保留 [pendingScenarios.ts](packages/scenarios/src/pendingScenarios.ts) 机制供后续未授权草稿隔离使用；
       - 新增一键发布门禁 [release-check.mjs](scripts/release-check.mjs)（`npm run release:check`）并接入 [.github/workflows/ci.yml](.github/workflows/ci.yml)，自动校验边界、公开构建隔离（仅含摩纳哥与匈牙利、0 `pending` 泄漏、0 虚构关卡泄漏）、产物体积预算、关卡 schema 及 Python 离线校准单测；
       - 新增零 PII 本地全链路转化漏斗 [telemetryFunnel.ts](apps/web/src/app/telemetryFunnel.ts)（`window.__pitwallFunnel`）、运行时功能回退开关 [releaseConfig.ts](apps/web/src/app/releaseConfig.ts)（`?ff_20x=0` / `ff_predict=0` / `ff_save=0` / `ff_share=0`）与根级 [ErrorBoundary.tsx](apps/web/src/components/ErrorBoundary.tsx)。
- 遗留与风险：
  1. **历史赛事授权隔离机制保留**：2022 摩纳哥与 2022 匈牙利已授权公开（`licensed`），`pendingScenarios.ts` + `VITE_ENABLE_PENDING_SCENARIOS` 门禁继续保留用于后续新增未授权分站草稿。
  2. **产物体积优化空间**：公开主包 JS 为 `821 KB`、CSS `61 KB`，符合发布预算，后续继续扩充分站时可按关卡 JSON 动态拆包。
  3. **待人工审批项**：正式公开部署、域名与发布窗口待人工试玩与评审确认；碰撞损伤与前翼维修机制仍属后续版本范围。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-14 / Antigravity + Codex（本轮显式以 `gpt-6.2-sol` + `model_reasoning_effort=high` 委派 Codex 完成设计研究、响应式首屏、引擎同步过场、暂停/设置菜单与比赛顶栏重构及 Chrome 验证，Antigravity 完成多分辨率截图目视验收、`release:check` 与 GitHub 同步）。
- 接收方：用户人工试玩与正式发布审批。
- 工作分支/上一代码检查点：main / `fd2e301`。
- 关键代码定位：
  - 过渡与引擎同步：`apps/web/src/App.tsx`、`apps/web/src/app/predictionWorker.ts`、`apps/web/src/components/RaceLaunchOverlay.tsx`
  - 菜单、弹窗、大厅与顶栏：`apps/web/src/components/{RaceLobby.tsx,BriefingScreen.tsx,TopControlBar.tsx,PauseMenuModal.tsx,SettingsModal.tsx,SettlementScreen.tsx,RaceDialog.tsx}`、`apps/web/src/styles/{race-entry.css,pitwall.css}`
  - 设计报告与 E2E：`docs/reports/UI_UX_FLOW_AND_MENU_REDESIGN.md`、`tests/e2e/{sprint6-browser.mjs,v05-drs-map-browser.mjs}`
- 验证（全部实测通过）：
  - `npm run verify`：通过（`tsc -b` 0 错、`check:boundaries` 通过、`vitest run` **11 文件 / 85 测试**全通过、`vite build` 通过、`scenarios:validate` **2/2 现实关卡**通过）。
  - `npm run release:check`：通过（公开构建 `VITE_ENABLE_PENDING_SCENARIOS=false` 仅含摩纳哥与匈牙利，`leakedPendingIds=[]`、`leakedSyntheticIds=[]`；主包 JS `821,122 B`、Worker `99,409 B`、CSS `61,177 B`；Python 离线管线 & 摩纳哥/匈牙利留出校准单测全通过）。
  - 真实 Chrome 浏览器实测与 8 张多分辨率截图目视验收通过（`consoleErrorCount=0` / `pageErrorCount=0`）：
    - [sprint6-browser.mjs](tests/e2e/sprint6-browser.mjs)：实测 `1280×720`、`1366×768`、`1440×900`、`1920×1080` 大厅有无存档均严格零纵向滚动（`scrollHeight === innerHeight`）；`1440×900` 比赛工作台双站 20/20 计时塔零裁切、顶栏无冗余车手栏、大号圈数与 `菜单 [ESC]` 清晰；引擎同步入场（含 `?ff_predict=0` 与 Worker 无响应恢复）、菜单内手动保存/退出/重载恢复第 `39/70` 圈/重开/放弃、结算导出 SVG 与 `390×844` 移动端零横向溢出全通过。
    - [v05-drs-map-browser.mjs](tests/e2e/v05-drs-map-browser.mjs)：两站我方与对手实车 DRS 自动开关及地图亮标 0 错配。
  - 未重新运行的旧历史脚本：`sprint0`–`sprint5` 旧浏览器脚本（核心功能已由 85 项单测、`sprint6-browser.mjs` 和 `v05-drs-map-browser.mjs` 覆盖）。
- 明确下一步：
  1. 在 `http://localhost:5173/` 人工试玩核验 Sprint 6 存档/恢复、20x 流畅度与战报导出效果，审阅 [SPRINT_6_RELEASE_READINESS.md](docs/reports/SPRINT_6_RELEASE_READINESS.md)。
  2. 获得正式发布审批后再按发布流程部署公开版本（不在本阶段自动对外发布）。
