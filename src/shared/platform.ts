/**
 * Synchronously resolves the host platform before async `app:getMeta` IPC returns,
 * preventing first-frame macOS titlebar and overlay layout flicker.
 */
export function resolveInitialPlatform(options?: {
  bridgePlatform?: NodeJS.Platform
  navigatorPlatform?: string
  userAgent?: string
}): NodeJS.Platform | undefined {
  if (options?.bridgePlatform) {
    return options.bridgePlatform
  }
  if (!options && typeof window !== 'undefined') {
    const bridge = (window as { gbfShell?: { platform?: NodeJS.Platform } }).gbfShell
    if (bridge?.platform) {
      return bridge.platform
    }
  }
  const nav = typeof navigator !== 'undefined' ? navigator : undefined
  const navPlatform = options?.navigatorPlatform ?? nav?.platform ?? ''
  const ua = options?.userAgent ?? nav?.userAgent ?? ''
  if (/Mac|Darwin/i.test(navPlatform) || /Macintosh|Mac OS X/i.test(ua)) {
    return 'darwin'
  }
  if (/Win/i.test(navPlatform) || /Windows/i.test(ua)) {
    return 'win32'
  }
  if (/Linux/i.test(navPlatform) || /Linux/i.test(ua)) {
    return 'linux'
  }
  return undefined
}

const DARWIN_STANDARD_CACHE_RE =
  /^\/Users\/[^/]+\/Library\/(?:Application Support|Caches)\/[^/]+(?:\/|$)/
const DARWIN_APP_LIBRARY_BASE_RE = /\/Library\/(?:Application Support|Caches)\/[^/]+$/

function normalizePosixPath(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, '/')
  if (!trimmed) return ''
  const isAbs = trimmed.startsWith('/')
  const parts: string[] = []
  for (const seg of trimmed.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') {
        parts.pop()
      } else if (!isAbs) {
        parts.push('..')
      }
    } else {
      parts.push(seg)
    }
  }
  return (isAbs ? '/' : '') + parts.join('/')
}

/**
 * Returns true when `cacheDir` already resides inside a standard macOS
 * application support / caches directory (including this browser's `userData`
 * folder), preventing false-positive migration warnings on older Go sidecars.
 */
export function isDarwinStandardAppCacheDir(
  cacheDir: string,
  options?: { engineBaseDir?: string; userDataDir?: string },
): boolean {
  const cleanCache = normalizePosixPath(cacheDir)
  if (!cleanCache.startsWith('/')) {
    return false
  }
  if (DARWIN_STANDARD_CACHE_RE.test(cleanCache)) {
    return true
  }

  let rawUserData = options?.userDataDir ?? ''
  if (!rawUserData && options?.engineBaseDir) {
    const cleanEngineBase = normalizePosixPath(options.engineBaseDir)
    if (cleanEngineBase.endsWith('/engine')) {
      rawUserData = cleanEngineBase.slice(0, -'/engine'.length)
    }
  }
  const cleanUserData = normalizePosixPath(rawUserData)
  if (
    cleanUserData.startsWith('/') &&
    DARWIN_APP_LIBRARY_BASE_RE.test(cleanUserData) &&
    (cleanCache === cleanUserData || cleanCache.startsWith(`${cleanUserData}/`))
  ) {
    return true
  }
  return false
}

export interface ShortcutInputLike {
  type?: string
  key?: string
  code?: string
  alt?: boolean
  shift?: boolean
  control?: boolean
  meta?: boolean
  isAutoRepeat?: boolean
}

/**
 * Returns the platform-appropriate display label for the built-in immersive
 * mode shortcut (`Command+Shift+F` on macOS, `Ctrl+Shift+F` elsewhere).
 */
export function getImmersiveModeShortcutLabel(
  platform: NodeJS.Platform | undefined,
  options?: { compact?: boolean },
): string {
  if (platform === 'darwin') {
    return options?.compact ? '⌘⇧F' : 'Command+Shift+F'
  }
  return 'Ctrl+Shift+F'
}

/**
 * Matches the built-in immersive mode toggle shortcut against an Electron
 * `before-input-event` payload using physical `code === 'KeyF'` first so
 * non-Latin IME or macOS modifier combinations trigger reliably.
 */
export function isImmersiveModeShortcut(
  input: ShortcutInputLike,
  platform: NodeJS.Platform | undefined,
): boolean {
  if (input.type !== 'keyDown') return false
  const isMac = platform === 'darwin'
  const expectedPrimary = isMac
    ? Boolean(input.meta) && !input.control
    : Boolean(input.control) && !input.meta
  if (!expectedPrimary || !input.shift || input.alt) return false
  return input.code === 'KeyF' || input.key?.toLowerCase() === 'f'
}

/**
 * Matches bare `F5` on Windows (`win32`) for built-in game reload while
 * ignoring auto-repeat, modifier combinations, and macOS/Linux.
 */
export function isWindowsF5ReloadShortcut(
  input: ShortcutInputLike,
  platform: NodeJS.Platform | undefined,
): boolean {
  if (platform !== 'win32') return false
  if (input.type !== 'keyDown' || input.isAutoRepeat) return false
  if (input.control || input.alt || input.shift || input.meta) return false
  return input.code === 'F5' || input.key?.toUpperCase() === 'F5'
}

