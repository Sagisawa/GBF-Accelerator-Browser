import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { app, shell } from 'electron'

export const APP_USER_MODEL_ID = 'com.sagisawa.gbf-accelerator-browser'
export const APP_DISPLAY_NAME = 'GBF Accelerator Browser'

let cachedIconPath: string | null | undefined
let cachedPngIconPath: string | null | undefined
let devShortcutCleanupTimer: NodeJS.Timeout | null = null

function firstExistingPath(candidates: string[]): string | undefined {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }
  return undefined
}

/**
 * Resolves the packaged or workspace application icon path for BrowserWindow
 * instances on platforms that support window-level icons.
 */
export function resolveAppIconPath(): string | undefined {
  if (cachedIconPath !== undefined) {
    return cachedIconPath ?? undefined
  }

  const appPath = typeof app?.getAppPath === 'function' ? app.getAppPath() : undefined
  const resourcesDir = typeof process.resourcesPath === 'string' ? process.resourcesPath : undefined
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  const candidates: string[] = []
  if (resourcesDir) candidates.push(path.join(resourcesDir, 'icon.png'))
  if (appPath) {
    candidates.push(path.join(appPath, 'build', iconFile), path.join(appPath, 'resources', 'icon.png'))
  }
  candidates.push(path.join(__dirname, '../../build', iconFile), path.join(__dirname, '../../resources/icon.png'))
  const found = firstExistingPath(candidates)

  cachedIconPath = found ?? null
  return found
}

/**
 * Resolves a PNG application icon path suitable for desktop notifications and
 * Windows AppUserModelId registration, falling back to resolveAppIconPath().
 */
export function resolveAppNotificationIconPath(): string | undefined {
  if (cachedPngIconPath !== undefined) {
    return cachedPngIconPath ?? undefined
  }

  const appPath = typeof app?.getAppPath === 'function' ? app.getAppPath() : undefined
  const resourcesDir = typeof process.resourcesPath === 'string' ? process.resourcesPath : undefined
  const candidates: string[] = []
  if (resourcesDir) candidates.push(path.join(resourcesDir, 'icon.png'))
  if (appPath) {
    candidates.push(path.join(appPath, 'resources', 'icon.png'), path.join(appPath, 'build', 'icon.png'))
  }
  candidates.push(path.join(__dirname, '../../resources/icon.png'), path.join(__dirname, '../../build/icon.png'))
  const found = firstExistingPath(candidates) ?? resolveAppIconPath()

  cachedPngIconPath = found ?? null
  return found
}

function setRegStringValue(key: string, valueName: string, data: string): Promise<void> {
  return new Promise((resolve) => {
    execFile(
      'reg.exe',
      ['add', key, '/v', valueName, '/t', 'REG_SZ', '/d', data, '/f'],
      { windowsHide: true, timeout: 3000 },
      () => resolve(),
    )
  })
}

/**
 * Removes the auto-generated Start Menu `Electron.lnk` created by Electron's
 * Windows Toast presenter in unpackaged dev runs whenever it binds to our AUMID
 * and overrides the taskbar/toast icon with electron.exe's default atom icon.
 */
export function cleanupDevElectronStartMenuShortcut(appId = APP_USER_MODEL_ID): void {
  if (process.platform !== 'win32' || app?.isPackaged) return
  try {
    const appData = app.getPath('appData')
    const electronLnk = path.join(
      appData,
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs',
      'Electron.lnk',
    )
    if (!fs.existsSync(electronLnk)) return
    const link = shell.readShortcutLink(electronLnk)
    if (link.appUserModelId === appId) {
      fs.unlinkSync(electronLnk)
    }
  } catch {
    // Ignore transient lock or unreadable shortcut errors
  }
}

/**
 * Coalesces cleanup of Electron's dev-mode `Electron.lnk` shortly after a
 * Windows Toast notification is shown.
 */
export function scheduleDevNotificationShortcutCleanup(appId = APP_USER_MODEL_ID): void {
  if (process.platform !== 'win32' || app?.isPackaged) return
  if (devShortcutCleanupTimer) {
    clearTimeout(devShortcutCleanupTimer)
  }
  devShortcutCleanupTimer = setTimeout(() => {
    devShortcutCleanupTimer = null
    cleanupDevElectronStartMenuShortcut(appId)
  }, 800)
  devShortcutCleanupTimer.unref()
}

/**
 * Resolves the macOS-specific Dock icon (squircle with Apple HIG margins) for
 * unpackaged dev runs so it matches native macOS Dock icons.
 */
