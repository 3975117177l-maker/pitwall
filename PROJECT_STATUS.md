# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（结构精简、统一模拟推进、隔离策略分支、离线工具独立、关卡聚合及多 AI 通用交接；保留 V0.3 研发路线）。
- 当前阶段：**Sprint 6（性能优化、关卡生产标准化、版本化存档恢复、成绩分享、缺陷修复与发布准备）已完成并通过全量回归与发布门禁，停止于 Sprint 6，等待正式发布人工审批**；当前任务文档：[docs/sprints/SPRINT_6.md](docs/sprints/SPRINT_6.md)。
- 研究、规范与审查报告：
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
    4. **统一四层视觉设计体系、全流程交互、菜单与顶栏升级、精简双真实赛事与发布准备**：
       - 建立跨大厅、简报、工作台、菜单与结算的统一四层设计令牌（[design-tokens.css](apps/web/src/styles/design-tokens.css)）：借鉴 Apple HIG、Porsche、Linear、Vercel Geist、Nothing 与 Bang & Olufsen，以碳黑底层 + 冷钛色面板 + 微弱光影材质取代密集嵌套边框，用香槟金聚焦主操作（`BOX` / `继续比赛` / `接管策略组`），完整保护车队涂装、真实胎种、旗帜、紫/绿/黄赛段、DRS、ERS 与燃油语义色；
       - 重点升级底部双车控制台与向上换胎浮层（[DualCarCommands.tsx](apps/web/src/components/DualCarCommands.tsx)）：上排集中状态、队内指令、选胎与香槟金 `BOX`，下排提供高质感轮胎/ERS/燃油分段开关；换胎浮层逐行展示配方圆环、可用套数、零库存置灰与已选状态并支持键盘选择与 `Esc` 焦点回退；
       - 合并首页与选关为一体化赛车大厅（[RaceLobby.tsx](apps/web/src/components/RaceLobby.tsx)），接入两站实拍主视觉（`apps/web/public/images/{monaco,hungary}-hero.jpg`），`1280×720` / `1366×768` / `1440×900` / `1920×1080` 有无存档均严格零纵向滚动；建立真实引擎同步入场过渡（[RaceLaunchOverlay.tsx](apps/web/src/components/RaceLaunchOverlay.tsx)、[predictionWorker.ts](apps/web/src/app/predictionWorker.ts) `META_READY`）；
       - 统一重做暂停菜单、系统设置与比赛顶栏（[PauseMenuModal.tsx](apps/web/src/components/PauseMenuModal.tsx)、[SettingsModal.tsx](apps/web/src/components/SettingsModal.tsx)、[TopControlBar.tsx](apps/web/src/components/TopControlBar.tsx)）：顶栏以 36px 暖金圈数为焦点并突出 `≡ 菜单 [Esc]`、清除冗余 `LEC/SAI` 芯片，存档与退出集中于暂停菜单；
       - 公开目录与网页产物精简为**仅保留已授权公开的 2022 摩纳哥（`hist-2022-monaco-01`）与 2022 匈牙利（`hist-2022-hungary-01`）两场现实赛事**，4 个虚构合成关卡移出 `content/scenarios/` 与公开注册表（仅保留测试专用夹具 `@pitwall/scenarios/fixtures`）；保留 [pendingScenarios.ts](packages/scenarios/src/pendingScenarios.ts) 隔离门禁；
       - 发布门禁 [release-check.mjs](scripts/release-check.mjs) 接入 CI，配套零 PII 本地漏斗 [telemetryFunnel.ts](apps/web/src/app/telemetryFunnel.ts)、运行时回退开关 [releaseConfig.ts](apps/web/src/app/releaseConfig.ts) 与根级 [ErrorBoundary.tsx](apps/web/src/components/ErrorBoundary.tsx)。
- 遗留与风险：
  1. **历史赛事授权隔离机制保留**：2022 摩纳哥与 2022 匈牙利已授权公开（`licensed`），`pendingScenarios.ts` + `VITE_ENABLE_PENDING_SCENARIOS` 门禁继续保留用于后续新增未授权分站草稿。
  2. **产物体积优化空间**：公开主包 JS 为 `822 KB`、CSS `65.9 KB`，符合发布预算，后续继续扩充分站时可按关卡 JSON 动态拆包。
  3. **待人工审批项**：正式公开部署、域名与发布窗口待人工试玩与评审确认；碰撞损伤与前翼维修机制仍属后续版本范围。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-14 / Antigravity + Codex（本轮以 `gpt-6.3-astra` + `model_reasoning_effort=high` 委派 Codex 调研 F1/McLaren/Aston Martin/VALORANT/Razer/Lamborghini/Lotus 真实官网，自主设计并落地「荧光黄绿 `#CEFF19` × 电光蓝紫 `#5034FF` × 深夜竞速蓝 `#050720`」大胆高对比高饱和竞技视觉体系；Antigravity 完成 10 张关键截图视觉评审、GitHub 同步与新加坡线上服务器部署）。