/**
 * Returns the platform-appropriate display label for hard reload (ignoring cache)
 * (`Command+Shift+R` / `⌘⇧R` on macOS, `Ctrl+Shift+R` elsewhere).
 */
export function getHardReloadShortcutLabel(
  platform: NodeJS.Platform | undefined,
  options?: { compact?: boolean },
): string {
  if (platform === 'darwin') {
    return options?.compact ? '⌘⇧R' : 'Command+Shift+R'
  }
  return 'Ctrl+Shift+R'
}

/**
 * Matches the built-in hard reload (ignore cache) shortcut against an Electron
 * `before-input-event` payload: `Command+Shift+R` on macOS, `Ctrl+Shift+R` or
 * `Ctrl+F5` on Windows/Linux, ignoring auto-repeat.
 */
export function isHardReloadShortcut(
  input: ShortcutInputLike,
  platform: NodeJS.Platform | undefined,
): boolean {
  if (input.type !== 'keyDown' || input.isAutoRepeat) return false
  if (input.alt) return false
  if (platform === 'darwin') {
    if (!input.meta || input.control || !input.shift) return false
    return input.code === 'KeyR' || input.key?.toLowerCase() === 'r'
  }
  if (!input.control || input.meta) return false
  if (input.shift) {
    return input.code === 'KeyR' || input.key?.toLowerCase() === 'r'
  }
  return input.code === 'F5' || input.key?.toUpperCase() === 'F5'
}

/**
 * Returns the platform-appropriate display label for focusing the address bar
 * (`Command+D` / `⌘D` on macOS, `Alt+D` elsewhere).
 */
export function getAddressBarShortcutLabel(
  platform: NodeJS.Platform | undefined,
  options?: { compact?: boolean },
): string {
  if (platform === 'darwin') {
    return options?.compact ? '⌘D' : 'Command+D'
  }
  return 'Alt+D'
}

/**
 * Matches `Command+D` (macOS) / `Alt+D` (Windows/Linux) against an Electron
 * `before-input-event` payload using physical `code === 'KeyD'` first.
 */
export function isFocusAddressBarShortcut(
  input: ShortcutInputLike,
  platform: NodeJS.Platform | undefined,
): boolean {
  if (input.type !== 'keyDown' || input.isAutoRepeat) return false
  const isMac = platform === 'darwin'
  const expectedModifiers = isMac
    ? Boolean(input.meta) && !input.control && !input.alt
    : Boolean(input.alt) && !input.control && !input.meta
  if (!expectedModifiers || input.shift) return false
  return input.code === 'KeyD' || input.key?.toLowerCase() === 'd'
}

/**
 * Returns the platform-appropriate display label for toggling Always on Top
 * (`Command+T` / `⌘T` on macOS, `Alt+T` elsewhere).
 */
export function getAlwaysOnTopShortcutLabel(
  platform: NodeJS.Platform | undefined,
  options?: { compact?: boolean },
): string {
  if (platform === 'darwin') {
    return options?.compact ? '⌘T' : 'Command+T'
  }
  return 'Alt+T'
}

/**
 * Matches `Command+T` (macOS) / `Alt+T` (Windows/Linux) against an Electron
 * `before-input-event` payload using physical `code === 'KeyT'` first so
 * non-Latin IME or macOS modifier combinations trigger reliably.
 */
export function isAlwaysOnTopShortcut(
  input: ShortcutInputLike,
  platform: NodeJS.Platform | undefined,
): boolean {
  if (input.type !== 'keyDown' || input.isAutoRepeat) return false
  const isMac = platform === 'darwin'
  const expectedModifiers = isMac
    ? Boolean(input.meta) && !input.control && !input.alt
    : Boolean(input.alt) && !input.control && !input.meta
  if (!expectedModifiers || input.shift) return false
  return input.code === 'KeyT' || input.key?.toLowerCase() === 't'
}

/**
 * Returns the platform-appropriate display label for restoring 100% window opacity
 * (`Command+Shift+O` / `⌘⇧O` on macOS, `Ctrl+Shift+O` elsewhere).
 */
export function getResetWindowOpacityShortcutLabel(
  platform: NodeJS.Platform | undefined,
  options?: { compact?: boolean },
): string {
  if (platform === 'darwin') {
    return options?.compact ? '⌘⇧O' : 'Command+Shift+O'
  }
  return 'Ctrl+Shift+O'
}

/**
 * Matches `Command+Shift+O` (macOS) / `Ctrl+Shift+O` (Windows/Linux) against an
 * Electron `before-input-event` payload using physical `code === 'KeyO'` first so
 * non-Latin IME or macOS modifier combinations trigger reliably.
 */
export function isResetWindowOpacityShortcut(
  input: ShortcutInputLike,
  platform: NodeJS.Platform | undefined,
): boolean {
  if (input.type !== 'keyDown' || input.isAutoRepeat) return false
  const isMac = platform === 'darwin'
  const expectedPrimary = isMac
    ? Boolean(input.meta) && !input.control
    : Boolean(input.control) && !input.meta
  if (!expectedPrimary || !input.shift || input.alt) return false
  return input.code === 'KeyO' || input.key?.toLowerCase() === 'o'
}
