import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { app, nativeImage, shell, type BaseWindow, type BrowserWindow, type NativeImage } from 'electron'
import type { AppTheme } from '@shared/types'

export const APP_USER_MODEL_ID = 'com.sagisawa.gbf-accelerator-browser'
export const APP_DISPLAY_NAME = 'GBF Accelerator Browser'

const MAX_CACHED_MENU_ICONS = 64
const cachedIconPaths = new Map<AppTheme, string | null>()
const cachedNativeIcons = new Map<string, NativeImage>()
const cachedMenuIcons = new Map<string, NativeImage | null>()
let cachedPngIconPath: string | null | undefined
let lastAppliedMacDockTheme: AppTheme | null = null
let devShortcutCleanupTimer: NodeJS.Timeout | null = null

export function resetAppIconCacheForTests(): void {
  cachedIconPaths.clear()
  cachedNativeIcons.clear()
  cachedMenuIcons.clear()
  cachedPngIconPath = undefined
  lastAppliedMacDockTheme = null
}

function firstExistingPath(candidates: string[]): string | undefined {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }
  return undefined
}

function collectAppIconCandidates(options: {
  resourcesFile: string
  buildFile: string
  workspaceResourcesFirst: boolean
}): string[] {
  const appPath = typeof app?.getAppPath === 'function' ? app.getAppPath() : undefined
  const resourcesDir = typeof process.resourcesPath === 'string' ? process.resourcesPath : undefined
  const candidates: string[] = []
  if (resourcesDir) {
    candidates.push(path.join(resourcesDir, options.resourcesFile))
  }
  const addPair = (resPath: string, buildPath: string) => {
    if (options.workspaceResourcesFirst) {
      candidates.push(resPath, buildPath)
    } else {
      candidates.push(buildPath, resPath)
    }
  }
  if (appPath) {
    addPair(path.join(appPath, 'resources', options.resourcesFile), path.join(appPath, 'build', options.buildFile))
  }
  if (!app?.isPackaged) {
    addPair(
      path.join(__dirname, '../../resources', options.resourcesFile),
      path.join(__dirname, '../../build', options.buildFile),
    )
  }
  return candidates
}

/**
 * Resolves the packaged or workspace application icon path for BrowserWindow
 * instances on platforms that support window-level icons.
 */
