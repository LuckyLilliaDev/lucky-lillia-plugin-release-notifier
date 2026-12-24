export interface ChangelogEntry {
  version: string
  date?: string
  body: string
}

const SEMVER_PATTERN = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

export function normalizeSemver(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined
  const cleaned = raw.trim().replace(/^[vV]/, '')
  return SEMVER_PATTERN.test(cleaned) ? cleaned : undefined
}

/** SemVer 2.0.0 comparison (<0 if a < b, 0 if equal, >0 if a > b). */
export function compareSemver(a: string, b: string): number {
  const parse = (raw: string) => {
    const cleaned = raw.trim().replace(/^[vV]/, '')
    const [withoutBuild] = cleaned.split('+', 1)
    const dashIndex = withoutBuild.indexOf('-')
    const core = dashIndex >= 0 ? withoutBuild.slice(0, dashIndex) : withoutBuild
    const pre = dashIndex >= 0 ? withoutBuild.slice(dashIndex + 1) : ''
    return {
      nums: core.split('.').map(part => Number(part) || 0),
      pre: pre ? pre.split('.') : [],
    }
  }
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < 3; i++) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] - pb.nums[i]
  }
  if (!pa.pre.length && !pb.pre.length) return 0
  if (!pa.pre.length) return 1
  if (!pb.pre.length) return -1
  const len = Math.max(pa.pre.length, pb.pre.length)
  for (let i = 0; i < len; i++) {
    const sa = pa.pre[i]
    const sb = pb.pre[i]
    if (sa === undefined) return -1
    if (sb === undefined) return 1
    if (sa === sb) continue
    const na = /^\d+$/.test(sa) ? Number(sa) : undefined
    const nb = /^\d+$/.test(sb) ? Number(sb) : undefined
    if (na !== undefined && nb !== undefined) return na - nb
    if (na !== undefined) return -1
    if (nb !== undefined) return 1
    return sa < sb ? -1 : 1
  }
  return 0
}

/** Keep entries strictly newer than `previousVersion` and at most `targetVersion`, sorted newest-first. */
export function filterNewerChangelogs(
  entries?: readonly ChangelogEntry[],
  previousVersion?: string,
  targetVersion?: string,
): ChangelogEntry[] {
  if (!entries?.length) return []
  const byVersion = new Map<string, ChangelogEntry>()
  for (const item of entries) {
    const version = normalizeSemver(item?.version)
    const body = item?.body?.trim()
    if (!version || !body) continue
    byVersion.set(version, { version, ...(item.date ? { date: item.date } : {}), body })
  }
  const prev = normalizeSemver(previousVersion)
  const target = normalizeSemver(targetVersion)
  return [...byVersion.values()]
    .filter(item => {
      if (prev && compareSemver(item.version, prev) <= 0) return false
      if (target && compareSemver(item.version, target) > 0) return false
      return true
    })
    .sort((a, b) => compareSemver(b.version, a.version))
}
