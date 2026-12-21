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
  2. **公开包体积**：本地重构后入口 JS `600,613 B`（gzip `179.7 KB`）、CSS `80,844 B`（gzip `16.3 KB`），摩纳哥（`76.5 KB`）、匈牙利（`170.3 KB`）、银石（`147.3 KB`）三站主 JSON 均拆为独立构建块，符合发布预算。
  3. **后续阶段**：继续通过现有公开试玩收集反馈，碰撞损伤与前翼维修机制等待后续版本评审。

## 最新交接（覆盖更新；历史由 Git 保存）

- 日期 2026-12-21，上一代码检查点 `70e847a`（本地 `main`，领先 `origin/main` 4 个提交：`4b83d0c` → `10bf096` → `63b2f43` → `70e847a`；仅保留在本地，未推送或部署）。原主工作区 5 项 `?ui=engineering` 暂存预览与旧交接改动安全备份在 `stash@{0}`（`backup-engineering-preview-and-status-before-sync`），未跟踪的 `tools/ui-lab/`、`tools/visual-research/` 与 3 份视觉研究报告均原样保留未动。
- **双 AI 协作流程持久化与实测**：与本机 Codex（`codex-cli 0.179.0`）共同审阅并落地「Antigravity 主控 + Codex 审查/开发/测试」按风险分级协同规范，写入跨项目全局规则 `~/.gemini/config/AGENTS.md` 与仓库 [AGENTS.md](AGENTS.md)（检查点 `4b83d0c`）。
- **核心前端文件三片重构（Antigravity 主控定方案与验收 + Codex 前置审查与实施）**：
  1. **Slice 1（`10bf096`）**：将 3,700 行 `pitwall.css` 按连续规则顺序物理拆分为 [apps/web/src/styles/pitwall/](apps/web/src/styles/pitwall/) 下 7 个模块并由 [main.tsx](apps/web/src/main.tsx) 原序引入（拼接与原文件逐字节一致，构建 CSS 字节一致）；更新 [index.html](apps/web/index.html) 正式标题与 `description`/`og:*` 元信息；在 [vite.config.ts](apps/web/vite.config.ts) 将摩纳哥与匈牙利 `scenario.json` 一并拆出独立 chunk，入口 JS 从 `844,409 B` 降至 `600,613 B`（−28.9%）。
  2. **Slice 2（`63b2f43`）**：从 [App.tsx](apps/web/src/App.tsx)（1,175 → 812 行）抽取 [usePredictionWorker.ts](apps/web/src/app/usePredictionWorker.ts)、[useRaceSave.ts](apps/web/src/app/useRaceSave.ts)、[useRaceLoop.ts](apps/web/src/app/useRaceLoop.ts) 三个独立 Hook，由 `App` 统一持有 `controllerRef`/`raceGenerationRef`/`snapshot`/`perfStatsRef`，并将初始读档纳入串行队列修复迟到覆盖竞态。
  3. **Slice 3（`70e847a`）**：将 [StrategySuite.tsx](apps/web/src/components/StrategySuite.tsx)（1,268 → 243 行）拆分为 [apps/web/src/components/strategy/](apps/web/src/components/strategy/) 下 9 个高内聚子组件，父组件保留共享 hover/pin、参考车手、Tab 状态及 Esc 湿度优先/详情其次与焦点恢复逻辑。
- **实际验证结果（全量通过）**：
  - `npm run verify`：通过（`tsc -b` 0 错、`check:boundaries` 通过、Vitest 13 文件 / 96 测试全通过、`vite build` 通过、3 站 `scenarios:validate` 全通过）。
  - `npm run release:check`：通过（0 待授权/虚构关卡泄漏，`mainJsBytes: 600,613`、`mainCssBytes: 80,844`，Python 离线管线与校准单测全通过）。
  - 真实 Chrome 浏览器端到端回归（`http://127.0.0.1:4183/` 与 `4220/`，0 console/page error）：`node tests/e2e/sprint6-browser.mjs` 通过（20x `maxQueueDepth=1`、`lastTickMs=3.4ms`、`avgFrameMs=16.78ms`、`stallsOver250ms=0`）；`node tests/e2e/responsive-devices.mjs` 12 视口全通过；`node tests/e2e/global-support.mjs` 9 常规 + 5 结算视口（含原图下载校验）全通过。
- **未运行/风险与下一步**：未运行实体 iPhone/iPad 真机与 Safari 手动试玩；本地提交尚未推送至 `origin/main`。下一步可由用户确认是否推送本次核心文件重构提交，以及后续优先推进方向（如将 `tools/ui-lab/` 新视觉正式合入主站，或补齐新手引导/音效/多存档槽位）。