- 接收方：用户线上试玩与持续迭代评审。
- 工作分支/上一代码检查点：main / `3b0f2fd`。
- 关键代码定位：
  - 全局高对比高饱和色彩、材质与光效令牌：`apps/web/src/styles/design-tokens.css`
  - 大厅、简报、发车灯交接、结算与原创赛车矢量插画：`apps/web/src/styles/{race-entry.css,grid-runner.svg}`、`apps/web/src/components/{RaceLobby.tsx,RaceLaunchOverlay.tsx,SettlementScreen.tsx}`
  - 比赛工作台、转播顶栏、赛道光效、双车控制舱与游戏菜单：`apps/web/src/styles/pitwall.css`、`apps/web/src/components/{TopControlBar.tsx,TrackMap.tsx,DualCarCommands.tsx}`
  - 调研来源、候选方案取舍与像素饱和度实测报告：`docs/reports/BOLD_MOTORSPORT_VISUAL_REDESIGN.md`
- 实际变更摘要：
  - 彻底跳出旧版低饱和碳灰+香槟金极简风格，以 65% 深夜竞速蓝舞台 + 20% 深蓝分层仪表 + 15% 荧光黄绿与电光蓝紫高亮装饰重构全站视觉；引入原创赛车矢量图、方格旗微纹、斜切速度条、赛道光晕、动态圈数进度与发车灯式交接状态。
  - 实测截图像素统计：高饱和鲜亮色占比在大厅由 `0.1% → 13.6%`、匈牙利工作台 `2.4% → 6.5%`、摩纳哥工作台 `1.8% → 6.1%`、移动端大厅 `0.1% → 16.5%`，同时完整保护车队涂装、真实胎种、旗帜、赛段、DRS 绿线、ERS 蓝与燃油橙/红语义辨识度。
- 验证（全部实测通过）：
  - `npm run verify`：通过（`tsc -b` 0 错、`check:boundaries` 通过、`vitest run` **12 文件 / 89 测试**全通过、`vite build` 通过、`scenarios:validate` **2/2 现实关卡**通过）。
  - `node tests/e2e/sprint6-browser.mjs`（含 `strategy-continuity.mjs`）：通过（`consoleErrorCount=0` / `pageErrorCount=0`；四桌面分辨率有档/无档 8/8 零纵向滚动、两站计时塔 20/20 行完整、策略面板 736/736px 零溢出、双车控制台等宽 705.5px、`tyreTabStability: { baseStageH: 142.2, maxDriftPx: 0 }`、`tableOverflow=0`、移动端 0 横向溢出）。
  - `node tests/e2e/v05-drs-map-browser.mjs`：通过（两站 DRS 自动开关、检测点与绿线亮标 0 错配）。
  - `npm run release:check`：通过（公开构建隔离 `leakedPendingIds=[]` / `leakedSyntheticIds=[]`、体积预算与 Python 离线校准全通过）。
  - 真实 Chrome 截图目视复核：已逐张审阅大厅、简报、匈牙利/摩纳哥工作台、五胎对比、换胎浮层、暂停菜单、完赛结算及移动端大厅/工作台截图。
  - 已知观察项：全流程测试中曾出现单次 516.6ms 长帧，独立 20x 10 秒复测两站平均帧间隔 `16.86ms / 16.83ms` 未复现（>250ms 长帧为 0）；移动端尚未在实体手机 Safari 实测。
- 线上部署（新加坡阿里云 `pitwall-sg` / `47.84.122.212`）：
  - 使用公开构建 `VITE_ENABLE_PENDING_SCENARIOS=false npm run build --workspace=@pitwall/web` 原子更新 `/var/www/pitwall`（保留 `/var/www/pitwall-prev` 一键回退备份，不影响 `https://shiyingg.site/`）。
  - 线上访问地址：`https://pitwall.47-84-122-212.sslip.io/` 与 `http://47.84.122.212/`。
- 明确下一步：
  1. 在线上地址 `https://pitwall.47-84-122-212.sslip.io/` 体验全新「荧光黄绿 × 电光蓝紫 × 深夜竞速蓝」竞技视觉风格，也可在本地打开新旧对比页审阅差异。
  2. 根据你的审美偏好继续微调色彩细节或进入下一阶段玩法迭代。
