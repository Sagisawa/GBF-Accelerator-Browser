import { describe, expect, it } from 'vitest'
import {
  getAddressBarShortcutLabel,
  getAlwaysOnTopShortcutLabel,
  getImmersiveModeShortcutLabel,
  getResetWindowOpacityShortcutLabel,
  isAlwaysOnTopShortcut,
  isDarwinStandardAppCacheDir,
  isFocusAddressBarShortcut,
  isImmersiveModeShortcut,
  isResetWindowOpacityShortcut,
  isWindowsF5ReloadShortcut,
  resolveInitialPlatform,
} from '@shared/platform'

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

describe('immersive mode shortcut helpers', () => {
  it('formats platform-specific shortcut labels without conflicting with Boss Key presets', () => {
    expect(getImmersiveModeShortcutLabel('darwin')).toBe('Command+Shift+F')
    expect(getImmersiveModeShortcutLabel('darwin', { compact: true })).toBe('⌘⇧F')
    expect(getImmersiveModeShortcutLabel('win32')).toBe('Ctrl+Shift+F')
    expect(getImmersiveModeShortcutLabel('win32', { compact: true })).toBe('Ctrl+Shift+F')
    expect(getImmersiveModeShortcutLabel('linux')).toBe('Ctrl+Shift+F')
  })

  it('matches Command+Shift+F on macOS by physical KeyF code or key and rejects Ctrl/Alt combos', () => {
    expect(
      isImmersiveModeShortcut(
        { type: 'keyDown', key: 'Process', code: 'KeyF', meta: true, shift: true, control: false, alt: false },
        'darwin',
      ),
    ).toBe(true)
    expect(
      isImmersiveModeShortcut(
        { type: 'keyDown', key: 'F', meta: true, shift: true, control: false, alt: false },
        'darwin',
      ),
    ).toBe(true)
    expect(
      isImmersiveModeShortcut(
        { type: 'keyDown', key: 'F', code: 'KeyF', control: true, shift: true, meta: false, alt: false },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isImmersiveModeShortcut(
        { type: 'keyDown', key: 'Ó', code: 'KeyH', alt: true, shift: true, control: false, meta: false },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isImmersiveModeShortcut(
        { type: 'keyUp', key: 'F', code: 'KeyF', meta: true, shift: true, control: false, alt: false },
        'darwin',
      ),
    ).toBe(false)
  })

  it('matches Ctrl+Shift+F on Windows/Linux and rejects Meta/Alt combos', () => {
    expect(
      isImmersiveModeShortcut(
        { type: 'keyDown', key: 'F', code: 'KeyF', control: true, shift: true, meta: false, alt: false },
        'win32',
      ),
    ).toBe(true)
    expect(
      isImmersiveModeShortcut(
        { type: 'keyDown', key: 'F', code: 'KeyF', meta: true, shift: true, control: false, alt: false },
        'win32',
      ),
    ).toBe(false)
    expect(
      isImmersiveModeShortcut(
        { type: 'keyDown', key: 'H', code: 'KeyH', alt: true, shift: true, control: false, meta: false },
        'win32',
      ),
    ).toBe(false)
  })
})

describe('isWindowsF5ReloadShortcut', () => {
  it('matches bare F5 on Windows only and ignores macOS/Linux, repeats, and modifiers', () => {
    expect(
      isWindowsF5ReloadShortcut(
        { type: 'keyDown', key: 'F5', code: 'F5', isAutoRepeat: false, control: false, alt: false, shift: false, meta: false },
        'win32',
      ),
    ).toBe(true)
    expect(
      isWindowsF5ReloadShortcut(
        { type: 'keyDown', key: 'Process', code: 'F5', isAutoRepeat: false },
        'win32',
      ),
    ).toBe(true)
    expect(
      isWindowsF5ReloadShortcut(
        { type: 'keyDown', key: 'F5', isAutoRepeat: false },
        'win32',
      ),
    ).toBe(true)

    expect(
      isWindowsF5ReloadShortcut(
        { type: 'keyDown', key: 'F5', code: 'F5', isAutoRepeat: false },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isWindowsF5ReloadShortcut(
        { type: 'keyDown', key: 'F5', code: 'F5', isAutoRepeat: false },
        'linux',
      ),
    ).toBe(false)
    expect(
      isWindowsF5ReloadShortcut(
        { type: 'keyUp', key: 'F5', code: 'F5', isAutoRepeat: false },
        'win32',
      ),
    ).toBe(false)
    expect(
      isWindowsF5ReloadShortcut(
        { type: 'keyDown', key: 'F5', code: 'F5', isAutoRepeat: true },
        'win32',
      ),
    ).toBe(false)
    expect(
      isWindowsF5ReloadShortcut(
        { type: 'keyDown', key: 'F5', code: 'F5', control: true },
        'win32',
      ),
    ).toBe(false)
    expect(
      isWindowsF5ReloadShortcut(
        { type: 'keyDown', key: 'F5', code: 'F5', shift: true },
        'win32',
      ),
    ).toBe(false)
    expect(
      isWindowsF5ReloadShortcut(
        { type: 'keyDown', key: 'F5', code: 'F5', alt: true },
        'win32',
      ),
    ).toBe(false)
    expect(
      isWindowsF5ReloadShortcut(
        { type: 'keyDown', key: 'F5', code: 'F5', meta: true },
        'win32',
      ),
    ).toBe(false)
  })
})

describe('address bar shortcut helpers', () => {
  it('formats platform-specific address bar shortcut labels', () => {
    expect(getAddressBarShortcutLabel('darwin')).toBe('Command+D')
    expect(getAddressBarShortcutLabel('darwin', { compact: true })).toBe('⌘D')
    expect(getAddressBarShortcutLabel('win32')).toBe('Alt+D')
    expect(getAddressBarShortcutLabel('linux')).toBe('Alt+D')
  })

  it('matches Command+D on macOS and Alt+D on Windows/Linux without legacy Ctrl+L/Command+L', () => {
    expect(
      isFocusAddressBarShortcut(
        { type: 'keyDown', key: 'Process', code: 'KeyD', meta: true, control: false, shift: false, alt: false },
        'darwin',
      ),
    ).toBe(true)
    expect(
      isFocusAddressBarShortcut(
        { type: 'keyDown', key: 'd', code: 'KeyD', alt: true, meta: false, control: false, shift: false },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isFocusAddressBarShortcut(
        { type: 'keyDown', key: 'd', code: 'KeyD', control: true, meta: false, shift: false, alt: false },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isFocusAddressBarShortcut(
        { type: 'keyDown', key: 'l', code: 'KeyL', meta: true, control: false, shift: false, alt: false },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isFocusAddressBarShortcut(
        { type: 'keyDown', key: 'd', code: 'KeyD', alt: true, control: false, meta: false, shift: false },
        'win32',
      ),
    ).toBe(true)
    expect(
      isFocusAddressBarShortcut(
        { type: 'keyDown', key: 'd', code: 'KeyD', alt: true, control: false, meta: false, shift: false },
        'linux',
      ),
    ).toBe(true)
    expect(
      isFocusAddressBarShortcut(
        { type: 'keyDown', key: 'd', code: 'KeyD', alt: true, control: true, meta: false, shift: false },
        'win32',
      ),
    ).toBe(false)
    expect(
      isFocusAddressBarShortcut(
        { type: 'keyDown', key: 'd', code: 'KeyD', alt: true, control: false, meta: false, shift: true },
        'win32',
      ),
    ).toBe(false)
    expect(
      isFocusAddressBarShortcut(
        { type: 'keyDown', key: 'd', code: 'KeyD', control: true, meta: false, shift: false, alt: false },
        'win32',
      ),
    ).toBe(false)
    expect(
      isFocusAddressBarShortcut(
        { type: 'keyDown', key: 'l', code: 'KeyL', control: true, meta: false, shift: false, alt: false },
        'win32',
      ),
    ).toBe(false)
    expect(
      isFocusAddressBarShortcut(
        { type: 'keyUp', key: 'd', code: 'KeyD', alt: true, control: false, meta: false, shift: false },
        'win32',
      ),
    ).toBe(false)
    expect(
      isFocusAddressBarShortcut(
        {
          type: 'keyDown',
          key: 'd',
          code: 'KeyD',
          alt: true,
          control: false,
          meta: false,
          shift: false,
          isAutoRepeat: true,
        },
        'win32',
      ),
    ).toBe(false)
  })
})

describe('always-on-top shortcut helpers', () => {
  it('formats platform-specific always-on-top shortcut labels', () => {
    expect(getAlwaysOnTopShortcutLabel('darwin')).toBe('Command+T')
    expect(getAlwaysOnTopShortcutLabel('darwin', { compact: true })).toBe('⌘T')
    expect(getAlwaysOnTopShortcutLabel('win32')).toBe('Alt+T')
    expect(getAlwaysOnTopShortcutLabel('win32', { compact: true })).toBe('Alt+T')
    expect(getAlwaysOnTopShortcutLabel('linux')).toBe('Alt+T')
  })

  it('matches Command+T on macOS and Alt+T on Windows/Linux using physical KeyT first', () => {
    expect(
      isAlwaysOnTopShortcut(
        { type: 'keyDown', key: 'Process', code: 'KeyT', meta: true, control: false, shift: false, alt: false },
        'darwin',
      ),
    ).toBe(true)
    expect(
      isAlwaysOnTopShortcut(
        { type: 'keyDown', key: 't', meta: true, control: false, shift: false, alt: false },
        'darwin',
      ),
    ).toBe(true)
    expect(
      isAlwaysOnTopShortcut(
        { type: 'keyDown', key: 't', code: 'KeyT', alt: true, meta: false, control: false, shift: false },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isAlwaysOnTopShortcut(
        { type: 'keyDown', key: 't', code: 'KeyT', control: true, meta: false, shift: false, alt: false },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isAlwaysOnTopShortcut(
        { type: 'keyDown', key: 't', code: 'KeyT', meta: true, shift: true, control: false, alt: false },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isAlwaysOnTopShortcut(
        { type: 'keyDown', key: 't', code: 'KeyT', alt: true, control: false, meta: false, shift: false },
        'win32',
      ),
    ).toBe(true)
    expect(
      isAlwaysOnTopShortcut(
        { type: 'keyDown', key: 'Process', code: 'KeyT', alt: true, control: false, meta: false, shift: false },
        'linux',
      ),
    ).toBe(true)
    expect(
      isAlwaysOnTopShortcut(
        { type: 'keyDown', key: 't', code: 'KeyT', alt: true, control: true, meta: false, shift: false },
        'win32',
      ),
    ).toBe(false)
    expect(
      isAlwaysOnTopShortcut(
        { type: 'keyDown', key: 't', code: 'KeyT', alt: true, control: false, meta: false, shift: true },
        'win32',
      ),
    ).toBe(false)
    expect(
      isAlwaysOnTopShortcut(
        { type: 'keyDown', key: 't', code: 'KeyT', control: true, meta: false, shift: false, alt: false },
        'win32',
      ),
    ).toBe(false)
    expect(
      isAlwaysOnTopShortcut(
        { type: 'keyUp', key: 't', code: 'KeyT', alt: true, control: false, meta: false, shift: false },
        'win32',
      ),
    ).toBe(false)
    expect(
      isAlwaysOnTopShortcut(
        {
          type: 'keyDown',
          key: 't',
          code: 'KeyT',
          alt: true,
          control: false,
          meta: false,
          shift: false,
          isAutoRepeat: true,
        },
        'win32',
      ),
    ).toBe(false)
  })
})

describe('reset window opacity shortcut helpers', () => {
  it('formats platform-specific reset window opacity shortcut labels', () => {
    expect(getResetWindowOpacityShortcutLabel('darwin')).toBe('Command+Shift+O')
    expect(getResetWindowOpacityShortcutLabel('darwin', { compact: true })).toBe('⌘⇧O')
    expect(getResetWindowOpacityShortcutLabel('win32')).toBe('Ctrl+Shift+O')
    expect(getResetWindowOpacityShortcutLabel('win32', { compact: true })).toBe('Ctrl+Shift+O')
    expect(getResetWindowOpacityShortcutLabel('linux')).toBe('Ctrl+Shift+O')
  })

  it('matches Command+Shift+O on macOS and Ctrl+Shift+O on Windows/Linux using physical KeyO first', () => {
    expect(
      isResetWindowOpacityShortcut(
        { type: 'keyDown', key: 'Process', code: 'KeyO', meta: true, shift: true, control: false, alt: false },
        'darwin',
      ),
    ).toBe(true)
    expect(
      isResetWindowOpacityShortcut(
        { type: 'keyDown', key: 'O', meta: true, shift: true, control: false, alt: false },
        'darwin',
      ),
    ).toBe(true)
    expect(
      isResetWindowOpacityShortcut(
        { type: 'keyDown', key: 'O', code: 'KeyO', control: true, shift: true, meta: false, alt: false },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isResetWindowOpacityShortcut(
        { type: 'keyDown', key: 'o', code: 'KeyO', meta: true, shift: false, control: false, alt: false },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isResetWindowOpacityShortcut(
        { type: 'keyDown', key: 'O', code: 'KeyO', meta: true, shift: true, control: false, alt: true },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isResetWindowOpacityShortcut(
        { type: 'keyDown', key: 'O', code: 'KeyO', control: true, shift: true, meta: false, alt: false },
        'win32',
      ),
    ).toBe(true)
    expect(
      isResetWindowOpacityShortcut(
        { type: 'keyDown', key: 'Process', code: 'KeyO', control: true, shift: true, meta: false, alt: false },
        'linux',
      ),
    ).toBe(true)
    expect(
      isResetWindowOpacityShortcut(
        { type: 'keyDown', key: 'O', code: 'KeyO', meta: true, shift: true, control: false, alt: false },
        'win32',
      ),
    ).toBe(false)
    expect(
      isResetWindowOpacityShortcut(
        { type: 'keyDown', key: 'o', code: 'KeyO', control: true, shift: false, meta: false, alt: false },
        'win32',
      ),
    ).toBe(false)
    expect(
      isResetWindowOpacityShortcut(
        { type: 'keyUp', key: 'O', code: 'KeyO', control: true, shift: true, meta: false, alt: false },
        'win32',
      ),
    ).toBe(false)
    expect(
      isResetWindowOpacityShortcut(
        {
          type: 'keyDown',
          key: 'O',
          code: 'KeyO',
          control: true,
          shift: true,
          meta: false,
          alt: false,
          isAutoRepeat: true,
        },
        'win32',
      ),
    ).toBe(false)
  })
})
