# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（结构精简、统一模拟推进、隔离策略分支、离线工具独立、关卡聚合及多 AI 通用交接；保留 V0.3 研发路线）。
- 当前阶段：**Sprint 6 及跨设备适配版已正式上线；全局赞助入口已完成本地评审版，等待用户确认**。当前任务文档：[docs/sprints/SPRINT_6.md](docs/sprints/SPRINT_6.md)。
- 当前新增关卡：**2022 英国大奖赛银石 L38 接管 1.0.0**。项目方于 2026-12-17 确认赛事计时衍生数据和封面均可公开再分发，赛事数据状态为 `licensed`。公开包包含摩纳哥、匈牙利和银石三站。
- 研究、规范与审查报告：
  - [跨设备响应式适配与实测](docs/reports/RESPONSIVE_DEVICES.md)
  - [2022 银石研发预览、数据授权与对照实测](docs/reports/SILVERSTONE_2022_PREVIEW.md)
  - **大胆高对比高饱和竞技视觉重塑研究与验收报告（Codex High）**：[docs/reports/BOLD_MOTORSPORT_VISUAL_REDESIGN.md](docs/reports/BOLD_MOTORSPORT_VISUAL_REDESIGN.md)
  - **统一四层视觉设计体系与组件质感重构报告（Codex High）**：[docs/reports/VISUAL_DESIGN_SYSTEM_REFINEMENT.md](docs/reports/VISUAL_DESIGN_SYSTEM_REFINEMENT.md)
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
- 仓库：3975117177l-maker/pitwall，公开；默认分支 `main`（接管前代码检查点已核对 `origin/main`）。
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
    4. **统一四层视觉设计体系、全流程交互、菜单与顶栏升级、精简双真实赛事与发布准备**：
       - 建立跨大厅、简报、工作台、菜单与结算的统一四层设计令牌（[design-tokens.css](apps/web/src/styles/design-tokens.css)）：借鉴 Apple HIG、Porsche、Linear、Vercel Geist、Nothing 与 Bang & Olufsen，以碳黑底层 + 冷钛色面板 + 微弱光影材质取代密集嵌套边框，用香槟金聚焦主操作（`BOX` / `继续比赛` / `接管策略组`），完整保护车队涂装、真实胎种、旗帜、紫/绿/黄赛段、DRS、ERS 与燃油语义色；
       - 重点升级底部双车控制台与向上换胎浮层（[DualCarCommands.tsx](apps/web/src/components/DualCarCommands.tsx)）：上排集中状态、队内指令、选胎与香槟金 `BOX`，下排提供高质感轮胎/ERS/燃油分段开关；换胎浮层逐行展示配方圆环、可用套数、零库存置灰与已选状态并支持键盘选择与 `Esc` 焦点回退；
       - 合并首页与选关为一体化赛车大厅（[RaceLobby.tsx](apps/web/src/components/RaceLobby.tsx)），接入两站实拍主视觉（`apps/web/public/images/{monaco,hungary}-hero.jpg`），`1280×720` / `1366×768` / `1440×900` / `1920×1080` 有无存档均严格零纵向滚动；建立真实引擎同步入场过渡（[RaceLaunchOverlay.tsx](apps/web/src/components/RaceLaunchOverlay.tsx)、[predictionWorker.ts](apps/web/src/app/predictionWorker.ts) `META_READY`）；
       - 统一重做暂停菜单、系统设置与比赛顶栏（[PauseMenuModal.tsx](apps/web/src/components/PauseMenuModal.tsx)、[SettingsModal.tsx](apps/web/src/components/SettingsModal.tsx)、[TopControlBar.tsx](apps/web/src/components/TopControlBar.tsx)）：顶栏以 36px 暖金圈数为焦点并突出 `≡ 菜单 [Esc]`、清除冗余 `LEC/SAI` 芯片，存档与退出集中于暂停菜单；
       - 公开目录与网页产物精简为**仅保留已授权公开的 2022 摩纳哥（`hist-2022-monaco-01`）与 2022 匈牙利（`hist-2022-hungary-01`）两场现实赛事**，4 个虚构合成关卡移出 `content/scenarios/` 与公开注册表（仅保留测试专用夹具 `@pitwall/scenarios/fixtures`）；保留 [pendingScenarios.ts](packages/scenarios/src/pendingScenarios.ts) 隔离门禁；
       - 发布门禁 [release-check.mjs](scripts/release-check.mjs) 接入 CI，配套运行时回退开关 [releaseConfig.ts](apps/web/src/app/releaseConfig.ts) 与根级 [ErrorBoundary.tsx](apps/web/src/components/ErrorBoundary.tsx)。
- 遗留与风险：
  1. **历史赛事授权隔离机制**：摩纳哥、匈牙利与银石为 `licensed`，`pendingScenarios.ts` + `VITE_ENABLE_PENDING_SCENARIOS` 门禁继续隔离未来待授权草稿。
  2. **公开包体积**：按需动态懒加载改造后入口 JS `586,845 B`、CSS `82,880 B`；摩纳哥（`87 KB`）、匈牙利（`181 KB`）、银石（`160 KB`）三站完整 5 文件包均拆为独立按需异步 chunk（`dist/index.html` 零预加载，冷启动零下载），符合发布预算。
  3. **后续阶段**：继续通过现有公开试玩收集反馈，碰撞损伤与前翼维修机制等待后续版本评审。

