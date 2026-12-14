# Pitwall Sprint 6 发布就绪与性能/架构审查报告

- 日期：2026-12-14
- 范围：Pitwall V0.4 路线图 Sprint 6（完整游戏生命周期闭环、性能优化、关卡生产标准化、版本化存档恢复、成绩分享、缺陷修复与发布前门禁/回退准备；公开版本精简为仅保留 2022 摩纳哥与 2022 匈牙利两场已授权现实赛事）
- 研发协作：Antigravity 主导规划、实现、测试与集成；本机 Codex（`codex-cli 0.177.4`）执行独立性能瓶颈剖析、架构与缺陷审查。
- 阶段门结论：**全部可执行交付与自动化验收门禁已通过，停止于 Sprint 6，等待正式发布人工审批（不自动公开部署）。**

---

## 1. 独立性能审查与核心优化（Codex 审计 + 实测对比）

### 1.1 Codex 独立审计发现的真实瓶颈与缺陷
1. **策略预测 Worker 队列无界堆积（高倍速头号卡顿源）**：20 车场景下 `predictDualCarStrategy` 单次耗时在 **1.2s–1.9s**，而 10x/20x 播放时主线程以每秒 4–8 次频率向 Worker 投递全量 `RaceState` + 静态元数据，造成结构化克隆与队列积压。
2. **重开或切场景时的竞态覆盖**：重开同一关卡、同种子、同选胎时，旧局在途预测响应可能写回新局状态。
3. **20x 直播步进过度深拷贝**：`GameController.tick(8)` 每次调用 8 遍 `step()`（每次 `structuredClone(RaceState)`），并在每 tick 构建两次 `buildPlayerObservation`（`prev` + `current`）。
4. **重复几何与排序开销**：`interpolatePolyline` 每次渲染重建全赛道分段长度数组；`rivalAi` 对每台对手车重复计算 `computeStandings`；`StrategyCharts` 在高倍速下无缓存反复重建三组图表数据；暂停时 `TrackMap` 仍每帧遍历 DOM 更新。
5. **隐藏缺陷修复（车距轨迹参考车手静音漂移）**：`buildRaceTraceData` 原先从按排名排序的 `observation.cars.filter(c => c.isPlayer)` 中按 `[0]/[1]` 取 A/B 车，队友超车互换名次后会导致 `carA`/`carB` 曲线参考基准静音翻转。

### 1.2 已落地的优化与修复
- **Worker 有界背压与代际隔离（[predictionWorker.ts](../../apps/web/src/app/predictionWorker.ts)、[App.tsx](../../apps/web/src/App.tsx)）**：
  - 实现「1 个在途请求 + 1 个可覆盖槽位（`pending`）」背压队列，队列深度严格 `<= 1`；
  - 静态 `bundle` 元数据通过 `INIT_META` 仅在开局/切关卡传输一次，不再随每次预测反复克隆；
  - 引入单调递增 `raceGeneration`，丢弃所有过期代际响应；高倍速（`>=10x`）自动采用 24 rev 自适应预测节拍（低倍速 12 rev）。
- **批步进、观察复用与热点缓存（[gameController.ts](../../apps/web/src/app/gameController.ts)、[observation.ts](../../packages/simulation/src/core/observation.ts)、[rivalAi.ts](../../packages/simulation/src/rivals/rivalAi.ts)）**：
  - `GameController.tick()` 改用统一推进内核 `advanceBranchUntil` 单次克隆完成整批固定步长，并通过 `stopWhen` 完整保留 `autoPauseOnCritical` 即时停顿；
  - 复用上一帧 `lastObservation` 作为 `prevObservation`，消除每 tick 双份观察对象构建；
  - `interpolatePolyline` 增加 `WeakMap` 分段长度缓存；`rivalAi` 每步仅计算一次 `computeStandings`；
  - `getTyreStrategyAnalysis`（4 rev 分桶）、`getMultiStopPlans`（16 rev 分桶）、`getSnapshot()`（按 revision 缓存）与 `StrategyCharts.tsx`（`useMemo`）全面降频；`TrackMap.tsx` 暂停态进入零 DOM 重算快路径。
- **稳定双车参考修复（[simulation.ts](../../packages/contracts/src/simulation.ts)、[charts.ts](../../packages/strategy-analysis/src/charts.ts)）**：
  - 在 `PlayerObservation` 新增稳定 `playerDriverIds: [string, string]`，锁定 `buildRaceTraceData` 与 `StrategyCharts` 的 A/B 车颜色及参考车手绑定，不再随队友超车翻转。

