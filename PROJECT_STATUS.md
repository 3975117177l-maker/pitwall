# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（结构精简、统一模拟推进、隔离策略分支、离线工具独立、关卡聚合及多 AI 通用交接；保留 V0.3 研发路线）。
- 当前阶段：**Sprint 5 已完成（22 项核心策略变量补全、摩纳哥因果赛控修复、第二赛事 2022 匈牙利 MIT 原型与公开「多瑙河谷」关卡、多停规划/车队指令/专业模式上线），停于 Sprint 5 阶段门等待人工试玩与独立评审**；当前任务文档：[docs/sprints/SPRINT_5.md](docs/sprints/SPRINT_5.md)。
- 研究与审查报告：
  - Sprint 5 收尾实证校准、接管前历史回填与反后见之明检验报告：[docs/reports/SPRINT_5_CALIBRATION_AND_CLOSING_REPORT.md](docs/reports/SPRINT_5_CALIBRATION_AND_CLOSING_REPORT.md)
  - Sprint 5 22 项变量核查与 2022 匈牙利/摩纳哥工程研究：[docs/reports/SPRINT_5_ENGINEERING_AND_HUNGARY_RESEARCH.md](docs/reports/SPRINT_5_ENGINEERING_AND_HUNGARY_RESEARCH.md)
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
  - Sprint 4 主基线检查点：`6bf828bf37626a2219f3d9b80fca17fca523d48f` / 配色升级基线：`d46106b84964847dced893f8245e437174bd6617`
  - **Sprint 5 完整交付**：
    - 功能与历史基线检查点：`9a5f1988c788084dbaa8b1ad67f9c8fd3946e254` / `49c6eb5f6c843bb319b326923e095a940210bf59`
    - **Sprint 5 最终收尾闭环（随本交接提交）**：
      1. **接管前真实胎段、引擎生灭事件与未来计划/预测分离（[liveTelemetry.ts](packages/simulation/src/core/liveTelemetry.ts)、[charts.ts](packages/strategy-analysis/src/charts.ts)、[StrategyCharts.tsx](apps/web/src/components/StrategyCharts.tsx)）**：
         - 补齐 2022 摩纳哥（`L1–L15`，300 圈/26 胎段）、2022 匈牙利（`L1–L37`，740 圈/43 胎段）真实历史胎段与「多瑙河谷」`L1–L35` 合成前置胎段（40 胎段/20 停站），接管后单圈/停站/事故/胜负全部由引擎实时生成；
         - 胎段甘特图跨接管胎段自动切分为「接管前斜纹」与「接管后实色」，未结束赛事为玩家车手追加虚线 `计划`（已排停站）与 `预测`（推荐多停/延停）未来胎段，完赛后仅保留实际已发生胎段；修正匈牙利 L38 FIA 真实剩余库存（LEC/SAI/HAM `M: 0`、`S/H` 可用；VER/RUS/PER `M/H` 可用）并对齐首车默认目标配方选择。
      2. **轮胎性能窗口与库存耗尽修复（[analysis.ts](packages/strategy-analysis/src/analysis.ts)、[predictor.ts](packages/strategy-analysis/src/predictor.ts)、[StrategySuite.tsx](apps/web/src/components/StrategySuite.tsx)）**：
         - 将寿命阈值扫描延展至 80 圈（新硬胎正常显示 `>30` 圈有效寿命），交叉点计算接入实时 `trackTempC`，明确展示各配方衰减阈值（`cliffWearThresholdPct`）、当前窗口余量与磨耗前配额排序；
         - 库存归零配方不再参与 `isOptimalNow` 推荐，隐藏虚构候选曲线并提示耗尽警告；双车预测遇任一车手配方库存为 `0` 时提前阻断误报。
      3. **纯因果对手动态重评估与 Undercut / Overcut 验证（[rivalAi.ts](packages/simulation/src/rivals/rivalAi.ts)、[engine.ts](packages/simulation/src/core/engine.ts)）**：
         - 基于公开榜序与 `overtakingZones` 难度实时推算回场交通间隙、脏空气收益与冷胎惩罚，公开竞争上下文（车距/对手动态/回场堵塞）变更时以 4s 短窗口触发重评估，并在未过锁定点前支持静默 `CANCEL_PIT` / 改换配方；单元与批测试验证有利/不利于 Undercut 及 Overcut 正反场景与严格反窥探隔离。
      4. **场景优先参数化、摩纳哥红旗复验与匈牙利校准（[incidentModel.ts](packages/simulation/src/race-control/incidentModel.ts)、[tyreModel.ts](packages/simulation/src/tyres/tyreModel.ts)、[pitModel.ts](packages/simulation/src/pit/pitModel.ts)、[sprint5_calibration.py](tools/data-pipeline/calibration/sprint5_calibration.py)）**：
         - 将低温硬胎阈值/偏移、维修区停站分布与双停复位间隔、动态红旗上限/冷却/时长与总窗口附时全部下沉至关卡 `season.json` / `circuit.json` / `scenario.json`；
         - 12 种子摩纳哥复验 **2/12 种子触发红旗（L68/L38）**、`maxRedFlagsInAnySeed = 1`、`prematureRedFlags = 0`；四场景留出 MAE `1.08–1.49 s`（匈牙利 `1181.5 ms`），多种子 VER `4/4` 动态反制。
