# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（用户批准结构精简、统一模拟推进、离线工具隔离、关卡聚合及通用多AI交接；保留 V0.3 研发路线）。
- 当前阶段：Sprint 0 已完成验收，进入 Sprint 1；当前任务：[docs/sprints/SPRINT_0.md](docs/sprints/SPRINT_0.md)。
- 连续推进授权：用户在本轮明确授权连续自主推进 **Sprint 0—2**（替代 Sprint 0—2 逐阶段人工审批），完成 Sprint 2 并验收后停止等待评审；重大架构变更、付费、数据授权或阻碍问题仍按规则报告并停止。
- 已确认：历史赛事挑战、22项策略变量、多关卡通用引擎、Sprint 1 双场景验收、八阶段路线。
- 仓库：3975117177l-maker/pitwall，公开；默认分支 main。当前仅提交至本地 `main`（未推送远端）。
- 真实完成：
  - Sprint 0 全部交付物已完成：真实数据风险探测（[docs/reports/SPRINT_0_DATA_PROBE.md](docs/reports/SPRINT_0_DATA_PROBE.md)）、真实 UI 参考研究与原型规范（[docs/reports/SPRINT_0_UI_RESEARCH.md](docs/reports/SPRINT_0_UI_RESEARCH.md)）、独立离线 Python 边界（`tools/data-pipeline/`）、版本化契约与场景校验加载器（`packages/contracts`、`packages/scenarios`、`content/scenarios/syn-wet-street-01/`）、纯确定性领域内核（`packages/simulation`）、桌面/手机双端可玩切片（`apps/web`）、模块与纯度边界检查（`scripts/check-boundaries.mjs`）以及 GitHub Actions CI 工作流（`.github/workflows/ci.yml`）。
- 阻碍与限制：2022 摩纳哥真实数据授权与历史校准尚未获取（OpenF1 不覆盖 2022 赛季，F1/FIA 资产受 IP 约束）；Sprint 0—2 使用明确标注 `synthetic: true` 的独立合成数据推进。远端 GitHub Actions 需待推送后方可在云端触发。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-13 / Antigravity（Sprint 0 实施与验收）。
- 接收方：Antigravity（按授权连续推进至 Sprint 1）。
- 工作分支/上一检查点：main / 基线文档提交 `406233bb20902030ad845dcfd6d523ff40afc41f`；本交接随 Sprint 0 代码检查点一并提交于本地 `main`。
- 工作区与同步：本地克隆自 `origin/main` 并配置本地仓库 git 身份；尚未向远端推送（仅本地提交）。
- 本次变更：建立 npm workspaces 单体工程、五类版本化逻辑 schema、`syn-wet-street-01` 合成湿地街道场景、`initialize`/`step`/`advanceUntil` 纯模拟内核、双车独立进站/取消/工位排队机制、`PlayerObservation` 隔离投影、React+Vite 桌面与手机端指挥台切片、`tests/e2e/sprint0-browser.mjs` 浏览器验收脚本及 CI 配置。
- 验证：
  - `npm run verify`（`tsc -b` + `node scripts/check-boundaries.mjs` + `vitest run` + `npm run build --workspaces`）：通过（EXIT 0；2 个测试文件共 12 项核心单元测试与不变量测试全部通过；4 个 workspace 构建成功）。
  - `python3 -m unittest discover -s tools/data-pipeline/tests`：通过（Ran 2 tests, OK）。
  - `node tests/e2e/sprint0-browser.mjs`（真实 Google Chrome 无头端到端验收，注：因 `chrome_devtools` MCP `list_pages` 两次连接超时，改用 `playwright-core` 驱动本地真实 Chrome 完成验证）：`PASSED`，桌面端 `1440x900`（`scrollWidth=1440 <= 1440`）与移动端 `390x844`（`scrollWidth=390 <= 390`）均完成 简报→BOX→取消→10x 完赛→结算→同种子重开 全流程，`consoleErrorCount=0`、`pageErrorCount=0`，4 张实机截图已目视核查无遮挡或溢出。
  - `.github/workflows/ci.yml`：已在本地创建并通过同款全量验证命令，尚未推送至 GitHub 远程运行。
- 下一步：创建 `docs/sprints/SPRINT_1.md`，实施 Sprint 1（事件优先级调度器、规则引擎与局部黄旗/全局阶段接口、Player/Rival 观测隔离、结构化诊断、干地高速合成场景 `syn-dry-highspeed-01` 与双场景回归及 Chrome E2E 验收）。
- 需用户决策：暂无阻断决策（已按用户授权继续推进 Sprint 1—2）；2022 摩纳哥真实数据授权与 Sprint 2 结束后的阶段评审待后续确认。
