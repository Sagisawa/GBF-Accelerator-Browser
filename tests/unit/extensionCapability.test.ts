import { describe, expect, it } from 'vitest'
import {
  capabilityGapMessageKey,
  capabilityGapToastKey,
  capabilityGapUpgradeKey,
  cloneCapabilityGaps,
  detectExtensionCapabilityGaps,
  HOST_CAPABILITY_GAPS,
} from '@shared/extensionCapability'

describe('extension capability gaps', () => {
  it('reports webRequest as an unimplemented API surface', () => {
    expect(detectExtensionCapabilityGaps(['storage', 'webRequest', 'tabs'])).toEqual([
      { permission: 'webRequest', apis: ['chrome.webRequest'] },
    ])
  })

  it('ignores permissions the host implements', () => {
    expect(
      detectExtensionCapabilityGaps([
        'storage',
        'tabs',
        'debugger',
        'notifications',
        'sidePanel',
        'scripting',
      ]),
    ).toEqual([])
  })

  it('deduplicates repeated declarations and tolerates junk input', () => {
    expect(
      detectExtensionCapabilityGaps(['webRequest', ' webRequest ', 'webRequest']),
    ).toHaveLength(1)
    expect(detectExtensionCapabilityGaps([])).toEqual([])
    expect(detectExtensionCapabilityGaps(null)).toEqual([])
    expect(detectExtensionCapabilityGaps(undefined)).toEqual([])
  })

  it('returns copies so callers cannot mutate the shared catalogue', () => {
    const gaps = detectExtensionCapabilityGaps(['webRequest'])
    gaps[0].apis.push('chrome.webRequest.onBeforeRequest')
    expect(HOST_CAPABILITY_GAPS[0].apis).toEqual(['chrome.webRequest'])
  })

  it('maps each gap to stable i18n keys', () => {
    const gaps = detectExtensionCapabilityGaps(['webRequest'])
    expect(capabilityGapMessageKey(gaps[0])).toBe('extensionHost.capabilityGap.webRequest')
    expect(capabilityGapUpgradeKey(gaps[0])).toBe('extensionHost.capabilityGapUpgrade.webRequest')
    expect(capabilityGapToastKey(gaps[0])).toBe('extensionHost.capabilityGapToast.webRequest')
  })

  it('clones gaps so status payloads never alias cached metadata', () => {
    const source = detectExtensionCapabilityGaps(['webRequest'])
    const copy = cloneCapabilityGaps(source)
    expect(copy).toEqual(source)
    copy[0].apis.push('chrome.webRequest.onBeforeRequest')
    expect(source[0].apis).toEqual(['chrome.webRequest'])
  })
})
