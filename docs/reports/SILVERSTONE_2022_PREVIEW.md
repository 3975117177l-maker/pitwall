# 2022 英国大奖赛 · 银石研发预览

进入大厅后选择「2022 英国大奖赛」。玩家在领跑者刚过第 37 圈终点时接手勒克莱尔和塞恩斯，跑到领跑者完成第 52 圈。奥康因故障退赛，领跑者第 39 圈触发安全车，第 43 圈恢复绿旗。此后的进站、攻防、名次和积分由模拟内核决定。结算对照塞恩斯 P1、勒克莱尔 P4 和法拉利 37 分。

## 数据与校准

| 分类 | 关卡采用的数据 | 来源及边界 |
| --- | --- | --- |
| 官方赛事事实 | 52 圈，20 位车手及车队，最终成绩，首圈红旗、奥康故障和安全车 | [FIA 最终成绩](https://www.fia.com/sites/default/files/doc_41_-_2022_british_grand_prix_-_final_race_classification.pdf#page=2)、[FIA 赛报](https://www.fia.com/news/f1-sainz-takes-first-win-thrilling-incident-packed-british-grand-prix-ahead-perez-hamilton)、[F1 法拉利决策复盘](https://www.formula1.com/en/latest/article/binotto-explains-why-ferrari-didnt-pit-british-grand-prix-leader-leclerc.7Hdc5nisRThXUVDmMAlt3O) |
| 官方计时及交叉核对 | 领跑者过线后截取已完成的计时，585 条圈记录、52 个胎段、18 条进站记录 | [FIA 圈位图](https://www.fia.com/sites/default/files/2022_10_gbr_f1_r0_timing_racelapchart_v01.pdf)、[FIA 历史车距图](https://www.fia.com/sites/default/files/2022_10_gbr_f1_r0_timing_racehistorychart_v01.pdf#page=8)、[FIA 逐圈分析](https://www.fia.com/sites/default/files/2022_10_gbr_f1_r0_timing_racelapanalysis_v01.pdf)、[FIA 进站汇总](https://www.fia.com/sites/default/files/2022_10_gbr_f1_r0_timing_racepitstopsummary_v01.pdf)、[FastF1](https://docs.fastf1.dev/) |
| 轮胎与天气 | C1 硬、C2 中性、C3 软胎；接管最近的赛道温度采样为 30.7 °C | 配方与胎段交叉参考 [Pirelli 赛事报告](https://press.pirelli.com/2022-british-grand-prix--sunday/)，具体时刻与胎龄取自 FastF1 圈表和天气表。天气在模拟中维持接管状态 |
| 官方赛道与几何推导 | 5,891 米、18 个弯，Wellington/Hangar 两个 DRS 区，领跑计时线和进出站布局 | [FIA 赛道图](https://www.fia.com/sites/default/files/doc_5_-_2022_british_grand_prix_-_event_notes_-_circuit_map_v2.pdf#page=2) 核对起点、区间和布局，等距采样 [MIT 几何](https://github.com/bacinger/f1-circuits/tree/fda4a2f74728fa033c81ba8d3b628966a4a095d2) 后换算游戏里程；维修区绘制为偏移线 |
| 赛况推导 | 净赛时 59:45.670，总经过时间 1:51:09.961。奥康故障由领跑圈 39 触发，当时奥康自己正在跑第 38 圈 | FastF1 计时基准扣除开场停赛。圈内里程取 FIA 圈差或最近过线时刻换算。计时塔首屏差值使用同圈参考值，位置点是估算 |
| 工程估算 | 性能、油量、ERS 电量、胎温、磨损、橡胶化、各车的备用轮胎与损伤时损 | 车型和驾驶员能力沿用 2022 模板。备用轮胎每车可用 1 套新软、1 套用过 4 圈的中性、1 套用过 5 圈的硬胎，各 1 套雨胎。已知受损车采用每圈 LEC +0.16 秒、VER +1.15 秒的常数，颗粒度限于圈速 |

接管时 15 辆仍在赛道。GAS、BOT、RUS、ZHO、ALB 保留退赛记录。下表的完成圈数和胎龄以**同一接管时刻已收到的各车过线记录**为准，和该车稍后完成自己的第 37 圈时的胎龄可能差一圈。位置是推导值。

| 排名 | 车手 | 已完成圈数 | 当前胎 / 胎龄 | 接管前计入进站 |
| ---: | --- | ---: | --- | ---: |
| 1 | LEC | 37 | H / 12 | 1 |
| 2 | SAI | 36 | H / 16 | 1 |
| 3 | HAM | 36 | H / 3 | 1 |
| 4 | PER | 36 | M / 32 | 1 |
| 5 | NOR | 36 | H / 2 | 1 |
| 6 | ALO | 36 | H / 3 | 1 |
| 7 | VET | 36 | M / 32 | 1 |
| 8 | OCO | 36 | H / 14 | 1 |
| 9 | VER | 36 | H / 13 | 2 |
| 10 | MSC | 36 | H / 17 | 1 |
| 11 | MAG | 36 | M / 14 | 1 |
| 12 | LAT | 36 | M / 17 | 1 |
| 13 | STR | 36 | H / 22 | 1 |
| 14 | RIC | 35 | S / 3 | 2 |
| 15 | TSU | 35 | H / 18 | 1 |

模拟的基准圈速为 91.45 秒，对照接管前后干地圈速；维修区通行 25.80 秒、基准换胎 2.55 秒。绿旗按绕开同段赛道后净损失约 20 秒建模，安全车速度倍率为 0.56，基准净损失约 13 秒。软胎的配方基准为 −1.15 秒、衰减系数 197 毫秒，硬胎为 +0.39 秒与 108 毫秒。系数由现有磨损、温度和清洁空气模型解释，校准目标为软胎可以跑完重启后 10 圈。在相同的标准胎温与干地条件下，模型估算新软胎比接管时勒克莱尔的旧硬胎快约 1.77 秒每圈。双车共用车队工位。DRS 长直道、近车尾流、脏空气及出站落入车流复用通用模型。地图、损伤与性能均保留估算标记。赛后对照数据进入结算；没有用于对手决策。

## 四种策略实测

同一种子先跑到安全车出现，再从同一状态分叉。四组均保留默认驾驶指令，在同一时刻提交进站指令，进站车辆统一使用软胎。下表名次顺序为勒克莱尔 / 塞恩斯。

| 安全车期间策略 | 202604 | 202605 | 202606 | 202607 | 202608 | 法拉利积分范围 |
| --- | --- | --- | --- | --- | --- | ---: |
| 双车进站 | 1 / 3 | 1 / 2 | 1 / 2 | 1 / 3 | 1 / 2 | 40–43 |
| 仅勒克莱尔进站 | 1 / 6 | 1 / 5 | 1 / 6 | 1 / 6 | 2 / 7 | 24–35 |
| 仅塞恩斯进站（历史） | 6 / 2 | 6 / 2 | 6 / 1 | 6 / 1 | 7 / 1 | 26–33 |
| 双车留在赛道 | 5 / 7 | 4 / 6 | 4 / 6 | 5 / 7 | 5 / 7 | 16–20 |

- 双车进站时塞恩斯排队 2.328–2.993 秒，出站 P2–P3，净进站损失 16.060–18.329 秒。仅塞恩斯进站时他无需队内排队，净损失 13.810–16.080 秒。
- 202605 的双车进站使诺里斯从第 39 圈调整到第 40 圈换胎，阿隆索的候选进站多次撤销且最终留在赛道。类似的反复撤销仍需校准。部分车手的个人圈数可落后领跑圈数。
- 仅塞恩斯进站时他在 5 个种子中胜出 3 次。勒克莱尔 P6–P7，比分低于历史 4–11 分，基准仍高估了旧硬胎的掉位。双车进站在本样本中五次拿到最高积分，说明目前的软胎收益和双车排队代价仍偏向该方案。它可因进站慢停、出站交通和攻防失位损失名次。
- 另用 202676、202745、203043、203051、203274 五个预先选定的慢停种子跑了 20 局压力测试。203051 下勒克莱尔工位服务 16.96 秒，塞恩斯排队 16.771 秒，双车进站由汉密尔顿夺冠，法拉利 33 分。该种子仅塞恩斯进站时他夺冠，法拉利也拿到 33 分。压力样本按慢停条件筛选，不能用于估计发生概率。
- 从出动到绿旗历时 525.750–530.000 秒，对照 FastF1 赛道状态的 519.771 秒，晚约 6–10 秒。四车 TSU、PER、VER、VET 在这五组中均于安全车出动前驶入维修区，差异与胎况、时损和 AI 预估有关。进站数据按个人圈计，上述判定使用进站事件时戳。
- 本次未校准真实 GPS 米位、逐车轮胎温度、公开资料无法验证的轮胎套数和损伤幅度。移动结果来自 Chrome 触控仿真，仍可用实机 Safari 复查交互。

## 本机复现及授权

本机构建产物在 `content/scenarios/hist-2022-silverstone-01/`，由 Git 忽略。公开发布门禁独立验证 pending 关卡不会进入正式包。在可获准访问源数据的环境下准备本地副本：

```bash
research_dir="$(mktemp -d)"
curl -fsSL https://raw.githubusercontent.com/bacinger/f1-circuits/fda4a2f74728fa033c81ba8d3b628966a4a095d2/circuits/gb-1948.geojson \
  -o "$research_dir/track.json"
curl -fsSL https://www.fia.com/sites/default/files/2022_10_gbr_f1_r0_timing_racepitstopsummary_v01.pdf \
  -o "$research_dir/racepitstopsummary.pdf"
uv run --no-project --with 'pymupdf==2.2' python -c \
  'from pathlib import Path; import pymupdf, sys; p = Path(sys.argv[1]); d = pymupdf.open(p / "racepitstopsummary.pdf"); (p / "racepitstopsummary.txt").write_text("\n".join(page.get_text() for page in d))' "$research_dir"
uv run --no-project --with 'fastf1==3.10.0' python \
  tools/data-pipeline/scenarios/build_silverstone_preview.py --input "$research_dir" --fetch-timing
npm run verify
node scripts/evaluate-silverstone.mjs
node scripts/evaluate-silverstone.mjs 202676 202745 203043 203051 203274
npm run release:check
npm run dev --workspace=@pitwall/web -- --host 127.0.0.1 --port 48991
```

另一终端执行 `PITWALL_SHOTS_DIR=/tmp/silverstone-shots node tests/e2e/silverstone-browser.mjs`。可用 `PITWALL_PREVIEW_URL` 和 `PITWALL_CHROME_PATH` 指定浏览器与预览地址。开发服务器仅绑定回环地址。

几何仓库使用 [MIT 许可证](https://github.com/bacinger/f1-circuits/blob/fda4a2f74728fa033c81ba8d3b628966a4a095d2/LICENSE.md)，分发时需保留版权与许可说明。本机预览可将用户提供的封面照片放到 `content/scenarios/hist-2022-silverstone-01/silverstone-hero.jpg`。照片用于大厅和赛前简报，缺省时显示项目绘制的赛道线形。照片随待授权关卡隔离，公开包不含该照片。FastF1 客户端许可与赛事计时的再分发权分别审查。FIA/F1/Pirelli 网站可查阅的页面及其导出内容，和已授权的两站内容分开管理。银石关卡的计时衍生数据尚待确认再分发权限，状态为 `pending`。
