import type { Config } from './config.js'
import { compareSemver, filterNewerChangelogs, type ChangelogEntry } from './semver.js'
import { resolvePluginIconUrls, type CoreRelease, type MarketPluginEntry, type MarketSnapshot } from './sources.js'

export interface NotifierState {
  coreInitialized: boolean
  coreVersion?: string
  marketInitialized: boolean
  marketCatalogVersion?: string
  plugins: Record<string, string>
}

export const EMPTY_STATE: NotifierState = {
  coreInitialized: false,
  marketInitialized: false,
  plugins: {},
}

export interface CoreUpdateNotification {
  kind: 'core-update'
  previousVersion?: string
  version: string
  date?: string
  url: string
  prerelease: boolean
  entries: ChangelogEntry[]
}

export interface PluginUpdateNotification {
  kind: 'plugin-update'
  name: string
  title: string
  description: string
  category?: string
  author: { name: string; url?: string }
  repository: string
  iconUrl?: string
  fallbackIconUrl?: string
  previousVersion: string
  version: string
  entries: ChangelogEntry[]
}

export interface PluginNewNotification {
  kind: 'plugin-new'
  name: string
  title: string
  description: string
  category?: string
  author: { name: string; url?: string }
  repository: string
  iconUrl?: string
  fallbackIconUrl?: string
  version: string
  entries: ChangelogEntry[]
}

export type ReleaseNotification =
  | CoreUpdateNotification
  | PluginUpdateNotification
  | PluginNewNotification

export function normalizeState(raw: unknown): NotifierState {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_STATE, plugins: {} }
  const obj = raw as Partial<NotifierState>
  const plugins: Record<string, string> = {}
  if (obj.plugins && typeof obj.plugins === 'object') {
    for (const [k, v] of Object.entries(obj.plugins)) {
      if (typeof k === 'string' && typeof v === 'string' && v.trim()) {
        plugins[k] = v.trim()
      }
    }
  }
  return {
    coreInitialized: Boolean(obj.coreInitialized),
    ...(typeof obj.coreVersion === 'string' && obj.coreVersion ? { coreVersion: obj.coreVersion } : {}),
    marketInitialized: Boolean(obj.marketInitialized),
    ...(typeof obj.marketCatalogVersion === 'string' && obj.marketCatalogVersion ? { marketCatalogVersion: obj.marketCatalogVersion } : {}),
    plugins,
  }
}

export function buildCorePreview(releases: CoreRelease[]): CoreUpdateNotification | undefined {
  const latest = releases[0]
  if (!latest) return undefined
  return {
    kind: 'core-update',
    previousVersion: releases[1]?.version,
    version: latest.version,
    date: latest.date,
    url: latest.url,
    prerelease: latest.prerelease,
    entries: latest.body ? [{ version: latest.version, ...(latest.date ? { date: latest.date } : {}), body: latest.body }] : [],
  }
}

export function buildPluginPreview(entry: MarketPluginEntry): PluginUpdateNotification {
  const { iconUrl, fallbackIconUrl } = resolvePluginIconUrls(entry)
  const latestEntries = entry.changelogs.slice(0, 3)
  return {
    kind: 'plugin-update',
    name: entry.name,
    title: entry.title,
    description: entry.description,
    category: entry.category,
    author: entry.author,
    repository: entry.repository,
    iconUrl,
    fallbackIconUrl,
    previousVersion: entry.changelogs[1]?.version ?? entry.version,
    version: entry.version,
    entries: latestEntries,
  }
}

export function diffCoreReleases(
  state: NotifierState,
  releases: CoreRelease[],
): { notification?: CoreUpdateNotification; baselineState?: Partial<NotifierState> } {
  const latest = releases[0]
  if (!latest) return {}

  if (!state.coreInitialized || !state.coreVersion) {
    return {
      baselineState: {
        coreInitialized: true,
        coreVersion: latest.version,
      },
    }
  }

  if (compareSemver(latest.version, state.coreVersion) <= 0) {
    return {}
  }

  const newer = releases.filter(rel => compareSemver(rel.version, state.coreVersion!) > 0)
  const entries: ChangelogEntry[] = newer
    .filter(rel => rel.body.trim().length > 0)
    .map(rel => ({
      version: rel.version,
      ...(rel.date ? { date: rel.date } : {}),
      body: rel.body.trim(),
    }))

  return {
    notification: {
      kind: 'core-update',
      previousVersion: state.coreVersion,
      version: latest.version,
      date: latest.date,
      url: latest.url,
      prerelease: latest.prerelease,
      entries,
    },
  }
}

export function diffMarketSnapshot(
  state: NotifierState,
  snapshot: MarketSnapshot,
  config: Pick<Config, 'watchMarketUpdates' | 'watchMarketNew'>,
): {
  notifications: Array<PluginUpdateNotification | PluginNewNotification>
  baselineState?: Partial<NotifierState>
  prunedPlugins?: Record<string, string>
} {
  if (!state.marketInitialized) {
    const plugins: Record<string, string> = {}
    for (const [name, entry] of snapshot.plugins) {
      plugins[name] = entry.version
    }
    return {
      notifications: [],
      baselineState: {
        marketInitialized: true,
        marketCatalogVersion: snapshot.catalogVersion,
        plugins,
      },
    }
  }

  const notifications: Array<PluginUpdateNotification | PluginNewNotification> = []
  const sortedNames = [...snapshot.plugins.keys()].sort((a, b) => a.localeCompare(b, 'en'))

  for (const name of sortedNames) {
    const entry = snapshot.plugins.get(name)!
    const prevVersion = state.plugins[name]
    const { iconUrl, fallbackIconUrl } = resolvePluginIconUrls(entry)

    if (!prevVersion) {
      if (config.watchMarketNew) {
        const latestNotes = entry.changelogs.filter(cl => cl.version === entry.version)
        notifications.push({
          kind: 'plugin-new',
          name: entry.name,
          title: entry.title,
          description: entry.description,
          category: entry.category,
          author: entry.author,
          repository: entry.repository,
          iconUrl,
          fallbackIconUrl,
          version: entry.version,
          entries: latestNotes.length ? latestNotes : entry.changelogs.slice(0, 1),
        })
      }
      continue
    }

    if (compareSemver(entry.version, prevVersion) > 0 && config.watchMarketUpdates) {
      const newerEntries = filterNewerChangelogs(entry.changelogs, prevVersion, entry.version)
      notifications.push({
        kind: 'plugin-update',
        name: entry.name,
        title: entry.title,
        description: entry.description,
        category: entry.category,
        author: entry.author,
        repository: entry.repository,
        iconUrl,
        fallbackIconUrl,
        previousVersion: prevVersion,
        version: entry.version,
        entries: newerEntries,
      })
    }
  }

  // Remove delisted plugins from state so re-listing later is detected cleanly
  const prunedPlugins: Record<string, string> = {}
  for (const [name, ver] of Object.entries(state.plugins)) {
    if (snapshot.plugins.has(name)) prunedPlugins[name] = ver
  }

  return { notifications, prunedPlugins }
}

export function applyNotificationToState(state: NotifierState, notification: ReleaseNotification): NotifierState {
  if (notification.kind === 'core-update') {
    return {
      ...state,
      coreInitialized: true,
      coreVersion: notification.version,
    }
  }
  return {
    ...state,
    marketInitialized: true,
    plugins: {
      ...state.plugins,
      [notification.name]: notification.version,
    },
  }
}
