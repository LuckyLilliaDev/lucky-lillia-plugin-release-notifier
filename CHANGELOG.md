# Changelog

## [1.0.0] - 2026-12-24

- 支持监控 LLBot 本体 GitHub Release 发布以及 `@luckylillia-dev/market` 插件市场的新增与版本更新
- 支持按 SemVer 多版本比较汇总更新日志，并通过 Puppeteer 渲染 Markdown 更新卡片图片
- 每个插件独立发送一张卡片并附带 Release / 仓库链接，渲染失败时自动降级为纯文本推送
- 新增主人管理指令 `release-check` 与 `release-preview`
