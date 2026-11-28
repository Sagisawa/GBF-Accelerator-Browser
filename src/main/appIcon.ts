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
