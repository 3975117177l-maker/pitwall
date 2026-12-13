# PROJECT_STATUS — 唯一当前状态与交接入口

- 设计基线：V0.4（结构精简、统一模拟推进、隔离策略分支、离线工具独立、关卡聚合及多 AI 通用交接；保留 V0.3 研发路线）。
- 当前阶段：**Sprint 3 已完成研发、专项调优与全量验收**（等待实际试玩与独立评审）；当前任务文档：[docs/sprints/SPRINT_3.md](docs/sprints/SPRINT_3.md)。
- 研究与审查报告：
  - Codex 独立 UI 参考研究与重设计规范：[docs/reports/SPRINT_3_UI_REDESIGN.md](docs/reports/SPRINT_3_UI_REDESIGN.md)
  - Codex 2022 摩纳哥历史数据与版权授权审计：[docs/reports/SPRINT_3_MONACO_DATA_AUDIT.md](file:///Users/ccy/策略模拟/docs/reports/SPRINT_3_MONACO_DATA_AUDIT.md)
  - Codex 对标《F1 Manager 2024》轮胎与策略分析工程审计：[docs/reports/SPRINT_3_F1M24_TYRE_STRATEGY_AUDIT.md](docs/reports/SPRINT_3_F1M24_TYRE_STRATEGY_AUDIT.md)
- 仓库：3975117177l-maker/pitwall，公开；默认分支 `main`（本次调优完成后将推送 `origin/main` 并验证云端 CI）。
- 真实完成：
  - Sprint 0 检查点：`e1f8f615f38da482713c58c4ea0d981cea3b8204`
  - Sprint 1 检查点：`f9a9c94b57e53e419cb221befb30235791b7e2c6`
  - Sprint 2 检查点：`d4bc8a82d81aa755e5b57ee414714cfbcd384c98`
  - Sprint 3 主交付与 CI 修复检查点：`acf797c` / `6b84abf89f125c9683fc9276646a7f86f440d665`
  - **Sprint 3 专项优化交付（随本交接提交）**：
    1. **智能车队无线电与赛控降噪（`apps/web/src/app/radioFeed.ts` + `gameController.ts`）**：普通赛段完成（S1–S3）、常规单圈计时、机械工位明细、非 BOX 节奏微调及远距离后车进站等高频信息全量静默归档至内部事件日志（前端显示内部日志总数）；电台仅播报关键阶段/旗帜、天气变化、我方指令/承诺点/出站/超车/蓝旗/断崖警告及直接竞争对手进出站（格式化为 3 字母车手缩写），具备 `12s` 同类去重与 `critical` 警报 `6s` 顶栏防踩踏驻留。
    2. **物理引擎与策略分析完全同源（`packages/simulation/src/tyres/tyreModel.ts` + `engine.ts`）**：实现共用 `advanceTyreState` 与 `computeThermalPenaltyMs`，引入一阶冷/工作/过热热平衡（响应推进/省胎节奏、赛道温度、SC/VSC 冷却与干地雨胎过热），工作区 `0.92–1.05` 之外触发明确过热耗时（`320ms`）与 `+35%` 磨损，过 `cliffWearThreshold` 后的陡峭断崖斜坡（超过阈值每 8% 胎损带来 `420ms+` 明确跌落）；图表同步呈现 `偏冷升温 / 工作区 / 过热偏高` 温区状态。
    3. **多胎对比、进站窗口收益与 Web Worker 免阻塞（`@pitwall/strategy-analysis` + `apps/web/src/app/predictionWorker.ts`）**：
       - `computeTyreCrossover` 统一对比 `S/M/H/I/W` 五胎，移除硬编码下限（实算摩纳哥湿/半雨与干/半雨交叉点 `68% / 24%`）；
       - `computeTyreStrategyAnalysis` 输出同 `0.0s` 零基线双对比曲线（展示候选胎升温负圈差，自动夹紧至剩余完赛圈数）、5 胎种可用套组/出站圈/稳态圈/可用寿命对比表；
       - `predictPitRejoin` 对同随机种子计算 `本圈停 / +1圈停 / +2圈停` 相对留场时间收益，且全部多分支预测已在独立 **Web Worker** (`predictionWorker.ts`) 执行，彻底解除 10x 倍速下主线程掉帧。
- 阻碍与未完成：
  1. **商业版权授权仍为 `pending`**：未获 FOM/FIA 商业数据包分发许可及 F1TV Access 付费订阅（OpenF1 仅覆盖 2023+ 赛道），2022 摩纳哥仅接入公开历史事实与洁净室估算/游戏参考参数，默认公网生产构建已通过 Vite 预编译插件物理剔除历史包。
  2. 尚未收集真实外部玩家试玩反馈（待试玩评审确认 16–22 圈湿转干窗口、胎温与 AI 换胎均衡度）。

## 最新交接（覆盖更新；历史由 Git 保存）
- 日期/交出方：2026-12-13 / Antigravity（协作者：Codex CLI 0.177.4 完成《F1 Manager 2024》对标机制调研与代码审计）。
- 接收方：用户试玩评审 / 下一阶段（Sprint 4）研发工具。
- 工作分支/上一代码检查点：main / `6b84abf89f125c9683fc9276646a7f86f440d665`（Sprint 3 CI 缓存修复检查点）。
- 关键代码定位：
  - 无线电降噪：`apps/web/src/app/radioFeed.ts`、`apps/web/src/app/radioFeed.test.ts`
  - 同源热/断崖物理：`packages/simulation/src/tyres/tyreModel.ts`、`packages/simulation/src/core/engine.ts`、`packages/contracts/src/strategy.ts`
  - 策略分析与 Web Worker：`packages/strategy-analysis/src/{analysis,predictor,index}.ts`、`apps/web/src/app/predictionWorker.ts`、`apps/web/src/App.tsx`
  - 策略图表界面：`apps/web/src/components/{StrategySuite,TimingTower,DualCarCommands,format}.tsx`、`apps/web/src/styles/pitwall.css`
  - 审计报告与测试：`docs/reports/SPRINT_3_F1M24_TYRE_STRATEGY_AUDIT.md`、`packages/simulation/src/sprint3.test.ts`、`packages/strategy-analysis/src/strategy.test.ts`、`tests/e2e/sprint3-browser.mjs`
- 验证（全部在最终代码修改之后于清洁无缓存环境下实测通过）：
  - `rm -rf packages/*/dist apps/*/dist ... && npm run verify && ! grep -q "circuit-monaco-2022" apps/web/dist/assets/*.js && echo "CLEAN_GATE_OK"`：通过（EXIT 0；`tsc -b` 清洁编译、`node scripts/check-boundaries.mjs`、`vitest run` 7 个测试文件共 **39 项测试**全部通过；标准全工作区构建含独立 `predictionWorker` 产物通过且确认不含未授权摩纳哥数据）。
  - `python3 -m unittest discover -s tools/data-pipeline/tests`：通过（Ran 4 tests, OK）。
  - `node tests/e2e/sprint0-browser.mjs`、`sprint1-browser.mjs`、`sprint2-browser.mjs`：全部通过（`PASSED`，`consoleErrorCount=0`，`pageErrorCount=0`）。
  - `node tests/e2e/sprint3-browser.mjs`：通过（`PASSED`，`desktopSize: 1440x900` 全 20 行可见、电台无普通 S1–S3/单圈刷屏、3 栏进站时机对比与 5 胎种表切换正常、`animStats1x: avgFrameMs=16.67ms, maxFrameMs=16.8ms, stallsOver250ms=0`、`animStats10x: avgFrameMs=16.67ms, maxFrameMs=16.8ms, stallsOver250ms=0`、手机端 4 分页零溢出、更新截图目视确认）。
- 明确下一步：
  1. 用户在 `http://localhost:5173/?scenario=hist-2022-monaco-01` 与合成场景试玩评审新版无线电节奏、进站窗口及双曲线/胎种对比体验。
  2. 评审通过后启动 Sprint 4 规划（多车队完整正赛节奏、多停站方案规划器与赛后历史对照分析）。
