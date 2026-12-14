# Pitwall 关卡生产、数据导入、校准与版本管理手册

本文档固化 Sprint 6 标准化的多关卡生产流水线，适用于在通用模拟引擎之上低成本新增同年代历史赛事或原创合成赛事（遵循 V0.4 五类独立逻辑 schema、离线 Python 边界与版权隔离规范）。

## 1. 标准五文件关卡包结构

每个关卡物理聚合于 `content/scenarios/<scenario-id>/`：

| 文件 | 逻辑 Schema | 版本字段 | 职责 |
|---|---|---|---|
| `circuit.json` | `CircuitSchema` | `schemaVersion`, `version`, `layoutVersion` | 赛道长度、三赛段、维修区几何与停站参数、超车区与 DRS 检测/启用区（支持跨起终点线）、弯道标点、中心线与维修区轨迹 |
| `season.json` | `SeasonSchema` | `schemaVersion`, `version` | 车队基准性能/配色、五种胎种配方规格（含衰减、断崖、胎温窗与低温硬胎参数） |
| `drivers.json` | `DriverCatalogSchema` | `schemaVersion`, `version` | 参赛车手名单、缩写、车号、所属车队与估算能力（须标注 `estimated`） |
| `ruleset.json` | `RulesetSchema` | `schemaVersion`, `version` | 赛事规则能力声明（干胎强制种数、VSC/SC/红旗、双时钟上限、红旗自由换胎等） |
| `scenario.json` | `ScenarioSchema` | `schemaVersion`, `version` | 接管时刻与初始状态、外部天气/赛控表、目标、接管前历史胎段、参考对照（隔离）与来源许可声明 |

## 2. 六步标准化生产流程

### 步骤 1：生成版本化关卡脚手架
```bash
npm run scenarios:scaffold -- --id syn-example-gp-01 --title "示例大奖赛" --circuit "示例国际赛道" --synthetic
```
脚手架自动在 `content/scenarios/<id>/` 生成全部 5 个合规 JSON 文件并填充默认版本字段与来源占位。

### 步骤 2：离线几何与接管前历史导入（仅在具备许可时）
离线工具统一位于 `tools/data-pipeline/`（与 npm workspace 隔离，原始下载/缓存放于 `.gitignore` 忽略目录）：
- 赛道几何转换：`python3 tools/data-pipeline/geometry/import_mit_circuit_geojson.py`（MIT 许可赛道轮廓 → 归一化 2D 中心线与维修区折线）；
- 接管前真实胎段导入：`python3 tools/data-pipeline/history/import_pre_takeover_history.py`（写入 `preTakeoverHistory` 并明确切分接管前/接管后边界）；
- FIA 赛道图校准：按官方 Event Notes 核对 `trackPoints[0]` 起终点线、顺/逆时针方向、弯道距离以及 DRS 检测点与启用区（支持 `startM > endM` 跨起终点线）。

### 步骤 3：参数校准与留出验证
- 使用真引擎导出滚动对照：`node scripts/export-calibration-rollout.mjs`；
- 运行离线 Python 误差拟合与留出验证：`python3 tools/data-pipeline/calibration/sprint5_calibration.py`；
- 记录拟合误差（MAE）、随机种子稳定性、反事实区分度及估算参数标记（`[ENGINEERING-ESTIMATE]`），严禁硬编码名次或用未来真值作运行时输入。

### 步骤 4：配置校验与内容哈希门禁
```bash
npm run scenarios:validate
```
该命令自动扫描 `content/scenarios/*` 全部关卡并执行：
1. 五类 JSON 结构完整性与必填字段校验；
2. 跨文件 ID 与版本号引用一致校验；
3. 赛道三赛段连续性、维修区边界及 DRS 区间（含 `startM > endM` 跨起终点线）合法性校验；
4. 初始车手库存、强制干胎规则可行性与 `preTakeoverHistory` 圈数边界校验；
5. 版权许可状态核查（`approved` / `synthetic` 可入公开目录，`pending` 仅限 `pendingScenarios.ts` 研发预览门控）；
6. 输出每个关卡的确定性 `contentHash`（供存档兼容性绑定使用）。

### 步骤 5：注册关卡并验证隔离
- 原创或获准公开分发的关卡注册至 `packages/scenarios/src/registry.ts`；
- 待授权历史原型隔离注册至 `packages/scenarios/src/pendingScenarios.ts`，确保默认 `VITE_ENABLE_PENDING_SCENARIOS=false` 构建严禁打包；
- 运行 `npm run verify` 与 `npm run release:check`。

### 步骤 6：浏览器双端实测与回归
- 在桌面端（`1440×900`）与移动端（`390×844`）核查赛道地图、DRS 绿线与实车开启、双车策略预测、存档恢复与完赛复盘。

## 3. 版本管理与存档兼容规则
- 任一关卡调整赛程、初始发车、规则或校准参数时，必须递增 `scenario.json`（及对应 `circuit.json`/`ruleset.json`）的语义版本号；
- 运行时存档同时绑定 `saveFormatVersion`、`engineVersion`、`scenarioVersion`、`rulesetVersion`、`circuitVersion` 与确定性 `contentHash`；
- 任何不兼容升级均在恢复时触发明确提示，不静默加载错位状态。

## 4. 实测关卡制作成本记录（Sprint 4–6 基线）
| 关卡 | 类型 | 是否改动模拟引擎 | 制作环节与耗时估算 |
|---|---|---|---|
| `syn-riviera-gp-01`（蔚蓝港湾） | 原创合成 20 车 | 否（复用通用引擎） | 配置 + 校准 + 回归约 2–3 小时 |
| `syn-danube-gp-01`（多瑙河谷） | 原创合成 20 车 | 否（复用通用引擎） | 配置 + 接管前胎段 + 校准约 1.5–2 小时 |
| `hist-2022-hungary-01`（2022 匈牙利原型） | 历史原型（`pending` 隔离） | 仅下沉通用参数（零赛事特例） | 离线历史/几何导入 + FIA DRS 校准 + 留出校验约 3–4 小时 |
| 使用 `scenarios:scaffold` + `scenarios:validate` 新增同年代配置关卡 | 配置驱动 | 否（纯 JSON 内容） | 预计 1–2 小时内完成初版并自动通过校验门禁 |
