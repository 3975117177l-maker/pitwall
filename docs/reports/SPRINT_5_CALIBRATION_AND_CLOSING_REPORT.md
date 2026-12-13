# Pitwall V0.4 · Sprint 5 模型校准与历史接管边界收尾报告

> 本报告记录由 Codex 独立完成的公开赛车数据库调研与工程参数核定，以及 Pitwall V0.4 四场景真实模拟批量验证结果。所有指标均严格标注 **`[OBSERVED-DATA]`（公开实测或仓库源码实值）** 与 **`[ENGINEERING-ESTIMATE]`（可玩性校准与工程估算）**。

---

## 一、公开资料来源与参数分类边界

| 数据 / 模型模块 | 参数类别 | 实测依据 / 工程口径说明 |
|---|---|---|
| 2022 摩纳哥（L1–L15）与 2022 匈牙利（L1–L37）单圈、进站、顺位及胎段序列 | `[OBSERVED-DATA]` | 来源于 FIA 官方 Race Lap Chart / Race Pit Stop Summary、Pirelli 官方周日赛事复盘，以及 Jolpica-F1 Open API（`CC BY-NC-SA 4.0`）。通过离线管道 [import_pre_takeover_history.py](../../tools/data-pipeline/history/import_pre_takeover_history.py) 写入隔离场景 `preTakeoverHistory`（`licenseStatus: pending`），公网默认打包严格剔除。 |
| 现代 F1 静止停站分布（P01） | `[OBSERVED-DATA]` | 汇总 DHL 口径 2022–2024 共 68 场公开赛事 **2,239 条**静止停站数据（[Jordan-Soria/PitStops](https://github.com/Jordan-Soria/PitStops)）。 |
| 动态黄旗、VSC、安全车与红旗频次及持续时间（R03 / R04） | `[OBSERVED-DATA]` + `[ENGINEERING-ESTIMATE]` | 2022–2024 摩纳哥与匈牙利 FIA 赛控日志给出真实基准；局部黄旗 / VSC / SC 采样真实分布，红旗停赛采用交互压缩窗口（45–65s 可交互期 + 总窗口时钟持续扣减）。 |
| 25°C 低温硬胎升温与单圈衰减（W02 / 匈牙利） | `[OBSERVED-DATA]` + `[ENGINEERING-ESTIMATE]` | 2022 匈牙利 Pirelli 周日报告（~25°C 赛道）与 FIA Lap Analysis（VER L38 M→M 对比 LEC L39 M→H，OCO/ALO H 胎段），抽象为一阶热衰减与冷赛道偏移系数。 |
| 车队/车手基础单圈与赛段特征权重（D01） | `[ENGINEERING-ESTIMATE]` | 结合历史成绩与 2022–2026 合成原型平衡推导，非官方商业遥测。 |

---

## 二、核心模型校准前后对照

### 1. 静止换胎耗时分布与双车排队重置（P01）

- **`[OBSERVED-DATA]` 公开样本统计（68 站 / 2,239 次停站）**：
  - 全样本中位数 **2.94 s**（`< 3.50 s` 子集均值标准差 **0.362 s**，2024 年该子集中位数 **2.64 s**）；
  - `3.50–6.00 s` 轻中度延迟占比 **18.09%**（2024 年 **11.64%**）；`≥ 8.00 s` 严重异常占比 **7.68%**（含部分罚时/修车）。
  - 2022 摩纳哥 L21 法拉利双车连停通道时间 `24.666s / 28.034s`（相差 3.368s，静止差 0.540s，其余为排队与工位准备重置延迟）。
- **`[ENGINEERING-ESTIMATE]` Pitwall 校准实现（[pitModel.ts](../../packages/simulation/src/pit/pitModel.ts)）**：
  - 常规停站 **89.2%**：以 `baseServiceMs` 为中心、标准差 `σ = 220 ms`、截断 `±550 ms` 的正态分布（下限 `1850 ms`）；
  - 中度慢停 **10.0%**：三角分布 `+900 / +1600 / +3400 ms`（对应 2.6s 基准下 **3.5–6.0 s** 区间），触发 `PIT_STOP_ISSUE`；
  - 严重故障 **0.8%**：95% 落在 `8–16 s`，5% 极罕见长尾 `16–55 s`；
  - 双车排队重置：前车离位后工位增加 **`boxReadyAtMs = +500 ms`** 准备间隔再放行后车入位。
- **600 次批采样实测验证**：中位静止时间 **2627 ms**、P90 **4224 ms**、P95 **4941 ms**，常规 **86.8%** / 慢停 **11.5%** / 严重 **1.7%**。

### 2. 动态事故频次、退赛与赛控持续时间（R03 / R04）

- **`[OBSERVED-DATA]` 2022–2024 赛控实证（摩纳哥 220 圈 vs 匈牙利 210 圈）**：
  - 摩纳哥（街道赛）：局部黄旗 **8.18 / 百圈**、撞车退赛 **3.18 / 百圈**、VSC / SC / 红旗均高频出现（2022 摩纳哥 VSC `108s`、SC `329s`、红旗停赛 `19m57s`）；
  - 匈牙利（永久赛道）：局部黄旗 **2.86 / 百圈**、撞车退赛 **1.43 / 百圈**、2022–2024 三年间 **0 次 SC 与 0 次红旗**（2022 VSC 两次分别为 `137s` 与 `125s`）。
- **`[ENGINEERING-ESTIMATE]` Pitwall 校准实现（[incidentModel.ts](../../packages/simulation/src/race-control/incidentModel.ts)）**：
  - 原 `18s VSC / 30s SC / 25s 红旗` 过短导致策略窗口失效；现校准为三角采样：
    - 局部黄旗：**6 / 14 / 45 s**；
    - 独立 VSC：**60 / 105 / 145 s**（约 1–2 圈）；
    - 新增独立安全车（SC）状态：**220 / 310 / 390 s**（约 3–4.5 圈，清理完毕经 `SC_RESTART` 恢复绿旗）；
    - 重大事故升级红旗链：VSC（55–95 s）→ SC（135 s）→ 红旗交互期（50 s，净赛时暂停、总窗口与天气继续流逝）→ 滚动重启。
  - **8 种子与 12 种子全赛复验对比**：摩纳哥 8 种子中段（139 领跑圈）产生局部黄旗 **2.2 / 百圈**、退赛 **3.6 / 百圈**（3 VSC / 3 SC / 1 红旗）；12 种子摩纳哥全赛复验中 **2/12 种子触发动态红旗（L68、L38）**、`maxRedFlagsInAnySeed = 1`、`prematureRedFlags = 0`（无 L24 前过早红旗）、`totalClockFinishes = 2`；匈牙利（160 领跑圈）局部黄旗 **0.0 / 百圈**、退赛 **1.3 / 百圈**（2 VSC / 0 SC / 0 红旗）；多瑙河谷（142 领跑圈）退赛 **1.4 / 百圈**（2 VSC）。街道赛与永久赛道风险分化及红旗上限控制均已生效。

### 3. 25°C 低温硬胎（H）衰减与升温系数（[tyreModel.ts](../../packages/simulation/src/tyres/tyreModel.ts)）

- **`[OBSERVED-DATA]` 2022 匈牙利实测锚点与真实 L38 配额修正**：
  - VER L38 M→M 出站圈 `1:39.455`，LEC L39 M→H 出站圈 `1:45.325`（且比同圈进站的 RUS M 慢 **3.067s**）；LEC 首个完整飞驰圈 `1:25.755` 比进站前 5 圈旧 M 中位慢 **2.335s**，L43–L53 H 胎稳定区间比 VER M 慢约 **+0.58~+0.85 s/圈**。
  - **L38 真实可用配额对齐**：Ferrari（LEC/SAI）与 HAM 在 L1–L37 已消耗完两套赛事中性胎（`M: 0` 剩余，仅剩 `S/H`），RBR（VER/PER）与 RUS 留有 `M/H`。
- **`[ENGINEERING-ESTIMATE]` 场景优先参数化与真引擎对照表现**：
  - 低温阈值（`coldTrackThresholdC: 27`）、升温附加圈数/惩罚（`0.50` / `1320 ms`）、稳态冷胎偏移（`520 ms` 匈牙利 / `120 ms` 多瑙河谷）、维修区执行参数与赛控持续时长均已移入关卡 `season.json` / `circuit.json` / `scenario.json` 优先配置；同步修复策略分析寿命扫描上限至 80 圈（新硬胎正常显示 `>30` 圈有效窗口）及 `0` 套库存保护。
  - **真引擎冷赛道对比实测**（关闭对手 AI 与随机事故下的同车同策略单停对照）：
    - 2022 匈牙利（25.5°C，LEC 实有 `S` vs `H`）：换 `H` 比换 `S` 出站首飞驰圈慢 **+1,987 ms**，前 4 圈累计多损失 **+3,934 ms**，少跑 **331 m**（多停规划自动以第 54 圈延停 `1停 → S` 优于过早换冷 `H`）；
    - 多瑙河谷（25.0°C，VAN 全新 `M` vs 全新 `H`）：换 `H` 比换 `M` 出站首飞驰圈慢 **+2,323 ms**，前 4 圈累计多损失 **+4,950 ms**，少跑 **360 m**。

---

## 三、四场景留出样本校准与反后见之明检验

### 1. 四场景 20 车奇偶分段留出验证（[sprint5_calibration.py](../../tools/data-pipeline/calibration/sprint5_calibration.py)）

| 场景 ID | 数据分级 | 训练/留出圈数 | 留出 MAE (ms) | 留出 RMSE (ms) | 进站损失误差 (ms) |
|---|---|---:|---:|---:|---:|
| `syn-riviera-gp-01` | `synthetic-only` | 10 / 10 | **1491.2** | 1674.34 | **128.0** |
| `syn-danube-gp-01` | `synthetic-only` | 10 / 10 | **1084.3** | 1231.28 | **281.0** |
| `hist-2022-monaco-01` | `public-facts-estimated` | 10 / 10 | **1237.2** | 1353.35 | **469.0** |
| `hist-2022-hungary-01` | `public-facts-estimated` | 10 / 10 | **1181.5** | 1409.06 | **590.0** |

> 说明：四场景留出 MAE 全部收敛在 **1.08s–1.49s**（远低于 `2.20s` 门限），进站耗时误差均小于 `600 ms`。其中 2022 摩纳哥 L15 因实测湿半干路面圈速为 ~92–96s，整体常数偏移 `fitted_base_lap_ms = 14596.5 ms` 被拟合分离（HAM L15 实测含进站耗时 `110.385s` 完整保留于 `preTakeoverHistory`，接管初始基线采用其 L14 洁净飞驰圈避免样本污染）；多瑙河谷同步补齐了 `L1–L35` 合成前置胎段历史（40 个胎段、20 次停站）与未来计划/预测虚线胎段展示。

### 2. 对手动态重评估与 Undercut / Overcut 验证（[rivalAi.ts](../../packages/simulation/src/rivals/rivalAi.ts)）

- 在不读取任何玩家未越过锁定点的隐藏队列指令（严格经单元测试验证：进站前夕 `rivalCmds` 与对手轨迹零差异）前提下，扩展纯因果重评估机制：**公开竞争上下文摘要 `contextSig`（车距分桶/重返交通风险/直接对手进站动态变更时将冷却期从 12s 缩短至 4s）**、**出站重返交通预测（结合 `overtakingZones` 超车难度惩罚）**、**未过锁定点 `CANCEL_PIT` 静默撤回/换胎** 与 **Out-lap / In-lap `SET_PACE` 动态推进**。
- **正反场景与多种子对照实测**（[sprint5.test.ts](../../packages/simulation/src/sprint5.test.ts) 与 `export-sprint5-batch-eval.mjs`）：
  - **有利 vs 不利 Undercut / Overcut**：净空回场+前方缓行验证早停 Undercut 超车并领先；高超车难度进站坠入车阵或换冷 `H` 验证早停亏损及对手主动避险延停 Overcut；玩家下达 `SET_PACE` 压缩车距改变交通窗时，对手在未过锁定点前静默触发 `CANCEL_PIT` 改留场延停；磨耗越过衰减阈值时则强制中止延停立即进站；
  - **匈牙利多种子全程对照**：当玩家绕开历史硬胎失误为 LEC 换 `S`、SAI 后续进站时，**4/4 种子中 VER 均动态调整停站与配速**，被动与单纯早 S 均取得 `0/4` 胜率。

---

## 四、后续阶段边界声明

- 依据项目阶段规划，**ERS 能量回收管理、燃油负载消耗、DRS 可调尾翼与赛车碰撞损伤**不纳入 Sprint 5 实现范围，继续保留清晰引擎/配置扩展点并列入 **V0.5+** 后续阶段开发。
