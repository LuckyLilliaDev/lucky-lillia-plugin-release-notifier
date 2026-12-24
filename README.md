# @luckylillia-dev/plugin-release-notifier

监控 LuckyLillia Bot 本体发布及插件市场的新增/更新，将 Markdown 更新日志渲染成卡片图片并附带链接推送到指定群聊。

## 功能

- **LLBot 本体更新监控**：定时检查 `LuckyLilliaDev/LuckyLilliaBot` 最新 Release，支持跨版本汇总多条更新日志。
- **插件市场监控**：定时拉取 `@luckylillia-dev/market` 目录与 `changelogs.json`，检测新插件上架与已有插件更新，每个插件独立渲染一张卡片并附带仓库链接。
- **Markdown 卡片图片**：通过 `@luckylillia-dev/plugin-puppeteer` 渲染标题、列表、任务项、代码块、引用、表格和插件图标（支持 CNB / GitHub 图标 CDN 自动回退）。
- **主人指令**：
  - `release-check`（别名：`检查更新播报`）：立即手动检查一次更新
  - `release-preview [core|插件名]`（别名：`预览更新卡片`）：在当前会话预览最新本体或指定插件的播报卡片
