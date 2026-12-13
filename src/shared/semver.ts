/**
 * Normalizes a version string by trimming whitespace and stripping a leading `v`/`V`.
 */
export function normalizeVersionString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const cleaned = raw.trim().replace(/^v/i, '')
  return cleaned || null
}

const NUMERIC_IDENT_RE = /^(?:0|[1-9]\d*)$/

function parsePrereleaseIdentifiers(pre: string): string[] {
  return pre ? pre.split('.') : []
}

function comparePrerelease(aPre: string, bPre: string): number {
  if (!aPre && !bPre) return 0
  if (!aPre) return 1
  if (!bPre) return -1

  const aParts = parsePrereleaseIdentifiers(aPre)
  const bParts = parsePrereleaseIdentifiers(bPre)
  const len = Math.min(aParts.length, bParts.length)
  for (let i = 0; i < len; i += 1) {
    const ai = aParts[i]
    const bi = bParts[i]
    if (ai === bi) continue
    const aIsNum = NUMERIC_IDENT_RE.test(ai)
    const bIsNum = NUMERIC_IDENT_RE.test(bi)
    if (aIsNum && bIsNum) {
      const aNum = BigInt(ai)
      const bNum = BigInt(bi)
      return aNum > bNum ? 1 : -1
    }
    if (aIsNum !== bIsNum) {
      return aIsNum ? -1 : 1
    }
    return ai > bi ? 1 : -1
  }
  if (aParts.length !== bParts.length) {
    return aParts.length > bParts.length ? 1 : -1
  }
  return 0
}

/**
 * Compares two semver strings (`1.2.3`, `v1.2.3`, `1.2.3-beta.1+build.4`), returning 1, -1, or 0.
 */
export function compareSemver(aRaw: string, bRaw: string): number {
  const parse = (raw: string) => {
    const cleaned = raw.trim().replace(/^v/i, '').replace(/\+.*$/, '')
    const dashIdx = cleaned.indexOf('-')
    const core = dashIdx >= 0 ? cleaned.slice(0, dashIdx) : cleaned
    const pre = dashIdx >= 0 ? cleaned.slice(dashIdx + 1) : ''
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

  return comparePrerelease(a.pre, b.pre)
}
