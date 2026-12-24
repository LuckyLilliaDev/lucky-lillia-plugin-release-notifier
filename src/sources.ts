import { gunzipSync } from 'node:zlib'
import type { Context } from '@luckylillia-dev/plugin-sdk'
import type { Config } from './config.js'
import { compareSemver, normalizeSemver, type ChangelogEntry } from './semver.js'

export const CORE_REPO = 'LuckyLilliaDev/LuckyLilliaBot'
export const CORE_PACKAGE = '@luckylillia-dev/luckylillia'
export const MARKET_PACKAGE = '@luckylillia-dev/market'

/** Same registry + mirror list used by LLBot's built-in plugin market. */
export const DEFAULT_REGISTRIES = [
  'https://registry.npmjs.org',
  'https://registry.npmmirror.com',
  'https://mirrors.huaweicloud.com/repository/npm',
  'https://mirrors.cloud.tencent.com/npm',
] as const

const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024
const MAX_TAR_ENTRIES = 4000
const MAX_TEXT_BYTES = 4 * 1024 * 1024
const HTTP_TIMEOUT_MS = 20_000
const MAX_CORE_RELEASES = 10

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

interface Packument {
  'dist-tags'?: Record<string, string>
  versions?: Record<string, { dist?: { tarball?: string } }>
}

function encodePackageName(pkgName: string): string {
  return pkgName.startsWith('@')
    ? '@' + pkgName.slice(1).split('/').map(encodeURIComponent).join('%2f')
    : encodeURIComponent(pkgName)
}

function normalizeDate(raw?: string): string | undefined {
  if (!raw) return undefined
  const m = /(\d{4})[./-](\d{1,2})[./-](\d{1,2})/.exec(raw.trim())
  if (!m) return undefined
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined
  return `${m[1]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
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

async function fetchPackument(
  ctx: Context,
  pkgName: string,
  signal?: AbortSignal,
): Promise<{ packument: Packument; registries: string[] }> {
  const encoded = encodePackageName(pkgName)
  const errors: string[] = []
  const candidates: Array<{ registry: string; packument: Packument }> = []

  // Try official registry first (most up to date); fall back to mirrors and pick the highest version.
  for (const registry of DEFAULT_REGISTRIES) {
    const base = registry.replace(/\/+$/, '')
    try {
      const res = await ctx.std.http(`${base}/${encoded}`, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.npm.install-v1+json, application/json',
          'Cache-Control': 'no-cache',
        },
        timeout: HTTP_TIMEOUT_MS,
        signal,
      })
      if (!res.ok) {
        errors.push(`${base}: HTTP ${res.status}`)
        continue
      }
      const packument = await res.json() as Packument
      candidates.push({ registry: base, packument })
      // Official npmjs succeeded: return immediately without hammering mirrors.
      if (registry === DEFAULT_REGISTRIES[0]) {
        return { packument, registries: [base, ...DEFAULT_REGISTRIES.slice(1)] }
      }
    } catch (error) {
      if (signal?.aborted) throw error
      errors.push(`${base}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  if (!candidates.length) {
    throw new Error(`所有 npm 源均无法读取 ${pkgName}（${errors.join('；')}）`)
  }

  candidates.sort((a, b) => {
    const va = normalizeSemver(a.packument['dist-tags']?.latest) ?? '0.0.0'
    const vb = normalizeSemver(b.packument['dist-tags']?.latest) ?? '0.0.0'
    return compareSemver(vb, va)
  })
  const best = candidates[0]
  return {
    packument: best.packument,
    registries: [best.registry, ...DEFAULT_REGISTRIES.filter(r => r !== best.registry)],
  }
}

async function downloadTarball(
  ctx: Context,
  pkgName: string,
  version: string,
  primaryTarball: string | undefined,
  registries: string[],
  signal?: AbortSignal,
): Promise<Buffer> {
  const shortName = pkgName.includes('/') ? pkgName.split('/')[1] : pkgName
  const urls: string[] = []
  if (primaryTarball) urls.push(primaryTarball)
  for (const reg of registries) {
    const base = reg.replace(/\/+$/, '')
    const candidate = `${base}/${pkgName}/-/${shortName}-${version}.tgz`
    if (!urls.includes(candidate)) urls.push(candidate)
  }

  const errors: string[] = []
  for (const url of urls) {
    try {
      const res = await ctx.std.http(url, {
        method: 'GET',
        timeout: HTTP_TIMEOUT_MS,
        signal,
      })
      if (!res.ok) {
        errors.push(`${url}: HTTP ${res.status}`)
        continue
      }
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > MAX_ARCHIVE_BYTES) {
        throw new Error(`Archive ${pkgName}@${version} exceeds size limit`)
      }
      return buf
    } catch (error) {
      if (signal?.aborted) throw error
      errors.push(`${url}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  throw new Error(`下载 ${pkgName}@${version} 失败（${errors.join('；')}）`)
}

function readSelectedTarEntries(tar: Buffer, wanted: Set<string>): Map<string, Buffer> {
  const files = new Map<string, Buffer>()
  let offset = 0
  let count = 0
  let paxPath: string | undefined
  let gnuLongName: string | undefined

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    if (header.every(byte => byte === 0)) break
    if (++count > MAX_TAR_ENTRIES) throw new Error('Archive exceeds entry limit')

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
    if (wanted.has(normalized)) {
      if (data.length > MAX_TEXT_BYTES) throw new Error(`${normalized} exceeds size limit`)
      files.set(normalized, Buffer.from(data))
      if (files.size === wanted.size) break
    }
  }
  return files
}

/** Parse LLBot's bundled `更新日志.txt` (`=================` separated version blocks) into CoreRelease items. */
export function parseCoreChangelogText(text: string): CoreRelease[] {
  const cleaned = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const sections = cleaned.split(/^={5,}\s*$/m)
  const releases: CoreRelease[] = []
  const seen = new Set<string>()

  for (const section of sections) {
    const lines = section.split('\n')
    const firstIdx = lines.findIndex(line => line.trim().length > 0)
    if (firstIdx < 0) continue

    const version = normalizeSemver(lines[firstIdx].trim())
    if (!version || seen.has(version)) continue
    seen.add(version)

    let bodyStart = firstIdx + 1
    let date: string | undefined
    while (bodyStart < lines.length && !lines[bodyStart].trim()) bodyStart++
    if (bodyStart < lines.length && /^更新时间\s*/.test(lines[bodyStart].trim())) {
      date = normalizeDate(lines[bodyStart].trim())
      bodyStart++
    }

    const body = lines.slice(bodyStart).join('\n').trim()
    const tag = `v${version}`
    releases.push({
      version,
      tag,
      title: `LuckyLilliaBot ${tag}`,
      ...(date ? { date } : {}),
      url: `https://github.com/${CORE_REPO}/releases/tag/${encodeURIComponent(tag)}`,
      body,
      prerelease: version.includes('-'),
    })
    if (releases.length >= MAX_CORE_RELEASES) break
  }

  return releases.sort((a, b) => compareSemver(b.version, a.version))
}