## 最新交接（覆盖更新；历史由 Git 保存）

- 日期 2026-12-22，当前本地特性分支 `feat/polish-audio-multisave-lazyload`，上一代码检查点 `8cbdc34`（基于 `main@0ee55df`，尚未合入 `main` 与推送远端；2019 德国大奖赛待授权研发预览与两项新引擎机制继续隔离在本地分支 `preview/germany-2019`）。
- **本轮 4 项 Bug 修复 + 4 项体验升级（`a8df6c2` → `007454a` → `8cbdc34`）**：
  1. **Bug 修复（4/4）**：
     - 退赛（DNF）战报与结算展示（[resultShare.ts](apps/web/src/app/resultShare.ts)、[SettlementScreen.tsx](apps/web/src/components/SettlementScreen.tsx)）：修复退赛车手只显示名次未标 `DNF` 的问题，统一 SVG 战报卡为暗黑+法拉利红 Pitwall 配色，并新增独立 PNG 战报图片导出按钮（`share-export-png-btn`）。
     - 退赛原因透出（[simulation.ts](packages/contracts/src/simulation.ts)、[observation.ts](packages/simulation/src/core/observation.ts)、[TimingTower.tsx](apps/web/src/components/TimingTower.tsx)）：将 `retirementReason` 透传至观察态并在计时塔退赛徽章悬浮提示与移动端展开详情中展示。
     - 赞助弹窗暂停/恢复令牌修复（[App.tsx](apps/web/src/App.tsx)）：改用 `{ controller, generation }` 一次性令牌校验，彻底消除跨局/切页误恢复播放的竞态。
     - 完赛进度条修正（[TopControlBar.tsx](apps/web/src/components/TopControlBar.tsx)）：`phase === 'finished'` 时进度条稳定钳制到 `100%`。
  2. **体验与性能升级（4/4）**：
     - **空格键暂停/继续**（[App.tsx](apps/web/src/App.tsx)）：仅绑定 `Space` 切换暂停/继续，严格避让输入框、弹窗与已聚焦按钮。
     - **零素材原生 Web Audio 赛场音效**（[raceAudio.ts](apps/web/src/app/raceAudio.ts)、[userSettings.ts](apps/web/src/app/userSettings.ts)、[SettingsModal.tsx](apps/web/src/components/SettingsModal.tsx)）：无线电、关键告警、进站确认与冲线提示，内置频率节流与静音开关，低环境降级不报错。
     - **每场赛事独立存档槽 + 本地最佳战绩**（[saveManager.ts](apps/web/src/app/saveManager.ts)、[useRaceSave.ts](apps/web/src/app/useRaceSave.ts)、[bestRecords.ts](apps/web/src/app/bestRecords.ts)、[RaceLobby.tsx](apps/web/src/components/RaceLobby.tsx)、[BriefingScreen.tsx](apps/web/src/components/BriefingScreen.tsx)）：按 `scenario:<id>` 隔离各站存档并保持旧单档（`autosave_latest` / `pitwall_save_envelope_v1`）与不兼容旧档完全兼容；完赛或放弃仅清理对应场次与种子；大厅卡片与简报页清爽展示分站存档/最佳战绩徽章且桌面 `1280×720`~`1920×1080` 保持零滚动。
     - **赛事数据包按需动态懒加载**（[web.ts](packages/scenarios/src/web.ts)、[bundles/](packages/scenarios/src/bundles/)、[vite.config.ts](apps/web/vite.config.ts)、[check-boundaries.mjs](scripts/check-boundaries.mjs)）：新增轻量入口 `@pitwall/scenarios/web` 与 `@pitwall/scenarios/loader`（保留根入口同步供测试与脚本使用），大厅冷启动零下载赛道 JSON，选站或读档时按需拉取目标单站并带过期请求丢弃保护。
- **实际验证结果（全量通过）**：
  - `npm run verify`：通过（`tsc -b` 0 错、`check:boundaries` 通过、Vitest 13 文件 / 105 测试全通过、`vite build` 通过、3 站 `scenarios:validate` 全通过）。
  - `npm run release:check`：通过（边界校验、公开隔离构建、`mainJsBytes = 586,845`、`mainCssBytes = 82,880`、3 站校验、Python 离线校准测试 12/12 全通过）。
  - 真实 Chrome 浏览器端到端回归（`0 console/page error`）：`node tests/e2e/sprint6-browser.mjs` 通过；`node tests/e2e/responsive-devices.mjs` 12 视口全通过；`node tests/e2e/global-support.mjs` 9 常规 + 5 结算视口全通过；专项验收脚本通过（冷启动大厅 0 赛道 chunk 请求，点击摩纳哥仅下载摩纳哥单站、点击匈牙利仅增量下载匈牙利、`Space` 暂停/防误触、双站独立存档互不干扰、完赛新纪录 + PNG 导出、`1280×720` 严格零滚动）。
- **未运行/下一步**：实体手机/Safari 真机手测音效解锁与 PNG 下载未运行；当前改动仅在本地分支 `feat/polish-audio-multisave-lazyload`。下一步：等用户确认后合入 `main` 并推送上线，同时将本地 `preview/germany-2019` 同步到最新基线。
