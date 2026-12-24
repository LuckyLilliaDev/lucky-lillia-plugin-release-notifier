import { readFileSync } from 'node:fs'
import type { Context } from '@luckylillia-dev/plugin-sdk'
import type { Shot } from '@luckylillia-dev/plugin-puppeteer'
import type { Config } from './config.js'
import type { ReleaseNotification } from './diff.js'
import { escapeHtml, renderMarkdown } from './markdown.js'
import type { ChangelogEntry } from './semver.js'

let cachedCoreLogoDataUri: string | undefined
function coreLogoDataUri(): string | undefined {
  if (cachedCoreLogoDataUri !== undefined) return cachedCoreLogoDataUri || undefined
  try {
    const bytes = readFileSync(new URL('../assets/llbot-logo.webp', import.meta.url))
    cachedCoreLogoDataUri = `data:image/webp;base64,${bytes.toString('base64')}`
  } catch {
    cachedCoreLogoDataUri = ''
  }
  return cachedCoreLogoDataUri || undefined
}

const CATEGORY_LABELS: Record<string, string> = {
  protocol: '协议端',
  adapter: '适配器',
  chat: '消息互动',
  tool: '工具',
  service: '依赖组件',
  theme: '主题',
  other: '其他',
}

const STYLE = `
* { margin: 0; padding: 0; box-sizing: border-box; }
body {
  background: #f6f8fa;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Helvetica Neue", sans-serif;
  color: #1f2328;
  -webkit-font-smoothing: antialiased;
}
.card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 18px;
  overflow: hidden;
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.08);
}
.banner {
  height: 6px;
  width: 100%;
}
.banner.core { background: #f472b6; }
.banner.update { background: #f472b6; }
.banner.new { background: #10b981; }

.head {
  padding: 22px 26px 18px;
  border-bottom: 1px solid #eef0f4;
  display: flex;
  align-items: flex-start;
  gap: 16px;
}
.icon-box {
  width: 56px;
  height: 56px;
  border-radius: 14px;
  flex-shrink: 0;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f3f4f6;
  border: 1px solid #e5e7eb;
}
.icon-box.core {
  background: #f472b6;
  border: none;
  color: #ffffff;
  font-size: 24px;
  font-weight: 800;
}
.icon-box.fallback {
  background: #f472b6;
  border: none;
  color: #ffffff;
}
.icon-box img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.icon-box .fallback-svg {
  display: none;
}
.icon-box.fallback .fallback-svg {
  display: block;
}
.head-main {
  flex: 1;
  min-width: 0;
}
.badges {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
}
.badge.core { background: #fce7f3; color: #be185d; }
.badge.update { background: #fce7f3; color: #be185d; }
.badge.new { background: #d1fae5; color: #047857; }
.badge.pre { background: #fef3c7; color: #b45309; }
.badge.cat { background: #f3f4f6; color: #4b5563; }

.title {
  font-size: 22px;
  font-weight: 700;
  color: #111827;
  line-height: 1.3;
  word-break: break-word;
}
.sub {
  margin-top: 6px;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 13px;
  color: #6b7280;
}
.pkg {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  color: #4b5563;
  background: #f3f4f6;
  padding: 2px 7px;
  border-radius: 6px;
  font-size: 12px;
}
.ver-pill {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 13px;
  font-weight: 600;
  color: #db2777;
  background: #fdf2f8;
  border: 1px solid #fbcfe8;
  padding: 2px 9px;
  border-radius: 8px;
}
.ver-pill.new {
  color: #059669;
  background: #ecfdf5;
  border-color: #a7f3d0;
}

.desc {
  padding: 14px 26px 0;
  font-size: 14px;
  line-height: 1.65;
  color: #374151;
}

.body {
  padding: 18px 26px 22px;
}
.section-hint {
  font-size: 12px;
  font-weight: 600;
  color: #6b7280;
  margin-bottom: 12px;
}
.release-block {
  background: #f9fafb;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 14px 18px;
}
.release-block + .release-block {
  margin-top: 12px;
}
.release-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid #edf0f4;
}
.release-ver {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 15px;
  font-weight: 700;
  color: #111827;
}
.release-tag {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 8px;
  border-radius: 999px;
  background: #fce7f3;
  color: #be185d;
}
.release-date {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 12px;
  color: #6b7280;
  margin-left: auto;
}
.empty-note {
  font-size: 14px;
  color: #6b7280;
  background: #f9fafb;
  border: 1px dashed #d1d5db;
  border-radius: 12px;
  padding: 16px 18px;
}

.md {
  font-size: 14px;
  line-height: 1.7;
  color: #1f2328;
  word-break: break-word;
}
.md h1, .md h2, .md h3, .md h4, .md h5, .md h6 {
  font-weight: 700;
  color: #111827;
  margin: 12px 0 6px;
  line-height: 1.4;
}
.md h1:first-child, .md h2:first-child, .md h3:first-child, .md h4:first-child { margin-top: 0; }
.md h1 { font-size: 17px; }
.md h2 { font-size: 16px; }
.md h3 { font-size: 15px; }
.md h4, .md h5, .md h6 { font-size: 14px; }
.md p { margin: 6px 0; }
.md p:first-child { margin-top: 0; }
.md p:last-child { margin-bottom: 0; }
.md ul, .md ol { padding-left: 20px; margin: 6px 0; }
.md ul:first-child, .md ol:first-child { margin-top: 0; }
.md ul:last-child, .md ol:last-child { margin-bottom: 0; }
.md li { margin: 4px 0; }
.md li.task { list-style: none; margin-left: -18px; display: flex; align-items: flex-start; gap: 6px; }
.md .task-box {
  width: 14px; height: 14px; margin-top: 4px; border-radius: 3px;
  border: 1px solid #9ca3af; display: inline-flex; align-items: center; justify-content: center;
  font-size: 10px; font-weight: 700; flex-shrink: 0; color: #ffffff;
}
.md .task-box.done { background: #10b981; border-color: #10b981; }
.md code {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 12.5px;
  background: #f1f5f9;
  color: #be185d;
  padding: 1px 5px;
  border-radius: 5px;
}
.md pre {
  background: #1e293b;
  color: #e2e8f0;
  border-radius: 8px;
  padding: 10px 14px;
  margin: 8px 0;
  overflow-x: hidden;
  white-space: pre-wrap;
  word-break: break-all;
}
.md pre code {
  background: transparent;
  color: inherit;
  padding: 0;
  font-size: 12px;
}
.md blockquote {
  border-left: 3px solid #f472b6;
  background: #fdf2f8;
  padding: 6px 12px;
  margin: 8px 0;
  border-radius: 0 8px 8px 0;
  color: #4b5563;
}
.md a {
  color: #db2777;
  text-decoration: none;
  word-break: break-all;
}
.md hr {
  border: none;
  border-top: 1px solid #e5e7eb;
  margin: 10px 0;
}
.md table {
  width: 100%;
  border-collapse: collapse;
  margin: 8px 0;
  font-size: 13px;
}
.md th, .md td {
  border: 1px solid #e5e7eb;
  padding: 6px 10px;
  text-align: left;
}
.md th { background: #f3f4f6; font-weight: 600; }
.md img {
  max-width: 100%;
  max-height: 420px;
  border-radius: 8px;
  margin: 6px 0;
  display: block;
}

.foot {
  padding: 12px 26px;
  background: #f9fafb;
  border-top: 1px solid #eef0f4;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
  color: #6b7280;
}
.foot-url {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
`

