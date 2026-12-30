import { describe, expect, it } from 'vitest'
import {
  compareMetricMaps,
  computeLinearSlope,
  findLatestBaselineEntry,
  formatComparisonTable,
  percentile,
  summarizeSamples,
} from '../../scripts/bench-stats.mjs'

describe('bench-stats math and comparison helpers', () => {
  it('computes interpolated percentiles and ignores non-finite values', () => {
    expect(percentile([10, 20, 30, 40, 50], 50)).toBe(30)
    expect(percentile([10, 20, 30, 40, 50], 95)).toBe(48)
    expect(percentile([100, Number.NaN, 200, null as unknown as number], 50)).toBe(150)
    expect(percentile([], 50)).toBeNull()
    expect(summarizeSamples([50, 10, 30])).toEqual({
      count: 3,
      p50: 30,
      p95: 48,
      min: 10,
      max: 50,
    })
  })

  it('computes linear regression slope cleanly', () => {
    // y = 2x + 10 => slope = 2
    const slope = computeLinearSlope([
      { x: 0, y: 10 },
      { x: 10, y: 30 },
      { x: 20, y: 50 },
    ])
    expect(slope).toBeCloseTo(2, 6)
    expect(computeLinearSlope([{ x: 1, y: 10 }])).toBeNull()
    expect(
      computeLinearSlope([
        { x: 5, y: 10 },
        { x: 5, y: 20 },
      ]),
    ).toBeNull()
  })

  it('finds the latest matching platform/arch entry and flags regressions directionally', () => {
    const doc = {
      schemaVersion: 1,
      entries: [
        { id: 'v1.8', platform: 'win32', arch: 'x64', metrics: { 'startup.gameLoadedP50Ms': 800 } },
        { id: 'v1.9-mac', platform: 'darwin', arch: 'arm64', metrics: { 'startup.gameLoadedP50Ms': 700 } },
        { id: 'v1.9', platform: 'win32', arch: 'x64', metrics: { 'startup.gameLoadedP50Ms': 600 } },
      ],
    }
    expect(findLatestBaselineEntry(doc, 'win32', 'x64')?.id).toBe('v1.9')
    expect(findLatestBaselineEntry(doc, 'linux', 'x64')).toBeNull()

    const cmp = compareMetricMaps(
      {
        'startup.gameLoadedP50Ms': 750, // +25%, +150ms => WARN
        'accel.ramHitP50Ms': 75, // +7.1%, +5ms => OK
        'accel.ramSpeedupRatio': 3.5, // -41.7% (higher is better) => WARN
        'multiwindow.hibernateReclaimedMb': 160, // improved (higher is better) => OK
        'new.metric': 42,
      },
      {
        'startup.gameLoadedP50Ms': 600,
        'accel.ramHitP50Ms': 70,
        'accel.ramSpeedupRatio': 6.0,
        'multiwindow.hibernateReclaimedMb': 120,
      },
    )

    expect(cmp.warningCount).toBe(2)
    const byKey = Object.fromEntries(cmp.rows.map((r) => [r.metric, r]))
    expect(byKey['startup.gameLoadedP50Ms'].status).toBe('warn')
    expect(byKey['accel.ramHitP50Ms'].status).toBe('ok')
    expect(byKey['accel.ramSpeedupRatio'].status).toBe('warn')
    expect(byKey['multiwindow.hibernateReclaimedMb'].status).toBe('ok')
    expect(byKey['new.metric'].status).toBe('new')

    const table = formatComparisonTable(cmp, { id: 'v1.9', platform: 'win32', arch: 'x64' })
    expect(table).toContain('startup.gameLoadedP50Ms')
    expect(table).toContain('WARN')
  })
})
