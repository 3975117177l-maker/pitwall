# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（结构精简、统一模拟推进、隔离策略分支、离线工具独立、关卡聚合及多 AI 通用交接；保留 V0.3 研发路线）。
- 当前阶段：**Sprint 4 已完成研发、真实模拟校准、策略复盘闭环与全量验证（停于 Sprint 4 等待人工试玩与独立评审）**；当前任务文档：[docs/sprints/SPRINT_4.md](docs/sprints/SPRINT_4.md)。
- 研究与审查报告：
  - Sprint 4 历史事实、版权许可与 22 项变量盘点：[docs/reports/SPRINT_4_HISTORICAL_AND_LICENSE_AUDIT.md](docs/reports/SPRINT_4_HISTORICAL_AND_LICENSE_AUDIT.md)
  - Sprint 4 真引擎离线校准、留出验证与反事实基准：[docs/reports/SPRINT_4_CALIBRATION_AND_BENCHMARK.md](docs/reports/SPRINT_4_CALIBRATION_AND_BENCHMARK.md)
  - Sprint 3 研究与审计基线：[docs/reports/SPRINT_3_UI_REDESIGN.md](docs/reports/SPRINT_3_UI_REDESIGN.md)、[docs/reports/SPRINT_3_MONACO_DATA_AUDIT.md](docs/reports/SPRINT_3_MONACO_DATA_AUDIT.md)、[docs/reports/SPRINT_3_F1M24_TYRE_STRATEGY_AUDIT.md](docs/reports/SPRINT_3_F1M24_TYRE_STRATEGY_AUDIT.md)
- 仓库：3975117177l-maker/pitwall，公开；默认分支 `main`（本交接随 Sprint 4 成果一并提交并推送 `origin/main`）。
- 真实完成：
  - Sprint 0 检查点：`e1f8f615f38da482713c58c4ea0d981cea3b8204`
  - Sprint 1 检查点：`f9a9c94b57e53e419cb221befb30235791b7e2c6`
  - Sprint 2 检查点：`d4bc8a82d81aa755e5b57ee414714cfbcd384c98`
  - Sprint 3 检查点：`acf797c` / `6b84abf` / `885bff8d8b3c21756624828876cd5f42b5050664`（CI Run `49106892679` 通过）
  - **Sprint 4 交付内容（停于 Sprint 4）**：
    1. **合规双轨与 20 车完整关卡闭环**：
       - **公开可分发原创替代关卡 `syn-riviera-gp-01`**（蔚蓝港湾大奖赛：10 队 20 车手、3.52km 原创街道赛、湿转干多胎博弈、局部黄旗、红旗零损失免费换胎与滚动重启、保守对照组基准，`licenseStatus: 'synthetic-internal'`）；
       - **隔离历史原型 `hist-2022-monaco-01`**：对齐 FIA 公开第 15 圈末 20 车序、7 名半雨胎起步车手（`HAM/GAS/VET/MSC/TSU/STR/LAT`）、官方 78 圈计划赛程、2 小时净赛时＋3 小时总窗口（红旗停赛继续走总表）、红旗免费换胎与滚动重启；仍严格处于 `pendingScenarios.ts` 门禁下，默认公开 `npm run build` 物理剔除。
    2. **纯引擎通用规则升级与 Codex 审查修复**：
       - **R04 双时限**：区分净赛时（红旗暂停）与总赛事窗口（红旗继续推进；未显式配置 `maxTotalElapsedMs` 的旧关卡保持 `null` 永不误判总窗口）；计时到点且处于 `red_flag` 时直接安全结算所有非退赛车辆；计时赛名次严格以 `completedLaps` 优先于 `finishTimeMs`，杜绝套圈车抢先冲线反超领跑者；
       - **R03 红旗免费换胎与编队压缩重启**：红旗期 UI 直接开放「红旗免费换胎」并自动作废先前待执行的旧 `BOX` 指令；`compressPackForRestart` 严守单圈上限不静默跨线加圈，并清理跨红旗分段/重启圈的异常 `bestLapMs` 污染；红旗期间停在维修区内的车辆改用净赛时计停站耗时，红旗停赛本身不再计入 `pitLossMs`。
    3. **真引擎离线校准与反事实策略验证**：
       - [export-calibration-rollout.mjs](scripts/export-calibration-rollout.mjs) + [sprint4_calibration.py](tools/data-pipeline/calibration/sprint4_calibration.py) 在清洁 `@pitwall/simulation` 确定性引擎（`seed=202604`）实测：`syn-riviera-gp-01`（`synthetic-only`）验证集单圈 `MAE 1840.14 ms`、`RMSE 2323.25 ms`、进站损耗误差 `305.0 ms`；`hist-2022-monaco-01`（`public-facts-estimated`）验证集单圈 `MAE 1554.78 ms`、`RMSE 1745.21 ms`、进站损耗误差 `396.0 ms`；
       - 同种子反事实矩阵验证：Riviera 无操作基准 `0 pts (P15/P20)` vs 错峰换半雨＋红旗换干胎 **`43 pts (P1/P2)`**；Monaco 保守基准 `1 pt (LEC P10/SAI P19)` vs 错峰策略 **`43 pts (LEC P1/SAI P2)`**。
    4. **赛后策略复盘界面（`SettlementScreen.tsx` & `TopControlBar.tsx`）**：
       - 顶栏与结算页明确区分 `净赛时` 与 `总窗口`（临近 30 分钟内显式倒计时），动态格式化时限收车标签；结算页新增「基准/历史成绩对照卡片」「逐圈名次趋势 SVG 图（标出进站圆点）」「我方每次进站得失表（换胎/损失/名次前后）」及全 20 车 `起→终 Δ`。