// Lucide Puzzle icon matching LLBot WebUI's default plugin tile icon.
const DEFAULT_PLUGIN_ICON_SVG = '<svg class="fallback-svg" xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z"/></svg>'

function renderIconBox(notification: ReleaseNotification): string {
  if (notification.kind === 'core-update') {
    const logo = coreLogoDataUri()
    if (logo) return `<div class="icon-box"><img src="${logo}" alt="LLBot"/></div>`
    return `<div class="icon-box fallback">${DEFAULT_PLUGIN_ICON_SVG}</div>`
  }
  if (!notification.iconUrl) {
    return `<div class="icon-box fallback">${DEFAULT_PLUGIN_ICON_SVG}</div>`
  }
  const primary = escapeHtml(notification.iconUrl)
  const fallback = notification.fallbackIconUrl ? escapeHtml(notification.fallbackIconUrl) : ''
  const onError = fallback
    ? `if(!this.dataset.fb){this.dataset.fb='1';this.src='${fallback}';}else{this.parentNode.classList.add('fallback');this.remove();}`
    : `this.parentNode.classList.add('fallback');this.remove();`
  return `<div class="icon-box"><img src="${primary}" alt="" referrerpolicy="no-referrer" onerror="${onError}"/>${DEFAULT_PLUGIN_ICON_SVG}</div>`
}

