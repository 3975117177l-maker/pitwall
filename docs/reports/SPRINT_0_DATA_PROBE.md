# Sprint 0 数据风险探测报告（2026-12-13）

> 本文档为 Pitwall V0.4 Sprint 0 真实外部探测记录，未下载或提交任何受限原始赛事数据；所有开源代码许可与商业数据使用权已区分核查。

## 1. 候选来源实测结果

探测日期：`2026-12-13`（本地 HTTP/API 实测，未绕过任何访问控制）。

| 来源 | 探测地址 | 实测可达性 | 代码许可 / 数据条款 | 对 2022 摩纳哥首关的适用性 |
|---|---|---|---|---|
| **FastF1** | `https://docs.fastf1.dev/` / `https://api.github.com/repos/theOehrly/Fast-F1` | HTTP 200（文档 v3.10.0；仓库活跃，最近推送 `2026-11-29T19:25:10Z`） | Python 库本体为 **MIT License**；但其拉取的 F1 计时/遥测数据来源仍受官方数据权益约束 | 技术上可作为离线 Python 导入候选，但 MIT 仅覆盖库代码，**不授予**赛事数据公开发布或商业使用权 |
| **FIA 官方档案** | `https://www.fia.com/` / `https://www.fia.com/regulation/category/110` | HTTP 200（标题 `Federation Internationale de l'Automobile`） | FIA 官方赛事规章与赛事控制公告归 FIA/权利方所有；需独立核查商业/再分发许可 | 可用于人工核对 2022 体育规则（如赛程 2 小时/3 小时上限、红旗/重跑及实际完赛 64 圈与原定 78 圈口径），不得直接抓取批量再分发 |
| **F1 官方结果与法律条款** | `https://www.formula1.com/en/results` / `https://www.formula1.com/en/toolbar/legal-notices.html` | HTTP 200（`Legal Notices \| Formula 1®`） | F1 商标、队名、官方计时界面及官方数据资产受 Formula One Licensing B.V. 知识产权严格保护 | 仅作产品合规边界参考；**未经授权禁止使用真实 F1 商标、队徽或官方数据集公开发布** |
| **OpenF1** | `https://openf1.org/docs/` / `https://api.openf1.org/v1/sessions` | `2023` 摩纳哥 HTTP 200（返回 5 条 session）；`2022` 摩纳哥 **HTTP 404 Not Found** | 页面声明为 `CC-BY-NC-SA 4.0`（非商业学习/研究/非商业粉丝项目），且明确提示不可替代官方 F1 授权产品 | **确认不支持 2022 赛季**（仅覆盖 2023+），且 NC 条款与潜在商业化路线冲突，不作为 2022 首关依赖 |
| **TUMFTM race-simulation** | `https://api.github.com/repos/TUMFTM/race-simulation` | HTTP 200（仓库最近推送 `2023-03-25T00:53:16Z`） | **LGPL-3.0** | 仅可作为学术文献/算法思路参考；因 LGPL-3.0 传染性/合规要求及客户端 TS 单体路线，**不直接移植代码** |

## 2. 三层合规边界（不可混为一谈）

1. **技术可达性**：FastF1 文档、FIA 页面、OpenF1 (2023+) 均可在技术上返回 HTTP 200。
2. **开源代码许可**：FastF1 为 MIT、TUMFTM 为 LGPL-3.0；开源代码许可不等于第三方体育赛事数据的版权或数据使用许可。
3. **赛事数据与品牌权利**：真实车队名、车手肖像/商标、官方计时数据用于公开产品或商业化前，必须取得明确授权或完全去品牌/独立合成替代。

## 3. 2022 摩纳哥接管快照字段可行性与缺口（暂定领跑者第 16 圈附近）

> 以下对照 `docs/DATA_SPEC.md`，说明若未来获准接入历史样本时各字段的实际状态：

| 字段类别 | 状态标注 | 说明与阻碍 |
|---|---|---|
| 圈数、单圈用时、S1/S2/S3 赛段、进出站圈号 | `observed` / `needs-license` | 计时流原则上可观测，但需要核查红旗暂停（实际 64 圈 vs 计划 78 圈）与维修区出入圈统一时基；公开发布受权利限制 |
| 赛道几何长度、维修区入口/出口相对位置 | `observed` / `estimated` | 公开赛道路线图与官方距离有差异，需统一单位（`m` / `ms`）并校对维修区承诺点 |
| 全局天气（雨量/气温/赛道温度） | `observed`（低频）/ `estimated` | 历史采样粒度较粗，**分赛段（S1/S2/S3）精确赛道湿度无法直接观测**，必须由降水/车流模型估算 |
| 赛车轮胎衰减百分比、实时胎温 | `missing` | 公开遥测不提供真实内部磨损百分比与核心胎温，必须标为 `estimated` 并在校准区间内表达 |
| 车手真实能力参数（保胎/雨战/攻防） | `missing` / `estimated` | 无客观观测真值，严禁伪装为 `observed`；样本不足时仅能给宽区间估算 |
| 车队剩余精确轮胎库存（含旧胎磨损历史） | `missing` / `estimated` | 自由练习/排位赛用胎细节存在缺失，须显式记录假设与缺失标记 |
| 对手车队无线电未公开意图 / 未来轨迹 | `missing`（且运行时禁止读取） | 即使历史事后可知，运行时观测层也严禁读取未来轨迹或对手未公开命令 |

## 4. 对 Sprint 0—2 的工程结论

- **当前阻碍**：2022 摩纳哥正式数据的商业/公开分发授权尚未取得，OpenF1 亦不覆盖 2022 年；因此当前仓库（公开仓库）**严禁提交任何未经授权的真实赛事原始数据或品牌资产**。
- **Sprint 0—2 推进策略**：
  1. 严格遵循 `docs/DATA_SPEC.md` V0.4，建立独立的五类版本化逻辑契约（`Circuit` / `Season` / `Driver` / `Ruleset` / `Scenario`），初期物理聚合于 `content/scenarios/<scenario-id>/`。
  2. 在 `tools/data-pipeline/` 建立与 TypeScript workspace 物理隔离的离线 Python 工具边界，并将 `raw/`、`cache/`、`output/`、`tmp/`、`.venv/` 保持在 `.gitignore` 忽略范围内。
  3. 使用明确标注 `synthetic: true` 的独立虚构场景（Sprint 0：`syn-wet-street-01` 湿地街道合成场景；Sprint 1 增加：`syn-dry-highspeed-01` 干地高速合成场景）验证统一引擎、UI 与回归测试，不将合成参数冒充真实历史事实。
