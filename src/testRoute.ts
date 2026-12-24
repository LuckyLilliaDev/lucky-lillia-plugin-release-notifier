import type { Context } from '@luckylillia-dev/plugin-sdk'
import type { Config } from './config.js'
import { renderNotificationCard } from './card.js'
import { diffCoreReleases, diffMarketSnapshot, type NotifierState, type ReleaseNotification } from './diff.js'
import { broadcastNotification } from './sender.js'
import { fetchCoreReleases, fetchMarketSnapshot, type MarketPluginEntry } from './sources.js'

export type TestPushKind = 'core' | 'plugin-update' | 'plugin-new'

export interface TestPushResult {
  kind: TestPushKind
  label: string
  sent: number
  failed: number
  renderedImage: boolean
}

const VALID_KINDS = new Set<string>(['core', 'plugin-update', 'plugin-new'])
const NO_STORE = { 'Cache-Control': 'no-store' }

function pickSamplePlugin(plugins: Map<string, MarketPluginEntry>, preferMultiVersion: boolean): MarketPluginEntry | undefined {
  const list = [...plugins.values()]
  if (!list.length) return undefined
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
    includePrerelease: typeof override.includePrerelease === 'boolean' ? override.includePrerelease : base.includePrerelease,
    cardWidth,
    maxHeight,
  }
}

/**
 * Runs the real fetch -> diff -> Puppeteer render -> group broadcast pipeline using a mocked local version
 * baseline, without reading or mutating the persisted `state.json`.
 */
export async function runMockedPushTest(
  ctx: Context,
  config: Config,
  kind: TestPushKind,
  loggerName: string,
  signal?: AbortSignal,
): Promise<TestPushResult> {
  const targets = config.targets.map(item => item.trim()).filter(Boolean)
  if (!targets.length) {
    throw new Error('请先在上方填写至少一个推送目标群号')
  }

  let notification: ReleaseNotification | undefined
  if (kind === 'core') {
    const releases = await fetchCoreReleases(ctx, config, { signal })
    if (!releases?.length) throw new Error('未能获取到 LLBot 本体发布信息')
    // Mock local version to the previous release (or 0.0.0) so the real diffCoreReleases detects the latest release.
    const mockedPrev = releases[1]?.version ?? '0.0.0'
    const mockedState: NotifierState = {
      coreInitialized: true,
      coreVersion: mockedPrev,
      marketInitialized: false,
      plugins: {},
    }
    notification = diffCoreReleases(mockedState, releases).notification
  } else {
    const snapshot = await fetchMarketSnapshot(ctx, { signal })
    if (!snapshot || !snapshot.plugins.size) throw new Error('未能获取到插件市场目录')
    const sample = pickSamplePlugin(snapshot.plugins, kind === 'plugin-update')
    if (!sample) throw new Error('插件市场目录为空，无法构造测试')

    const mockedPlugins: Record<string, string> = {}
    for (const [pkgName, entry] of snapshot.plugins) {
      if (pkgName === sample.name) {
        if (kind === 'plugin-update') {
          // Mock local version to an older changelog entry (or 0.0.0) so diffMarketSnapshot builds a real update card.
          const older = sample.changelogs.find(cl => cl.version !== sample.version)?.version ?? '0.0.0'
          mockedPlugins[pkgName] = older
        }
        // For `plugin-new`, omit `sample.name` from the mocked baseline so diffMarketSnapshot treats it as newly listed.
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
    const diff = diffMarketSnapshot(mockedState, snapshot, {
      watchMarketUpdates: kind === 'plugin-update',
      watchMarketNew: kind === 'plugin-new',
    })
    notification = diff.notifications[0]
  }

  if (!notification) {
    throw new Error('未能通过当前数据生成测试通知')
  }

  let shot
  try {
    shot = await renderNotificationCard(ctx, notification, config, signal)
  } catch (error) {
    if (signal?.aborted) throw error
    ctx.logger(loggerName).warn(
      '测试通知渲染卡片失败，降级为纯文本推送：%s',
      error instanceof Error ? error.message : String(error),
    )
  }

  const { sent, failed } = await broadcastNotification(ctx, targets, notification, shot, loggerName)
  if (sent === 0) {
    throw new Error('发送失败，请检查目标群号是否正确以及对应 Bot 是否在线')
  }

  const label = notification.kind === 'core-update'
    ? `LLBot v${notification.version}`
    : `${notification.title} v${notification.version}`
  return {
    kind,
    label,
    sent,
    failed,
    renderedImage: Boolean(shot),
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
        let body: { kind?: unknown; config?: unknown } = {}
        try {
          const text = await request.text()
          if (text.trim()) body = JSON.parse(text) as { kind?: unknown; config?: unknown }
        } catch {
          return Response.json({ success: false, message: '请求体 JSON 格式无效' }, { status: 400, headers: NO_STORE })
        }

        const kind: TestPushKind = typeof body.kind === 'string' && VALID_KINDS.has(body.kind)
          ? body.kind as TestPushKind
          : 'core'
        const effectiveConfig = mergeConfigOverride(getConfig(), body.config)

        try {
          const result = await runMockedPushTest(ctx, effectiveConfig, kind, loggerName, signal)
          return Response.json({ success: true, data: result }, { status: 200, headers: NO_STORE })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          return Response.json({ success: false, message }, { status: 400, headers: NO_STORE })
        }
      },
    })
  })
}
