import fs from 'node:fs'
import path from 'node:path'

const cachedVersionsByAppPath = new Map<string, string>()

/**
 * Reads and caches `version` from `<appPath>/package.json`, falling back to `fallbackVersion`.
 * Keyed by `appPath` so production shares a single read across `index.ts` and `IpcBridge`
 * while temp-directory unit tests remain isolated from one another.
 */
export function readCachedAppVersion(appPath: string, fallbackVersion: string): string {
  const cached = cachedVersionsByAppPath.get(appPath)
  if (cached !== undefined) {
    return cached
  }
  try {
    const pkgPath = path.join(appPath, 'package.json')
    const raw = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown }
    if (typeof raw.version === 'string' && raw.version.trim()) {
      const version = raw.version.trim()
      cachedVersionsByAppPath.set(appPath, version)
      return version
    }
  } catch {
    // Fallback to Electron app version
  }
  cachedVersionsByAppPath.set(appPath, fallbackVersion)
  return fallbackVersion
}
