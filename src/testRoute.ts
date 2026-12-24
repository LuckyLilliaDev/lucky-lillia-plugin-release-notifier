import type { Context } from '@luckylillia-dev/plugin-sdk'
import type { Config } from './config.js'
import { renderNotificationCard } from './card.js'
import { diffCoreReleases, diffMarketSnapshot, type NotifierState, type ReleaseNotification } from './diff.js'
import { broadcastNotification } from './sender.js'
import { fetchCoreReleases, fetchMarketSnapshot, type MarketPluginEntry } from './sources.js'

export interface TestPushResult {
  labels: string[]
  sent: number
  failed: number
  renderedImages: number
  errors: string[]
}

const NO_STORE = { 'Cache-Control': 'no-store' }

function pickSamplePlugin(
  plugins: Map<string, MarketPluginEntry>,
  preferMultiVersion: boolean,
  excludeName?: string,
): MarketPluginEntry | undefined {
  const list = [...plugins.values()].filter(item => item.name !== excludeName)
  if (!list.length) return [...plugins.values()][0]
  if (preferMultiVersion) {
    const multi = list.find(item => item.changelogs.length >= 2 && item.icon)
      ?? list.find(item => item.changelogs.length >= 2)
    if (multi) return multi
  }
  return list.find(item => item.changelogs.length >= 1 && item.icon)
    ?? list.find(item => item.changelogs.length >= 1)
    ?? list[0]
}

function mergeConfigOverride(base: Config, raw: unknown): Config {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base
  const override = raw as Partial<Config>
  const targets = Array.isArray(override.targets)
    ? override.targets.filter((item): item is string => typeof item === 'string')
    : base.targets
  const cardWidth = typeof override.cardWidth === 'number' && Number.isFinite(override.cardWidth)
    ? Math.max(480, Math.min(1200, Math.round(override.cardWidth)))
    : base.cardWidth
  const maxHeight = typeof override.maxHeight === 'number' && Number.isFinite(override.maxHeight)
    ? Math.max(0, Math.min(20000, Math.round(override.maxHeight)))
    : base.maxHeight
  return {
    ...base,
    targets,
    watchCore: typeof override.watchCore === 'boolean' ? override.watchCore : base.watchCore,
    watchMarketUpdates: typeof override.watchMarketUpdates === 'boolean' ? override.watchMarketUpdates : base.watchMarketUpdates,
    watchMarketNew: typeof override.watchMarketNew === 'boolean' ? override.watchMarketNew : base.watchMarketNew,
    includePrerelease: typeof override.includePrerelease === 'boolean' ? override.includePrerelease : base.includePrerelease,
    cardWidth,
    maxHeight,
  }
}

/**
 * Runs the real fetch -> diff -> Puppeteer render -> group broadcast pipeline for every enabled watch toggle
 * using a mocked local version baseline, without reading or mutating `state.json`.
 */