### 1.3 实测性能前后对比

#### Node 端 20x 单次 8 步（`FIXED_STEP_MS = 250ms`）批推进与观察构建对比（60 次采样，`stateExactMatch: true`，RNG 与状态逐位一致）
| 场景（20 车） | 优化前中位（8×`step` + 2×`obs`） | 优化前 P95 | 优化后中位（`advanceBranchUntil` + 复用 `prevObs`） | 优化后 P95 | 提速倍率 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `syn-riviera-gp-01` | 4.47 ms | 5.48 ms | **1.24 ms** | **1.62 ms** | **3.60×** |
| `syn-danube-gp-01` | 11.84 ms | 12.83 ms | **2.77 ms** | **3.31 ms** | **4.27×** |

#### 真实 Chrome 浏览器 20x 实测（`1440×900`，`syn-danube-gp-01` 20 车，来自 `sprint6-browser.mjs` & `sprint5-browser.mjs`）
| 指标 | Sprint 6 实测值 | 验收门禁 | 结论 |
| --- | ---: | ---: | --- |
| 预测 Worker 最大队列深度 (`maxQueueDepth`) | **1** | `<= 1` | 通过 |
| 20x 主线程单次 tick 耗时 (`lastTickMs`) | **2.7 ms** | `< 40 ms` | 通过 |
| 赛道动画平均帧时 (`avgFrameMs`) | **16.67–16.72 ms** (~60 FPS) | 流畅无卡顿 | 通过 |
| `>250ms` 明显卡顿次数 (`stallsOver250ms`) | **0** | `0` | 通过 |
| 控制台 / 页面异常 (`consoleError` / `pageError`) | **0 / 0** | `0 / 0` | 通过 |

---

## 2. 完整游戏生命周期与关卡生产标准化

### 2.1 完整网页游戏生命周期闭环
- **首页（[HomeScreen.tsx](../../apps/web/src/components/HomeScreen.tsx)）**：提供「开始游戏 · 选择关卡」「继续比赛」「游戏设置」主入口、本地存档状态卡片（含不兼容旧档拦截与清理）及 2 站经典历史赛事快览。
- **关卡选择（[ScenarioSelectScreen.tsx](../../apps/web/src/components/ScenarioSelectScreen.tsx)）**：双列展示 **2022 摩纳哥** 与 **2022 匈牙利** 的赛事背景、接管圈数与剩余圈数、赛道长度与进站耗时、初始赛道状态、挑战目标与标签，并支持返回首页与恢复存档。
- **赛前简报 → 比赛工作台 → 暂停菜单（[BriefingScreen.tsx](../../apps/web/src/components/BriefingScreen.tsx)、[PauseMenuModal.tsx](../../apps/web/src/components/PauseMenuModal.tsx)）**：支持顶栏「菜单」按钮与 `Esc` 快捷键打开暂停菜单，涵盖「继续比赛」「留在暂停界面」「重新开始（同种子 / 新种子，二次确认）」「保存并返回首页」「保存并选择其他关卡」「游戏设置」与「放弃比赛（不保存并清除进行中存档，二次确认）」。
- **系统设置与偏好持久化（[SettingsModal.tsx](../../apps/web/src/components/SettingsModal.tsx)、[userSettings.ts](../../apps/web/src/app/userSettings.ts)）**：本地持久化默认策略辅助模式（休闲/专业）、关键事件自动暂停、默认开赛倍速（受 `?ff_20x=0` 开关上限约束）与本地存档管理。
- **完赛结算与闭环导航（[SettlementScreen.tsx](../../apps/web/src/components/SettlementScreen.tsx)）**：完赛自动清理该局过期自动存档，展示最终 20 车排名、2022 历史成绩对照、关键策略复盘、战报文本复制与 SVG 图卡导出，并提供「同种子重开 / 新种子重开 / 选择其他关卡 / 返回简报 / 返回首页」完整出口。

