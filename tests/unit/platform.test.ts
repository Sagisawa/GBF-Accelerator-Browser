import { describe, expect, it } from 'vitest'
import { resolveInitialPlatform } from '@shared/platform'

describe('resolveInitialPlatform', () => {
  it('prefers the preload bridge platform when provided', () => {
    expect(
      resolveInitialPlatform({
        bridgePlatform: 'darwin',
        navigatorPlatform: 'Win32',
        userAgent: 'Windows NT 10.0',
      }),
    ).toBe('darwin')
  })

  it('falls back to navigator platform and userAgent strings', () => {
    expect(resolveInitialPlatform({ navigatorPlatform: 'MacIntel', userAgent: '' })).toBe('darwin')
    expect(
      resolveInitialPlatform({ navigatorPlatform: '', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }),
    ).toBe('darwin')
    expect(resolveInitialPlatform({ navigatorPlatform: 'Win32', userAgent: '' })).toBe('win32')
    expect(resolveInitialPlatform({ navigatorPlatform: 'Linux x86_64', userAgent: '' })).toBe('linux')
  })

  it('returns undefined when no platform signal is available', () => {
    expect(resolveInitialPlatform({ navigatorPlatform: '', userAgent: '' })).toBeUndefined()
  })
})