export function resolveMacDockIconPath(): string | undefined {
  const appPath = typeof app?.getAppPath === 'function' ? app.getAppPath() : undefined
  const candidates: string[] = []
  if (appPath) {
    candidates.push(path.join(appPath, 'build', 'icon-mac.png'))
  }
  candidates.push(path.join(__dirname, '../../build/icon-mac.png'))
  return firstExistingPath(candidates)
}

/**
 * Sets the macOS Dock icon in unpackaged dev runs so it shows our brand icon
 * instead of the default Electron atom icon.
 */
export function applyMacDockIcon(): void {
  if (process.platform !== 'darwin' || app?.isPackaged) return
  const iconPath = resolveMacDockIconPath() ?? resolveAppNotificationIconPath()
  if (iconPath && typeof app?.dock?.setIcon === 'function') {
    app.dock.setIcon(iconPath)
  }
}

export interface ExtensionManifestLike {
  name?: unknown
  icons?: unknown
  action?: { default_icon?: unknown }
  browser_action?: { default_icon?: unknown }
  page_action?: { default_icon?: unknown }
}

export interface LoadedExtensionLike {
  id?: string
  dynamicId?: string
  url?: string
  path?: string
  name?: string
  manifest?: ExtensionManifestLike
}

export interface ExtensionSessionLike {
  extensions?: {
    getExtension?(extensionId: string): LoadedExtensionLike | undefined | null
    getAllExtensions?(): LoadedExtensionLike[]
  }
}

export const DEFAULT_EXTENSION_WINDOW_ICON_SIZES = [128, 64, 48, 32, 256, 16] as const
export const DEFAULT_EXTENSION_BADGE_ICON_SIZES = [48, 64, 128, 32, 16] as const

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function collectIconEntriesFromField(field: unknown): Array<{ size: number; relPath: string }> {
  if (typeof field === 'string') {
    const trimmed = field.trim()
    return trimmed ? [{ size: 0, relPath: trimmed }] : []
  }
  if (!isPlainRecord(field)) return []

  const entries: Array<{ size: number; relPath: string }> = []
  for (const [rawSize, rawPath] of Object.entries(field)) {
    if (typeof rawPath !== 'string') continue
    const trimmed = rawPath.trim()
    if (!trimmed) continue
    const parsedSize = Number.parseInt(rawSize, 10)
    entries.push({
      size: Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : 0,
      relPath: trimmed,
    })
  }
  return entries
}

function collectManifestIconCandidates(
  manifest: ExtensionManifestLike | null | undefined,
  preferredSizes: readonly number[],
): string[] {
  if (!manifest) return []

  const rawEntries = [
    ...collectIconEntriesFromField(manifest.icons),
    ...collectIconEntriesFromField(manifest.action?.default_icon),
    ...collectIconEntriesFromField(manifest.browser_action?.default_icon),
    ...collectIconEntriesFromField(manifest.page_action?.default_icon),
  ]
  if (rawEntries.length === 0) return []

  const ordered: string[] = []
  const seen = new Set<string>()
  const pushUnique = (relPath: string) => {
    if (!seen.has(relPath)) {
      seen.add(relPath)
      ordered.push(relPath)
    }
  }

  for (const preferred of preferredSizes) {
    for (const entry of rawEntries) {
      if (entry.size === preferred) {
        pushUnique(entry.relPath)
      }
    }
  }

  const remainingNumeric = rawEntries
    .filter((entry) => entry.size > 0)
    .sort((a, b) => b.size - a.size)
  for (const entry of remainingNumeric) {
    pushUnique(entry.relPath)
  }

  for (const entry of rawEntries) {
    pushUnique(entry.relPath)
  }

  return ordered
}

/**
 * Resolves a relative asset path strictly inside an extension directory,
 * returning undefined for traversal attempts or missing files.
 */