- 遗留与风险：
  1. **商业版权与隔离数据延续**：2022 摩纳哥、2022 匈牙利（含 `preTakeoverHistory` Jolpica/FIA 历史分段）仍标记为 `licenseStatus: pending`，仅限研发预览构建（`VITE_ENABLE_PENDING_SCENARIOS=true`），默认公网产物严禁包含。
  2. **工程估算与后续阶段范围**：换胎故障尾翼、低温硬胎连续曲线与事故权重仍在公开事实锚点外保留 `[ENGINEERING-ESTIMATE]`；**ERS、燃油负载、DRS 与赛车碰撞损伤已明确列入 V0.5+ 后续阶段**，本阶段保持域外隔离。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-13 / Antigravity（完成 Sprint 5 最终收尾闭环：历史/未来胎段边界、性能窗口与库存耗尽修正、纯因果重评估与正反博弈验证、场景参数化、摩纳哥红旗与匈牙利校准）。
- 接收方：用户人工试玩与 Sprint 5 阶段门评审。
- 工作分支/上一代码检查点：main / `49c6eb5f6c843bb319b326923e095a940210bf59`。
- 关键代码定位：
  - 合约与场景：`packages/contracts/src/{content,simulation,strategy}.ts`、`content/scenarios/{hist-2022-monaco-01,hist-2022-hungary-01,syn-danube-gp-01}/{scenario,season,circuit}.json`
  - 模拟引擎：`packages/simulation/src/{core/engine.ts,core/liveTelemetry.ts,core/branching.ts,pit/pitModel.ts,race-control/incidentModel.ts,tyres/tyreModel.ts,rivals/rivalAi.ts,sprint5.test.ts}`
  - 策略图表与界面：`packages/strategy-analysis/src/{analysis,predictor,charts,strategy.test}.ts`、`apps/web/src/{App.tsx,components/StrategySuite.tsx,components/StrategyCharts.tsx,styles/pitwall.css}`
  - 离线校准与端到端：`tools/data-pipeline/history/import_pre_takeover_history.py`、`tools/data-pipeline/calibration/sprint5_calibration.py`、`tools/data-pipeline/tests/{test_pre_takeover_history,test_sprint5_calibration}.py`、`scripts/export-sprint5-batch-eval.mjs`、`tests/e2e/sprint5-browser.mjs`
- 验证（全部改动完成后实测通过）：
  - `npm run verify`：通过（`tsc -b`、`node scripts/check-boundaries.mjs`、`vitest run` **9 文件 / 68 测试**全通过、`vite build` 通过）。
  - `python3 -m unittest discover -s tools/data-pipeline/tests -v`：**13/13** 测试通过（`168.2s`：四场景奇偶分段留出 MAE `1.08–1.49 s`、摩纳哥 12 种子红旗上限复验、匈牙利 L38 真实配额冷胎对比及 `4/4` 种子反制）。
  - 真实 Chrome 浏览器端到端回归（全部 **7 项**测试通过，`consoleErrorCount=0` / `pageErrorCount=0`）：
    - [sprint0-browser.mjs](tests/e2e/sprint0-browser.mjs)、[sprint1-browser.mjs](tests/e2e/sprint1-browser.mjs)、[sprint2-browser.mjs](tests/e2e/sprint2-browser.mjs)、[sprint3-browser.mjs](tests/e2e/sprint3-browser.mjs)、[sprint4-charts-browser.mjs](tests/e2e/sprint4-charts-browser.mjs)、[sprint4-browser.mjs](tests/e2e/sprint4-browser.mjs)、[sprint5-browser.mjs](tests/e2e/sprint5-browser.mjs)；
    - 实测与截图核验：`1440×900` 桌面零滚动、`390×844` 移动端零溢出、`20x` 倍速 `16.67ms` 帧时零卡顿、多瑙河谷（`L36接管` + `预测 S / 预测 M`）与匈牙利（LEC `M: 0` 禁用/`0 套(耗尽)`、`1停 → S` 基准、`L38接管` 切分胎段、`预测 S`）界面均准确渲染且无内部术语泄漏。
  - 公开构建门禁校验：`apps/web/dist/assets/*.js` 含 `circuit-riviera-harbor` 与 `circuit-danube-valley`，严格排除 `circuit-monaco-2022`、`circuit-hungary-2022` 与 `Jolpica-F1`/接管前历史文案；本地 `http://localhost:5173/` 返回 HTTP `200`。
- 明确下一步：
  1. 停止于 Sprint 5 阶段门等待用户人工试玩及评审。
  2. 评审通过后按 `ROADMAP.md` 进入下一阶段（ERS / 燃油 / DRS / 损伤系统按后续阶段推进）。
