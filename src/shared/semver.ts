/**
 * Normalizes a version string by trimming whitespace and stripping a leading `v`/`V`.
 */
export function normalizeVersionString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const cleaned = raw.trim().replace(/^v/i, '')
  return cleaned || null
}

/**
 * Compares two semver strings (`1.2.3`, `v1.2.3`, `1.2.3-beta.1`), returning 1, -1, or 0.
 */
export function compareSemver(aRaw: string, bRaw: string): number {
  const parse = (raw: string) => {
    const cleaned = raw.trim().replace(/^v/i, '')
    const [core, pre = ''] = cleaned.split('-', 2)
    const parts = core.split('.').map((part) => {
      const num = Number.parseInt(part, 10)
      return Number.isFinite(num) && num >= 0 ? num : 0
    })
    return {
      major: parts[0] ?? 0,
      minor: parts[1] ?? 0,
      patch: parts[2] ?? 0,
      pre,
    }
  }

  const a = parse(aRaw)
  const b = parse(bRaw)

  if (a.major !== b.major) return a.major > b.major ? 1 : -1
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1

  if (!a.pre && b.pre) return 1
  if (a.pre && !b.pre) return -1
  if (a.pre !== b.pre) return a.pre > b.pre ? 1 : -1
  return 0
}
