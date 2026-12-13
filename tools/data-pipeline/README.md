# tools/data-pipeline — 离线 Python 数据工具边界

本目录遵循 Pitwall V0.4（ADR-0003）边界规范：
1. 与根 `package.json` 的 TypeScript/npm workspaces **完全隔离**，不作为浏览器运行时依赖。
2. 原始赛事下载、FastF1 缓存、临时输出与虚拟环境（`raw/`、`cache/`、`output/`、`tmp/`、`.venv/`）均已被根 `.gitignore` 忽略，**严禁提交到仓库**。
3. 未经授权或未通过契约校验的数据不得写入 `content/scenarios/`。
