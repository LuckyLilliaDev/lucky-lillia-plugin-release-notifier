# Changelog

## [1.0.1] - 2026-12-24

- 移除多余的 `release-check` 和 `release-preview` 聊天指令，仅保留后台定时监控和 WebUI 推送测试按钮

## [1.0.0] - 2026-12-24

- 支持通过内置 npm 官方源与国内镜像源自动回退监控 LLBot 发布与插件市场的新增和版本更新
- 支持按 SemVer 多版本比较汇总更新日志，并通过 Puppeteer 渲染 Markdown 更新卡片图片
- 每次 LLBot 或插件更新独立发送一张卡片并附带 Release / 仓库链接，渲染失败时自动降级为纯文本推送
- 支持白名单群推送、WebUI 推送测试按钮及主人管理指令 `release-check`、`release-preview`
