import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'

let cachedIconPath: string | null | undefined

/**
 * Resolves the packaged or workspace application icon path for BrowserWindow
 * instances on platforms that support window-level icons.
 */
export function resolveAppIconPath(): string | undefined {
  if (cachedIconPath !== undefined) {
    return cachedIconPath ?? undefined
  }

  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  const candidates = [
    path.join(process.resourcesPath, 'icon.png'),
    path.join(app.getAppPath(), 'build', iconFile),
    path.join(app.getAppPath(), 'resources', 'icon.png'),
    path.join(__dirname, '../../build', iconFile),
    path.join(__dirname, '../../resources/icon.png'),
  ]

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      cachedIconPath = candidate
      return candidate
    }
  }

  cachedIconPath = null
  return undefined
}
