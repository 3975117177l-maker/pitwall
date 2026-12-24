# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（结构精简、统一模拟推进、隔离策略分支、离线工具独立、关卡聚合及多 AI 通用交接；保留 V0.3 研发路线）。
- 当前阶段：**Sprint 6 及跨设备适配版已正式上线；全局赞助入口已完成本地评审版，等待用户确认**。当前任务文档：[docs/sprints/SPRINT_6.md](docs/sprints/SPRINT_6.md)。
- 当前新增关卡：**2019 德国大奖赛 · 霍根海姆 L25 接管 1.0.0**（已由项目方于 2026-12-23 确认公开发布，状态 `licensed`）。当前公开包共 4 站：2022 摩纳哥、2022 匈牙利、2022 英国银石、2019 德国霍根海姆。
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

- 日期 2026-12-23，已完成三项大交付并同步至 `origin/main`：
  1. **2019 德国大奖赛（`hist-2019-germany-01`）正式公开发布（`84a705d`）**：连同两项通用模拟引擎机制（`pit_crew_readiness` 备胎准备度、`wet_slick_aquaplaning` 湿地干胎打滑）转正 `licensed` 上线，公开大厅升级为 4 站单排卡片（摩纳哥 / 匈牙利 / 银石 / 2019 德国霍根海姆），桌面 `1280×720`~`1920×1080` 严格零滚动。
  2. **光学 FUI 层级架构 + 非遮挡侧栏停靠重构（v2 专业工程重建，基线检查点 `1e84b95` 后升级）**：
     - **全站统一纯中性碳黑无渐变设计令牌 + 非遮挡右侧停靠抽屉**（[design-tokens.css](apps/web/src/styles/design-tokens.css)、[timing-rival.css](apps/web/src/styles/pitwall/timing-rival.css)、[fui-overlays.css](apps/web/src/styles/pitwall/fui-overlays.css)）：全面清除所有背景渐变及青色/偏蓝杂色，全站与三大战术抽屉彻底统一为纯中性碳黑灰（`#09090b` / `#0f0f12` / `#151518` / `#1c1c20`）、纯白/银灰工程线条与 F1 竞技红（`#e10600`）主高亮；默认停靠于右侧策略栏（`506px` / `548px`），保持顶栏、左侧计时塔、中间主赛道图与底部双车指令 **100% 可见且可实时点击操作**，并提供一键「展开全览 / 侧栏停靠」切换。
     - **电影级官方三视图 X-Ray 一体化诊断 + 60fps 逐圈实时绘制遥测与真实物理热力学引擎**（[lapTelemetryTrace.ts](apps/web/src/app/lapTelemetryTrace.ts)、[CarEngineeringModal.tsx](apps/web/src/components/CarEngineeringModal.tsx)、`apps/web/public/images/f1-xray-*.webp`）：保留 5 张纯黑底 2024 F1 X-Ray 渲染资产与 4 大视图，并在三视图内直接集成子系统叠加切换（`总览 / 空力 / 动力 / 胎温`）；底部单圈遥测升级为 **HiDPI 60fps HTML5 Canvas 逐圈左→右实时绘制**（新圈从 `0m` 归零随车前进平滑描绘车速、油门/液压循迹刹车、9,200–12,300 RPM 锯齿波 + 8 挡阶梯线与 DRS 激活条，叠加可选淡色参考虚线与悬停查点）；彻底移除假正弦波与取模抖动，接入真实连续物理 ODE（车速平方律下压力 $F=\frac{1}{2}\rho C_L A v^2$ + DRS 150ms 平滑开启减载 30%、碳陶刹车盘重刹升温与 $T^4$ 辐射/风道指数散热、双节点红外胎面/胎体核心热惯性）；整合所有子系统到单个可折叠切换抽屉（`红外胎温/制动` 采用真实 F1 镜像 `O|M|I` 与 `I|M|O` 三区红外条 + 胎体核心条 + 内侧碳陶刹车热条，并支持切换 `空力/文丘里` 与 `动力/ERS/冷却`）。
     - **真地理底图 + 卫星云图 + 多层分形专业多普勒气象雷达（NEXRAD / DWD / Météo-France / OMSZ / UKMO）**（[radarGeography.ts](apps/web/src/app/radarGeography.ts)、[WeatherRadarModal.tsx](apps/web/src/components/WeatherRadarModal.tsx)）：按 4 条真实赛道精确 WGS84 坐标绘制深色地形晕渲底图（德国霍根海姆莱茵河/内卡河/A6/A61/A5 与曼海姆/海德堡；摩纳哥地中海海岸线/阿尔卑斯山/A8 与蒙特维亚尔雷达站；匈牙利多瑙河/布达佩斯/M3/M0 与 HUBUD 雷达站；英国银石大乌兹河/A43/M1/M40）及经纬网；叠加连续分形 **Meteosat IR 10.8µm 红外卫星云图**、带真实锯齿网格边缘与黄/橙/红强对流核心的 12 级 NEXRAD/OPERA 多普勒降水回波、Windy 风格动态风场流线、SCIT 风暴移向锥（`+10/+20/+30m`）、城市防重叠标注与悬停经纬度/回波/云顶温实时探针；支持 `dBZ / mm/h / IR 卫星云图` 三产品切换、`15km / 35km / 65km` 三档缩放、`云图/风场/路径` 图层开关及 `-15m ~ NOW ~ +30m` 预报时间轴（赛道干窗时亦真实展示周边 16–35km 过境雨带与高空云系，彻底杜绝空黑画面）。
     - **广播实景比例写实维修区 + 冷静单焦点「单键长按扭矩」换胎操控台**（[PitStopOverlayModal.tsx](apps/web/src/components/PitStopOverlayModal.tsx)、[fui-overlays.css](apps/web/src/styles/pitwall/fui-overlays.css)、`apps/web/public/images/f1-pitbox-car.webp`）：采用带自然车底柔影的写实顶拍 2024 F1 赛车并按真实电视顶拍机位缩小比例（宽敞呈现车库、18 人车组、斜弧入位路线与快车道疾驰对手赛车），彻底消除刹停瞬移（按下刹停仅决定最终压线停位误差，车辆全程平滑减速至停稳）；重构交互为**全程零跳动、单焦点顺时针「按住充能→绿区松手」操控**（固定四轮进度条 `FL→FR→RR→RL` + 单一高精度扭矩/刹停标尺 + 固定高度单主操作钮，全程只用空格或同一主按钮完成：点按压线刹停 → 逐轮长按风炮至绿色锁紧区松手 → 看准快车道空档绿灯弹射，零多点乱闪、零按钮跳位，Chrome 实测各阶段主按钮纵向偏移 `0px`）。
- **实际验证结果（全量通过）**：
  - `npm run verify`：通过（`tsc -b` 0 错、`check:boundaries` 通过、Vitest 14 文件 / **127 测试**全通过、`vite build` 通过、CSS `99.87 KB` 符合 `<= 100 KB` 预算、4 站 `scenarios:validate` 全通过）。
  - 真实 Chrome 端到端回归（`0 console/page error`）：最新 `verify_fui_overlays.mjs` 完整跑通电影级三视图 X-Ray（4 视图）与单焦点长按扭矩换胎（刹停 → `FL/FR/RR/RL` 顺时针按住锁紧 → 快车道避车绿灯弹射 → 完赛纪录），实测主操作按钮 Y 坐标全程锁死 `534px → 534px → 534px → 534px`（0 像素跳动），9 张 `1440×900` 截图逐张目检通过。
- **未运行/下一步**：实体手机/Safari 真机手测未运行。下一步可根据你试玩反馈继续打磨细节或扩展更多历史经典赛事。
