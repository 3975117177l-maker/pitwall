# Sprint 4 — 完整挑战闭环、模型校准、策略复盘与合规审查（V0.4）

基于 [ROADMAP.md](../ROADMAP.md)、[GDD.md](../GDD.md)、[DATA_SPEC.md](../DATA_SPEC.md)、[UI_SPEC.md](../UI_SPEC.md) 与 [TEST_PLAN.md](../TEST_PLAN.md) 制定。

## 交付范围

1. **合规双轨关卡策略（授权审计 + 原创完整替代关卡 + 历史原型对齐）**
   - 完成 2022 摩纳哥历史事实、公开分发权及 GDD 22 项变量覆盖度独立核验（见 [SPRINT_4_HISTORICAL_AND_LICENSE_AUDIT.md](../reports/SPRINT_4_HISTORICAL_AND_LICENSE_AUDIT.md)）。
   - 因真实商业授权与 2022 全字段遥测许可仍为 `pending`，**默认公网构建**（`npm run build`）维持物理剔除未授权历史包，并交付 **100% 原创可公开分发的 20 车完整替代挑战**：`syn-riviera-gp-01`（蔚蓝港湾大奖赛：10 支虚构车队、20 名虚构车手、3.52km 原创街道赛道、湿转干多胎博弈、局部黄旗、红旗免费换胎与滚动重启、策略基准对照）。
   - 同步将隔离预览原型 `hist-2022-monaco-01` 对齐至公开可查 FIA 档案事实：恢复官方原定 78 圈赛程、补充 2 小时赛时 + 3 小时总时限（含红旗暂停计时与到期收车）、对齐 FIA 第 15 圈末顺序与 7 名半雨胎起步车手，并保留 `estimated / pending` 标注。

2. **通用引擎与契约扩展（无任何赛事特例硬编码）**
   - **R04 双时限规则**：`RaceClockState` 支持比赛净时限（红旗期间可按规则暂停）与总赛事窗口时限（红旗期间继续推进），先到期或跑完 `scheduledLaps` 均按规则触发方格旗并记录 `finishReason`。
   - **R03 红旗停赛换胎与滚动重启**：规则开启 `allowFreeTyreChangeUnderRedFlag` 时支持红旗期间零通道损失换胎并记入 `PitStopRecord`；`GLOBAL_GREEN_RESUME` 将车群按严格物理名次顺序安全压缩为滚动发车间距。
   - **复盘遥测记录**：`RaceState` 与 `RaceSummaryView` 仅在 `phase === 'finished'` 暴露逐圈名次快照 `lapHistory`、逐次进站盈亏记录 `pitStopRecords`、发车至完赛排名变化及基准/历史参考对照 `referenceComparison`（比赛进行中严格隔离，绝不泄露给 `PlayerObservation` 或 `RivalObservation`）。

3. **离线模型校准与反事实策略验证**
   - 新增离线校准与留出验证脚本 `tools/data-pipeline/calibration/sprint4_calibration.py`，按 `synthetic-only` 与 `public-facts-estimated` 严格分层报告训练集/验证集 `MAE`、`RMSE` 与进站损失误差，输出 [SPRINT_4_CALIBRATION_AND_BENCHMARK.md](../reports/SPRINT_4_CALIBRATION_AND_BENCHMARK.md)。
   - 在纯模拟内核对 `syn-riviera-gp-01` 与 `hist-2022-monaco-01` 分别运行保守基准、早停 Undercut 与过早干胎赌博三组同种子反事实策略，验证输出具备稳定、可解释的圈速/积分与排名差异。

4. **赛后策略复盘界面（[SettlementScreen.tsx](../../apps/web/src/components/SettlementScreen.tsx)）与计时条（[TopControlBar.tsx](../../apps/web/src/components/TopControlBar.tsx)）**
   - 在顶栏临近总时限（<30 分钟）时展示清晰倒计时；延续 Sprint 3 紧凑工作台、高价值无线电精简与双曲线/胎种表分析。
   - 结算页新增「**基准/历史成绩对照卡片**」「**逐圈名次变化 SVG 曲线（标注进站圈）**」「**我方每次进站盈亏表（P前 → P后 / 耗时损失 / 排队 / 红旗标记）**」及全 20 车「`起→终 Δ`」名次升降，保持桌面端与移动端 `390×844` 零横向溢出。

## 完成标准与 Sprint 5 衔接
- 对照 `docs/GDD.md` 22 项核心策略变量明确列出已完备项与留待 Sprint 5 深化项（如 `P01` 停站波动、`D01` 分赛段基准、`W02` 真实橡胶化、`S01` 多停搜索、`S02` 双车 `FREE/HOLD/SWAP`）。
- 本地清洁 `npm run verify`、Python 校准单测、Sprint 0–4 五组真实 Chrome 端到端测试与远端 GitHub Actions CI 全部通过后提交评审与真车迷试玩。