function renderChangelogBlocks(entries: ChangelogEntry[], targetVersion: string): string {
  if (!entries.length) {
    return `<div class="empty-note">该版本暂未提供更新日志。</div>`
  }
  const hint = entries.length > 1
    ? `<div class="section-hint">更新日志（共包含 ${entries.length} 个新版本）</div>`
    : `<div class="section-hint">更新日志</div>`

  const blocks = entries.map(entry => {
    const isLatest = entry.version === targetVersion && entries.length > 1
    return `<div class="release-block">
      <div class="release-head">
        <span class="release-ver">v${escapeHtml(entry.version)}</span>
        ${isLatest ? '<span class="release-tag">最新</span>' : ''}
        ${entry.date ? `<span class="release-date">${escapeHtml(entry.date)}</span>` : ''}
      </div>
      <div class="md">${renderMarkdown(entry.body)}</div>
    </div>`
  }).join('\n')

  return `${hint}\n${blocks}`
}

export function buildCardHtml(notification: ReleaseNotification, width: number): string {
  let bannerClass: string
  let badges: string[]
  let title: string
  let subParts: string[]
  let description = ''
  let footerLeft: string
  let footerUrl: string

  if (notification.kind === 'core-update') {
    bannerClass = 'core'
    badges = ['<span class="badge core">LLBot 更新</span>']
    if (notification.prerelease) badges.push('<span class="badge pre">Pre-release</span>')
    title = `Lucky Lillia Bot v${notification.version}`
    const verText = notification.previousVersion && notification.previousVersion !== notification.version
      ? `v${notification.previousVersion} → v${notification.version}`
      : `v${notification.version}`
    subParts = [`<span class="ver-pill">${escapeHtml(verText)}</span>`]
    if (notification.date) subParts.push(`<span>发布于 ${escapeHtml(notification.date)}</span>`)
    footerLeft = 'LuckyLilliaDev / LuckyLilliaBot'
    footerUrl = notification.url
  } else {
    const isNew = notification.kind === 'plugin-new'
    bannerClass = isNew ? 'new' : 'update'
    badges = [isNew
      ? '<span class="badge new">插件市场 · 新插件上架</span>'
      : '<span class="badge update">插件市场 · 插件更新</span>']
    if (notification.category) {
      const catLabel = CATEGORY_LABELS[notification.category] ?? notification.category
      badges.push(`<span class="badge cat">${escapeHtml(catLabel)}</span>`)
    }
    title = notification.title
    const verText = notification.kind === 'plugin-update' && notification.previousVersion !== notification.version
      ? `v${notification.previousVersion} → v${notification.version}`
      : `v${notification.version}`
    subParts = [
      `<span class="ver-pill ${isNew ? 'new' : ''}">${escapeHtml(verText)}</span>`,
      `<span class="pkg">${escapeHtml(notification.name)}</span>`,
      `<span>作者 ${escapeHtml(notification.author.name)}</span>`,
    ]
    description = notification.description
    footerLeft = 'LuckyLillia 插件市场'
    footerUrl = notification.repository || `https://www.npmjs.com/package/${notification.name}`
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<style>${STYLE}</style>
</head>
<body style="width:${width}px">
  <div class="card">
    <div class="banner ${bannerClass}"></div>
    <div class="head">
      ${renderIconBox(notification)}
      <div class="head-main">
        <div class="badges">${badges.join('')}</div>
        <div class="title">${escapeHtml(title)}</div>
        <div class="sub">${subParts.join('')}</div>
      </div>
    </div>
    ${description ? `<div class="desc">${escapeHtml(description)}</div>` : ''}
    <div class="body">
      ${renderChangelogBlocks(notification.entries, notification.version)}
    </div>
    <div class="foot">
      <span>${escapeHtml(footerLeft)}</span>
      <span class="foot-url">${escapeHtml(footerUrl)}</span>
    </div>
  </div>
</body>
</html>`
}

export async function renderNotificationCard(
  ctx: Context,
  notification: ReleaseNotification,
  config: Pick<Config, 'cardWidth' | 'maxHeight'>,
  signal?: AbortSignal,
): Promise<Shot | undefined> {
  const html = buildCardHtml(notification, config.cardWidth)
  const shot = await ctx.puppeteer.renderHtml(html, {
    width: config.cardWidth + 32,
    maxHeight: config.maxHeight,
    maxBytes: 8 * 1024 * 1024,
    scale: 2,
    selector: '.card',
    padding: 16,
    background: '#f6f8fa',
    pruneBrokenImages: true,
    pruneEmptySelector: '.md',
    signal,
  })
  return shot ?? undefined
}
