# Sprint 4 模型校准、独立验证样本与反事实基准报告

> 数据口径说明：`syn-riviera-gp-01` 全量使用 `synthetic-only` 独立构造样本；`hist-2022-monaco-01` 仅使用公开赛事事实与估算参数（`public-facts-estimated`），不混合任何商业未授权遥测数据。

## 一、真引擎离线分裂样本校准与独立验证误差

由 [sprint4_calibration.py](file:///Users/ccy/策略模拟/tools/data-pipeline/calibration/sprint4_calibration.py) 调用 [export-calibration-rollout.mjs](file:///Users/ccy/策略模拟/scripts/export-calibration-rollout.mjs)，在 `@pitwall/simulation` 确定性引擎（`seed=202604`）上实测 20 车首圈干净绿旗飞驰圈速及真实进站通道损耗，对偶数格位置拟合偏置（Train `n=10`）、对奇数格位置独立验证（Holdout `n=10`）：

| 关卡 ID | 数据口径 (`provenance`) | Train / Holdout | 拟合偏置 (`ms`) | 训练集 `MAE` | 独立验证集 `MAE` | 独立验证集 `RMSE` | 进站损失误差 |
|---|---|---|---:|---:|---:|---:|---:|
| `syn-riviera-gp-01` | `synthetic-only` | 10 / 10 | `+221.2 ms` | `1605.84 ms` | `1840.14 ms` | `2323.25 ms` | `305.0 ms` |
| `hist-2022-monaco-01` | `public-facts-estimated` | 10 / 10 | `+1261.4 ms` | `1779.0 ms` | `1554.78 ms` | `1745.21 ms` | `396.0 ms` |

- **误差说明**：上述误差均来自真实推进引擎输出（包含轮胎衰减、湿滑变干与车流脏空气耦合，非静态常量），两关独立验证集单圈 `MAE` 为 `1.55s–1.84s`、`RMSE` 为 `1.75s–2.32s`，单次进站真实损耗与理论几何进站损耗误差 `<= 396 ms`。

## 二、同种子反事实策略实测结果（Pure Kernel `Seed #202604`）

由 [sprint4.test.ts](file:///Users/ccy/策略模拟/packages/simulation/src/sprint4.test.ts) 驱动同一纯模拟内核实测对比不同玩家策略：

| 关卡 | 策略方案 | 冠军 | 我方双车完赛名次 | 车队总积分 | 可解释因果 |
|---|---|---|---:|---:|---|
| **`syn-riviera-gp-01`** | 保守基准（无指令，久留旧 W 胎） | `J. Moreau (SOL)` | `VAN P15 / SAT P20` | `0 pts` | 错过 L14–L17 半雨窗口及 L18 红旗换胎时机 |
| **`syn-riviera-gp-01`** | 错峰早停 `W→I`＋红旗免费换 `M` | `L. Vance (APX)` | `VAN P1 / SAT P2` | **`43 pts`** | 早停稳守半雨窗口，红旗零损失切干胎冲线包揽冠亚 |
| **`hist-2022-monaco-01`** | 保守基准（久留 W 胎，被对手 Undercut） | `S. Perez (RBR)` | `LEC P10 / SAI P19` | `1 pt` | 被早换半雨与干胎的红牛及中游集团全面反超 |
| **`hist-2022-monaco-01`** | 错峰换 `I`＋红旗免费换 `M`（3h总窗口收车） | `C. Leclerc (FER)` | `LEC P1 / SAI P2` | **`43 pts`** | 避免双车排队掉队，利用 VSC/红旗规则保住双领奖台 |

## 三、局限与后续标定边界
1. 2022 摩纳哥受限于公开仓库许可门禁，当前未使用 FastF1 / F1TV 付费遥测做真实逐弯/逐段校准，历史参考仅作为赛后策略复盘对照。
2. 停站机械失误波动（`P01`）、三赛段独立速度基因（`D01`）及赛道橡胶化演进（`W02`）列为 Sprint 5 重点增量。
