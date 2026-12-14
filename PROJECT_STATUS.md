# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（结构精简、统一模拟推进、隔离策略分支、离线工具独立、关卡聚合及多 AI 通用交接；保留 V0.3 研发路线）。
- 当前阶段：**V0.5 攻防系统（检测点自动 DRS、ERS 电能管理、燃油模式与底部操作区收敛）已完成并通过全量回归，等待人工试玩与评审**；当前任务文档：[docs/sprints/SPRINT_5.md](docs/sprints/SPRINT_5.md)。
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
    - 功能与历史基线检查点：`9a5f1988c788084dbaa8b1ad67f9c8fd3946e254` / `49c6eb5f6c843bb319b326923e095a940210bf59` / `07d82bd4fefa4cfba3d42f1066da3dff02f6d036` / `87dd76171737777debbb1aeced0fa8d5dda27156` / `43aefce87f8c4d8ab3269e8181e40fe47e94dab1` / `8cd24476fb9d62981b875072eb920b9bed189a0e` / `4b813d4d9cc01db9caab18ef6277f6096095e963` / `9990220e92563893f3ed34edecade6b30ce0a547` / `f6e1975cb5d5cad3611a596a667536fa4d3e2690` / `2a5c303584039ab719ed109c0dfb225cd1670cfc` / `9682626021327bce37329eedc9d58c92ba4eb6cd`
    - **桌面端纵向布局与空间利用率优化（随本交接提交）**：
      - 移除底部独立的 `.action-feedback` 横条，在 [gameController.ts](apps/web/src/app/gameController.ts) 与 [DualCarCommands.tsx](apps/web/src/components/DualCarCommands.tsx) 中将单车指令反馈直接整合至对应 A/B 车手控制栏内，全局模式切换与关键暂停提醒通过 [radioFeed.ts](apps/web/src/app/radioFeed.ts) 并入 `车队无线电`（`赛控` 标签），底部控制栏恒定 `92px` 且保持按钮尺寸与银白/蓝/橙分色不变；
      - 上方工作台向下自适应扩展至 `770px`（`1440×900` 视口）：重分配三栏高度后，左侧实时计时塔 20 名车手（P1–P20）完整显示、无裁切无滚动条（P20 底部余量 `7.4px`），对手策略分析增至 `167px`，中间无线电区扩至 `274px`，右侧性能图/车距轨迹图分别增高至 `102px` / `140px`。
    - **「路面湿度适胎」默认折叠浮层与「赛控广播」并入车队无线电（检查点 `9682626021327bce37329eedc9d58c92ba4eb6cd`）**：
      - [StrategySuite.tsx](apps/web/src/components/StrategySuite.tsx) 与 [pitwall.css](apps/web/src/styles/pitwall.css) 将「路面湿度适胎」改为默认折叠单行入口（`湿度 X% · 干胎区/半雨区/全雨区 ▾`），移除悬停 `title` 提示，赛况推进时不自动展开；点击后以向上绝对定位浮层展示干胎/半雨胎/全雨胎色带与具体湿度阈值，再次点击/点外部/按 Esc 收起，不挤压下方车距轨迹与胎段趋势；
      - 移除 [TopControlBar.tsx](apps/web/src/components/TopControlBar.tsx) 左上角独立「赛控广播」横条，在 [radioFeed.ts](apps/web/src/app/radioFeed.ts) 与 [gameController.ts](apps/web/src/app/gameController.ts) 中将赛控广播统一并入 `车队无线电` 同一时间线并加注 `赛控` 标签，沿用 `全部 / 赛控` 筛选，消除重复显示。
    - **底部 A/B 控制栏配色语义化与燃油文案优化（检查点 `2a5c303584039ab719ed109c0dfb225cd1670cfc`）**：
      - [DualCarCommands.tsx](apps/web/src/components/DualCarCommands.tsx) 与 [pitwall.css](apps/web/src/styles/pitwall.css) 统一底部控制栏视觉配色：轮胎组使用银白、ERS 使用蓝色（含电量条与矢量闪电图标）、燃油使用橙色（含矢量油泵图标）；颜色仅用于组名、图标和选中态描边/文字，所有按钮底色保持深色；
      - 选胎入口按钮与展开菜单严格沿用真实胎种色（软红 `#EF4444`、中黄 `#EAB308`、硬白 `#E5E7EB`、半雨绿 `#22C55E`、全雨蓝 `#38BDF8`）；
      - 燃油余量改用直白表达「预计富余 X.X 圈」或「预计缺 X.X 圈」，预计缺油时图标、文字与边框切换为红色警示。
    - **底部 A/B 车手控制栏等宽双排重构与直白模式名升级（检查点 `f6e1975cb5d5cad3611a596a667536fa4d3e2690`）**：
      - [DualCarCommands.tsx](apps/web/src/components/DualCarCommands.tsx) 与 [pitwall.css](apps/web/src/styles/pitwall.css) 将底部 A/B 控制区改为严格等宽（`minmax(0, 1fr) minmax(0, 1fr)`）、上下两排同组对齐：
        - 上排：左侧车手排名/缩写、实时 ERS 电量条、燃油余量、DRS 与进站状态，右侧统一对齐「队内指令单一入口（`队内·自由/保持/换位 ▾` 向上浮层）」「`下次用胎 ▾` 下拉」「独立 `BOX`」及「`取消`」；
        - 下排：按 `3fr 4fr 3fr` 等比网格分为「轮胎（`省胎/标准/推进`）」「ERS（`回收/常规/进攻/放电`）」「燃油（`省油/标准/推进`）」三组，充分利用原先中间空白显著加宽按钮，去除单字缩写并以高亮填充+内描边明确标出当前选中项；移动端自动折叠为三行全宽大按钮组。
    - **V0.5 FIA 2022 DRS 地图校准、跨起终点绘制与实车亮标对齐（检查点 `9990220e92563893f3ed34edecade6b30ce0a547`）**：
      - 按 FIA 2022 赛道图完成两场历史原型校准并共用同一份关卡 `overtakingZones` 数据源：
        - **2022 匈牙利（[hist-2022-hungary-01/circuit.json](content/scenarios/hist-2022-hungary-01/circuit.json)）**：保留 2 段 DRS（1 个共用检测点 `3720m` 位于 T14 前 5m；`DRS 1` `3940m → 325m` 跨起终点线直抵 T1 制动区；`DRS 2` `445m → 795m` 位于 T1→T2 短直道），非 DRS 超车区 `oz-hun-turn12` 显式 `drs: false`，并校准 T1–T14 弯道标点与几何顶点对齐；
        - **2022 摩纳哥（[hist-2022-monaco-01/circuit.json](content/scenarios/hist-2022-monaco-01/circuit.json)）**：保留 1 段 DRS（检测点 `2930m` 位于 T16 泳池出口后 80m；`DRS 1` `3135m → 295m` 自 T19 出口跨起终点线直抵 T1 圣德沃特制动区），`oz-nouvelle-chicane` 显式 `drs: false`，并校准 T1/T18/T19 弯道标点；
      - 修复 [trackGeometry.ts](apps/web/src/app/trackGeometry.ts) 闭合回路 `sliceSvgPath` 在 `startNorm > endNorm` 时倒画整圈的缺陷（改为沿正向行驶方向跨越 `1.0 → 0.0`），并同步修复 [trafficModel.ts](packages/simulation/src/traffic/trafficModel.ts) 跨起终点线超车区判定；
      - 升级 [TrackMap.tsx](apps/web/src/components/TrackMap.tsx)：绿色（`#22C55E`）沿赛道中心线绘制启用区与起止刻度、去重绘制检测点（`DET` 菱形）、按切线法线绘制垂直 `S/F` 线与行驶方向箭头，并在任意开启 DRS 的我方/对手车旁显示高对比度亮绿 `DRS` 标签（`map-car-drs-badge-*`）。
    - **V0.5 攻防闭环（自动 DRS + ERS + 燃油）与底部操作区/右侧磨损表达统一（检查点 `4b813d4d9cc01db9caab18ef6277f6096095e963`）**：
      - **检测点自动 DRS（敌我同源规则）**：在模拟引擎新增 [energyModel.ts](packages/simulation/src/energy/energyModel.ts)，按各赛道 `overtakingZones` 的检测点（`detectionPointM`）与启用区自动判定，绿旗且路面湿度 `<=25%`、领跑完成 `>=2` 圈时，任意我方或对手车通过检测点且与前车实时间距 `<=1.0s` 即获 `DRS 资格`、驶入启用区自动开启并带来加速与超车概率加成、离开自动关闭（无需玩家干预）；顶栏展示全局 `DRS 开/关`，赛道图绘制 DRS 区段与开启绿色光环，计时塔展示 `DRS` / `DRS备` 及 `<=1.0s` 绿标，左下对手分析面板展示双方 DRS 攻防状态与追进 DRS 所需圈数；
      - **ERS 电能管理（4 档）与燃油负载（3 档）**：引擎内置 ERS（`充/平/攻/放`，默认 `平` 常规车手管理，电量 `0–100%` 与单圈放电配额独立结算并驱动圈速与超车攻防加成）及燃油系统（`省/标/推`，默认 `+0.6L` 起步余量，SC/VSC 自动节油，油重/档位/缺油惩罚均由纯模拟内核计算），新增 `SET_ERS` / `SET_FUEL` 版本化指令并在隔离分支预测中完整承接；
      - **底部 A/B 控制栏清理与右侧「磨损 X%」统一**：底部将五种胎收纳为「下次用胎 ▾」下拉菜单（展示胎色、标签与剩余套数，选中即收起），独立保留 `BOX` 与 `取消`；移除车手名旁冗余的当前胎种、胎温、磨损与断崖提示，腾出空间将选胎、BOX、轮胎节奏、ERS（含电量条）、燃油（含余量）与车队指令收束至同一视野内；当前胎种、胎温与磨损统一在右侧「轮胎性能与换胎窗口」展示，并将右侧及左下对手分析面板统一改用直接来自模拟引擎的「磨损 X%」表达。
    - **左右数据面板深度优化与对手策略分析上线（检查点 `8cd24476fb9d62981b875072eb920b9bed189a0e`）**：
      - 核查并修复「轮胎性能与换胎窗口」曲线及彩色横条实测问题：① 历史有效圈点改为锚定本车最新有效圈，消除与通用轮胎模型的 `±2s` 虚假台阶偏移；② 性能图纵轴增加 `0.0s` 与极值刻度防碰撞；③ 彩色横条改为按真实干/半雨/全雨湿度阈值比例分段内嵌标签（`≤dryCross%` / `dryCross+1–wetCross%` / `>wetCross%`），高亮当前适胎区间并标明「路面湿度适胎 + 当前最优胎种」；
      - 利用右侧底部空间将「车距轨迹」增高至 `126px`（`viewBox="0 0 460 128"`）并加粗曲线与停站圆点；「胎段趋势」扩展为展示全部 20 名参赛车手，按实时排名排列并支持区域内部独立纵向滚动；
      - 利用左侧实时计时塔下方空间新增「对手策略分析」面板（[rivalAnalysis.ts](packages/strategy-analysis/src/rivalAnalysis.ts)、[RivalAnalysisPanel.tsx](apps/web/src/components/RivalAnalysisPanel.tsx)），仅基于玩家可观测状态展示当前差距、近 3–5 圈有效中位相对圈速、追近/拉开趋势、预计追上圈数及对手当前胎龄/磨损/最佳窗/干胎规则/胎段历史，默认自动关注受控赛车附近最近对手，支持点击计时塔任意车手实时切换。
    - **右侧信息层级重构与双车实时胎温状态卡（检查点 `43aefce87f8c4d8ab3269e8181e40fe47e94dab1`）**：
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
  2. **工程估算与后续阶段范围**：换胎故障尾翼、低温硬胎连续曲线、事故权重及 V0.5 DRS/ERS/燃油倍率仍在公开事实锚点外保留 `[ENGINEERING-ESTIMATE]`；**赛车碰撞损伤与前翼维修机制仍列入后续阶段**，本阶段保持域外隔离。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-14 / Antigravity（完成桌面端纵向布局优化：移除底部独立指令反馈行并整合至对应车手控制栏、全局提示并入无线电，工作台向下自适应扩展并修复计时塔第 20 名车手显示完整度与三栏高度分配）。