### 2.2 关卡生产、校验与版本管理标准化
- **精简公开关卡目录**：依据授权确认与精简要求，将 4 个早期虚构合成关卡移出 `content/scenarios/` 与公开注册表（仅保留测试专用夹具入口 `@pitwall/scenarios/fixtures`，由 `check-boundaries.mjs` 禁止网页运行时引入）；公开目录与前端产物严格只包含 **2022 摩纳哥（`hist-2022-monaco-01`）** 与 **2022 匈牙利（`hist-2022-hungary-01`）**。
- **新增工具与规范文档**：
  - 关卡标准化生产流水线手册：[docs/SCENARIO_PIPELINE.md](../SCENARIO_PIPELINE.md)
  - 统一校验命令行：[scripts/validate-scenarios.mjs](../../scripts/validate-scenarios.mjs)（`npm run scenarios:validate`，已接入 `npm run verify` 与 GitHub Actions CI）
  - 一键脚手架生成器：[scripts/scaffold-scenario.mjs](../../scripts/scaffold-scenario.mjs)（`npm run scenarios:scaffold`）
  - 跨起终点线 DRS/超车区边界校验与纯函数内容哈希 `computeBundleContentHash`：[packages/scenarios/src/loader.ts](../../packages/scenarios/src/loader.ts)
- **端到端验证结果**：
  - 公开目录 2 套 5 文件真实赛事全部通过 `npm run scenarios:validate`，生成稳定内容哈希：
    - `hist-2022-hungary-01` (`89f707619a091f8d`)、`hist-2022-monaco-01` (`d2c186d804882757`)。
  - 脚手架冒烟测试：`node scripts/scaffold-scenario.mjs --id syn-smoke-test-01 ...` -> `node scripts/validate-scenarios.mjs --dir=...` 一次性返回 `CREATED -> PASSED`（内容哈希 `665020215d9e617a`），新增基础骨架耗时由人工拷贝改配的 1–2 小时降至 **< 1 分钟**（后续仅需专注赛道几何与参数校准）。

---

## 3. 版本化存档、确定性恢复、重新挑战与成绩分享

- **版本化存档协议（[simulation.ts](../../packages/contracts/src/simulation.ts)、[saveManager.ts](../../apps/web/src/app/saveManager.ts)）**：
  - 定义 `SaveSlotEnvelope`（`ENGINE_VERSION = '0.6.0'`、`SAVE_FORMAT_VERSION = 1`、`scenarioId`、`scenarioVersion`、`contentHash`、`fixedStepMs`、完整权威 `RaceState` 含 `rngState` 及无线电/目标胎/难度上下文）。
  - 采用 IndexedDB 原子写入 + `localStorage` 降级双通道；支持顶部 `存档` 按钮手动保存、每领跑换圈自动保存、返回简报自动保存；
  - 简报页展示「本地存档可恢复」横幅（支持 `继续上次比赛` / `删除存档`）；版本或关卡内容哈希不匹配时拦截加载、给出中文原因提示并允许一键清理，防止坏档崩溃。
  - **确定性验证**：单元测试（[sprint6.test.ts](../../apps/web/src/app/sprint6.test.ts)）证明恢复后继续推进 40 步的 `revision`、`simulationTimeMs`、`rngState`、全部赛车里程及单圈记录与连续运行 **逐位一致**；真实 Chrome 实测完整页面刷新后精准恢复第 `37/68` 圈并播报无线电恢复提示。
- **重新挑战与成绩分享（[resultShare.ts](../../apps/web/src/app/resultShare.ts)、[SettlementScreen.tsx](../../apps/web/src/components/SettlementScreen.tsx)）**：
  - 结算页同时提供「同种子重新挑战」（确定性复盘）与「新种子重新挑战」（刷新随机种子体验不同赛控/天气变量）；
  - 新增「成绩分享与策略战报」模块：突出展示我方双车总积分、历史/参考基准积分差、双车名次与胎段摘要，支持一键「复制战报文本」与零外链本地「导出战报图卡 (SVG)」，严守数据溯源声明（区分原创合成与历史参考原型，不夹带未授权原始遥测或个人隐私）。

---

## 4. 发布前门禁、零隐私漏斗统计与回退机制

- **自动化发布门禁（[scripts/release-check.mjs](../../scripts/release-check.mjs) / `npm run release:check`）**：
  - 自动顺序执行：模块与边界检查 (`71ms`) -> 公开模式生产构建 (`VITE_ENABLE_PENDING_SCENARIOS=false`, `1571ms`) -> 6 关卡校验 (`61ms`) -> 公开产物隔离与体积预算扫描 -> Python 离线数据管线与四场景留出校准单测 (`148s`)。
  - **本次实测结果（PASSED，仅含已授权公开的 2022 摩纳哥与 2022 匈牙利）**：
    - `pendingIdsChecked`: `[]`，`leakedPendingIds`: `[]`，`leakedSyntheticIds`: `[]`（0 待授权草稿泄漏、0 已删除虚构关卡泄漏）
    - `hasPublicMonaco`: `true`，`hasPublicHungary`: `true`
    - 产物体积预算：主包 JS `826,795 B`（gzip `~203.3 KB`，预算 `< 950 KB`），Worker JS `99,275 B`，主 CSS `49,643 B`（预算 `< 100 KB`）。
