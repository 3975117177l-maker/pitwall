# ARCHITECTURE — 模块化单体

候选技术：TypeScript、React、Vite、Zustand（仅需时）、SVG/Canvas、ECharts（按需）、Web Worker、IndexedDB、Vitest、Playwright；Python+FastF1 用于离线数据导入。第一版客户端模拟、静态分发；不预设后端、微服务、LLM API 或集群。实际已有仓库时先审查现有结构，不无故迁移。框架版本以初始化时兼容性及锁文件为准。

## 依赖规则
- `simulation` 纯 TypeScript 领域核心，不依赖 DOM、React、浏览器存储、网络或 UI。唯一核心 reducer/事件调度器提交权威状态；子模块读取状态、返回有类型的计算结果/事件提案。禁止环形依赖和共享可变全局状态。
- `contracts` 只放跨边界必需的类型与版本化协议。模块内部类型不无故外露。
- `scenarios` 负责 schema 校验及初始化，将数据转为领域输入，不携带执行代码；离线数据工具位于 `tools/data-pipeline/`。
- `strategy-analysis` 只封装可知信息、候选动作、采样、比较及独立随机流，调用 simulation 的推进接口；`replay` 普通回放读取记录事件/快照，需要确定性重演时调用同一推进接口。两者不得另写事件调度、时间步或比赛物理逻辑。simulation 不反向依赖这两个包。
- `web` 通过应用层/Worker adapter 发送命令和读取快照，所有面板使用同一状态版本。UI store 仅保存视图、选择与最新只读快照；不复制为第二个可变比赛状态。
- `infrastructure` 实现存档、Worker 通信与可选统计，领域依赖抽象接口而不是实现。依赖方向由自动检查或明确 lint 规则约束。

## 建议目录（可按实际规模调整）
```
apps/web/src/{pages,features,components,styles,app,worker}
packages/contracts/
packages/simulation/src/{core,pace,tyres,pit,traffic,weather,drivers,rivals,race-control}
packages/{scenarios,strategy-analysis,replay}/
content/scenarios/<scenario-id>/
tools/data-pipeline/{importers,processing,calibration,tests,pyproject.toml}
tools/simulation-test/
tests/
docs/{sprints,adr}/
.github/workflows/
```
不要求空目录或预先创建15个服务；只为实际职责建立模块。

## 核心状态与接口（草案）
```ts
interface RaceState {
  schemaVersion: number;
  revision: number;
  simulationTimeMs: number;
  phase: RacePhase;
  raceClock: RaceClockState;
  localFlags: LocalFlagState[];
  weather: WeatherState;
  track: TrackState;
  cars: CarState[];
  pitResources: PitResourceState;
  pendingCommands: RaceCommand[];
  rngState: RandomStreamState;
}
```
CarState 至少含 driverId、completedLaps、path（赛道/维修区）、路径位置、赛段计时、轮胎套组状态、节奏、状态。排名以进度、计时点、完赛/退赛与规则确定，不等于地图坐标排序。圈差、前车差、领先者差明确区分。

simulation 导出纯领域推进接口，示意：`initialize(scenario,seed)` → state；`step(state,input)` → 新状态与有序事件；`advanceUntil(state,target,input)` → 区间推进结果（内部复用 step/唯一事件调度器）。所有影响确定性的输入，包括随机流、待执行事件、命令时刻、外部事件来源和规则/内容版本，须显式传入或保存在快照中，不读取系统时间、全局随机数或可变外部状态，不修改输入快照。应用层可封装 `dispatch(command)`、`snapshot()`；strategy-analysis 提供 `predict(observation,options)`，基于可知观测构造独立模拟分支。示例接口，允许研发工具根据实际实现调整并更新契约。事件含事件ID、模拟时间、状态版本、类型与载荷；命令含ID、目标车手、提交时刻、类型与参数。校验命令幂等及合法性，防止重复点击消耗轮胎。

## 时钟和事件调度
采用全局模拟时间、离散事件（进站入口、赛段完成、超车机会、旗帜变化等），可结合有界小时间步推进位置；各车异步完成赛段，不用领跑者圈数驱动其他车同步跳跃。确定事件同一时刻的排序规则。环境/规则先更新，合法命令与对手根据可知快照作决策，计算自由性能，统一解决交通与资源冲突，最后提交状态与事件。动画插值与模拟解耦。倍率、帧率、预测次数不得影响结果；随机流按模块与事件管理。暂停是应用控制，红旗是赛事状态，不能混为一谈。

## Worker 与性能
Worker 持有唯一引擎实例，主线程传命令并订阅版本化快照；丢弃过时预测，预测设置计算预算、可取消或分批执行，不能卡住命令处理。地图动画允许插值而不回写领域状态。存档包含场景/引擎/schema版本、随机流、待执行命令与事件调度状态；存档不兼容时明确提示重开，不静默恢复错误状态。首次切片可先用同步纯引擎测试，再接 Worker，避免过早优化。

