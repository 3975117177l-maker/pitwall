# Pitwall 跨设备响应式适配评审

2026-12-19 · `review/responsive-devices` · 基线 `a1a1e96`（竞速红与碳黑）

## 设计与架构

- 保留桌面三栏工作台，CSS 宽度达到 1240px 时采用原布局；1366×1024 平板横屏使用三栏，触控输入的关键按键增大。
- 600–1239px 横屏使用计时塔常驻的双栏布局。右侧以地图、对手、策略、电台入口切换，策略内继承双车预测、轮胎曲线、五胎、多停、比赛趋势与胎段图表。局部滚动让短屏保持稳定可操作。窄计时塔仅保留排名、车手、总差、胎及状态，表内滚动至全部车手，点按展开赛段与轮胎详情。
- 横屏双车状态与各自 BOX 独立可见，切换车手后共享现有队内指令、胎种、取消、节奏、ERS、燃油控件。复用同一 BOX 合法条件与命令 API；状态来自原观察数据。短屏浮层固定在可视区域内，较长内容内部滚动；平板触控主要操作 44px，手机横屏因高度约束主按钮 32px、模式控制 30px。
- 竖屏及窄窗口使用现有单栏标签工作台，较宽竖屏减少底部占高。安全区域与动态视口使用 `env()` 和 `100dvh`；现有布局组件在尺寸变化时仍挂载，分析选择、车手 ID 与比赛控制器保持同一实例。预测 Worker 根据真实宽度及策略视图触发，跨布局切换重新评估请求条件。
- 原始 `main` 存在五个暂存的旧 FUI 工程台文件，本次以已提交的红黑基线另建工作树，未纳入旧车辆监控或视觉实验。引擎和赛道数据沿用现有版本。

参考设计：Apple [iPadOS 设计](https://developer.apple.com/design/human-interface-guidelines/designing-for-ipados) 的跨方向、多任务、混合输入原则；[MultiViewer 遥测文档](https://multiviewer.app/docs/getting-started/understanding-telemetry) 的计时、遥测及对比数据分工；[MDN 可视视口](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/CSSOM_view/Viewport_concepts) 与 [安全区 env()](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/env) 的浏览器适配。样式以当前 Pitwall 已有视觉令牌为基础，借鉴触控策略工作台的常驻操作与任务分区原则。

## 文件与运行

- `apps/web/src/styles/responsive-devices.css`：视口、方向、触控、安全区的布局规则。
- `apps/web/src/App.tsx`：媒体查询变化订阅和策略预测请求条件。
- `apps/web/src/components/TimingTower.tsx`：紧凑计时展开的列跨度。
- `apps/web/src/components/DualCarCommands.tsx`：双车短屏 BOX 和共享合法性判断。
- `tests/e2e/responsive-devices.mjs`：12 种视口实际浏览器检查。

```sh
npm ci --prefer-offline --no-audit --no-fund
npm run verify
npm -w apps/web run preview -- --host 127.0.0.1 --port 4220 --strictPort
PITWALL_CHROME_PATH="$HOME/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell" \
PITWALL_SHOTS_DIR=/tmp/pitwall-responsive-shots node tests/e2e/responsive-devices.mjs
```

[本地试玩](http://127.0.0.1:4220/)

## 实际截图

| 视口 | 实际浏览器画面 |
|---|---|
| 手机横屏 | [667×375](responsive-devices/667x375-race.png) · [844×390](responsive-devices/844x390-race.png) · [932×430](responsive-devices/932x430-race.png) |
| 平板横屏 | [1024×768](responsive-devices/1024x768-race.png) · [1194×834](responsive-devices/1194x834-race.png) · [1366×1024](responsive-devices/1366x1024-race.png) |
| 平板竖屏、分屏 | [768×1024](responsive-devices/768x1024-race.png) · [500×850](responsive-devices/500x850-race.png) |
| 电脑 | [1280×720](responsive-devices/1280x720-race.png) · [1440×900](responsive-devices/1440x900-race.png) · [1920×1080](responsive-devices/1920x1080-race.png) |
| 手机竖屏 | [390×844](responsive-devices/390x844-race.png) |
| 操作及入口 | [667×375 选胎](responsive-devices/667x375-tyres.png) · [844×390 设置](responsive-devices/844x390-settings.png) · [1024×768 设置](responsive-devices/1024x768-settings.png) · [横屏大厅](responsive-devices/667x375-lobby.png) · [横屏简报](responsive-devices/667x375-briefing.png) |

## 验证记录

`npm run verify` 通过 TypeScript、模块边界、13 文件 96 项单测、构建及三站场景验证，Vite 有现有大分块提示。浏览器矩阵使用本机 Chromium Headless Shell 与触控仿真，涉及摩纳哥湿地、匈牙利干地。最终结果见下方。

- 12/12 CSS 视口测试通过，零页面及工作区横向溢出、底部指令台位于视口内、零浏览器 console/page error。实际选关与简报、A/B 切换、计时展开、策略预测返回、五胎与多停、图表点按、无线电、选胎浮层、BOX/取消、轮胎节奏、ERS、燃油及队内指令通过。[原始矩阵日志](responsive-devices/browser-results.txt)。
- 844×390 → 390×844 → 844×390 的专项验证保留圈数、暂停状态、选定车手、分析标签、待进站命令及 ERS/燃油模式，恢复存档前后种子一致。[旋转验证日志](responsive-devices/rotation-results.txt)。1024×768 也完成设置、保存、退出和恢复。
- 两种屏幕 20× 推进的本机 Chromium 短时采样平均帧间隔约 16.58ms，最大约 16.8ms，≥250ms 停顿 0；预测完成至少 1 次，采样队列深度 0。此为本机仿真而非 iPad/iPhone 实机 FPS，不代表长期性能。
- 真实统一引擎从即将完赛的确定性存档继续执行，结算在七种视口无横向溢出，返回大厅成功。[结算记录](responsive-devices/settlement-results.txt) · [667×375](responsive-devices/667x375-settlement.png) · [768×1024](responsive-devices/768x1024-settlement.png) · [1024×768](responsive-devices/1024x768-settlement.png)。
- 原有 `sprint6-browser.mjs` 使用独立 Chromium Headless Shell 进程适配器 `/tmp/pitwall-responsive-browser-preload.cjs` 完整通过，包含双场景、存档恢复、完赛分享、重开、键盘与手机交互，0 console/page error。最后 CSS 安全区与短桌面策略滚动微调执行 `npm -w apps/web run build` 成功，1280×720 浏览器专项通过。

额外参考 [F1 Manager 2024 赛事策略指南](https://store.epicgames.com/news/f1-manager-2024-create-a-team-guide?lang=uk) 的赛前计划、比赛过程中策略决策，以及 [F1 Mobile Racing 官方资料](https://www.ea.com/games/battlefield/news/update-20) 的移动设备赛事场景。研究依据为公开资料，未实装第三方客户端。

## 仍需评审

- 手机横屏的 30–32px 紧凑按键是短屏空间取舍，建议实体手机试玩后决定是否进一步调整；Chromium 触控仿真无法验证实际刘海、安全区、系统分屏、Safari 工具栏和真实手指误触率。
- 本地模拟截图中的赛事数据对应具体模拟分支。实体设备长期测试、无障碍评估和正式发布门禁尚未执行。正式部署等待用户确认。
