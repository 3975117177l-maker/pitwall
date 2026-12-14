# Pitwall 赛事流程与菜单改版

## 参考研究

本轮基于官方预告、手册、入门说明和更新记录。参考资料用于判断信息优先级、操作归属与反馈方式，Pitwall 使用自己的版式、文案和视觉资产。

| 可观察的设计 | Pitwall 的设计决定 | 参考 |
| --- | --- | --- |
| Race Replay 把赛中关键时点交给玩家。 | 大厅卡片先给出接管圈及抉择，简报再呈现车况、规则和目标，交接面板沿用同一圈数。 | [F1 Manager 2024 · 官方预告](https://www.formula1.com/en/latest/article/watch-f1-manager-2024-gameplay-trailer-revealed-as-launch-date-is-announced.6xvEXndQzYZOJLnSH0LkMq) |
| 发车前集中展示赛道条件与圈数，赛中显示比赛进度及地图。 | 简报集中放置发车前决策，比赛顶栏突出圈数、赛时和旗况，详细车况继续在比赛面板读取。 | [Gran Turismo 7 · Quick Menu](https://www.gran-turismo.com/ie/gt7/manual/race/01)、[比赛 HUD](https://www.gran-turismo.com/us/gt7/manual/race/04) |
| 首次设置可单独调整驾驶辅助，生涯流程从练习过渡至发车。 | 设置和暂停共享菜单结构。默认播放速度、策略辅助与关键事件暂停都有明确的当前值。 | [Forza Motorsport · 官方快速入门](https://support.forza.net/hc/en-us/articles/21424324412051-Forza-Motorsport-Quick-Start-Guide) |
| HUD 元素可以独立切换，部分选项依游戏状态可用。 | 移除顶栏重复的双车名次，保留旗况、DRS 和当下可操作的播放按钮。状态由文本和颜色共同表达。 | [EA SPORTS F1 25 · 无障碍说明](https://www.ea.com/games/f1/f1-25/accessibility) |
| 浏览器内可同时读计时、赛事旗帜并执行车队指令。 | 高优先级赛况常驻顶栏，保存和退出收进暂停菜单，计时塔保留 20 个车位。 | [iGP Manager · 浏览器赛事介绍](https://igpmanager.com/news-article/3/introducing-igp-manager)、[实时计时更新](https://igpmanager.com/news-article/14/q1-patch-release-notes) |
| 原生对话框可以在顶层完成入场及退场，浏览器管理模态焦点。 | 暂停与设置使用原生 `dialog`，支持 Esc、键盘焦点回归及减少动态效果。 | [Chrome · 原生浮层动效指南](https://developer.chrome.com/docs/modern-web-guidance/guides/ui-behaviors/animate-to-from-top-layer) |

## 布局与交互

- 基底用黑曜石 `#0d0e10` 与石墨 `#15171b`，细边框用 `#303137`，主操作和斜体计时数字用暖金 `#f5d565`，赛况警告沿用 `#eab308`。绿旗、DRS、危险动作保留各自语义色。按钮按压位移 1px，交互状态带可见焦点描边。
- 桌面大厅由页眉、介绍、可选续赛条和弹性卡片区消耗实际可用高度。卡片的图片区根据卡片高度裁切，两张用户照片使用原文件。窄屏按自然文档流堆叠，整卡和 CTA 接受触控。
- 简报保留接管数据和双车目标。工作台的左区为菜单、赛事名和保存状态，中区为斜体等宽圈数、净赛时、适用时的比赛总窗口倒计时及旗况，右区为策略辅助、关键暂停、播放和倍速。顶栏桌面维持单行。
- 暂停菜单顶部同时显示赛事、圈数、双车名次、模式和种子。退出菜单并保持暂停与继续播放采用独立入口。手动保存显示本地时间，存储失败时保留当前比赛以便重试。重开需要选择同种子或新种子，放弃需要确认。设置返回时恢复暂停菜单。
- 比赛切入、续赛和重开使用同一交接。控制器完成 `initialize` 或 `restoreFromSaveEnvelope` 后挂载工作台，发送带比赛代号和代际编号的 `INIT_META`。预测 Worker 缓存静态元数据后回传匹配的 `META_READY`。工作台挂载后的两次 `requestAnimationFrame` 给浏览器至少一个绘制机会。两项就绪后同步启用工作台、推进比赛并淡出交接层。关闭预测时仅等待画面。Worker 无法创建、报错或启动后 2000ms 仍无确认时使用现有本地主线程预测回退。常规进赛没有固定等待时间。
- 手动保存、自动保存和清档按单一存档槽顺序执行。存档快照在操作发起时采集，放弃或完赛时先等待已排队的写入，再核对赛事与种子后清除对应存档。

## 动效

| CSS 变量 | 时长 | 用途 |
| --- | --- | --- |
| `--race-scene` | 240ms | 大厅、简报和结算的内容淡入，竖向位移 6–8px，图片悬停略微推近。 |
| `--race-overlay` | 180ms | 原生菜单淡入淡出、最多 8px 位移和 0.7% 缩放，交接面板入场位移 5px，交接层就绪后淡出。 |
| `--race-press` | 120ms | 边框、按钮按压及高亮状态反馈。 |
| `--race-ease` | `cubic-bezier(.22, .78, .22, 1)` | 快速响应，接近终点时缓慢稳定。 |

`prefers-reduced-motion: reduce` 将上述时长设为零并去除主动位移，比赛交接继续遵循相同就绪条件。

## 代码入口

- `App.tsx` 保留控制器调用路径，统一处理进赛握手、暂停导航和存档操作。
- `predictionWorker.ts` 的 `INIT_META`、`META_READY` 和 `PREDICTION` 通过比赛代际配对，预测队列继续维持单在途与单可替换待发项。
- `RaceDialog.tsx`、`RaceLaunchOverlay.tsx`、`race-entry.css` 与 `pitwall.css` 提供菜单、交接及跨场景视觉。
- `tests/e2e/sprint6-browser.mjs` 独立截住真实 Worker 的确认消息与浏览器动画帧，分别验证每一道就绪条件，并模拟预测 Worker 无响应和两种存储后端同时拒写。

## 验证记录

`npm run verify` 退出码 0。类型检查、模块边界、11 个测试文件中的 85 项测试、生产构建和两场授权赛事校验通过。Vite 提示主 JS 包超过默认 500 kB 提醒阈值，本次构建为 821.20 kB。

`node tests/e2e/sprint6-browser.mjs` 退出码 0，使用本机 Google Chrome 158.0.8127.108。控制台错误和页面错误均为零。匈牙利从第 39/70 圈及原有赛钟恢复，同一局继续至冲线并导出 SVG。持续比赛用例仅将测试浏览器里的 20x 播放定时器间隔从 100ms 缩短至 20ms，继续使用真实控制器推进。单独的 20x 正常定时器采样中，预测队列最大深度为 1，最后一次采样步进为 2.7ms。

| Chrome 视口 | 大厅无档 `scrollHeight` | 大厅有档 `scrollHeight` |
| --- | ---: | ---: |
| 1280×720 | 720 | 720 |
| 1366×768 | 768 | 768 |
| 1440×900 | 900 | 900 |
| 1920×1080 | 1080 | 1080 |

两站 1440×900 工作台均为 `scrollHeight=900`，P1–P20 全部可见。计时塔 P20 行下沿为 618.125px，滚动容器裁切下沿为 621px。顶栏圈数主数字 34px，菜单按钮高 34px，旧双车名次芯片及独立存档按钮数量均为 0。390×844 触控模拟的大堂与比赛工作台均为 `scrollWidth=390`，也检查了有档大厅、简报和暂停菜单的横向溢出。

八张流程截图在以下目录，已逐张目视检查照片构图、首屏操作、顶栏圈数、计时塔末行和菜单布局。

```text
/Users/ccy/.gemini/antigravity/brain/192b87dc-2de6-4fdd-99d9-ed73673dc334/scratch/
  ux-lobby-1280x720.png
  ux-lobby-save-1280x720.png
  ux-lobby-1440x900.png
  ux-briefing-1440x900.png
  ux-pitwall-topbar-1440x900.png
  ux-pause-menu-1440x900.png
  ux-settings-modal-1440x900.png
  ux-lobby-mobile-390x844.png
```

`node tests/e2e/v05-drs-map-browser.mjs` 退出码 0。摩纳哥和匈牙利都实测观察到我方及对手 DRS 开启和关闭，区段外激活与亮标缺失均为零，控制台和页面错误均为零。该脚本在同一目录生成两站的 `v05-drs-*-desktop-active.png` 和 `v05-drs-*-map-active.png`。

工作内容保留在本地 `main` 工作区，基线为 `fd2e301`。最终美术验收、`npm run release:check`、`PROJECT_STATUS.md` 交接与提交推送由 Antigravity 接手。