## 可扩展性
相近年代赛事尽量仅新增数据配置。2008加油、2010不同轮胎/赛事规则等可能需要扩展规则或进站模块，不承诺任何关卡都零改代码。每个模型都应具有独立测试与明确输入输出；修改一项机制时验证受影响模块和核心回归。

## V0.3 多关卡与早期技术风险（批准的扩展）
保持模块化单体、浏览器本地模拟及唯一状态。以下为职责边界，不要求建立独立服务或空模块。
- 规则引擎：以版本化规则及能力标识约束合法命令、赛时、超车、旗帜、维修区与完赛；Sprint 0 定义最小边界，Sprint 1 实现必要状态转移和局部旗帜/全局阶段区分，具体赛事行为逐步实现。不要用赛事ID决定规则。
- 事件调度器：唯一模拟时钟，按事件时刻、明确优先级及稳定序号处理并发事件；命令执行窗口和赛事控制共用时基。赛车可异步经过赛段，预留安全车、红旗、计时暂停与重启接口；不提前实现所有规则。
- 观测层：权威 RaceState 仅供引擎与内部诊断，面向玩家/对手/工程师的视图由观测接口生成（可知字段、观测时间、估算与延迟）；从 Sprint 1 验证隐藏未来天气、未公开对手命令、隐藏参数及真实未来轨迹。预测使用可知信息和独立状态/随机流，不得读取真实未来输入；正式模拟仍可消费按时到达的外部事件。客户端不能提供防作弊安全保证，观测隔离仅保证正常游戏行为；可信排行榜未来另设计。
- 模拟诊断器：先提供结构化事件日志（事件ID、命令ID、模拟时刻、状态版本、原因、关键前后变化、必要时决策评分/随机事件标识），内部可回放定位排名、进站与交通变化；不要求首发可视化调试后台。调试数据不进入玩家决策视图。
- 参数校准工具：从获准的样本增量拟合，保存来源、误差、参数版本和适用范围；Sprint 1 起验证样本契约，随模型迭代校准，Sprint 6 完善生产工具。
- CI：首轮建立仓库自动构建、类型检查、核心测试、可执行依赖边界检查；逐步纳入双场景回归和浏览器测试。最小权限、不上传未经授权数据、凭据或私人信息。

### 赛事内容包契约
五类逻辑 schema 保持独立：Circuit（含布局版本）、Season（车队/赛车/轮胎规格基准）、Driver（按赛季及适用条件）、Ruleset（规则及能力版本）、Scenario（每场/每个接管情景的配置、来源与校准）。初期物理文件聚合于 `content/scenarios/<scenario-id>/`，例如 scenario.json、circuit.json、season.json、drivers.json、ruleset.json；仅在真实复用发生且校验器支持版本化引用后，按需抽取共享实体，不提前建立五个平行目录。引用的实体 ID/版本不依赖物理路径，加载器统一解析并拒绝冲突/缺失引用。由 scenario loader 解析版本化引用、校验 schema、依赖版本及必需能力，将统一输入交给引擎；遇到不支持的规则明确拒绝加载，不静默降级。比赛特定基础速度、天气等用场景覆盖量，不能修改共享源对象。关卡切换初始化独立状态、随机流与待执行事件；存档绑定场景、内容依赖、引擎版本和随机状态。可以先用简单 JSON/TypeScript schema，不必建设插件市场或独立服务。
通用模块不得根据 Monaco/Ferrari/车手名称或关卡ID走特殊分支。新增同年代、已支持能力内的关卡应只增加/调整内容及对应校准测试，不修改核心算法；新机制是例外，须以通用能力扩展并回归旧关卡。Sprint 1 双合成场景（湿地街道＋干地高速）必须共用引擎，后续每新增机制同时验证适用的两场景；正式第二场在 Sprint 5 验证生产成本及内容化边界。

## V0.4 模拟推进与回放边界
正式比赛、预测和确定性重演复用同一版本的 simulation 核心。正式比赛使用权威状态及到时可用的真实/合成外部事件；预测从 observation 和明确假设建立独立完整分支（不直接复制包含未来事件或隐藏参数的权威快照），随机流独立，执行预算及取消在调用层控制；普通回放只消费带版本的已记录事件/快照，重演才使用同版本内核、初态、种子及外部输入/命令日志。不同引擎版本不保证重算一致；历史普通回放优先读取记录，不用新模型覆盖旧结果。测试验证 step 与区间推进一致、同一显式输入下各调用方使用相同规则且不会改变源状态，禁止通过预测次数或渲染帧率改变正式结果。

## V0.4 离线工具边界
Python 数据导入、清洗和校准位于 tools/data-pipeline，独立 pyproject.toml/虚拟环境（需要时创建），不纳入 TypeScript workspace、不成为浏览器运行依赖。原始赛事数据、FastF1 下载缓存、虚拟环境及临时输出放在该工具的本地忽略目录（如 raw/、cache/、output/、.venv/），通过根 .gitignore 排除。仅符合数据契约、经过校验、明确有分发权的产物才可进入 content；不得通过 CI artifact、日志或 Git 提交泄露受限数据。批量模拟工具在 tools/simulation-test，调用统一模拟核心，避免 Python 重写正式比赛推进算法。
