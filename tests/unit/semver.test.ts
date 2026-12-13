import { describe, expect, it } from 'vitest'
import { compareSemver, normalizeVersionString } from '../../src/shared/semver'

describe('normalizeVersionString', () => {
  it('trims whitespace, strips a leading v/V prefix, and rejects blanks/non-strings', () => {
    expect(normalizeVersionString('  v1.2.3 ')).toBe('1.2.3')
    expect(normalizeVersionString('V2.0.0-beta.1')).toBe('2.0.0-beta.1')
    expect(normalizeVersionString('   ')).toBeNull()
    expect(normalizeVersionString(null)).toBeNull()
    expect(normalizeVersionString(123)).toBeNull()
  })
})

describe('compareSemver', () => {
  it('orders major, minor, and patch versions numerically', () => {
    expect(compareSemver('1.10.0', '1.2.0')).toBe(1)
    expect(compareSemver('v1.2.3', '1.2.3')).toBe(0)
    expect(compareSemver('1.2.3', '1.2.4')).toBe(-1)
    expect(compareSemver('2.0.0', '1.99.99')).toBe(1)
  })

  it('orders release vs prerelease, multi-hyphen prereleases, numeric segments, and build metadata per SemVer 2.0.0', () => {
    // Stable release always beats prerelease of the same core version
    expect(compareSemver('1.5.0', '1.5.0-rc.1')).toBe(1)
    expect(compareSemver('1.5.0-rc.1', '1.5.0')).toBe(-1)

    // Multi-hyphen prerelease identifiers must not truncate after the first hyphen
    expect(compareSemver('1.5.0-beta-2', '1.5.0-beta-1')).toBe(1)
    expect(compareSemver('1.5.0-beta-1', '1.5.0-beta-2')).toBe(-1)

    // Numeric dot identifiers compare numerically (beta.10 > beta.2)
    expect(compareSemver('1.5.0-beta.10', '1.5.0-beta.2')).toBe(1)
    expect(compareSemver('1.5.0-beta.2', '1.5.0-beta.10')).toBe(-1)

    // Numeric identifiers have lower precedence than non-numeric identifiers
    expect(compareSemver('1.5.0-1', '1.5.0-alpha')).toBe(-1)
    expect(compareSemver('1.5.0-alpha', '1.5.0-1')).toBe(1)

    // More dot identifiers win when prefix matches
    expect(compareSemver('1.5.0-alpha.1', '1.5.0-alpha')).toBe(1)
    expect(compareSemver('1.5.0-alpha', '1.5.0-alpha.1')).toBe(-1)

    // Build metadata (+...) must be ignored for precedence comparisons
    expect(compareSemver('1.5.0+build.123', '1.5.0+build.999')).toBe(0)
    expect(compareSemver('1.5.0-beta.2+sha.abc', '1.5.0-beta.10+sha.def')).toBe(-1)
  })
})
