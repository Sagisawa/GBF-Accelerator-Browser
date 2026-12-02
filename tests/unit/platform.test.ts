import { describe, expect, it } from 'vitest'
import { isDarwinStandardAppCacheDir, resolveInitialPlatform } from '@shared/platform'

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

describe('isDarwinStandardAppCacheDir', () => {
  it('recognizes standard macOS Application Support and Caches app subdirectories', () => {
    expect(
      isDarwinStandardAppCacheDir(
        '/Users/nembx/Library/Application Support/gbf-accelerator-browser/cache/gbf/https',
      ),
    ).toBe(true)
    expect(
      isDarwinStandardAppCacheDir('/Users/nembx/Library/Caches/SomeApp/cache'),
    ).toBe(true)
  })

  it('recognizes cache inside custom Library userData derived from engineBaseDir', () => {
    expect(
      isDarwinStandardAppCacheDir('/Volumes/Fast/Home/Library/Application Support/CustomApp/cache/gbf/https', {
        engineBaseDir: '/Volumes/Fast/Home/Library/Application Support/CustomApp/engine',
      }),
    ).toBe(true)
  })

  it('rejects bare Library roots, non-standard directories, and path traversal', () => {
    expect(isDarwinStandardAppCacheDir('/Users/nembx/Library/Application Support')).toBe(false)
    expect(isDarwinStandardAppCacheDir('/Users/nembx/Library/Caches/')).toBe(false)
    expect(isDarwinStandardAppCacheDir('/Users/nembx/Downloads/gbf-cache')).toBe(false)
    expect(isDarwinStandardAppCacheDir('/Users/nembx/Desktop/cache')).toBe(false)
    expect(
      isDarwinStandardAppCacheDir(
        '/Users/nembx/Library/Application Support/SomeApp/../../Downloads/gbf-cache',
      ),
    ).toBe(false)
    expect(isDarwinStandardAppCacheDir('')).toBe(false)
  })
})