- **零 PII 本地漏斗埋点（[telemetryFunnel.ts](../../apps/web/src/app/telemetryFunnel.ts)）**：
  - 仅在浏览器本地 `localStorage` 与 `window.__pitwallFunnel` 统计匿名关键转化节点（`briefing_view`、`scenario_select`、`race_start`、`first_command`、`first_pit_box`、`race_save`、`race_resume`、`race_finish`、`result_share`、`race_restart`），`piiCollected: false`，无第三方上报脚本。
- **线上风险回退与安全降级（[releaseConfig.ts](../../apps/web/src/app/releaseConfig.ts)、[ErrorBoundary.tsx](../../apps/web/src/components/ErrorBoundary.tsx)）**：
  - **运行时功能开关（无需重新发版即可降级）**：支持通过环境变量 `VITE_ENABLE_*` 或 URL 查询参数即时关闭高风险特性——`?ff_20x=0`（关闭 20x 极速）、`?ff_predict=0`（关闭 Worker 预测）、`?ff_save=0`（关闭本地存档恢复）、`?ff_share=0`（关闭战报分享），已通过 Chrome E2E 实测验证；
  - **渲染异常兜底**：根组件外层接入 `ErrorBoundary`，异常时拦截白屏并提供「刷新恢复」与「清理本地缓存重置」入口；
  - **版本回退方案**：仓库保留每个 Sprint 的独立 Git 检查点提交与无状态纯静态前端产物，公开发布若发现回归，可直接回滚静态托管版本至上一个已通过 `release:check` 的发布构建，且不兼容旧存档会被 `ENGINE_VERSION` / `contentHash` 门禁安全隔离。

---

## 5. 回归测试与浏览器验证汇总

| 验证项 | 命令 | 实测结果 |
| --- | --- | --- |
| 类型、边界、单测、构建、关卡校验 | `npm run verify` | **PASSED**（`tsc -b` 0 错；边界校验全通过；Vitest **11 文件 / 84 测试**全通过；`vite build` 通过；2/2 现实关卡校验通过） |
| 发布前门禁（含隔离构建与 Python 校准） | `npm run release:check` | **PASSED**（0 待授权/虚构数据泄漏；主包 `826.8 KB` 在预算内；Python 离线管线 & 摩纳哥/匈牙利留出校准全通过） |
| 脚手架端到端冒烟 | `scripts/scaffold-scenario.mjs` + `validate-scenarios.mjs` | **PASSED**（临时目录生成并验证后已清理） |
| Sprint 6 完整生命周期真实 Chrome E2E | `node tests/e2e/sprint6-browser.mjs` | **PASSED**（首页 → 设置 → 选关 → 简报 → 20x 性能(`maxQueueDepth=1`, `lastTickMs=2.5ms`, `avgFrameMs=16.65ms`) → 暂停菜单保存退出 → 重载恢复 → 放弃清除 → 摩纳哥开赛 → 坏档拦截 → L69→L70 冲线结算战报分享 → 新种子重开 → 漏斗计数 → 特性开关 → 390×844 移动端均通过，0 报错） |
| 双站 FIA 2022 DRS 地图实测 | `node tests/e2e/v05-drs-map-browser.mjs` | **PASSED**（匈牙利 2 段 DRS 与摩纳哥 1 段 DRS 我方/对手实车自动开关与亮标 0 错配，0 报错） |

---

## 6. 遗留风险与正式发布前人工审批清单

1. **历史赛事授权状态与隔离机制**：`hist-2022-monaco-01` 与 `hist-2022-hungary-01` 已确认授权（`licenseStatus: "licensed"`）并作为公开版本唯二可玩赛事发布；`pendingScenarios.ts` + `VITE_ENABLE_PENDING_SCENARIOS` 隔离门禁继续保留，供未来新增待授权历史分站草稿使用。
2. **主包 JS 代码分割空间**：精简为 2 站真实赛事后主包原始体积已降至 `827 KB`（gzip `203.3 KB`），完全满足 `< 950 KB` 预算；后续如扩充至 5+ 站历史赛事，可按关卡 JSON 动态懒加载将首屏主包进一步压缩。
3. **正式发布人工确认项（待审批）**：
   - 人工试玩体验确认（存档/恢复、20x 节奏、战报图卡导出与桌面/移动端观感）；
   - 确认目标公开托管平台、域名与最终发布窗口（本阶段未执行任何公开部署）。
