# ARCHITECTURE — 模块化单体

候选技术：TypeScript、React、Vite、Zustand（仅需时）、SVG/Canvas、ECharts（按需）、Web Worker、IndexedDB、Vitest、Playwright；Python+FastF1 用于离线数据导入。第一版客户端模拟、静态分发；不预设后端、微服务、LLM API 或集群。实际已有仓库时先审查现有结构，不无故迁移。框架版本以初始化时兼容性及锁文件为准。

## 依赖规则
- `simulation` 纯 TypeScript 领域核心，不依赖 DOM、React、浏览器存储、网络或 UI。唯一核心 reducer/事件调度器提交权威状态；子模块读取状态、返回有类型的计算结果/事件提案。禁止环形依赖和共享可变全局状态。
- `contracts` 只放跨边界必需的类型与版本化协议。模块内部类型不无故外露。
- `scenarios` 负责 schema 校验及初始化，将数据转为领域输入，不携带执行代码；`data-import` 为离线工具。
- `strategy-analysis` 在独立快照上预测，独立随机流，不改变正式比赛；`replay` 读取事件及版本信息。
- `web` 通过应用层/Worker adapter 发送命令和读取快照，所有面板使用同一状态版本。UI store 仅保存视图、选择与最新只读快照；不复制为第二个可变比赛状态。
- `infrastructure` 实现存档、Worker 通信与可选统计，领域依赖抽象接口而不是实现。依赖方向由自动检查或明确 lint 规则约束。

## 建议目录（可按实际规模调整）
```
apps/web/src/{pages,features,components,styles,app,worker}
packages/contracts/
packages/simulation/src/{core,pace,tyres,pit,traffic,weather,drivers,rivals,race-control}
packages/{scenarios,strategy-analysis,replay}/
content/{circuits,rulesets,challenges}/
tools/{data-import,calibration,simulation-test}/
tests/
docs/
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

`initialize(scenario,seed)` → state；`dispatch(command)` → 接受/拒绝与原因；`advanceUntil(target/event)` → 新快照和有序领域事件；`snapshot()` → 只读状态；`predict(snapshot,options)` → 预测结果（注明版本与假设）。示例接口，允许 Codex 根据实际实现调整并更新契约。事件含事件ID、模拟时间、状态版本、类型与载荷；命令含ID、目标车手、提交时刻、类型与参数。校验命令幂等及合法性，防止重复点击消耗轮胎。

## 时钟和事件调度
采用全局模拟时间、离散事件（进站入口、赛段完成、超车机会、旗帜变化等），可结合有界小时间步推进位置；各车异步完成赛段，不用领跑者圈数驱动其他车同步跳跃。确定事件同一时刻的排序规则。环境/规则先更新，合法命令与对手根据可知快照作决策，计算自由性能，统一解决交通与资源冲突，最后提交状态与事件。动画插值与模拟解耦。倍率、帧率、预测次数不得影响结果；随机流按模块与事件管理。暂停是应用控制，红旗是赛事状态，不能混为一谈。

## Worker 与性能
Worker 持有唯一引擎实例，主线程传命令并订阅版本化快照；丢弃过时预测，预测设置计算预算、可取消或分批执行，不能卡住命令处理。地图动画允许插值而不回写领域状态。存档包含场景/引擎/schema版本、随机流、待执行命令与事件调度状态；存档不兼容时明确提示重开，不静默恢复错误状态。首次切片可先用同步纯引擎测试，再接 Worker，避免过早优化。

## 可扩展性
相近年代赛事尽量仅新增数据配置。2008加油、2010不同轮胎/赛事规则等可能需要扩展规则或进站模块，不承诺任何关卡都零改代码。每个模型都应具有独立测试与明确输入输出；修改一项机制时验证受影响模块和核心回归。
