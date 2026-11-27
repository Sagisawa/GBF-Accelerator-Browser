import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'

let cachedIconPath: string | null | undefined
let cachedPngIconPath: string | null | undefined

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

  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  const found = firstExistingPath([
    path.join(process.resourcesPath, 'icon.png'),
    path.join(app.getAppPath(), 'build', iconFile),
    path.join(app.getAppPath(), 'resources', 'icon.png'),
    path.join(__dirname, '../../build', iconFile),
    path.join(__dirname, '../../resources/icon.png'),
  ])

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

  const found =
    firstExistingPath([
      path.join(process.resourcesPath, 'icon.png'),
      path.join(app.getAppPath(), 'resources', 'icon.png'),
      path.join(__dirname, '../../resources/icon.png'),
      path.join(app.getAppPath(), 'build', 'icon.png'),
      path.join(__dirname, '../../build/icon.png'),
    ]) ?? resolveAppIconPath()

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
 * Registers Windows HKCU AppUserModelId metadata (DisplayName, IconUri,
 * IconBackgroundColor) so Toast notifications and taskbar grouping resolve to
 * the custom brand name and icon even in unpackaged or dev runs.
 */
export async function ensureWindowsAppUserModelRegistration(
  appId: string,
  displayName: string,
): Promise<void> {
  if (process.platform !== 'win32') return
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
