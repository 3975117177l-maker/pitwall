# SPRINT_6 — 性能优化、关卡生产标准化、存档恢复、成绩分享与发布准备

- 阶段定位：Pitwall V0.4 路线图 Sprint 6（发布前最后一轮工程收口，完成后停于阶段门等待正式发布审批）。
- 前置基线：Sprint 5（含 V0.5 自动 DRS/ERS/燃油与桌面/移动端工作台布局收口）检查点 `933aff5c9025c6f4a6617a9cf9ae9458d85f8f3b`。
- 独立审查来源：本机 Codex（`codex-cli 0.177.4`）针对 `engine.ts`、`observation.ts`、`predictor.ts`、`gameController.ts`、`predictionWorker.ts`、`App.tsx`、`TrackMap.tsx`、`TimingTower.tsx`、`StrategySuite.tsx`、`StrategyCharts.tsx` 的性能与架构审计。

## 核心目标与交付清单

### 1. 性能瓶颈优化与缺陷修复
- **预测 Worker 背压与代际隔离**：改为「单在途请求 + 单可替换待发槽位（队列深度 ≤ 1）」，附带 `raceGeneration` 防止重开后旧预测污染新局；静态场景元数据按场景初始化发送一次，避免每次请求重复拷贝。
- **高频模拟推进零多余克隆**：`GameController.tick()` 通过纯内核 `advanceUntil` 批量推进多步（每批仅克隆一次状态，完整保留事件序与关键暂停中断），复用上一帧观测为 `prevObservation`；在 `observation.ts` 缓存赛道/维修区折线累积长度；在 `rivalAi.ts` 缓存同步前名次排序。
- **图表与界面渲染优化**：`StrategyCharts.tsx` 对 `buildRaceTraceData` / `buildRacePaceData` / `buildStintHistoryData` 按遥测修订与参考车手做 `useMemo` 记忆化，隔离悬停重绘；`GameController` 扩展策略分析与多停规划缓存分桶；`TrackMap.tsx` 暂停态跳过每帧车表重建。
- **已知缺陷修复**：修复 `buildRaceTraceData` 按排名动态选取 `carA`/`carB` 导致队友互换位置时参考车手静默翻转的缺陷（改为绑定稳定车手槽位）。

### 2. 关卡生产标准化、校验与版本管理
- 新增统一关卡校验 CLI（`scripts/validate-scenarios.mjs` / `npm run scenarios:validate`），校验全部 5 类版本化 JSON、跨文件版本引用、闭合赛道跨起终点 DRS 区间、胎套库存与干胎规则一致性、接管前历史胎段、来源许可状态及内容摘要哈希，并接入 `npm run verify` 与 CI。
- 新增关卡脚手架生成 CLI（`scripts/scaffold-scenario.mjs` / `npm run scenarios:scaffold`），支持一键生成合规 5 文件版本化关卡模板。
- 交付标准化生产手册 [docs/SCENARIO_PIPELINE.md](../SCENARIO_PIPELINE.md)，记录新增关卡流程与历史关卡实测制作成本。

### 3. 比赛存档、确定性恢复、重新挑战与成绩分享
- **版本化原子存档**：定义 `SaveSlotEnvelope`（绑定 `saveFormatVersion`、`engineVersion`、`scenarioId`、`scenarioVersion`、`rulesetVersion`、`circuitVersion`、`contentHash`、`fixedStepMs` 及完整权威 `RaceState`、指令计数与无线电状态），优先写入 IndexedDB（带 `localStorage` 回退），写入失败不覆盖上一有效存档；版本或内容哈希不匹配时拒绝静默恢复并明确中文提示。
- **自动/手动存档与恢复**：比赛顶栏提供「存档」按钮，且每完一圈/返回简报自动保存检查点；简报页展示「继续上次比赛」恢复卡片（含进度、双车名次、存档时间、恢复与删除按钮）。
- **重新挑战与成绩分享**：结算页支持「同种子重新挑战」「新种子重新挑战」及「分享战报」（一键复制结构化纯文本战报 + 导出 SVG 战报分享卡），突出玩家策略与历史/参考结果的积分、名次及进站对比，严格不泄露受限原始数据或个人信息。

### 4. 发布检查、用户漏斗统计与回退机制
- 新增无隐私收集的本地漏斗统计模块（`apps/web/src/app/telemetryFunnel.ts`），记录简报曝光、选关、开赛、首次指令、首次进站、存档、恢复、完赛、分享与重开漏斗指标。
- 新增运行时功能开关与回退配置（`apps/web/src/app/releaseConfig.ts`：独立开关 `enable20xSpeed` / `enableLivePrediction` / `enableSaveLoad` / `enableShareCard`）及全局 React `ErrorBoundary` 安全恢复界面。
- 新增发布门禁脚本（`scripts/release-check.mjs` / `npm run release:check`）并接入 CI，强制检验公开产物零泄漏 `pending` 许可历史原型、包体积预算、场景校验与 Python 离线流水线单测。

## 阶段门验收标准
1. 性能基准实测对比（20x 模拟步耗时、预测队列背压深度 ≤ 1、桌面/移动端帧时间与操作响应延迟），无功能退化。
2. 确定性存档恢复单测通过（两类不同场景：无缝推进 vs 存档恢复后在安全车/进站/换胎边界状态与有序事件完全一致；版本不兼容时明确拒绝并提示）。
3. 浏览器端到端实测覆盖：桌面（`1440×900`）与移动端（`390×844`）的存档、刷新/返回恢复、完赛分享战报、新旧种子重开、漏斗计数及零控制台错误。
4. `npm run verify`、`npm run scenarios:validate`、`npm run release:check` 与 Python 离线单测全部通过，公开产物严格隔离待授权历史关卡，完成汇报并停止等待正式发布审批。
