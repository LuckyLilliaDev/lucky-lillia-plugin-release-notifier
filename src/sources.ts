import { gunzipSync } from 'node:zlib'
import type { Context } from '@luckylillia-dev/plugin-sdk'
import type { Config } from './config.js'
import { compareSemver, normalizeSemver, type ChangelogEntry } from './semver.js'

export const CORE_REPO = 'LuckyLilliaDev/LuckyLilliaBot'
export const MARKET_PACKAGE = '@luckylillia-dev/market'
const MAX_ARCHIVE_BYTES = 16 * 1024 * 1024
const MAX_TAR_ENTRIES = 200
const MAX_JSON_BYTES = 4 * 1024 * 1024
const HTTP_TIMEOUT_MS = 20_000

export interface CoreRelease {
  version: string
  tag: string
  title: string
  date?: string
  url: string
  body: string
  prerelease: boolean
}

export interface MarketPluginEntry {
  name: string
  version: string
  category?: string
  title: string
  description: string
  author: { name: string; url?: string }
  repository: string
  icon?: string
  github?: { tag: string; asset: string; integrity: string }
  changelogs: ChangelogEntry[]
}

export interface MarketSnapshot {
  catalogVersion: string
  plugins: Map<string, MarketPluginEntry>
}

function normalizeDate(iso?: string): string | undefined {
  if (!iso) return undefined
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return undefined
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Resolve plugin icon URLs, matching LLBot's jsDelivr npm -> GitHub `/gh/` rules for CNB/GitHub entries. */
export function resolvePluginIconUrls(plugin: Pick<MarketPluginEntry, 'name' | 'version' | 'repository' | 'icon' | 'github'>): {
  iconUrl?: string
  fallbackIconUrl?: string
} {
  const icon = plugin.icon?.trim()
  if (!icon) return {}
  if (/^https?:\/\//i.test(icon)) return { iconUrl: icon }
  const cleaned = icon.replace(/^\.\//, '')
  if (!cleaned || cleaned.startsWith('/') || cleaned.split('/').some(seg => !seg || seg === '.' || seg === '..')) {
    return {}
  }
  const encodedPath = cleaned.split('/').map(encodeURIComponent).join('/')
  const ghMatch = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?\/?$/i.exec(plugin.repository ?? '')
  const ghUrl = ghMatch
    ? `https://cdn.jsdelivr.net/gh/${encodeURIComponent(ghMatch[1])}/${encodeURIComponent(ghMatch[2])}@${encodeURIComponent(plugin.github?.tag || `v${plugin.version}`)}/${encodedPath}`
    : undefined

  if (plugin.github) {
    return ghUrl ? { iconUrl: ghUrl } : {}
  }

  const npmName = plugin.name.startsWith('@')
    ? '@' + plugin.name.slice(1).split('/').map(encodeURIComponent).join('/')
    : encodeURIComponent(plugin.name)
  const npmUrl = `https://cdn.jsdelivr.net/npm/${npmName}@${encodeURIComponent(plugin.version)}/${encodedPath}`
  return {
    iconUrl: npmUrl,
    ...(ghUrl ? { fallbackIconUrl: ghUrl } : {}),
  }
}

export async function fetchCoreReleases(
  ctx: Context,
  config: Pick<Config, 'githubToken' | 'includePrerelease'>,
  signal?: AbortSignal,
): Promise<CoreRelease[]> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'LuckyLillia-Release-Notifier',
    'X-GitHub-Api-Version': '2022-11-28',
  }
  if (config.githubToken.trim()) {
    headers.Authorization = `Bearer ${config.githubToken.trim()}`
  }

  const res = await ctx.std.http(`https://api.github.com/repos/${CORE_REPO}/releases?per_page=10`, {
    method: 'GET',
    headers,
    timeout: HTTP_TIMEOUT_MS,
    signal,
  })
  if (!res.ok) {
    throw new Error(`GitHub Releases API returned HTTP ${res.status}`)
  }

  const raw = await res.json() as Array<{
    tag_name?: string
    name?: string
    body?: string
    draft?: boolean
    prerelease?: boolean
    html_url?: string
    published_at?: string
    created_at?: string
  }>
  if (!Array.isArray(raw)) return []

  const releases: CoreRelease[] = []
  for (const item of raw) {
    if (!item || item.draft) continue
    if (item.prerelease && !config.includePrerelease) continue
    const tag = String(item.tag_name ?? '').trim()
    // Only track Bot releases (`vX.Y.Z`), ignoring SDK releases (`sdk-v*`)
    if (!/^v\d/i.test(tag)) continue
    const version = normalizeSemver(tag)
    if (!version) continue
    releases.push({
      version,
      tag,
      title: (item.name || `LuckyLilliaBot v${version}`).trim(),
      date: normalizeDate(item.published_at || item.created_at),
      url: item.html_url || `https://github.com/${CORE_REPO}/releases/tag/${encodeURIComponent(tag)}`,
      body: String(item.body ?? '').replace(/\r\n?/g, '\n').trim(),
      prerelease: Boolean(item.prerelease),
    })
  }
  return releases.sort((a, b) => compareSemver(b.version, a.version))
}

function readTarEntries(tar: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>()
  let offset = 0
  let count = 0
  let paxPath: string | undefined
  let gnuLongName: string | undefined

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    if (header.every(byte => byte === 0)) break
    if (++count > MAX_TAR_ENTRIES) throw new Error('Market archive exceeds entry limit')

    const readStr = (start: number, end: number) => {
      const slice = header.subarray(start, end)
      const nul = slice.indexOf(0)
      return slice.subarray(0, nul < 0 ? slice.length : nul).toString('utf8')
    }
    const sizeText = readStr(124, 136).trim()
    const size = sizeText ? Number.parseInt(sizeText, 8) : 0
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('Invalid tar entry size')

    const typeFlag = header[156] === 0 ? '0' : String.fromCharCode(header[156])
    const prefix = readStr(345, 500)
    const rawName = readStr(0, 100)
    const entryName = paxPath ?? gnuLongName ?? (prefix ? `${prefix}/${rawName}` : rawName)
    paxPath = undefined
    gnuLongName = undefined

    const dataStart = offset + 512
    const dataEnd = dataStart + size
    if (dataEnd > tar.length) throw new Error('Truncated tar archive')
    const data = tar.subarray(dataStart, dataEnd)
    offset = dataStart + Math.ceil(size / 512) * 512

    if (typeFlag === 'x') {
      const text = data.toString('utf8')
      const match = /\bpath=([^\n]+)\n/.exec(text)
      if (match) paxPath = match[1]
      continue
    }
    if (typeFlag === 'L') {
      gnuLongName = data.toString('utf8').replace(/\0+$/, '')
      continue
    }
    if (typeFlag !== '0') continue

    const normalized = entryName.replace(/^\.\//, '')
    if (normalized === 'package/plugins.json' || normalized === 'package/changelogs.json') {
      if (data.length > MAX_JSON_BYTES) throw new Error(`${normalized} exceeds size limit`)
      files.set(normalized, Buffer.from(data))
    }
  }
  return files
}

export function parseMarketTarball(tgz: Buffer, catalogVersion: string): MarketSnapshot {
  const tar = gunzipSync(tgz, { maxOutputLength: MAX_ARCHIVE_BYTES })
  const files = readTarEntries(tar)
  const pluginsBuf = files.get('package/plugins.json')
  if (!pluginsBuf) throw new Error('Market archive missing package/plugins.json')

  const rawPlugins = JSON.parse(pluginsBuf.toString('utf8')) as Array<Record<string, unknown>>
  if (!Array.isArray(rawPlugins)) throw new Error('Invalid plugins.json format')

  const rawChangelogs = files.has('package/changelogs.json')
    ? JSON.parse(files.get('package/changelogs.json')!.toString('utf8')) as Record<string, ChangelogEntry[]>
    : {}

  const plugins = new Map<string, MarketPluginEntry>()
  for (const item of rawPlugins) {
    if (!item || typeof item !== 'object') continue
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    const version = normalizeSemver(typeof item.version === 'string' ? item.version : '')
    if (!name || !version) continue

    const authorRaw = item.author as { name?: unknown; url?: unknown } | undefined
    const authorName = typeof authorRaw?.name === 'string' ? authorRaw.name : 'Unknown'
    const authorUrl = typeof authorRaw?.url === 'string' ? authorRaw.url : undefined
    const githubRaw = item.github as { tag?: unknown; asset?: unknown; integrity?: unknown } | undefined
    const github = githubRaw
      && typeof githubRaw.tag === 'string'
      && typeof githubRaw.asset === 'string'
      && typeof githubRaw.integrity === 'string'
      ? { tag: githubRaw.tag, asset: githubRaw.asset, integrity: githubRaw.integrity }
      : undefined

    const rawEntries = Array.isArray(rawChangelogs?.[name]) ? rawChangelogs[name] : []
    const changelogs: ChangelogEntry[] = []
    for (const cl of rawEntries) {
      const clVer = normalizeSemver(cl?.version)
      const body = typeof cl?.body === 'string' ? cl.body.trim() : ''
      if (!clVer || !body) continue
      changelogs.push({
        version: clVer,
        ...(typeof cl.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(cl.date) ? { date: cl.date } : {}),
        body,
      })
    }
    changelogs.sort((a, b) => compareSemver(b.version, a.version))

    plugins.set(name, {
      name,
      version,
      ...(typeof item.category === 'string' ? { category: item.category } : {}),
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : name,
      description: typeof item.description === 'string' ? item.description.trim() : '',
      author: { name: authorName, ...(authorUrl ? { url: authorUrl } : {}) },
      repository: typeof item.repository === 'string' ? item.repository.trim() : '',
      ...(typeof item.icon === 'string' && item.icon.trim() ? { icon: item.icon.trim() } : {}),
      ...(github ? { github } : {}),
      changelogs,
    })
  }

  return { catalogVersion, plugins }
}

export async function fetchMarketSnapshot(
  ctx: Context,
  config: Pick<Config, 'marketRegistry'>,
  signal?: AbortSignal,
): Promise<MarketSnapshot> {
  const base = (config.marketRegistry || 'https://registry.npmjs.org').trim().replace(/\/+$/, '')
  const encodedPkg = MARKET_PACKAGE.startsWith('@')
    ? '@' + MARKET_PACKAGE.slice(1).split('/').map(encodeURIComponent).join('%2f')
    : encodeURIComponent(MARKET_PACKAGE)
  const packumentUrl = `${base}/${encodedPkg}`
  const metaRes = await ctx.std.http(packumentUrl, {
    method: 'GET',
    headers: { Accept: 'application/vnd.npm.install-v1+json, application/json', 'Cache-Control': 'no-cache' },
    timeout: HTTP_TIMEOUT_MS,
    signal,
  })
  if (!metaRes.ok) {
    throw new Error(`npm packument returned HTTP ${metaRes.status}`)
  }

  const packument = await metaRes.json() as {
    'dist-tags'?: { latest?: string }
    versions?: Record<string, { dist?: { tarball?: string } }>
  }
  const latest = packument['dist-tags']?.latest
  const tarballUrl = latest ? packument.versions?.[latest]?.dist?.tarball : undefined
  if (!latest || !tarballUrl) {
    throw new Error('Market packument missing latest tarball URL')
  }

  const tarRes = await ctx.std.http(tarballUrl, {
    method: 'GET',
    timeout: HTTP_TIMEOUT_MS,
    signal,
  })
  if (!tarRes.ok) {
    throw new Error(`Market tarball download returned HTTP ${tarRes.status}`)
  }
  const buf = Buffer.from(await tarRes.arrayBuffer())
  if (buf.length > MAX_ARCHIVE_BYTES) {
    throw new Error('Market tarball exceeds size limit')
  }
  return parseMarketTarball(buf, latest)
}