export function parseCoreTarball(tgz: Buffer, fallbackVersion: string): CoreRelease[] {
  const tar = gunzipSync(tgz, { maxOutputLength: MAX_ARCHIVE_BYTES })
  const files = readSelectedTarEntries(tar, new Set(['package/更新日志.txt']))
  const changelogBuf = files.get('package/更新日志.txt')
  const parsed = changelogBuf ? parseCoreChangelogText(changelogBuf.toString('utf8')) : []
  const normalizedFallback = normalizeSemver(fallbackVersion)

  if (normalizedFallback && !parsed.some(item => item.version === normalizedFallback)) {
    const tag = `v${normalizedFallback}`
    parsed.unshift({
      version: normalizedFallback,
      tag,
      title: `LuckyLilliaBot ${tag}`,
      url: `https://github.com/${CORE_REPO}/releases/tag/${encodeURIComponent(tag)}`,
      body: '',
      prerelease: normalizedFallback.includes('-'),
    })
  }
  return parsed.sort((a, b) => compareSemver(b.version, a.version))
}

function selectCoreTargetVersion(packument: Packument, includePrerelease: boolean): string | undefined {
  const latest = normalizeSemver(packument['dist-tags']?.latest)
  if (!includePrerelease) return latest
  const next = normalizeSemver(packument['dist-tags']?.next)
  if (!latest) return next
  if (!next) return latest
  return compareSemver(next, latest) > 0 ? next : latest
}

/**
 * Fetches LLBot core releases from npm (`@luckylillia-dev/luckylillia`) using the market registry + mirrors.
 * When `knownVersion` already matches the latest version in packument, returns `undefined` without downloading the tarball.
 */
export async function fetchCoreReleases(
  ctx: Context,
  config: Pick<Config, 'includePrerelease'>,
  options?: { signal?: AbortSignal; knownVersion?: string },
): Promise<CoreRelease[] | undefined> {
  const { packument, registries } = await fetchPackument(ctx, CORE_PACKAGE, options?.signal)
  const targetVersion = selectCoreTargetVersion(packument, config.includePrerelease)
  if (!targetVersion) {
    throw new Error('Core packument missing latest version')
  }
  if (options?.knownVersion && compareSemver(targetVersion, options.knownVersion) <= 0) {
    return undefined
  }
  const tarballUrl = packument.versions?.[targetVersion]?.dist?.tarball
  const tgz = await downloadTarball(ctx, CORE_PACKAGE, targetVersion, tarballUrl, registries, options?.signal)
  const releases = parseCoreTarball(tgz, targetVersion)
  return config.includePrerelease ? releases : releases.filter(item => !item.prerelease)
}

export function parseMarketTarball(tgz: Buffer, catalogVersion: string): MarketSnapshot {
  const tar = gunzipSync(tgz, { maxOutputLength: MAX_ARCHIVE_BYTES })
  const files = readSelectedTarEntries(tar, new Set(['package/plugins.json', 'package/changelogs.json']))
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

/**
 * Fetches `@luckylillia-dev/market` snapshot using the market registry + mirrors.
 * When `knownCatalogVersion` already matches `dist-tags.latest`, returns `undefined` without downloading the tarball.
 */
export async function fetchMarketSnapshot(
  ctx: Context,
  options?: { signal?: AbortSignal; knownCatalogVersion?: string },
): Promise<MarketSnapshot | undefined> {
  const { packument, registries } = await fetchPackument(ctx, MARKET_PACKAGE, options?.signal)
  const latest = packument['dist-tags']?.latest
  if (!latest) {
    throw new Error('Market packument missing latest version')
  }
  if (options?.knownCatalogVersion && options.knownCatalogVersion === latest) {
    return undefined
  }
  const tarballUrl = packument.versions?.[latest]?.dist?.tarball
  const tgz = await downloadTarball(ctx, MARKET_PACKAGE, latest, tarballUrl, registries, options?.signal)
  return parseMarketTarball(tgz, latest)
}
