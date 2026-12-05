import { describe, expect, it } from 'vitest'
import {
  CapabilityNoticeTracker,
  formatCapabilityNotice,
  type CapabilityNoticeTarget,
} from '@main/extensionCapabilityNotice'

const webRequestGap = { permission: 'webRequest', apis: ['chrome.webRequest'] }

function target(overrides: Partial<CapabilityNoticeTarget> = {}): CapabilityNoticeTarget {
  return {
    extensionId: 'ext-1',
    extensionName: 'Tarou',
    version: '3.7.1',
    gaps: [webRequestGap],
    ...overrides,
  }
}

describe('CapabilityNoticeTracker', () => {
  it('ignores extensions without gaps or without a resolved extension id', () => {
    const tracker = new CapabilityNoticeTracker()
    expect(tracker.pick([target({ gaps: [] })])).toBeNull()
    expect(tracker.pick([target({ extensionId: null })])).toBeNull()
    expect(tracker.pick([])).toBeNull()
  })

  it('announces once per extension id + version and stays quiet after a reload', () => {
    const tracker = new CapabilityNoticeTracker()
    const first = target()
    expect(tracker.pick([first])).toBe(first)

    // A dropped toast is retried, because nothing was marked yet
    expect(tracker.pick([first])).toBe(first)

    tracker.mark(first)
    expect(tracker.pick([target()])).toBeNull()
  })

  it('announces again after the extension is upgraded', () => {
    const tracker = new CapabilityNoticeTracker()
    tracker.mark(target({ version: '3.7.1' }))
    const upgraded = target({ version: '4.0.0' })
    expect(tracker.pick([upgraded])).toBe(upgraded)
  })

  it('hands out one target at a time so a single toast slot is never overrun', () => {
    const tracker = new CapabilityNoticeTracker()
    const a = target({ extensionId: 'a' })
    const b = target({ extensionId: 'b' })
    expect(tracker.pick([a, b])).toBe(a)
    tracker.mark(a)
    expect(tracker.pick([a, b])).toBe(b)
  })
})

describe('formatCapabilityNotice', () => {
  it('composes a short, actionable one-liner naming the extension, version and upgrade target', () => {
    const notice = formatCapabilityNotice('zh', target())
    expect(notice).not.toBeNull()
    expect(notice!.title).toBe('功能受限')
    expect(notice!.message).toContain('Tarou v3.7.1')
    expect(notice!.message).toContain('4.0.x')
    // The top toast is a single-line pill with ellipsis: a long sentence gets cut mid-way.
    expect(notice!.message.length).toBeLessThanOrEqual(26)
  })

  it('degrades to a latest-version hint when a gap has no copy yet', () => {
    const notice = formatCapabilityNotice(
      'zh',
      target({ gaps: [{ permission: 'madeUpApi', apis: ['chrome.madeUpApi'] }] }),
    )
    expect(notice!.message).toContain('最新版本')
    expect(notice!.message).not.toContain('extensionHost.')
  })

  it('omits the name/version prefix when the manifest did not provide one', () => {
    const notice = formatCapabilityNotice('en', target({ extensionName: null, version: null }))
    expect(notice!.message).not.toContain('vnull')
    expect(notice!.message).toContain('4.0.x')
  })

  it('returns null when there is nothing to announce', () => {
    expect(formatCapabilityNotice('zh', target({ gaps: [] }))).toBeNull()
  })
})
