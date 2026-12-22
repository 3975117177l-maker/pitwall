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

- 日期 2026-12-22，分支 `preview/germany-2019`（基于已同步的 `main@85374e6`），上一代码检查点 `d2b0d6d`（`f1156bf` 通用引擎机制 → `d2b0d6d` 2019 德国站研发预览；**仅保留在本地分支，未合并至 `main`，未推送或公开发布**）。
- **两项通用模拟引擎机制与 VSC 退赛扩展（`f1156bf`，由能力开关控制，旧 3 站逐位零回归）**：
  1. `pit_crew_readiness`（[crewReadiness.ts](packages/simulation/src/pit/crewReadiness.ts)、[pitModel.ts](packages/simulation/src/pit/pitModel.ts)、[DualCarCommands.tsx](apps/web/src/components/DualCarCommands.tsx)）：保留 `commitPointM` 锁定点与 `CANCEL_PIT` 语义；按 BOX 接受至工位服务开始的有效赛时计算线性封顶备胎准备罚时（双车排队可消化准备时间、取消重下重置计时、红旗免费换胎豁免），修正延长停站进度并同步策略预测分支、Worker 缓存键与底部控制台「备胎仓促 / 下圈进站」提示。
  2. `wet_slick_aquaplaning`（[aquaplaning.ts](packages/simulation/src/pace/aquaplaning.ts)、[engine.ts](packages/simulation/src/core/engine.ts)、[rivalAi.ts](packages/simulation/src/rivals/rivalAi.ts)）：限绿旗态、独立命名随机流、按每车每圈每赛段判定干胎高湿打滑风险（随积水、节奏 `save/normal/push` 与湿地能力单调变化），在交通求解前缩放自由速度自然产生降速失时与封顶轻损，并补充对手 AI 局部风险与湿度滞回。
  3. 通用扩展 [loader.ts](packages/scenarios/src/loader.ts) 与 `engine.ts` 支持 `GLOBAL_VSC_ON` 携带 `retireDriverId`。
- **2019 德国大奖赛 · 霍根海姆研发预览（`d2b0d6d`，`licenseStatus: pending` 隔离于 [pendingScenarios.ts](packages/scenarios/src/pendingScenarios.ts)）**：
  - 离线可复现构建脚本 [build_germany_2019_preview.py](tools/data-pipeline/scenarios/build_germany_2019_preview.py)、五文件关卡包 [content/scenarios/hist-2019-germany-01/](content/scenarios/hist-2019-germany-01/)、反事实评估脚本 [evaluate-germany-2019.mjs](scripts/evaluate-germany-2019.mjs) 与研发报告 [docs/reports/GERMANY_2019_PREVIEW.md](docs/reports/GERMANY_2019_PREVIEW.md)。
  - 基于 4 份官方 FIA 2019 德国站计时 PDF + Pirelli 胎段记录 + MIT `de-1932.geojson`（4,574m / 17 弯 / 2019 FIA 2 段 DRS），于 L24 完结进入 L25（剩余 40 圈至 L64）接管梅赛德斯 `HAM #44`（P1）与 `BOT #77`（P2）；4 策略 × 5 种子实测均分：冷静留场 `32.8` > 双车分叉 `30.4` > 迟报 BOX `26.0`（5/5 触发 `unprepared`）> 早赌干胎 `24.0`（累计触发 11 次积水打滑）。
- **实际验证结果（全量通过）**：
  - `npm run verify`：通过（`tsc -b` 0 错、`check:boundaries` 通过、Vitest **14 文件 / 117 测试**全通过、`vite build` 通过、4 站 `scenarios:validate` 全通过，`hist-2019-germany-01` 内容哈希 `592f7ad356e3b9f7`）。
  - `node scripts/evaluate-germany-2019.mjs`：通过（20 场完整完赛，对手停站 51–54 次/场）。
  - `npm run release:check`：通过（`pendingIdsChecked: ["hist-2019-germany-01"]`、`leakedPendingIds: []` 公开构建零泄漏，`mainJsBytes: 610,766`，Python 离线管线单测全通过）。
  - 真实 Chrome 浏览器验收：2019 德国站本地预览（`VITE_ENABLE_PENDING_SCENARIOS=true`）`1440×900` 与 `390×844` 通过（`overflowX=0`、0 报错、实拍核验大厅轮廓卡、L25/64 双车工作台与「备胎仓促 +3.1s」提示）；公开版 `node tests/e2e/sprint6-browser.mjs` 回归零退化通过。
- **未运行/阶段门与下一步**：实体手机/Safari 手动试玩未运行；当前处于 `pending` 人工试玩与授权评审阶段门，待用户试玩确认手感、衍生数据公开授权与 2019 德国站封面图后，再决定是否切为 `licensed` 合并入 `main` 上线。本地试玩启动命令：`VITE_ENABLE_PENDING_SCENARIOS=true npm run dev`。
