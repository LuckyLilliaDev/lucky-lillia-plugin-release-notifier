import { h, type Bot, type Context } from '@luckylillia-dev/plugin-sdk'
import type { Shot } from '@luckylillia-dev/plugin-puppeteer'
import type { ReleaseNotification } from './diff.js'

export interface ParsedTarget {
  raw: string
  platform?: string
  selfId?: string
  channelId: string
}

/**
 * Parse a configured push target:
 * - `123456789` -> any online bot, channel `123456789`
 * - `ntqq:123456789` -> bots on platform `ntqq`, channel `123456789`
 * - `ntqq:10001:123456789` -> bot with platform `ntqq` and selfId `10001`, channel `123456789`
 */
export function parseTarget(raw: string): ParsedTarget | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  const parts = trimmed.split(':')
  if (parts.length === 1) {
    return { raw: trimmed, channelId: parts[0] }
  }
  if (parts.length === 2 && parts[0] && parts[1]) {
    return { raw: trimmed, platform: parts[0], channelId: parts[1] }
  }
  if (parts.length >= 3 && parts[0] && parts[1]) {
    const channelId = parts.slice(2).join(':')
    if (channelId) {
      return { raw: trimmed, platform: parts[0], selfId: parts[1], channelId }
    }
  }
  return undefined
}

export function notificationUrl(notification: ReleaseNotification): string {
  if (notification.kind === 'core-update') return notification.url
  return notification.repository || `https://www.npmjs.com/package/${notification.name}`
}

export function formatLinkCaption(notification: ReleaseNotification): string {
  const url = notificationUrl(notification)
  if (notification.kind === 'core-update') {
    return `LLBot 已发布 v${notification.version}\n${url}`
  }
  if (notification.kind === 'plugin-new') {
    return `新插件上架：${notification.title}（${notification.name} v${notification.version}）\n${url}`
  }
  return `插件更新：${notification.title} v${notification.previousVersion} → v${notification.version}\n${url}`
}

export function formatFallbackText(notification: ReleaseNotification): string {
  const head = formatLinkCaption(notification)
  if (!notification.entries.length) return head
  const notes = notification.entries
    .map(entry => {
      const snippet = entry.body.length > 600 ? `${entry.body.slice(0, 599).trimEnd()}…` : entry.body
      return `v${entry.version}${entry.date ? ` (${entry.date})` : ''}:\n${snippet}`
    })
    .join('\n\n')
  return `${head}\n\n${notes}`
}

export function buildNotificationMessage(notification: ReleaseNotification, shot?: Shot): h.Fragment {
  if (shot) {
    return [
      h.image(shot.buffer, 'image/png'),
      h.text(`\n${formatLinkCaption(notification)}`),
    ]
  }
  return h.text(formatFallbackText(notification))
}

function normalizePlatform(raw?: string): string | undefined {
  if (!raw) return undefined
  const lower = raw.trim().toLowerCase()
  return lower === 'onebot' ? 'ntqq' : lower
}

function matchBots(ctx: Context, target: ParsedTarget): Bot[] {
  const all = [...ctx.bots]
  // Satori Universal.Status.ONLINE === 1
  const online = all.filter(bot => bot.status === 1)
  const candidates = online.length ? online : all
  const wantedPlatform = normalizePlatform(target.platform)
  return candidates.filter(bot => {
    if (wantedPlatform && normalizePlatform(bot.platform) !== wantedPlatform) return false
    if (target.selfId && bot.selfId !== target.selfId) return false
    return true
  })
}

export async function broadcastNotification(
  ctx: Context,
  targets: string[],
  notification: ReleaseNotification,
  shot: Shot | undefined,
  loggerName: string,
): Promise<{ sent: number; failed: number; errors: string[] }> {
  const logger = ctx.logger(loggerName)
  const message = buildNotificationMessage(notification, shot)
  let sent = 0
  let failed = 0
  const errors: string[] = []

  for (const rawTarget of targets) {
    const target = parseTarget(rawTarget)
    if (!target) {
      const msg = `无效推送目标配置：${rawTarget}`
      logger.warn(msg)
      errors.push(msg)
      continue
    }
    const bots = matchBots(ctx, target)
    if (!bots.length) {
      const msg = `目标 ${target.raw} 没有可用的在线 Bot 实例`
      logger.warn(msg)
      errors.push(msg)
      failed++
      continue
    }
    for (const bot of bots) {
      try {
        await bot.sendMessage(target.channelId, message)
        sent++
      } catch (error) {
        failed++
        const reason = error instanceof Error ? error.message : String(error)
        errors.push(`${target.channelId}（${bot.sid}）：${reason}`)
        logger.warn('推送更新通知到 %s（%s）失败：%s', target.channelId, bot.sid, reason)
      }
    }
  }
  return { sent, failed, errors }
}