export function resolveExtensionAssetFilePath(
  extensionDir: string,
  rawRelativePath: string,
): string | undefined {
  let cleaned = rawRelativePath.trim().split(/[?#]/)[0]
  if (!cleaned) return undefined
  cleaned = cleaned.replace(/^[/\\]+/, '')
  while (cleaned.startsWith('./') || cleaned.startsWith('.\\')) {
    cleaned = cleaned.slice(2)
  }
  if (!cleaned) return undefined

  const baseDir = path.resolve(extensionDir)
  const targetPath = path.resolve(baseDir, cleaned)
  if (targetPath !== baseDir && !targetPath.startsWith(baseDir + path.sep)) {
    return undefined
  }
  try {
    if (!fs.existsSync(targetPath)) return undefined
    const stat = fs.statSync(targetPath)
    return stat.isFile() ? targetPath : undefined
  } catch {
    return undefined
  }
}

/**
 * Resolves a loaded extension matching a `chrome-extension://` URL from an
 * Electron Session.
 */
export function findLoadedExtensionForUrl(
  session: ExtensionSessionLike | null | undefined,
  targetUrl: string,
): LoadedExtensionLike | undefined {
  if (!session?.extensions || !targetUrl) return undefined
  let extId = ''
  try {
    const parsed = new URL(targetUrl)
    if (parsed.protocol !== 'chrome-extension:') return undefined
    extId = parsed.hostname
  } catch {
    return undefined
  }
  if (!extId) return undefined

  try {
    const direct = session.extensions.getExtension?.(extId)
    if (direct) return direct
  } catch {
    // Fall back to scanning getAllExtensions
  }

  try {
    const all = session.extensions.getAllExtensions?.()
    if (!Array.isArray(all)) return undefined
    for (const ext of all) {
      if (ext?.id === extId || ext?.dynamicId === extId) {
        return ext
      }
      if (typeof ext?.url === 'string' && ext.url) {
        const prefix = ext.url.endsWith('/') ? ext.url : `${ext.url}/`
        if (targetUrl.startsWith(prefix)) {
          return ext
        }
      }
    }
  } catch {
    return undefined
  }
  return undefined
}

/**
 * Resolves an extension's icon file path from its `manifest.json` (`icons` or
 * `action.default_icon`) inside `extensionDir`.
 */
export function resolveExtensionIconFromDir(
  extensionDir: string,
  options?: {
    manifest?: ExtensionManifestLike | null
    preferredSizes?: readonly number[]
  },
): string | undefined {
  const preferredSizes = options?.preferredSizes ?? DEFAULT_EXTENSION_WINDOW_ICON_SIZES
  let manifest = options?.manifest ?? null

  if (!manifest) {
    try {
      const manifestPath = path.join(extensionDir, 'manifest.json')
      if (fs.existsSync(manifestPath)) {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as unknown
        if (isPlainRecord(parsed)) {
          manifest = parsed as ExtensionManifestLike
        }
      }
    } catch {
      manifest = null
    }
  }

  for (const relPath of collectManifestIconCandidates(manifest, preferredSizes)) {
    const resolved = resolveExtensionAssetFilePath(extensionDir, relPath)
    if (resolved) return resolved
  }

  return undefined
}

/**
 * Resolves the native extension icon path for a `chrome-extension://` window
 * using `session.extensions` first and `fallbackExtensionDir` second.
 */
export function resolveExtensionWindowIconPath(options: {
  url?: string
  session?: ExtensionSessionLike | null
  fallbackExtensionDir?: string | null
  preferredSizes?: readonly number[]
}): string | undefined {
  const preferredSizes = options.preferredSizes ?? DEFAULT_EXTENSION_WINDOW_ICON_SIZES
  const url = options.url?.trim() ?? ''

  if (url) {
    const loaded = findLoadedExtensionForUrl(options.session, url)
    if (loaded?.path) {
      const resolved = resolveExtensionIconFromDir(loaded.path, {
        manifest: loaded.manifest,
        preferredSizes,
      })
      if (resolved) return resolved
    }
  }

  if (options.fallbackExtensionDir && (!url || url.startsWith('chrome-extension://'))) {
    return resolveExtensionIconFromDir(options.fallbackExtensionDir, { preferredSizes })
  }

  return undefined
}

/**
 * Registers Windows HKCU AppUserModelId metadata (DisplayName, IconUri,
 * IconBackgroundColor) so Toast notifications and taskbar grouping resolve to
 * the custom brand name and icon even in unpackaged or dev runs.
 */
export async function ensureWindowsAppUserModelRegistration(
  appId = APP_USER_MODEL_ID,
  displayName = APP_DISPLAY_NAME,
): Promise<void> {
  if (process.platform !== 'win32') return
  cleanupDevElectronStartMenuShortcut(appId)
  const regKey = `HKCU\\Software\\Classes\\AppUserModelId\\${appId}`
  const iconPath = resolveAppNotificationIconPath()
  const tasks = [
    setRegStringValue(regKey, 'DisplayName', displayName),
    setRegStringValue(regKey, 'IconBackgroundColor', '0'),
  ]
  if (iconPath) {
    tasks.push(setRegStringValue(regKey, 'IconUri', iconPath))
  }
  await Promise.all(tasks)
}
