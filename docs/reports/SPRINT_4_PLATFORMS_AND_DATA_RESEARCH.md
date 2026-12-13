# Pitwall 技术调研报告

**核验日期：2026-12-13。代码基线：`main` / `6bf828bf37626a2219f3d9b80fca17fca523d48f`。**

**优先做三件事。** 第一，让两台车各自保留胎种、进站圈和预测结果，再用同一模拟分支评估两张计划同时执行的后果。第二，从引擎已完成事件生成 Race Trace、Race Pace 和 Stint History，并把它们与现有轮胎预测放在同一时间轴上。第三，公开发行继续以原创 Riviera 为基线，单独审查 Git 已跟踪的摩纳哥原型。生产包排除该关卡只覆盖构建产物，源码分发有独立的授权边界。

本报告核验了产品说明、开发者文档、公开源码、许可证及赛事原始档案。第三方页面的实时能力按相应证据描述，未实测比赛日延迟、流量或刷新频率。表中的 Pitwall 轴向、阈值和交互是设计建议。

## 1. 图表设计与实时机制

| 图表 | 第三方实际做法 | Pitwall 的具体规格 |
|---|---|---|
| **Race Trace · 车距轨迹** | **TracingInsights** 横轴为比赛圈，纵轴为相对最终冠军的秒差。冠军走零线，落后在零线下，队友用不同线型区分。**BoxThisLap** 的赛后 `gapper` 对比的是以冠军整场平均圈速匀速行驶的虚拟车。往上代表该段快于参考配速，冠军在终点归零。其直播 Race Trace 则逐圈显示距领跑者的差距。**MultiViewer** 提供领跑者、全场平均、指定车手三种基准，在微赛段完成时追加点，支持手动设纵轴边界及只看最近数圈。 [TracingInsights Race Trace](https://tracinginsights.com/analysis/race-trace/) · [BoxThisLap 面板说明](https://boxthislap.live/) · [BoxThisLap FAQ](https://boxthislap.live/faq.html) · [MultiViewer Race Trace](https://multiviewer.app/docs/usage/race-trace) | 首版提供「逐圈领跑者」和「指定车手」。横轴为同一计时线上的已完成圈，纵轴为 `(参考用时 − 本车用时) / 1000` 秒，**`+` 领先、`−` 落后、向上更快**。工具提示显示车手、参照、圈、差值和旗况。套圈按圈数单独标识，缺失或退赛断线。定标保留零线，默认突出自家双车及少量对手，有全场和最近圈数切换。固定平均配速适合复盘，或使用开赛前已知并锁定的参考。赛后全程冠军均速依赖最终结果。 |
| **Race Pace · 圈速与长阵表现** | **TracingInsights** 的整场 Race Pace 按平均圈速排序，横条以最快均值为零，越长越慢。方法采用绿旗和 107% 圈速筛选，仍可能保留部分进出站圈。**FastF1** 小提琴示例横轴为车手，纵轴为 `Lap Time (s)`，高处更慢。小提琴面积归一，叠加按胎种着色的实际点，宽度表示密度。**BoxThisLap** 的队友比较文档明确使用最近五个干净圈的中位数。 [TracingInsights Race Pace](https://tracinginsights.com/analysis/race-pace/) · [FastF1 小提琴源码](https://github.com/theOehrly/Fast-F1/blob/main/examples/lap_times/plot_laptimes_distribution.py) · [BoxThisLap FAQ](https://boxthislap.live/faq.html) | 比赛中优先显示原始圈点和同套胎最近 **5 个有效圈的尾随中位数**，横轴比赛圈，纵轴 `s/圈`、向上更慢。显示 `n`，样本不足时只画点。进出站、SC/VSC、跨红旗、无效圈保留为可辨识的原始记录，排除出清洁圈统计。按胎组及湿地状态断开统计窗口。小提琴放赛后或分析展开页，同一比较用共同纵轴，提供样本量和四分位。 |
| **Stint History · 胎段历史** | **TracingInsights** 一车一行，横条按 stint 圈数拼接，配方着色，圈形标记标出换胎圈。**FastF1** 示例按 `Driver × Stint × Compound` 计圈，用 `barh` 和累计左偏移绘制。**BoxThisLap** 用条纹表示已用胎，赛后跨行标出中和期，并区分红旗换胎与进站统计。 [TracingInsights Tyre Strategy](https://tracinginsights.com/analysis/tyre-strategy/) · [FastF1 横条源码](https://github.com/theOehrly/Fast-F1/blob/main/examples/results_strategy/plot_strategy.py) · [BoxThisLap FAQ](https://boxthislap.live/faq.html) | 横轴用绝对比赛圈，共用当前圈线与旗况带。对外约定每个边界属于哪一圈，数据保留 `setId`、开始/结束圈与实际生效时点。同配方换套也切段。红旗免费换胎用独立标记，同圈多事件按时序读取。活动段随已完成圈增长，未执行计划用虚线轮廓。接管前缺少记录就留白，尤其避免用当前胎龄倒推整段已知历史。 |
| **Tyre Degradation · 历史、当前与预测** | **TracingInsights** 用胎龄（圈）作横轴、燃油修正圈速（秒）作纵轴。散点表示单圈，粗线是 LOWESS，越往上越慢。其公开方法使用简化燃油修正，部分中和圈及进出站圈可能保留。**BoxThisLap** 把同胎组干净圈拟合斜率解释为每多用一圈慢多少。**Chetan Payyavula 的 Pitwall Lab** 将本场已完成圈用于实时拟合，页面公开标明燃油修正和预测边界。 [TracingInsights Tyre Degradation](https://tracinginsights.com/analysis/tyre-degradation/) · [BoxThisLap FAQ](https://boxthislap.live/faq.html) · [Pitwall Lab](https://chetan-payyavula.github.io/pitwall/) | 提供两个明确视图。历史对比用 `胎龄（圈） × 圈速（s/圈）`，显示原始点、样本数及筛选。当前决策用 `相对当前的圈数 × 相对当前现用胎模型圈速（s/圈）`，**`+` 更慢、`−` 更快**，正负刻度与零线都可见。竖线标「现在」，当前模型点用实心标记，历史只画已完成样本，未来两条线均标「预测」，再用不同线型区分「留场」和「换胎」。显示升温、断崖与条件假设。尚未校准的敏感性带直接写明情景范围。 |
| **Pit Window / Undercut · 出站与抢先换胎** | **BoxThisLap** 的 Pit Window 回答「现在停会回到哪里」，使用预计通道损失并按中和状态调整。它另有逐圈重算的 Best Strategy，窗口定义为相对最佳方案多耗时不足 3 秒的圈；**Mahdi-Kadiri/F1-Strategy** 使用 1.5 秒。**Pitwall Lab** 直接给两车都停完后的差值，负值代表追车在前。**AWS F1 Insights** 公开列出胎种、圈速、车群间距、黄旗和安全车等输入，未公开完整模型和刷新周期。 [BoxThisLap FAQ](https://boxthislap.live/faq.html) · [F1-Strategy 源码说明](https://github.com/Mahdi-Kadiri/F1-Strategy) · [Pitwall Lab](https://chetan-payyavula.github.io/pitwall/) · [AWS F1 Insights](https://aws.amazon.com/sports/f1/) | 保留「本圈、+1、+2」作为首版候选。每列用同一距离终点对比，分别展示「出站位置及前后车」「相对留场收益」「对指定对手的差距」。**收益**用 `留场耗时 − 方案耗时`，`+` 表示节省。**对手差距**复用 Race Trace 定义，`+` 表示我方在前。对手进站圈、配方和比较时点必须可读。尚未发生或未能模拟到双方出站时，展示条件或缺失状态。SC/VSC、进站承诺点及红旗免费换胎分别表达。 |

**Pit Window 在行业资料中至少对应两个不同问题。** 一个是「我现在停会出在哪台车前后」，另一个是「哪些停站圈的总耗时接近最优」。Pitwall 应分别命名为「现在进站 · 出站预测」和「停站圈比较」。现有第三项比较基准是三圈内留场时间收益。要回答 undercut，还需要指定对手及其停站假设，并在双方出站后按相同计时点比较。 [BoxThisLap FAQ](https://boxthislap.live/faq.html) · [Pitwall Lab](https://chetan-payyavula.github.io/pitwall/) · [本地 predictor.ts](/Users/ccy/策略模拟/packages/strategy-analysis/src/predictor.ts:506)

### 更新机制

第三方资料展示了三种可核验的更新节奏。MultiViewer 在微赛段完结时提交轨迹点。BoxThisLap 每圈重算策略，其电视同步延迟对整个工作台生效。`pitwall.info` 描述了统一时间戳、约 6 秒的比赛画面缓冲和地图位置平滑。OpenF1 的 `car_data` 约 3.7 Hz，这是上游数据采样频率。实时连接支持 MQTT 或 WebSocket。 [MultiViewer Race Trace](https://multiviewer.app/docs/usage/race-trace) · [BoxThisLap FAQ](https://boxthislap.live/faq.html) · [pitwall.info](https://www.pitwall.info/) · [OpenF1 文档](https://openf1.org/docs/) · [OpenF1 实时接入](https://openf1.org/account)

Pitwall 可用模拟时间建立同样清晰的数据节奏：

- **位置**按模拟快照插值。**圈速与 Race Trace**按引擎过线事件追加或修订，以车手和圈号去重。**胎段**按换胎事件开段。图表共享数据截止圈，悬停或触摸游标可联动高亮同圈的进站与旗况。
- **预测**由同一 `observation` 快照派生，命令、旗况、接近承诺点和圈推进触发失效或更新。请求带场次、种子、观测 revision、双车计划版本；同一场次合并待处理请求，只应用仍匹配当前计划的结果。显示「基于第几圈」，过期时保留上次值并标明状态。
- 图表默认跟随当前圈，用户检查旧圈时保持焦点，提供「回到当前」。实时纵轴采用稳定刻度，跨阈值才扩展。出站损失和收益使用能支撑决策的精度。服务延迟敏感性范围、天气情景和经过验证的统计区间分别标识。

## 2. 双车策略台的布局、字体与交互

| 参考 | 已核实的能力与许可 | 适合 Pitwall 的借鉴 |
|---|---|---|
| **f1-dash** | 实时计时与遥测的可自托管开源项目。官网宣布停止主动功能开发。代码 **AGPL-3.0**，可商用，分发及经网络提供修改版时有相应源代码义务。赛事数据沿用各自权利。 [官网](https://f1-dash.com/) · [仓库](https://github.com/slowlydev/f1-dash) · [LICENSE](https://github.com/slowlydev/f1-dash/blob/main/LICENSE) | 紧凑计时塔与稳定列宽。借鉴布局逻辑和扫读顺序，Pitwall 自行实现组件。 |
| **pitwall.info / WarmBed PITWALL** | 工作台有计时塔、轮胎策略、battle、出站和同步回放，支持安排窗口。站点条款保留产品软件、设计及分析权利，开源仓库另列 **Apache-2.0**，适用于相应仓库内容。 [工作台](https://www.pitwall.info/) · [条款](https://www.pitwall.info/terms/) · [开源仓库](https://github.com/WarmBed/PITWALL) | 共享时间轴、选车联动、按比赛阶段替换次要卡片。初版的布局自由度控制在固定布局与可展开区。 |
| **BoxThisLap** | 文档确认计时塔选车联动图表与 pit window，支持置顶、全局延迟和双车对照。其 Best Strategy 明确以单车规划为主。未查得产品代码及赛事数据通用再分发授权。 [实时工作台](https://boxthislap.live/) · [FAQ](https://boxthislap.live/faq.html) | 双车分别看胎龄、近期清洁圈速和出站场景，选中一台只改变分析焦点。共享维修位的联合结果由 Pitwall 的引擎给出。 |
| **Pitwall.app 与 F1 Tempo** | `pitwall.app` 是历史分析站，主动说明赛报自 1996 年起，2022 摩纳哥赛报可见逐圈名次、时间、停站及相对前一圈。F1 Tempo 开发者公开说明用 FastF1 做跨车手、会话和年份的遥测比较，支持地图与曲线互选、最快圈和读数提示；本次网页抓取未取到其主界面。两者均未查得可用于 Pitwall 的通用代码或数据许可。 [Pitwall.app 分析页](https://pitwall.app/analysis) · [摩纳哥赛报](https://pitwall.app/analysis/race-report?driver=30&race=897&season=61) · [F1 Tempo](https://www.f1-tempo.com/) · [开发者说明](https://f1tcdn.net/forum/viewtopic.php?t=30189) | 赛后从进站表反查同一圈的车距变化。把联动游标用于回放和分析展开页，保持比赛中主界面精简。 |
| **MultiViewer 与 AWS F1 Insights** | MultiViewer 是桌面客户端，可保存多窗口布局，其 Race Trace 文档要求有效 F1 TV 订阅。AWS 面向转播，公开展示停站窗口、策略对决和反事实。未查得允许把相应产品画面、数据或图形资产集成到 Pitwall 的许可。 [MultiViewer](https://multiviewer.app/) · [Race Trace](https://multiviewer.app/docs/usage/race-trace) · [AWS F1 Insights](https://aws.amazon.com/sports/f1/) | 深分析与关键决策提示分层。把反事实收束为一项行动、一个比较基准、一个可解释后果。 |
| **Motorsport Manager、Mobile 4、iGP Manager、F1 Manager 2024** | Motorsport Manager 的发行页确认实时竞赛策略及临场调整，Playsport 有独立移动版。iGP 官方提供比赛界面图并确认跨设备实时策略。Frontier 产品页确认比赛管理与策略玩法。均按商业游戏对待，界面资产和数据依其产品许可。公开资料不足以确认各产品双车队列的完整算法、命令优先级或具体等待秒数。 [Motorsport Manager PC](https://store.steampowered.com/app/415200/Motorsport_Manager/) · [Mobile 4](https://www.playsportgames.com/games/motorsport-manager-mobile-4/) · [iGP 功能与界面图](https://primary.igpmanager.com/features) · [F1 Manager 2024](https://store.steampowered.com/app/2591280/F1_Manager_2024/) | 把赛中信息组织成「现状 → 计划 → 后果 → 执行」。每台车的命令与反馈在同一位置完成，事件流负责解释变化。 |

**桌面**沿用现有计时塔、地图、策略区及底部指令台。策略区优先并列两张短卡，每车显示胎种与胎龄、计划圈、预计出站区间、前车窗口及预测时效。两卡下面放一条共享维修位冲突条，显示进站先后、哪台车预计等多久、哪一圈可错峰。胎耗、Race Pace 和更多候选通过展开查看。现有系统中文字与等宽数字可继续使用，排名、秒差、胎龄右对齐。配方色旁有胎种字母，风险同时使用文字和图标，弱化辅助网格与无关对手。 [现有桌面布局](/Users/ccy/策略模拟/apps/web/src/App.tsx:366) · [现有字体与数字样式](/Users/ccy/策略模拟/apps/web/src/styles/pitwall.css:27)

**手机**保留底部双车切换和当前车控制。两车的发令状态在切换器里常驻，冲突横条跨两车可见，切换焦点时保留各自草案。策略页默认显示当前车及队友短摘要，点开查看同圈和错峰对比。`BOX`、取消、红旗免费换胎都有明确车手和目标胎。以现有 `390×844` 验收，再检查 `769–900px`。当前布局媒体查询为 `≤768px`，预测调度却在 `≤900px` 时要求移动端策略页激活，这段宽度可能呈现桌面布局却抑制预测，适合列为首个浏览器回归点。 [双车指令组件](/Users/ccy/策略模拟/apps/web/src/components/DualCarCommands.tsx:212) · [移动样式](/Users/ccy/策略模拟/apps/web/src/styles/pitwall.css:1303) · [预测调度](/Users/ccy/策略模拟/apps/web/src/App.tsx:123)

**双车冲突以联合分支为准。** 两台车各自可以改配方和计划圈。共用维修位的对照至少包含「A 停」「B 停」「同圈停」「推荐错峰」，从同一观测和种子起跑，并展示各自到达维修位、等待、停站和出站结果。同行看板可显示「A 先入 · B 等约 1.8 s · B 延一圈预计 P9」之类的结果，数值来自联合分支。区分草案冲突、已下达待执行和已经排队三个状态。红旗下允许的免费换胎单独执行规则。 [预测分支](/Users/ccy/策略模拟/packages/strategy-analysis/src/predictor.ts:133) · [共享维修位模型](/Users/ccy/策略模拟/packages/simulation/src/pit/pitModel.ts:51)

## 3. 数据来源、覆盖与分发权

| 来源 | 覆盖及可用字段 | 许可和 Pitwall 用法 |
|---|---|---|
| **FIA 赛事档案、F1 官方结果、Pirelli** | **2022 摩纳哥可查实**。FIA 有官方分类、逐圈排位、History Chart、Lap Analysis、Pit Stop Summary、赛段、最高速度及赛道图。F1 有成绩和停站表。Pirelli 有正赛配方与天气叙述。 | FIA 计时 PDF 本身有权利保留及有限例外。F1 法务指南允许在编辑内容中附带使用个别事实，对大量计时数据复用有明确限制。Pirelli 新闻页用于事实交叉核验，图像和图表没有在本次核验中取得集成授权。适合做事实验收锚点。 [FIA 摩纳哥档案](https://www.fia.com/events/fia-formula-one-world-championship/season-2022/monaco-grand-prix/eventtiming-information) · [第 15 圈原始表](https://www.fia.com/sites/default/files/2022_07_mon_f1_r0_timing_racelapchart_v01.pdf) · [F1 停站表](https://www.formula1.com/en/results/2022/races/1112/monaco/pit-stop-summary) · [Pirelli 正赛](https://press.pirelli.com/2022-monaco-grand-prix--sunday/) · [F1 权利指南](https://www.formula1.com/en/information/guidelines.4EOKE9RRqevL4niTK9kWyt) |
| **FastF1** | 官方计时层从 **2018** 起，适合现代圈速、赛段、胎种与胎龄、站内进出时间、旗况、天气、位置及车载信号。可用 `fastf1.get_session(2022, "Monaco", "R")` 指定历史会话，实际覆盖要逐字段验收。较早历史通过 Jolpica 等结果层。 | Python 代码 **MIT**，保留版权及许可即可商用和分发。抓取缓存、上游计时、遥测、图片仍按各自条款。适合放在离线 Python 工具链中。本次未运行 2022 摩纳哥全字段加载。 [FastF1 仓库与许可](https://github.com/theOehrly/Fast-F1) · [起始覆盖说明](https://pypi.org/project/fastf1/2.1.3/) · [数据参考](https://github.com/theOehrly/Fast-F1/blob/main/docs/data_reference/index.rst) · [F1 权利指南](https://www.formula1.com/en/information/guidelines.4EOKE9RRqevL4niTK9kWyt) |
| **OpenF1** | **2023 起**的历史查询免费且无需认证，实时数据需付费。JSON/CSV 提供 sessions、laps、stints、pit、intervals、position、location、weather、race control 等。`car_data` 有速度、油门、刹车、挡位、RPM 等。2022 摩纳哥超出公布范围。 | 仓库实际 `LICENSE` 为 **CC BY-NC-SA 4.0**。须核清拟用材料是否由该许可涵盖，以及上游数据权利。免费历史访问与实时订阅各自解决访问问题，商用数据发布需明确授权。 [API 文档](https://openf1.org/docs/) · [仓库许可证](https://github.com/br-g/openf1/blob/main/LICENSE) · [实时接入](https://openf1.org/account) |
| **Jolpica-F1 / Ergast 兼容接口** | 历史结果、赛历、车手、车队、积分、赛道等。逐圈时间及名次从 **1996** 起，停站从 **2011** 起，2022 摩纳哥是赛季第 7 站。适合交叉核对，缺少完整胎组、赛中每时刻车距和车载遥测。 | 服务端软件 **Apache-2.0**，可按条款商用及分发。托管 API 条款明确数据 **CC BY-NC-SA 4.0**，商业使用联系 `admin@jolpi.ca`。公开再分发需满足非商业、署名和相同方式共享条件，并核对上游权利。 [仓库许可证](https://github.com/jolpica/jolpica-f1/blob/main/LICENSE) · [API 条款](https://github.com/jolpica/jolpica-f1/blob/main/TERMS.md) · [圈速](https://github.com/jolpica/jolpica-f1/blob/main/docs/endpoints/laps.md) · [停站](https://github.com/jolpica/jolpica-f1/blob/main/docs/endpoints/pitstops.md) |
| **F1DB** | **1950 至现代**，提供赛事、参赛者、分类、发车位、最快圈、积分、底盘与引擎资料、赛道及布局。可固定版本下载 CSV、JSON、SQL、SQLite。适合作为 2022 摩纳哥及现代赛事的结构化元数据候选。 | 项目声明 **CC BY 4.0**，就授权覆盖的内容允许商用及公开再分发，需署名、链接许可并标识修改。实体关联所涉及的第三方标志及资产另核。优先试用明确有出处的元数据字段。 [项目与字段](https://github.com/f1db/f1db) · [版本化下载](https://github.com/f1db/f1db/releases) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| **bacinger/f1-circuits** | 全球 F1 赛道 GeoJSON，摩纳哥文件为 **`mc-1929.geojson`**。可取经纬度线及要素属性用于轮廓参考。该文件名和线形无法单独证明 2022 年具体布局、赛段计时线、方向、维修区或承诺点。 | 仓库及 README 标示 **MIT**，适合在保留版权许可声明的前提下评估相应几何文件的商用和公开分发。固定来源提交，测量线长、方向、起终点，再核验 Pitwall 米制坐标与赛段、维修区锚点。 [GeoJSON 仓库](https://github.com/bacinger/f1-circuits) · [摩纳哥文件](https://github.com/bacinger/f1-circuits/blob/master/circuits/mc-1929.geojson?short_path=3ccf865) · [MIT 文本](https://github.com/bacinger/f1-circuits/blob/master/LICENSE.md) |
| **TracingInsights / RaceData** | 分析站覆盖多数 2018 起的会话，提供圈速、车距、胎段、衰减及遥测对比。另有 Ergast 格式结果数据下载及 2022 摩纳哥结果页。 | RaceData 发布页声明 **CC BY-NC-SA 4.0**，近期数据受 Jolpica 条款约束。各分析页面的图表、图像、下载项及原始遥测要逐项确定许可。用作方法与数据字典参考。 [分析目录](https://tracinginsights.com/analysis/) · [2022 摩纳哥](https://tracinginsights.com/stats/races/2022/7/monaco) · [RaceData 许可声明](https://github.com/TracingInsights/RaceData/releases) |
| **TUMFTM 与其他策略开源参考** | `f1-timing-database` 是 **2014–2019** SQLite 圈速及赛果，无法覆盖 2022。`race-simulation` 有进站策略及赛事示例。`laptime-simulation` 有车辆和赛道的示例参数，可研究质量、赛道和能耗敏感性。Mahdi-Kadiri 的优化器声明使用 **2020–2025** 的 stint-laps，包含燃油项、二次退化和断崖；本次未重跑其模型。 | TUM 计时库 **CC BY-NC-SA 3.0**，两个模拟代码仓库 **LGPL-3.0**，可商用但须满足分发和修改义务，输入数据来源另核。未查得 Mahdi-Kadiri 或 Chetan Lab 可直接用于 Pitwall 分发的明确代码及训练数据许可，用作方法参考。 [TUM 计时库](https://github.com/TUMFTM/f1-timing-database) · [赛事模拟](https://github.com/TUMFTM/race-simulation) · [车辆圈速模拟](https://github.com/TUMFTM/laptime-simulation) · [Mahdi-Kadiri 优化器](https://github.com/Mahdi-Kadiri/F1-Strategy) · [Chetan Lab 仓库](https://github.com/Chetan-Payyavula/pitwall) |

**赛车性能数据的可用上限。** 现代公开遥测能支持赛段相对速度、极速、全油门占比、制动点和同条件下的车队相对配速。逐圈差值里同时含燃油、交通、驾驶方式、配方、天气和赛道演化。真实燃油质量曲线、胎体温度、各车的气动图与功率部署参数，本次未核实可用的可商用数据集。模型可把可观测项拟合为带区间的代理参数，把未观测量标为估算或原创设定。用跨比赛留出集检验代理参数，并单独报告湿转干、红旗和 SC/VSC 下的误差。 [BoxThisLap 方法与限制](https://boxthislap.live/faq.html) · [OpenF1 字段](https://openf1.org/docs/) · [TUM 圈速模拟](https://github.com/TUMFTM/laptime-simulation)

**2022 摩纳哥有一处文案应改准。** FIA 圈表支持第 15 圈末由 `16 / 55 / 11 / 1` 领跑，正式成绩和 FIA 战报确认赛事限时结束，共 64 圈。Pirelli 确认实际比赛发车时全员全雨胎。当前关卡简报写的是接管时已有七车切入半雨胎，副标题却写「7 台半雨胎起步」。建议改为「第 16 圈接管时，7 台已换半雨胎」，并把每车停站圈及胎种的逐项证据留在离线审查。关卡里程点、胎耗、胎温、赛道湿度及预设事件时刻仍按其来源标为估算或模拟。 [摩纳哥关卡](/Users/ccy/策略模拟/content/scenarios/hist-2022-monaco-01/scenario.json:5) · [FIA 圈表](https://www.fia.com/sites/default/files/2022_07_mon_f1_r0_timing_racelapchart_v01.pdf) · [FIA 战报](https://www.fia.com/news/f1-perez-wins-monaco-ahead-sainz-and-verstappen) · [Pirelli 正赛](https://press.pirelli.com/2022-monaco-grand-prix--sunday/)

## 4. 对当前代码的落地优先级

当前代码已具备双车指令、预测 Worker、同内核隔离分支、轮胎热态模型及赛后名次和停站记录。主要缺口在**两台车共享资源的联合预测**和**已发生数据的比赛中呈现**。当前预测请求围绕一个 `selectedDriverId × activeCompound`，可考虑队友已有的待执行命令。`StrategySuite` 只有一份活跃预测。出站区间来自约 `−0.7s / +1.8s` 的服务延迟情景，现有窗口将距最佳正收益 `≤1.0s` 的选项标为推荐；达不到共同距离终点时，代码可能用距离差折算秒数。这些语义都值得显示给玩家。 [App.tsx](/Users/ccy/策略模拟/apps/web/src/App.tsx:103) · [StrategySuite.tsx](/Users/ccy/策略模拟/apps/web/src/components/StrategySuite.tsx:118) · [predictor.ts](/Users/ccy/策略模拟/packages/strategy-analysis/src/predictor.ts:543)

下列建议供人工评审后排期。P0 可先纳入 Sprint 4 验收与授权复核，实施型条目按阶段门审批。

| 优先级 | 建议与改动位置 | 验收标准 |
|---|---|---|
| **P0 · 预测状态与口径** | `App.tsx` 对齐断点及请求有效期。`StrategySuite.tsx` 将「留场」「换胎」均标为预测，显示观测截止圈、三圈评估视野、出站敏感性和距离近似状态。无效预测的圈速、收益和位置统一显示缺失。 | `390×844`、`769–900px`、`1440×900` 检查选车、换胎、红旗和重新开始。较旧的场次或草案结果无法覆盖当前结果；请求失效时，界面能解释原因。 |
| **P0 · 内容与授权复核** | `content/scenarios/` 为拟使用的外部字段记录来源 URL、版本、权利范围、字段覆盖和变换方法。检查 `hist-2022-monaco-01` 五个已跟踪 JSON 的源码分发面及各字段来源。`pendingScenarios` 和 Vite 的替换门禁负责生产构建。 | 核查源树、公开产物及其清单。合成关卡公开路径可完整复现。所有拟新增外部数据均能追溯到具体许可和来源版本。 [待审入口](/Users/ccy/策略模拟/packages/scenarios/src/pendingScenarios.ts) · [构建门禁](/Users/ccy/策略模拟/apps/web/vite.config.ts:11) |
| **P1 · 双车联合预览** | 以现有 `advanceBranchUntil` 和共享维修位扩展 `predictor.ts`。同一观测下保留每车草案与双方执行的比较。Worker 优先计算当前计划和冲突方案。拆开显示停站时间、通道净损失与排队额外损失。 | 同圈互不阻挡、同圈排队、错一圈、队友已下令、越过承诺点、红旗下免费换胎都有可复现用例。相同种子下，预测开启与否对权威竞赛状态和随机流产生同一结果。 |
| **P1 · 用已完成事件做三张图** | 从模拟的已发生过线和换胎事件产出窄接口，包含圈号、通过时间、圈速、胎组、旗况和有效性。先做 Stint History 和双车 Race Trace，再用同一数据流做 Race Pace。现有 finish-only `lapHistory` 主要是名次快照，赛中图表需要独立的已观测序列。 | 验证套圈、退赛、换相同配方、同圈红旗换胎、时间到点、回放跳转和有限起始历史。普通回放读取记录。赛中及 Rival 视图保持各自信息边界。 [过线事件](/Users/ccy/策略模拟/packages/simulation/src/core/engine.ts:824) · [观测契约](/Users/ccy/策略模拟/packages/contracts/src/simulation.ts:396) |
| **P2 · 衰减拟合与短程 undercut** | 复用 `tyreModel.ts` 的热态、磨耗与断崖机制。`analysis.ts` 的两条曲线共用现用胎当前模型值作基准，默认 8 圈，沿用当前湿度、抓地和赛况假设。先明确这些条件，再用同配方、同状态的清洁圈估计历史残差。候选胎没有可用套组时显示不可执行原因。对手参与的 undercut 用同内核分支计算双方都出站后的差值。 | 图中升温可出现负差，断崖和湿度穿越可解释，历史样本缺失与当前预测可区分。分别报告出站名次覆盖、净损失和排队误差，以及跨比赛的圈速残差。 [analysis.ts](/Users/ccy/策略模拟/packages/strategy-analysis/src/analysis.ts:188) · [tyreModel.ts](/Users/ccy/策略模拟/packages/simulation/src/tyres/tyreModel.ts:44) |

回归建议用 `syn-riviera-gp-01` 验证 20 车湿转干、红旗与双车冲突，用 `syn-dry-highspeed-01` 验证不同交通与绿旗配速。经授权用于本地核验时，再用 `hist-2022-monaco-01` 对照接管时点及历史事实。`syn-wet-street-01` 适合短回归。每次验收保留桌面、手机实际浏览器截图，并记录是否出现过期预测、横向溢出，以及双车冲突和数据时效是否能在第一屏辨认。 [Sprint 4 文档](/Users/ccy/策略模拟/docs/sprints/SPRINT_4.md) · [场景目录](/Users/ccy/策略模拟/content/scenarios)

**本次执行记录。** 实际运行了 `git status --short --branch`、`git log -5 --oneline`、`git rev-parse HEAD`、`git ls-files content/scenarios/hist-2022-monaco-01`，并用 `rg`、`sed`、`nl` 核对指定源码和关卡。Git 显示工作树干净，五个摩纳哥 JSON 均受版本控制。远端源码路径未能通过本次网页工具读取，当前公开可见内容待复核。研究报告以聊天 Markdown 交付，工作区为只读。`npm run verify`、实际浏览器 E2E、API 全字段采样和模型重跑均未执行。阶段仍停在 Sprint 4 人工评审。
## 5. 实际接口核验与本轮工程落地记录

1. **`bacinger/f1-circuits` (`mc-1929.geojson` · MIT License)**：实测读取 `160` 个地理经纬度点，测地闭合周长 `3316.2 m`（对照 FIA 官方 `3337 m`），已由 `tools/data-pipeline/geometry/import_mit_circuit_geojson.py` 按真实北向上比例投影至隔离原型 `content/scenarios/hist-2022-monaco-01/circuit.json`（保留 `entryM / exitM` 与 `provenance: 'estimated'` 标注）。
2. **`Jolpica-F1` (`api.jolpi.ca/ergast/f1/2022/7` · API 数据条款 `CC BY-NC-SA 4.0`)**：实测抓取第 15 圈实况圈速（`LEC 1:32.098`、`SAI 1:32.605`、`PER 1:32.815`、`VER 1:32.702`、`NOR 1:34.306`）及全部 53 条进站耗时记录，严格仅用于离线核验参考，不写入默认公网打包产物。