- 遗留问题与 Sprint 5 22 项变量规划：
  1. **商业许可仍为 `pending`**：未取得 FOM/FIA 商业授权及 F1TV Access/2022 官方商业遥测，公开网页版仅打包原创关卡，历史摩纳哥原型仅限本地预览/研发核验。
  2. **对照 GDD 22 项变量留待 Sprint 5 深化**：`P01` 停站机械失误波动、`D01` 车手三赛段分项速率、`W02` 真实车流橡胶化抓地力演化、`S01` 多停路径搜索器、`S02` 双车 `FREE / HOLD / SWAP` 车队指令；以及 `R03/R04` 多段自定义重启序列支持。
  3. **待人工试玩验收事项**：桌面端与手机端实机试玩 `syn-riviera-gp-01`（`http://localhost:5173/?scenario=syn-riviera-gp-01`）与本地预览 `hist-2022-monaco-01`（`http://localhost:5173/?scenario=hist-2022-monaco-01`），核验电台信息密度、红旗免费换胎交互、3 小时窗口提示及复盘图表可读性。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-13 / Antigravity（协作者：Codex CLI 完成 Sprint 4 历史/版权审查与 3 High / 6 Medium 终审问题排查）。
- 接收方：用户实际试玩评审 / 下一阶段（Sprint 5）研发工具。
- 工作分支/上一代码检查点：main / `885bff8d8b3c21756624828876cd5f42b5050664`。
- 关键代码定位：
  - 契约与核心引擎：`packages/contracts/src/{content,simulation}.ts`、`packages/simulation/src/core/{engine,ranking,observation,branching,validation}.ts`、`packages/simulation/src/pit/pitModel.ts`、`packages/simulation/src/race-control/raceControl.ts`
  - 公开替代与历史原型：`content/scenarios/syn-riviera-gp-01/`、`content/scenarios/hist-2022-monaco-01/{ruleset,scenario}.json`、`packages/scenarios/src/{registry,pendingScenarios}.ts`、`scripts/check-boundaries.mjs`
  - 离线真引擎校准：`scripts/export-calibration-rollout.mjs`、`tools/data-pipeline/calibration/sprint4_calibration.py`、`tools/data-pipeline/tests/test_sprint4_calibration.py`
  - 前端与复盘 UX：`apps/web/src/components/{TopControlBar,SettlementScreen,DualCarCommands}.tsx`、`apps/web/src/styles/pitwall.css`
  - 测试与报告：`packages/simulation/src/sprint4.test.ts`、`packages/scenarios/src/loader.test.ts`、`packages/strategy-analysis/src/strategy.test.ts`、`tests/e2e/sprint{3,4}-browser.mjs`、`docs/reports/SPRINT_4_*.md`、`docs/sprints/SPRINT_4.md`
- 验证（全部在最终代码修改之后清洁运行通过）：
  - `npm run verify`：通过（`tsc -b`、`node scripts/check-boundaries.mjs`、`vitest run` **8 个测试文件 / 48 项测试**全部通过、`vite build` 通过）。
  - `python3 tools/data-pipeline/calibration/sprint4_calibration.py && python3 -m unittest discover -s tools/data-pipeline/tests`：通过（真引擎双关卡校准输出正常，**Ran 6 tests, OK**）。
  - 真实 Chrome E2E 全回归：`node tests/e2e/sprint0-browser.mjs`、`sprint1-browser.mjs`、`sprint2-browser.mjs`、`sprint3-browser.mjs`、`sprint4-browser.mjs` **全部返回 `PASSED`**（`consoleErrorCount=0`、`pageErrorCount=0`；Riviera 与 Monaco 均达到 `60fps / 16.67ms`、`stallsOver250ms=0`、桌面 `1440×900` 与手机 `390×844` 结算复盘页零横向溢出，且实机目视检查更新后截图确认）。
  - 公开构建物理门禁检查：`grep -q "circuit-riviera-harbor" apps/web/dist/assets/*.js && ! grep -q "circuit-monaco-2022" apps/web/dist/assets/*.js` -> **通过**（`ALL_SPRINT4_GATES_OK`）。
- 明确下一步：
  1. 请用户试玩 `syn-riviera-gp-01`（公开替代完整赛）与本地预览 `hist-2022-monaco-01`，确认手感与复盘信息密度。
  2. 人工验收通过后再按 [ROADMAP.md](docs/ROADMAP.md) 与 [SPRINT_4_HISTORICAL_AND_LICENSE_AUDIT.md](docs/reports/SPRINT_4_HISTORICAL_AND_LICENSE_AUDIT.md) 规划启动 Sprint 5。
