# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（用户批准结构精简、统一模拟推进、离线工具隔离、关卡聚合及通用多AI交接；保留 V0.3 研发路线）。
- 当前阶段：Sprint 2 已完成验收（Sprint 0—2 连续授权范围已全部达成，停止等待用户评审）；当前任务：[docs/sprints/SPRINT_2.md](docs/sprints/SPRINT_2.md)。
- 连续推进授权：本轮已按用户授权连续完成 **Sprint 0—2** 并提交各阶段本地 Git 检查点；按指示在 Sprint 2 完成后停止并交付成果等待人工评审。
- 已确认：历史赛事挑战、22项策略变量、多关卡通用引擎、Sprint 1 双场景验收、Sprint 2 交通与赛控验收、八阶段路线。
- 仓库：3975117177l-maker/pitwall，公开；默认分支 main。当前所有代码与检查点提交均在本地 `main`（未推送至远端 `origin/main`）。
- 真实完成：
  - Sprint 0 检查点：`e1f8f615f38da482713c58c4ea0d981cea3b8204`（数据探测、UI 研究、工作区与离线 Python 边界、最小纯内核与湿地街道切片、CI 配置）。
  - Sprint 1 检查点：`f9a9c94b57e53e419cb221befb30235791b7e2c6`（优先级事件调度器、规则引擎、局部黄旗/全局阶段分离、Player/Rival 观测隔离、干地高速合成场景 `syn-dry-highspeed-01` 与双场景验证）。
  - Sprint 2 交付（随本交接提交）：
    1. 交通、脏空气、阻塞与确定性 logistic 超车求解器（`packages/simulation/src/traffic/trafficModel.ts`），支持按 `(attacker, defender, lap, zone)` 唯一机会 ID 防每帧重抽、车手攻防技能/赛道超车区/湿地条件影响及无瞬移平滑超越。
    2. 蓝旗套圈让车（`BLUE_FLAG_YIELD`）：基于绝对赛程进度与环道物理接近距离，快车物理超越且排名绝不错乱或交换。
    3. 赛控与交通联动：局部黄旗、VSC 禁超；安全车（SC）收拢车阵且不超车；绿旗重启触发 `SC_RESTART` 并重置超车机会窗口。
    4. 前端 UI 展示受阻/脏流/蓝旗状态标记及结算页超车与交通损失统计（`apps/web`）。
    5. 离线校准脚手架 `tools/data-pipeline/calibration/synthetic_calibration_check.py`（严格限 `synthetic-only`）。
- 阻碍与限制：
  1. 真实 2022 摩纳哥数据源授权与正式历史校准尚未完成（OpenF1 仅覆盖 2023+，F1/FIA 受知识产权限制），当前全程使用明确标注 `synthetic: true` 的独立合成场景验证架构与模型。
  2. `.github/workflows/ci.yml` 已在本地按最小权限建立，尚未推送至 GitHub 远端触发云端 Actions；本地已执行完全等效的 `npm run verify` 与 Python 测试。
  3. 本机 `chrome_devtools` MCP 在调用 `list_pages` 时两次超时（`context deadline exceeded`），已改用 `playwright-core` 驱动本机真实 `Google Chrome.app` 完成桌面端（1440×900）与移动端（390×844）全部端到端交互与截图验收。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-13 / Antigravity（Sprint 0—2 连续交付与验收）。
- 接收方：用户评审 / 下一阶段（Sprint 3）研发工具。
- 工作分支/上一检查点：main / `f9a9c94b57e53e419cb221befb30235791b7e2c6`（Sprint 1 检查点）；本交接随 Sprint 2 代码检查点一并提交于本地 `main`。
- 工作区与同步：本地 `main` 领先 `origin/main` 3 个 Sprint 检查点提交，未执行 `git push`（仅本地）。
- 本次变更：新增 `docs/sprints/SPRINT_2.md`、`packages/simulation/src/traffic/trafficModel.ts`、`packages/simulation/src/sprint2.test.ts`、`tools/data-pipeline/calibration/synthetic_calibration_check.py`、`tools/data-pipeline/tests/test_calibration.py` 与 `tests/e2e/sprint2-browser.mjs`；升级契约、加载器、引擎、赛控与 UI 交通/结算显示。
- 验证（全部在最终代码修改之后实测通过）：
  - `npm run verify`（`tsc -b` + `node scripts/check-boundaries.mjs` + `vitest run` + `npm run build --workspaces`）：通过（EXIT 0；4 个测试文件共 24 项测试全部通过：`loader.test.ts` 7 项、`engine.test.ts` 7 项、`sprint1.test.ts` 4 项、`sprint2.test.ts` 6 项；`contracts`/`scenarios`/`simulation`/`web` 全部构建成功）。
  - `python3 -m unittest discover -s tools/data-pipeline/tests`：通过（Ran 4 tests, OK）。
  - `node tests/e2e/sprint0-browser.mjs`：通过（`PASSED`，`consoleErrorCount=0`，`pageErrorCount=0`，桌面 `1440<=1440`，手机 `390<=390`）。
  - `node tests/e2e/sprint1-browser.mjs`：通过（`PASSED`，`consoleErrorCount=0`，`pageErrorCount=0`，桌面 `1440<=1440`，手机 `390<=390`）。
  - `node tests/e2e/sprint2-browser.mjs`：通过（`PASSED`，`consoleErrorCount=0`，`pageErrorCount=0`，手机 `390<=390`，干地推胎+进站+局部黄旗+完赛结算及湿地移动端计时均通过，截图目视无遮挡/溢出）。
- 下一步（需用户审批启动 Sprint 3）：
  1. 决策是否推送本地 `main`（3 个 Sprint 检查点）至 GitHub 触发云端 CI。
  2. 进入 Sprint 3（策略切片：轮胎衰减/断崖/升温深度曲线、天气演变交叉点提示、动态对手 AI 决策、出站位置预测分支、并按 ROADMAP 安排首批外部车迷真实试玩）。
- 需用户决策：Sprint 0—2 阶段门验收评审、远端推送授权、Sprint 3 启动与真实数据授权推进策略。
