# Pitwall 大厅与赛前简报改版

## 参考研究

| 参考 | 公开资料中的设计 | Pitwall 的取舍 |
| --- | --- | --- |
| [F1 Manager 2024 · Formula 1 官方介绍](https://www.formula1.com/en/latest/article/watch-f1-manager-2024-gameplay-trailer-revealed-as-launch-date-is-announced.6xvEXndQzYZOJLnSH0LkMq) | Race Replay 把玩家投放到比赛情境中，策略规划与转播式赛车画面共同建立代入感。 | 用接管圈与当下的换胎难题定义赛事，保留双车的轮胎状态与完赛目标。 |
| [Gran Turismo 7 · World Circuits 手册](https://www.gran-turismo.com/gb/gt7/manual/worldcircuit/02) | 以赛事图块作为入口，选中赛事即进入相应流程。 | 把两个并列的赛事图块放在首屏，每张整卡直达简报，省去独立选关页。 |
| [Forza Motorsport · 官方快速入门](https://support.forza.net/hc/en-us/articles/21424324412051-Forza-Motorsport-Quick-Start-Guide) | 赛道、天气与时间段让不同赛事具备清晰身份，驾驶辅助设置有独立入口。 | 让港湾水雾与亨格罗宁阴天区分赛事，通用设置集中在顶栏，本局辅助模式贴近发车动作。 |
| [EA SPORTS F1 24 · 操控专题](https://forums.ea.com/discussions/f1-24-general-discussion-en/get-to-grips-with-ea-sports%E2%84%A2-dynamic-handling-in-f1%C2%AE-24/8361600) | 公开机制介绍把赛道条件、胎温和轮胎磨损连到可感知的比赛结果。 | 用短句提出湿转干时机或低温硬胎升温的抉择，随后呈现赛况数字和胎耗。 |

## 视觉与交互

- 深石墨底色、暖黄色操作强调和斜切的 PITWALL 字标形成独立品牌。保留指定原创赛车图的完整横向叙事，大厅以同尺寸画框并排对比。暗部渐变承托卡片标题，焦点及悬停仅做轻微推近，并遵循减少动态效果偏好。参考作品的界面及素材均未引入。
- 大厅保留设置、赛事图块和有条件出现的续赛条。续赛条展示比赛名称、圈数与双车位次。旧档提示以可执行的中文说明呈现。
- 简报先呈现赛事转折，再说明接管进度、路况、预计进站损失、双车胎耗和目标。把模式与发车按钮放在同一操作区。桌面双栏，手机纵向阅读。
- 赛事专属编辑文字与图片放在 Web 展示层。数值和目标依然来自版本化关卡，图片是场景插画，胎耗和进站损失沿用模拟估算。摩纳哥剩余圈数按原定赛程计算，受比赛时限约束。
- 大厅统一接收暂停、简报、结算的返回动作。既有漏斗分别保留首页和赛事列表曝光，统一显示大厅时同时记录两者。存档格式、确定性还原与赛事模拟沿用 Sprint 6 接口。按此次交接要求，Git 提交和发布门禁由 Antigravity 执行。

## 验证记录

- `npm run verify` 退出码 0。11 个测试文件、85 项测试及两场赛事内容校验通过。
- `node tests/e2e/sprint6-browser.mjs` 退出码 0。真实 Chrome 覆盖键盘选赛、暂停菜单、切换赛事、保存后刷新续赛、旧档拦截、结算及 SVG 战报导出。匈牙利存档从第 39/70 圈恢复。桌面和手机无控制台错误、页面错误或横向溢出。人工检查六张截图，并复测桌面首屏和手机摩纳哥主按钮边界。
- `node tests/e2e/v05-drs-map-browser.mjs` 退出码 0。两场赛事中我方和对手均实测触发 DRS 开关，地图区域及亮标零错配。
