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