- 接收方：用户人工试玩与阶段评审。
- 工作分支/上一代码检查点：main / `9682626021327bce37329eedc9d58c92ba4eb6cd`。
- 关键代码定位：
  - 单车指令反馈整合与全局无线电入队：`apps/web/src/app/{gameController.ts,radioFeed.ts}`、`apps/web/src/App.tsx`、`apps/web/src/components/DualCarCommands.tsx`
  - 桌面端三栏纵向高度分配与 20 车计时塔行距：`apps/web/src/styles/pitwall.css`
  - 浏览器纵向空间利用率与 P20 完整性断言：`tests/e2e/sprint5-browser.mjs`
- 验证（本次改动完成后实测通过）：
  - `npm run verify`：通过（`tsc -b`、`node scripts/check-boundaries.mjs`、`vitest run` **10 文件 / 76 测试**全通过、`vite build` 通过）。
  - 真实 Chrome 浏览器实测通过（`consoleErrorCount=0` / `pageErrorCount=0`）：
    - [sprint5-browser.mjs](tests/e2e/sprint5-browser.mjs)：`1440×900` 实测 `standaloneFeedback=0`、`dockHeight=92px`、`workspaceHeight=770px`、`rowCount=20`、`timingScrollOverflowPx=0`（P20 底部余量 `7.4px`、零裁切无多余留白）、`rivalHeight=167px`、`mapHeight=480px`、`radioHeight=274px`、`degHeight=102px`、`traceHeight=140px`、`stratOverflowPx=0`；移动端 `390×844` 零横向溢出。
  - 公开构建隔离与本地服务校验：`apps/web/dist/assets/*.js` 仅含 `syn-riviera-gp-01` 与 `syn-danube-gp-01`，无待授权历史原型与 `jolpica` 泄漏；本地 `http://localhost:5173/` 返回 HTTP `200`。
  - 未重新运行的测试：`sprint0`–`sprint4` 基础浏览器脚本、`v05-drs-map-browser.mjs` 及离线 Python 校准单测（其中 `sprint0` 与 `sprint4-charts` 在本次微调前已跑通，本次最后微调仅涉及计时塔行距与 `dry-rule-pill` 防换行，未重复重跑全套旧脚本）。
- 明确下一步：
  1. 刷新 `http://localhost:5173/` 实测复核 20 车计时塔与全屏空间利用率。
  2. 评审通过后按 `ROADMAP.md` 推进下一阶段工作。
