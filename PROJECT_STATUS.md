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
    - 功能与历史基线检查点：`9a5f1988c788084dbaa8b1ad67f9c8fd3946e254` / `49c6eb5f6c843bb319b326923e095a940210bf59` / `07d82bd4fefa4cfba3d42f1066da3dff02f6d036` / `87dd76171737777debbb1aeced0fa8d5dda27156`
    - **右侧信息层级重构与双车实时胎温状态卡（随本交接提交）**：
      - 顶部「进站方案净差与出站位置」将 `本圈停 / +1圈停 / +2圈停` 及双车顺序方案的净时间差与出站位置置顶显示；候选胎出站升温提示（含冷胎升温慢与首圈损失）统一放在各自车手的换胎预测卡片内；
      - 在引擎层封装统一四态胎温判定 `evaluateTyreThermalStatus`（[tyreModel.ts](packages/simulation/src/tyres/tyreModel.ts)），A/B 各自的轮胎卡与底部车手指令卡同步展示随模拟实时更新的胎温小角标（`偏冷`、`升温中`、`理想`、`过热`），偏冷或过热时直接基于实时模型显示简短圈速与额外磨损影响；
      - 轮胎性能曲线、干湿交叉条、车距轨迹、单圈节奏与胎段历史回归「默认看趋势」，衰减阈值、备胎数量、干湿交叉点百分比与各圈/各胎段精确数值收纳至悬停浮层与点按详情。
    - **右侧数据区默认可读性与车距轨迹标签优化（检查点 `87dd76171737777debbb1aeced0fa8d5dda27156`）**：
      - 扩展「轮胎性能与换胎窗口」（`viewBox="0 0 460 100"` / 高度 `94px`）与「赛况趋势」（`viewBox="0 0 460 106"` / 高度 `100px`）绘图区铺满卡片宽度（宽度填充率 `>=92%`、绘图区填充 `>=80%`），在性能图内直接标注「当前圈」「继续用当前胎」「现在换胎」并提升胎段时间轴行高至 `19px`，同时保持 `1440×900` 桌面零滚动零裁剪、`390×844` 移动端零溢出；
      - 优化「车距轨迹」末端标签：移除曲线右侧的 `LEC`/`RUS`/`SAI` 等车手缩写，仅保留与曲线同色的有符号秒差（如 `−6.0s`、`0.0s`），相邻秒差采用双向防重叠算法自动垂直错开；车手缩写保留在下方图例与图表悬停提示卡/读数中；将「第38圈接管」等接管标注移至对应琥珀竖线下方的横轴处并自动避让首尾圈数刻度。
    - **Sprint 5 最终收尾闭环（检查点 `07d82bd4fefa4cfba3d42f1066da3dff02f6d036`）**：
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
- 日期/交出方：2026-12-14 / Antigravity（完成右侧策略区信息层级调整、A/B 双车实时四态胎温角标与圈速影响展示、候选胎升温提示归位，以及曲线/胎段趋势与悬停点按详情分离）。
- 接收方：用户人工试玩与 Sprint 5 阶段门评审。
- 工作分支/上一代码检查点：main / `87dd76171737777debbb1aeced0fa8d5dda27156`。
- 关键代码定位：
  - 四态胎温与圈速/磨损影响模型：`packages/contracts/src/{simulation,strategy}.ts`、`packages/simulation/src/{tyres/tyreModel.ts,index.ts,sprint3.test.ts}`、`packages/strategy-analysis/src/analysis.ts`
  - 右侧信息层级、A/B 胎温卡与趋势/详情交互：`apps/web/src/components/{format.ts,DualCarCommands.tsx,StrategySuite.tsx,StrategyCharts.tsx}`、`apps/web/src/styles/pitwall.css`
  - 浏览器端到端验收：`tests/e2e/sprint4-charts-browser.mjs`、`tests/e2e/sprint5-browser.mjs`
- 验证（本次改动完成后实测通过）：
  - `npm run verify`：通过（`tsc -b`、`node scripts/check-boundaries.mjs`、`vitest run` **9 文件 / 68 测试**全通过，含四态胎温与热损耗新增单测、`vite build` 通过）。
  - 真实 Chrome 浏览器端到端验收（**6 项**回归与新验收全通过，`consoleErrorCount=0` / `pageErrorCount=0`）：
    - [sprint0-browser.mjs](tests/e2e/sprint0-browser.mjs)、[sprint1-browser.mjs](tests/e2e/sprint1-browser.mjs)、[sprint2-browser.mjs](tests/e2e/sprint2-browser.mjs)、[sprint3-browser.mjs](tests/e2e/sprint3-browser.mjs)、[sprint4-charts-browser.mjs](tests/e2e/sprint4-charts-browser.mjs)、[sprint5-browser.mjs](tests/e2e/sprint5-browser.mjs)；
    - 双车不同胎温实测截图核验：在多瑙河谷场景实操将 A 车调为推进、B 车调为省胎及进站换胎，真实触发「A 车 `过热`（慢 +0.1s/圈 · 磨损+10%）vs B 车 `理想`」「A 车 `过热` vs B 车 `升温中`（出站慢 +0.4s/圈）」与初始「`偏冷`（慢 +0.1s/圈）」，验证比赛推进与暂停状态下均能一眼分辨问题车及圈速影响；`1440×900` 桌面零滚动零裁剪、`390×844` 移动端零溢出。
  - 公开构建隔离与本地服务校验：`apps/web/dist/assets/*.js` 仅包含 `syn-riviera-gp-01` 与 `syn-danube-gp-01`，严格排除 `hist-2022-monaco-01`、`hist-2022-hungary-01` 及 `jolpica` 数据；本地 `http://localhost:5173/` 返回 HTTP `200`。
  - 未重新运行的测试：`tests/e2e/sprint4-browser.mjs`（完整长赛程结算回归）与离线 Python 校准单测（`tools/data-pipeline/tests`）本次未改动赛程结算与校准管线，未重复运行。
- 明确下一步：
  1. 停止于 Sprint 5 阶段门等待用户人工试玩及评审。
  2. 评审通过后按 `ROADMAP.md` 进入下一阶段（ERS / 燃油 / DRS / 损伤系统按后续阶段推进）。