export async function runMockedPushTest(
  ctx: Context,
  config: Config,
  loggerName: string,
  signal?: AbortSignal,
): Promise<TestPushResult> {
  const targets = config.targets.map(item => item.trim()).filter(Boolean)
  if (!targets.length) {
    throw new Error('请先在上方填写至少一个推送目标群号')
  }
  if (!config.watchCore && !config.watchMarketUpdates && !config.watchMarketNew) {
    throw new Error('请至少开启一项监控内容（LLBot 发布、插件更新或新插件上架）')
  }

  const notifications: ReleaseNotification[] = []

  if (config.watchCore) {
    const releases = await fetchCoreReleases(ctx, config, { signal })
    if (!releases?.length) throw new Error('未能获取到 LLBot 发布信息')
    const mockedPrev = releases[1]?.version ?? '0.0.0'
    const mockedState: NotifierState = {
      coreInitialized: true,
      coreVersion: mockedPrev,
      marketInitialized: false,
      plugins: {},
    }
    const coreNotif = diffCoreReleases(mockedState, releases).notification
    if (coreNotif) notifications.push(coreNotif)
  }

  if (config.watchMarketUpdates || config.watchMarketNew) {
    const snapshot = await fetchMarketSnapshot(ctx, { signal })
    if (!snapshot || !snapshot.plugins.size) throw new Error('未能获取到插件市场目录')

    const updateSample = config.watchMarketUpdates ? pickSamplePlugin(snapshot.plugins, true) : undefined
    const newSample = config.watchMarketNew ? pickSamplePlugin(snapshot.plugins, false, updateSample?.name) : undefined

    const mockedPlugins: Record<string, string> = {}
    for (const [pkgName, entry] of snapshot.plugins) {
      if (newSample && pkgName === newSample.name) {
        // Omit from baseline so diffMarketSnapshot detects it as newly listed.
        continue
      }
      if (updateSample && pkgName === updateSample.name) {
        const older = updateSample.changelogs.find(cl => cl.version !== updateSample.version)?.version ?? '0.0.0'
        mockedPlugins[pkgName] = older
        continue
      }
      mockedPlugins[pkgName] = entry.version
    }

    const mockedState: NotifierState = {
      coreInitialized: false,
      marketInitialized: true,
      marketCatalogVersion: '0.0.0-test',
      plugins: mockedPlugins,
    }
    const diff = diffMarketSnapshot(mockedState, snapshot, config)
    notifications.push(...diff.notifications)
  }

  if (!notifications.length) {
    throw new Error('未能通过当前数据生成测试通知')
  }

  let totalSent = 0
  let totalFailed = 0
  let renderedImages = 0
  const labels: string[] = []
  const errors: string[] = []

  for (const notification of notifications) {
    if (signal?.aborted) break
    let shot
    try {
      shot = await renderNotificationCard(ctx, notification, config, signal)
      if (shot) renderedImages++
    } catch (error) {
      if (signal?.aborted) throw error
      ctx.logger(loggerName).warn(
        '测试通知渲染卡片失败，降级为纯文本推送：%s',
        error instanceof Error ? error.message : String(error),
      )
    }

    const outcome = await broadcastNotification(ctx, targets, notification, shot, loggerName)
    totalSent += outcome.sent
    totalFailed += outcome.failed
    errors.push(...outcome.errors)
    labels.push(notification.kind === 'core-update'
      ? `LLBot v${notification.version}`
      : `${notification.title} v${notification.version}`)
  }

  if (totalSent === 0) {
    const detail = errors.length ? errors[0] : '没有可用的在线 Bot 或目标群无发送权限'
    throw new Error(`发送失败：${detail}`)
  }

  return {
    labels,
    sent: totalSent,
    failed: totalFailed,
    renderedImages,
    errors,
  }
}

export function registerTestRoute(
  ctx: Context,
  getConfig: () => Config,
  loggerName: string,
  signal: AbortSignal,
): void {
  ctx.inject(['webuiServer'], (inner) => {
    inner.webuiServer.route('/api/release-notifier/test', {
      fetch: async (request: Request): Promise<Response> => {
        if (request.method !== 'POST') {
          return Response.json({ success: false, message: 'Method not allowed' }, { status: 405, headers: NO_STORE })
        }
        if (signal.aborted) {
          return Response.json({ success: false, message: '插件正在停止，请稍后再试' }, { status: 503, headers: NO_STORE })
        }
        let body: { config?: unknown } = {}
        try {
          const text = await request.text()
          if (text.trim()) body = JSON.parse(text) as { config?: unknown }
        } catch {
          return Response.json({ success: false, message: '请求体 JSON 格式无效' }, { status: 400, headers: NO_STORE })
        }

        const effectiveConfig = mergeConfigOverride(getConfig(), body.config)
        try {
          const result = await runMockedPushTest(ctx, effectiveConfig, loggerName, signal)
          return Response.json({ success: true, data: result }, { status: 200, headers: NO_STORE })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          return Response.json({ success: false, message }, { status: 400, headers: NO_STORE })
        }
      },
    })
  })
}
