# Changelog

## [1.0.0] - 2026-12-24

- 支持通过内置 npm 官方源与国内镜像源自动回退监控 `@luckylillia-dev/luckylillia` 本体发布与 `@luckylillia-dev/market` 插件市场的新增与版本更新
- 支持按 SemVer 多版本比较汇总更新日志，并通过 Puppeteer 渲染 Markdown 更新卡片图片
- 每个本体/插件更新独立发送一张卡片并附带 Release / 仓库链接，渲染失败时自动降级为纯文本推送
- 支持白名单群推送及主人管理指令 `release-check`、`release-preview`