export function resolveAppIconPath(theme: AppTheme = 'light'): string | undefined {
  const normalized: AppTheme = theme === 'dark' ? 'dark' : 'light'
  if (cachedIconPaths.has(normalized)) {
    return cachedIconPaths.get(normalized) ?? undefined
  }

  let found: string | undefined
  if (normalized === 'dark') {
    found =
      firstExistingPath(
        collectAppIconCandidates({
          resourcesFile: 'icon-dark.png',
          buildFile: 'icon-dark.png',
          workspaceResourcesFirst: true,
        }),
      ) ?? resolveAppIconPath('light')
  } else {
    found = firstExistingPath(
      collectAppIconCandidates({
        resourcesFile: 'icon.png',
        buildFile: process.platform === 'win32' ? 'icon.ico' : 'icon.png',
        workspaceResourcesFirst: false,
      }),
    )
  }

  cachedIconPaths.set(normalized, found ?? null)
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
 * both packaged and unpackaged runs so it can follow theme changes at runtime.
 */
export function resolveMacDockIconPath(theme: AppTheme = 'light'): string | undefined {
  const normalized: AppTheme = theme === 'dark' ? 'dark' : 'light'
  const fileName = normalized === 'dark' ? 'icon-mac-dark.png' : 'icon-mac.png'
  const appPath = typeof app?.getAppPath === 'function' ? app.getAppPath() : undefined
  const resourcesDir = typeof process.resourcesPath === 'string' ? process.resourcesPath : undefined
  const candidates: string[] = []
  if (resourcesDir) {
    candidates.push(path.join(resourcesDir, fileName))
  }
  if (appPath) {
    candidates.push(path.join(appPath, 'build', fileName))
  }
  if (!app?.isPackaged) {
    candidates.push(path.join(__dirname, '../../build', fileName))
  }
  const found = firstExistingPath(candidates)
  if (!found && normalized === 'dark') {
    return resolveMacDockIconPath('light')
  }
  return found
}

function resolveCachedIconInput(iconPath: string): NativeImage | string {
  if (typeof nativeImage?.createFromPath === 'function') {
    const cached = cachedNativeIcons.get(iconPath)
    if (cached) return cached
    const img = nativeImage.createFromPath(iconPath)
    if (img && typeof img.isEmpty === 'function' && !img.isEmpty()) {
      cachedNativeIcons.set(iconPath, img)
      return img
    }
  }
  return iconPath
}

/**
 * Sets the macOS Dock icon according to the active theme. In packaged light
 * startup, preserves the bundle's native `.icns` unless switching themes.
 */
export function applyMacDockIcon(theme: AppTheme = 'light'): void {
  if (process.platform !== 'darwin') return
  const normalized: AppTheme = theme === 'dark' ? 'dark' : 'light'
  if (lastAppliedMacDockTheme === normalized) return

  if (app?.isPackaged && lastAppliedMacDockTheme === null && normalized === 'light') {
    lastAppliedMacDockTheme = 'light'
    return
  }

  const iconPath = resolveMacDockIconPath(normalized) ?? resolveAppNotificationIconPath()
  if (iconPath && typeof app?.dock?.setIcon === 'function') {
    try {
      app.dock.setIcon(resolveCachedIconInput(iconPath))
      lastAppliedMacDockTheme = normalized
    } catch {
      // Ignore transient icon decode or Dock unavailability errors
    }
  }
}

/**
 * Updates a native window's taskbar/titlebar icon on non-macOS platforms to
 * match the active application theme.
 */
export function applyWindowIconForTheme(
  win: BaseWindow | BrowserWindow | null | undefined,
  theme: AppTheme = 'light',
): void {
  if (process.platform === 'darwin') return
  if (!win || win.isDestroyed() || typeof win.setIcon !== 'function') return
  const iconPath = resolveAppIconPath(theme)
  if (iconPath) {
    try {
      win.setIcon(resolveCachedIconInput(iconPath))
    } catch {
      // Ignore transient icon file locks or mid-teardown window errors
    }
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
 * Case-aware (win32) containment check for two real filesystem paths.
 * `path.relative` already normalises drive-letter casing on Windows, but a lowered comparison
 * additionally protects against mixed-case roots and drive-root (`C:\`) edge cases.
 */
export function isPathInsideRoot(root: string, target: string): boolean {
  const normalize = (value: string): string => {
    const resolved = path.resolve(value)
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
  const rel = path.relative(normalize(root), normalize(target))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/**
 * Resolves a relative asset path strictly inside an extension directory,
 * returning undefined for traversal attempts or missing files.
 *
 * `extraAllowedRoots` exists for staged extensions whose resource directories are junctions
 * into the user's read-only source directory: a real path that lands there is still legitimate
 * extension content, while any other target is a symlink escape and is rejected.
 */
export function resolveExtensionAssetFilePath(
  extensionDir: string,
  rawRelativePath: string,
  extraAllowedRoots?: ReadonlyArray<string | null | undefined>,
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
    if (!stat.isFile()) return undefined

    const allowedRoots: string[] = []
    try {
      allowedRoots.push(fs.realpathSync(baseDir))
    } catch {
      return undefined
    }
    for (const root of extraAllowedRoots ?? []) {
      if (!root) continue
      try {
        allowedRoots.push(fs.realpathSync(path.resolve(root)))
      } catch {
        // A missing source dir simply cannot authorise anything.
      }
    }
    // Resolve once and hand back the real path: reading the lexical path afterwards would
    // reopen the door to a symlink swap between the check and the read.
    const realTarget = fs.realpathSync(targetPath)
    const contained = allowedRoots.some((root) => isPathInsideRoot(root, realTarget))
    return contained ? realTarget : undefined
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
    extraAllowedRoots?: ReadonlyArray<string | null | undefined>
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
    const resolved = resolveExtensionAssetFilePath(
      extensionDir,
      relPath,
      options?.extraAllowedRoots,
    )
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
  extraAllowedRoots?: ReadonlyArray<string | null | undefined>
}): string | undefined {
  const preferredSizes = options.preferredSizes ?? DEFAULT_EXTENSION_WINDOW_ICON_SIZES
  const url = options.url?.trim() ?? ''

  if (url) {
    const loaded = findLoadedExtensionForUrl(options.session, url)
    if (loaded?.path) {
      const resolved = resolveExtensionIconFromDir(loaded.path, {
        manifest: loaded.manifest,
        preferredSizes,
        extraAllowedRoots: options.extraAllowedRoots,
      })
      if (resolved) return resolved
    }
  }

  if (options.fallbackExtensionDir && (!url || url.startsWith('chrome-extension://'))) {
    return resolveExtensionIconFromDir(options.fallbackExtensionDir, {
      preferredSizes,
      extraAllowedRoots: options.extraAllowedRoots,
    })
  }

  return undefined
}

function setCachedMenuIcon(key: string, value: NativeImage | null): void {
  if (cachedMenuIcons.size >= MAX_CACHED_MENU_ICONS && !cachedMenuIcons.has(key)) {
    const oldestKey = cachedMenuIcons.keys().next().value
    if (oldestKey !== undefined) {
      cachedMenuIcons.delete(oldestKey)
    }
  }
  cachedMenuIcons.set(key, value)
}

function buildProportionalResizeOptions(
  origSize: { width: number; height: number } | null,
  target: number,
): Electron.ResizeOptions {
  if (
    !origSize ||
    origSize.width <= 0 ||
    origSize.height <= 0 ||
    origSize.width === origSize.height
  ) {
    return { width: target, height: target, quality: 'best' }
  }
  return origSize.width > origSize.height
    ? { width: target, quality: 'best' }
    : { height: target, quality: 'best' }
}

/**
 * Decodes an image data URL into a `NativeImage` sized for native menus (default 16x16),
 * adding a 2x PNG representation for Retina displays when the source is larger.
 */
export function createMenuIconFromDataUrl(
  dataUrl: string | null | undefined,
  size = 16,
): NativeImage | undefined {
  if (
    !dataUrl ||
    typeof dataUrl !== 'string' ||
    !dataUrl.startsWith('data:image/') ||
    typeof nativeImage?.createFromDataURL !== 'function'
  ) {
    return undefined
  }

  const logicalSize = Number.isFinite(size) && size > 0 ? Math.round(size) : 16
  const digest = crypto.createHash('sha256').update(dataUrl).digest('hex')
  const cacheKey = `${logicalSize}:${digest}`
  if (cachedMenuIcons.has(cacheKey)) {
    return cachedMenuIcons.get(cacheKey) ?? undefined
  }

  try {
    const src = nativeImage.createFromDataURL(dataUrl)
    if (!src || typeof src.isEmpty !== 'function' || src.isEmpty()) {
      setCachedMenuIcon(cacheKey, null)
      return undefined
    }

    const origSize = typeof src.getSize === 'function' ? src.getSize() : null
    const resized1x =
      typeof src.resize === 'function'
        ? src.resize(buildProportionalResizeOptions(origSize, logicalSize))
        : src
    if (!resized1x || (typeof resized1x.isEmpty === 'function' && resized1x.isEmpty())) {
      setCachedMenuIcon(cacheKey, null)
      return undefined
    }

    let result: NativeImage = resized1x
    if (
      typeof nativeImage.createEmpty === 'function' &&
      typeof resized1x.toPNG === 'function'
    ) {
      const composite = nativeImage.createEmpty()
      if (composite && typeof composite.addRepresentation === 'function') {
        // Omit width/height when passing encoded PNG buffers so Electron does not treat them as raw bitmaps.
        let addedCount = 0
        const png1x = resized1x.toPNG()
        if (png1x && png1x.length > 0) {
          composite.addRepresentation({ scaleFactor: 1.0, buffer: png1x })
          addedCount += 1
        }

        const shouldAdd2x =
          !origSize || origSize.width > logicalSize || origSize.height > logicalSize
        if (shouldAdd2x && typeof src.resize === 'function') {
          const resized2x = src.resize(buildProportionalResizeOptions(origSize, logicalSize * 2))
          if (
            resized2x &&
            (typeof resized2x.isEmpty !== 'function' || !resized2x.isEmpty()) &&
            typeof resized2x.toPNG === 'function'
          ) {
            const png2x = resized2x.toPNG()
            if (png2x && png2x.length > 0) {
              composite.addRepresentation({ scaleFactor: 2.0, buffer: png2x })
              addedCount += 1
            }
          }
        }

        if (addedCount > 0 && (typeof composite.isEmpty !== 'function' || !composite.isEmpty())) {
          result = composite
        }
      }
    }

    setCachedMenuIcon(cacheKey, result)
    return result
  } catch {
    return undefined
  }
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
