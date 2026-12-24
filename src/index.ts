import { readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Context, Session } from '@luckylillia-dev/plugin-sdk'
import type {} from '@luckylillia-dev/plugin-puppeteer'
import { Config } from './config.js'
import { renderNotificationCard } from './card.js'
import {
  applyNotificationToState,
  buildCorePreview,
  buildPluginPreview,
  diffCoreReleases,
  diffMarketSnapshot,
  EMPTY_STATE,
  normalizeState,
  type NotifierState,
  type ReleaseNotification,
} from './diff.js'
import { broadcastNotification, sendPreviewToSession } from './sender.js'
import { fetchCoreReleases, fetchMarketSnapshot, type CoreRelease, type MarketSnapshot } from './sources.js'
import { registerTestRoute, runMockedPushTest, type TestPushKind, type TestPushResult } from './testRoute.js'

export { Config }
export { buildCardHtml, renderNotificationCard } from './card.js'
export {
  applyNotificationToState,
  buildCorePreview,
  buildPluginPreview,
  diffCoreReleases,
  diffMarketSnapshot,
  normalizeState,
  type NotifierState,
  type ReleaseNotification,
} from './diff.js'
export { escapeHtml, renderMarkdown } from './markdown.js'
export { compareSemver, filterNewerChangelogs, normalizeSemver, type ChangelogEntry } from './semver.js'
export { buildNotificationMessage, formatFallbackText, formatLinkCaption, parseTarget } from './sender.js'
export {
  CORE_PACKAGE,
  CORE_REPO,
  DEFAULT_REGISTRIES,
  fetchCoreReleases,
  fetchMarketSnapshot,
  MARKET_PACKAGE,
  parseCoreChangelogText,
  parseCoreTarball,
  parseMarketTarball,
  resolvePluginIconUrls,
  type CoreRelease,
  type MarketPluginEntry,
  type MarketSnapshot,
} from './sources.js'
export { registerTestRoute, runMockedPushTest, type TestPushKind, type TestPushResult } from './testRoute.js'

export const name = 'release-notifier'
export const inject = ['bots', 'commands', 'std:http', 'std:timer', 'puppeteer']

const STATE_FILE = 'state.json'
const INITIAL_DELAY_MS = 15_000

export interface CheckSummary {
  initialized: boolean
  detected: number
  sentCards: number
  failedCards: number
  errors: string[]
}

