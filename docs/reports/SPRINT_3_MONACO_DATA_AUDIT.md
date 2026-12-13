# Sprint 3 数据接入审计｜2022 摩纳哥大奖赛

**审计结论（2026-12-13）**：`content/scenarios/hist-2022-monaco-01/` 仅作为本地、非商业内部原型的目标路径，使用 `scenario.provenance.licenseStatus: 'pending'`。原型可依据少量交叉核实的事实建模。待授权内容不得提交到公开仓库、打入公开构建或用于外部试玩。完整历史关卡仍须通过 Sprint 4 的真实性和权利审查。[数据规范](/Users/ccy/策略模拟/docs/DATA_SPEC.md:10) · [路线图](/Users/ccy/策略模拟/docs/ROADMAP.md:10)

## 1. 授权与访问边界

| 来源 | 核查结果 |
|---|---|
| **FastF1** | MIT 许可覆盖 Python 库代码。F1 于 2026 年 10 月为相关数据接口增加认证，FastF1 v3.9.0 加入登录支持。v3.10.0 文档确认，多数数据需有效的 F1TV Access、Pro 或 Premium 订阅。订阅提供访问权限，赛事数据的再分发和商业使用须另行授权。本次未登录测试。[库许可](https://github.com/theOehrly/Fast-F1) · [v3.9 发布说明](https://github.com/theOehrly/Fast-F1/releases/tag/v3.9.0) · [v3.10 认证文档](https://github.com/theOehrly/Fast-F1/blob/v3.10.0/docs/api_reference/accounts_auth.rst) |
| **Formula1.com** | 《Legal Notices》默认将网站材料限于个人、非商业使用，并限制提取、复制及分发。`F1`、`Formula 1`、`Grand Prix` 及相关标志是 Formula One Licensing B.V. 的商标。内部原型可用必要的文字指称核对赛事事实，官方品牌素材须遵守相应权利条款。[法律声明](https://www.formula1.com/en/information/legal-notices.7egvZU48hzrypubGBNcQKt) |
| **OpenF1** | 历史数据从 2023 年起。Sprint 0 实测 2022 摩纳哥会话查询返回 HTTP 404，本次因网络连接失败未能复测。OpenF1 声明采用 CC BY-NC-SA 4.0，要求署名、非商业使用，分享改编材料时须遵守相同方式共享条款。Sprint 3 无需依赖它获取 2022 数据。[OpenF1](https://openf1.org/) · [Sprint 0 实测记录](/Users/ccy/策略模拟/docs/reports/SPRINT_0_DATA_PROBE.md:14) |
| **FIA** | 官方体育规则文本受 FIA 版权所有。用对应版本核对规则，并独立实现规则逻辑。赛事档案须逐件核对权利声明，例如摩纳哥逐圈顺位表署名 Formula One World Championship Limited，并附有再利用限制。[FIA 网站条款 §3](https://www.fia.com/file/83930/download) · [2022 体育规则第 6 版](https://www.fia.com/sites/default/files/formula_1_-_sporting_regulations_-_2022_-_iss_6_-_2022-04-29.pdf) · [逐圈顺位表](https://www.fia.com/sites/default/files/2022_07_mon_f1_r0_timing_racelapchart_v01.pdf) |

## 2. 内部原型可用内容

**2022 年 5 月 29 日正赛阵容**共 20 位车手、10 支车队。下表配色是原型可选的代表色，属于项目视觉配置。号码为该站参赛车号，Verstappen 当站使用卫冕冠军号 `#1`，其当时的永久号码为 `#33`。[官方正赛成绩](https://www.formula1.com/en/results/2022/races/1112/monaco/race-result) · [Verstappen 号码说明](https://www.formula1.com/en/latest/article/champion-verstappen-to-run-no-1-on-red-bull-in-2022-reveals.4S83CGt9ewCWlzgYNenbV9)

| 车队 | 车手缩写与参赛车号 | 原型代表色 |
|---|---|---|
| Red Bull Racing | VER #1、PER #11 | 深蓝 |
| Ferrari | LEC #16、SAI #55 | 红 |
| Mercedes | HAM #44、RUS #63 | 银 |
| McLaren | NOR #4、RIC #3 | 橙 |
| Alpine | ALO #14、OCO #31 | 蓝 |
| Aston Martin | VET #5、STR #18 | 深绿 |
| Alfa Romeo | BOT #77、ZHO #24 | 酒红 |
| AlphaTauri | GAS #10、TSU #22 | 藏蓝 |
| Williams | ALB #23、LAT #6 | 亮蓝 |
| Haas | MAG #20、MSC #47 | 白 |

- **赛道**：2022 布局中心线长 **3.337 km**，弯角编号 **T1–T19**。使用自绘路线和弯角标记。简化坐标及标记的近似位置须标明来源和精度，官方地图资产仅用于核对。[FIA 赛事赛道图](https://www.fia.com/sites/default/files/decision-document/2022%20Monaco%20Grand%20Prix%20-%20Event%20Notes%20-%20Circuit%20Map.pdf#page=2)
- **湿地接管**：若原型选用**第 16 圈结束**作为基线，官方顺位为 `LEC → SAI → VER → NOR → PER → RUS → ALO → OCO → HAM → BOT → MAG → GAS → RIC → ZHO → VET → ALB → MSC → TSU → STR → LAT`。若选**第 16 圈开始**，应使用第 15 圈末顺位，当时前五为 `LEC → SAI → PER → VER → NOR`。导入前须固定领跑车计时线和统一时基，并单独验证各车圈数、间距、位置及进站状态。[官方逐圈顺位表](https://www.fia.com/sites/default/files/2022_07_mon_f1_r0_timing_racelapchart_v01.pdf)

## 3. 来源标注与提交禁区

- **`observed`** 适用于有可追溯证据的日期、名单、缩写、当站号码、车队归属、官方赛道长度、弯角编号及指定圈末顺位。代表色记录为项目选色。气温和赛道温度只有在取得可核查实测样本时才标为 `observed`。
- **`estimated`** 适用于原型中的轮胎磨损百分比、胎温、分赛段湿度、车手与车队速度差、轮胎衰减斜率，以及插值或假设的气温、赛道温度和车辆位置。缺乏估算依据时保留缺失。每项记录来源、原字段、采集日期、单位、转换、缺失比例及假设或区间。现有契约只在场景或实体层提供来源标签，混合数据应在关卡来源清单中补齐字段级记录。[数据规范](/Users/ccy/策略模拟/docs/DATA_SPEC.md:12) · [内容契约](/Users/ccy/策略模拟/packages/contracts/src/content.ts:208)
- **严禁提交**原始 FOM 数据、FastF1 导出或缓存中的原始计时及遥测、官方标志和队徽、转播图形与截图，以及复制的官方赛道图或规章文件。

## 4. 回归与当前状态

保留 `syn-wet-street-01` 和 `syn-dry-highspeed-01` 的独立内容及 `synthetic: true`、`licenseStatus: 'synthetic-internal'` 标记。历史差异由版本化内容和通用规则能力表达。`packages/simulation` 禁止按摩纳哥场景 ID、车手姓名或真实名次分支，正式比赛与预测复用同一推进内核。

本次核查了内容目录和模拟源码，未发现摩纳哥场景或对应硬编码。`node scripts/check-boundaries.mjs` 通过。未运行双场景回归或历史校准。工作区为只读，报告在此交付，未写入仓库。接入前需确认接管时基和素材使用权，接入后须在两个合成场景上运行核心回归。