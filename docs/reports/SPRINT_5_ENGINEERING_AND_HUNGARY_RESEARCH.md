# Pitwall V0.4 · Sprint 5 独立研究与 22 项策略变量审计报告

> 调研执行：本机 **Codex CLI** 结合 FIA 官方计时 PDF、Pirelli 战报、`bacinger/f1-circuits`（MIT）、F1 工程公开统计与仓库既有模型独立核查。文中明确区分「**公开实证事实**」与「**Sprint 5 工程初值**」。

---

## 一、2022 匈牙利大奖赛（Hungaroring · 2022-07-31）核查摘要

### 1.1 公开实证事实
- **赛道与赛程**：全长 **4.381 km**，**70 圈**，14 弯（[Formula 1 2022 Hungary](https://www.formula1.com/en/racing/2022/hungary)）。
  - S1 偏重发车大直道尾速与 T1 重刹加速；
  - S2 包含高速 T4 与 T6–T7 连续弯等中高速下压力路段；
  - S3 聚焦 T12、T13 发卡弯及长弯 T14 的低速机械抓地力与出弯牵引。
- **维修区净耗时**：Formula 1 赛道指南给出标准进站耗时参考 **20.84 秒**；FIA 正赛停站清单实测如 Verstappen 第 2 停维修区总时长 `21.228 s`（[FIA Pit Summary](https://www.fia.com/sites/default/files/2022_13_hun_f1_r0_timing_racepitstopsummary_v01.pdf)）。
- **气象与轮胎**：Pirelli 提名 **C2 硬胎 / C3 中性胎 / C4 软胎**，赛日赛道温度约 **25°C**、气温约 **20°C**，赛前及尾声伴随微量零星降雨威胁（[Pirelli Sunday Report](https://press.pirelli.com/2022-hungarian-grand-prix---sunday/)）。
- **建议接管点（第 38 圈初，源自 FIA L37 圈表）**：
  - L37 末领跑顺序为 `LEC → RUS → SAI → VER → HAM → PER`（全员中性胎 M）。
  - 真实历史 L38 VER 换上全新中性胎；L39 LEC 被换上冷硬胎 H 后在低温抓地力不足下掉速挣扎，最终在第 54 圈被迫再停换软胎 S；L39 RUS 换中性胎。
  - 官方前六完赛结果：`P1 VER (S→M→M)`、`P2 HAM (M→M→S)`、`P3 RUS (S→M→M)`、`P4 SAI (M→M→S)`、`P5 PER (S→M→M)`、`P6 LEC (M→M→H→S)`（[FIA Race Classification](https://www.fia.com/events/fia-formula-one-world-championship/season-2022/hungarian-grand-prix/race-classification)）。

### 1.2 开放数据与分发边界
- `bacinger/f1-circuits` 含 MIT 授权的 `hu-1986.geojson`（141 顶点闭合环），保留版权声明后可用于赛道几何可视化；赛段边界与维修区几何独立建立。
- `Jolpica-F1`（Apache-2.0 代码 / `CC BY-NC-SA 4.0` 数据）、`F1DB`（`CC BY 4.0`）仅用于离线校准与事实核对；`FastF1` 数据源与 FIA PDF 不直接打包进入公网商用发行产物。
- **结论**：`hist-2022-hungary-01` 与 `hist-2022-monaco-01` 同级别隔离于 `pendingScenarios.ts`（`licenseStatus: 'pending'`），默认公网构建物理剔除，同步交付原创第二场公开赛事 `syn-danube-gp-01`（多瑙河谷大奖赛）。

---

## 二、2022 摩纳哥历史因果核查与修正依据

- **FIA 实证时序**：原定 78 圈（15:00 发车），暴雨与电力故障延误后于约 16:05 安全车领跑出站、第 3 圈绿旗。L15 末顺位 `LEC, SAI, PER, VER` 为第 16 圈初接管点（当地时间 ~16:31，约赛后 1h31m、编队后 75m、释放后 ~26m 净赛时）；PER L16 换 I，LEC/VER L18 换 I，Ferrari L21 双停换 H，RBR L22 双停换 H；**Mick Schumacher 于领跑第 27 圈撞车触发 VSC (L27) → SC (L28) → 红旗 (L29/L30 边界，官方通常记 L30) → L33 滚动重启 → L64 触达 3 小时总窗口收车**（[FIA Final Classification](https://www.fia.com/sites/default/files/decision-document/2022%20Monaco%20Grand%20Prix%20-%20Final%20Race%20Classification.pdf#page=2)）。
- **Sprint 4 原型问题**：`scenario.json` 原配置在 `1680000ms`（28:00，接管后 5 分钟）固定触发 VSC、`1710000ms` 固定触发红旗，相当于强行在第 19–20 圈提前红旗，既不符合第 27 圈史实，也违背 GDD「内生事件不得无条件按固定时间重放」的反事实模拟原则。
- **Sprint 5 修正**：将 `raceControlSchedule` 清空，保留天气日程与历史参考对照，启用受控的动态内生事故模型（`incidentConfig`：L24 以后按稳定度、湿度、胎损与赛道风险概率演化黄旗/退赛/VSC/SC/红旗）；同时保留规则注入接口以便自动化测试或人工极限压测注入。

---

## 三、Sprint 5 重点工程参数与 22 项策略变量全覆盖审计

> 注：下列数值参数除注明参考出处外，均为适合 Pitwall 物理内核的初始工程参数。

| ID | 变量名称 | Sprint 5 完成状态 | 实现位置与验证依据 |
|---|---|---|---|
| **T01** | 轮胎衰减 | **完整** | `tyreModel.ts` 二次磨损惩罚曲线，全赛道与分析曲线同源 |
| **T02** | 性能断崖 | **完整** | `tyreModel.ts` + `engine.ts` 非线性阈值掉速与高频降噪警告 |
| **T03** | 轮胎升温 | **完整（Sprint 5 强化）** | 一阶热平衡 + 低温赛道（`<=27°C`）硬胎慢升温惩罚增强（再现匈牙利冷硬胎挣扎） |
| **T04** | 轮胎交叉点 | **完整** | `analysis.ts` S/M/H/I/W 五胎统一湿度交叉点扫描 |
| **T05** | 轮胎库存 | **完整** | 独立套组可用性、选取消耗与红旗换胎记账一致 |
| **P01** | 进站损失 | **完整（Sprint 5 深化）** | `pitModel.ts`：2.4–2.7s 基准停站波动 + 5% 慢停(+2–5.2s) + 0.8% 失误(+8–13s) 尾部抽样；按当前旗况折算等价赛道行驶时间，体现 VSC/SC 低净损失比 |
| **P02** | 出站位置 | **完整** | 隔离 Web Worker 分支预估出站名次区间与 0/+1/+2 圈时机收益 |
| **C01** | 干净空气 | **完整** | `trafficModel.ts` 前车间距与洁净空气状态直接作用于自由速度 |
| **C02** | 交通阻塞 | **完整** | 95m 脏空气渐进减速 + 18m 阻塞夹紧与损失累计 |
| **C03** | 超车难度 | **完整** | 超车区难度、攻防差、湿度与黄旗/SC 禁超校验 |
| **C04** | 套圈车影响 | **完整** | `0.85L` 进度差 + `120m` 物理接近触发蓝旗让车且严格不换名次 |
| **D01** | 基础比赛速度 | **完整（Sprint 5 深化）** | `paceModel.ts` + 赛道配置：`circuit.sectorTraits`（S1/S2/S3 动力/下压力/牵引权重）× 车队 `carProfile`，实现跨赛道分赛段特征差异 |
| **D02** | 车手特性 | **完整** | 速度、攻防、保胎、雨战、稳定性进入自由速度、超车与事故风控 |
| **D03** | 实时赛段圈速 | **完整** | S1–S3、9 微赛段紫/绿/黄与因果 `liveTelemetry` 完赛记录 |
| **W01** | 天气变化 | **完整** | 外部日程调度 + 严格因果短期天气预测区间 |
| **W02** | 赛道演变 | **完整（Sprint 5 深化）** | `engine.ts`：三赛段湿度 + 干燥绿旗车流累积橡胶化抓地力（最多 `+0.07`）+ 大雨冲刷重置 |
| **S01** | 对手策略 | **完整（Sprint 5 深化）** | `rivalAi.ts` + `analysis.ts`：受控视野多停规划搜索（0/1/2停）＋ 车队激进/均衡/保守风险偏好；前端新增「多停规划」面板 |
| **S02** | 双车策略 | **完整（Sprint 5 深化）** | `trafficModel.ts` + `DualCarCommands.tsx`：共享工位排队协同 + `FREE / HOLD / SWAP` 安全平滑无瞬移队内指令 |
| **R01** | SC/VSC | **完整** | 限速、禁超、安全车压车与动态事故触发 VSC/SC 流程 |
| **R02** | 黄旗 | **完整** | 局部赛段黄旗限速、禁超及无线电降噪提醒 |
| **R03** | 红旗 | **完整（Sprint 5 解耦）** | 冻结、净计时暂停、免费换胎、滚动重启压车；摩纳哥移除过早硬编码红旗，改由第 24 圈后动态事故自然演化 |
| **R04** | 比赛规则 | **完整** | 双时限、强制双干胎、能力声明门禁与内生退赛（`CAR_RETIRED`）完赛结算 |