function waitMs(ctx: Context, ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve()
  return new Promise(resolve => {
    const onAbort = () => {
      cancel()
      resolve()
    }
    const cancel = ctx.std.timer.setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export function apply(ctx: Context, config: Config): void {
  const logger = ctx.logger(name)
  const controller = new AbortController()
  const { signal } = controller
  let runningCheck: Promise<CheckSummary> | null = null

  registerTestRoute(ctx, () => config, name, signal)

  async function statePath(): Promise<string> {
    return path.join(await ctx.storage.dir('global'), STATE_FILE)
  }

  async function loadState(): Promise<NotifierState> {
    try {
      const file = await statePath()
      const text = await readFile(file, 'utf8')
      return normalizeState(JSON.parse(text))
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        logger.warn('读取监控状态失败，将重新初始化基线：%s', error instanceof Error ? error.message : String(error))
      }
      return { ...EMPTY_STATE, plugins: {} }
    }
  }

  async function saveState(state: NotifierState): Promise<void> {
    const file = await statePath()
    const tmp = `${file}.tmp`
    await writeFile(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
    await rename(tmp, file)
  }

  async function deliverCard(notification: ReleaseNotification): Promise<boolean> {
    let shot
    try {
      shot = await renderNotificationCard(ctx, notification, config, signal)
    } catch (error) {
      if (signal.aborted) return false
      logger.warn(
        '渲染更新卡片失败，降级为纯文本推送：%s',
        error instanceof Error ? error.message : String(error),
      )
    }
    if (signal.aborted) return false
    const { sent } = await broadcastNotification(ctx, config.targets, notification, shot, name)
    return sent > 0
  }

  async function runCheck(): Promise<CheckSummary> {
    if (runningCheck) return runningCheck
    const task = (async (): Promise<CheckSummary> => {
      const summary: CheckSummary = {
        initialized: false,
        detected: 0,
        sentCards: 0,
        failedCards: 0,
        errors: [],
      }
      if (signal.aborted) return summary

      let state = await loadState()
      let stateChanged = false
      const pending: ReleaseNotification[] = []

      if (config.watchCore) {
        try {
          const releases = await fetchCoreReleases(ctx, config, {
            signal,
            knownVersion: state.coreInitialized ? state.coreVersion : undefined,
          })
          if (releases) {
            const diff = diffCoreReleases(state, releases)
            if (diff.baselineState) {
              state = { ...state, ...diff.baselineState }
              stateChanged = true
              summary.initialized = true
            } else if (diff.notification) {
              pending.push(diff.notification)
            }
          }
        } catch (error) {
          if (!signal.aborted) {
            const msg = `检查 LLBot 本体更新失败：${error instanceof Error ? error.message : String(error)}`
            summary.errors.push(msg)
            logger.warn(msg)
          }
        }
      }

      let marketSnapshot: MarketSnapshot | undefined
      if (config.watchMarketUpdates || config.watchMarketNew) {
        try {
          marketSnapshot = await fetchMarketSnapshot(ctx, {
            signal,
            knownCatalogVersion: state.marketInitialized ? state.marketCatalogVersion : undefined,
          })
          if (marketSnapshot) {
            const diff = diffMarketSnapshot(state, marketSnapshot, config)
            if (diff.baselineState) {
              state = { ...state, ...diff.baselineState }
              stateChanged = true
              summary.initialized = true
            } else {
              if (diff.prunedPlugins) {
                state = { ...state, plugins: diff.prunedPlugins }
                stateChanged = true
              }
              if (!diff.notifications.length && state.marketCatalogVersion !== marketSnapshot.catalogVersion) {
                state = { ...state, marketCatalogVersion: marketSnapshot.catalogVersion }
                stateChanged = true
              }
              pending.push(...diff.notifications)
            }
          }
        } catch (error) {
          if (!signal.aborted) {
            const msg = `检查插件市场更新失败：${error instanceof Error ? error.message : String(error)}`
            summary.errors.push(msg)
            logger.warn(msg)
          }
        }
      }

      summary.detected = pending.length

      if (stateChanged && !pending.length) {
        await saveState(state)
      }

      if (!pending.length || signal.aborted) {
        return summary
      }

      const targets = config.targets.map(item => item.trim()).filter(Boolean)
      if (!targets.length) {
        logger.info('检测到 %d 条更新，但尚未配置推送目标群（targets），暂不推进基线版本', pending.length)
        if (stateChanged) await saveState(state)
        return summary
      }

      for (let i = 0; i < pending.length; i++) {
        if (signal.aborted) break
        const item = pending[i]
        const delivered = await deliverCard(item)
        if (delivered) {
          summary.sentCards++
          state = applyNotificationToState(state, item)
          await saveState(state)
        } else {
          summary.failedCards++
        }
        if (i + 1 < pending.length && config.sendDelayMs > 0) {
          await waitMs(ctx, config.sendDelayMs, signal)
        }
      }

      if (marketSnapshot && summary.failedCards === 0 && state.marketCatalogVersion !== marketSnapshot.catalogVersion) {
        state = { ...state, marketCatalogVersion: marketSnapshot.catalogVersion }
        await saveState(state)
      }

      return summary
    })()

    runningCheck = task
    try {
      return await task
    } finally {
      if (runningCheck === task) runningCheck = null
    }
  }

  // Schedule periodic checks after a short startup grace period so bots finish connecting.
  let intervalCancel: (() => void) | undefined
  const startupCancel = ctx.std.timer.setTimeout(() => {
    void runCheck()
    const intervalMs = Math.max(1, config.intervalMinutes) * 60_000
    intervalCancel = ctx.std.timer.setInterval(() => {
      void runCheck()
    }, intervalMs)
  }, INITIAL_DELAY_MS)

  ctx.effect(() => async () => {
    controller.abort()
    startupCancel()
    intervalCancel?.()
    if (runningCheck) await runningCheck.catch(() => {})
  })

  async function ensureOwner(session: Session): Promise<boolean> {
    if (await ctx.commands.isOwner(session)) return true
    await session.send('只有机器人主人可以使用更新播报管理指令。')
    return false
  }

  ctx.command('release-check', '立即检查 LLBot 本体与插件市场更新')
    .alias('检查更新播报')
    .action(async ({ session }) => {
      if (!session || !(await ensureOwner(session))) return
      const summary = await runCheck()
      const parts: string[] = []
      if (summary.initialized) parts.push('已完成首次基线初始化')
      if (summary.detected === 0) {
        parts.push('暂无新版本更新')
      } else {
        parts.push(`检测到 ${summary.detected} 条更新，已推送 ${summary.sentCards} 张卡片`)
        if (summary.failedCards > 0) parts.push(`${summary.failedCards} 条推送失败`)
      }
      if (summary.errors.length) parts.push(`错误：${summary.errors.join('；')}`)
      await session.send(parts.join('，'))
    })

  ctx.command('release-preview [target:text]', '预览 LLBot 本体或指定市场插件的更新通知卡片')
    .alias('预览更新卡片')
    .action(async ({ session }, rawTarget) => {
      if (!session || !(await ensureOwner(session))) return
      const query = (rawTarget ?? '').trim()
      try {
        let notification: ReleaseNotification | undefined
        if (!query || /^(?:core|bot|llbot|本体)$/i.test(query)) {
          const releases: CoreRelease[] = (await fetchCoreReleases(ctx, config, { signal })) ?? []
          notification = buildCorePreview(releases)
          if (!notification) {
            await session.send('未找到可用的 LLBot 本体发布记录。')
            return
          }
        } else {
          const snapshot = await fetchMarketSnapshot(ctx, { signal })
          if (!snapshot) {
            await session.send('未能读取插件市场目录。')
            return
          }
          const lower = query.toLowerCase()
          const matched = snapshot.plugins.get(query)
            ?? [...snapshot.plugins.values()].find(item =>
              item.name.toLowerCase() === lower
              || item.name.toLowerCase().includes(lower)
              || item.title.toLowerCase().includes(lower))
          if (!matched) {
            await session.send(`未在插件市场找到匹配「${query}」的插件。`)
            return
          }
          notification = buildPluginPreview(matched)
        }

        let shot
        try {
          shot = await renderNotificationCard(ctx, notification, config, signal)
        } catch (error) {
          logger.warn('预览卡片渲染失败，降级为纯文本：%s', error instanceof Error ? error.message : String(error))
        }
        await sendPreviewToSession(session, notification, shot)
      } catch (error) {
        await session.send(`生成更新预览失败：${error instanceof Error ? error.message : String(error)}`)
      }
    })
}
