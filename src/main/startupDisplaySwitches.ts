import fs from 'node:fs'
import path from 'node:path'
import { sanitizeDisableDirectComposition } from '@shared/appSettingsSchema'

export interface StartupDisableDirectCompositionResolution {
  shouldAppendSwitch: boolean
  effectiveDisabled: boolean
  overriddenByCli: boolean
}

/**
 * Reads `disableDirectComposition` from `app-settings.json` strictly read-only before
 * `app.whenReady()`. Never writes or quarantines corrupt files; atomic quarantine remains
 * owned by `AppSettingsManager`.
 */
export function readPersistedDisableDirectComposition(userDataDir: string): boolean | null {
  try {
    const raw = fs.readFileSync(path.join(userDataDir, 'app-settings.json'), 'utf8')
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const value = (parsed as Record<string, unknown>).disableDirectComposition
    return typeof value === 'boolean' ? value : null
  } catch {
    return null
  }
}

export function resolveStartupDisableDirectComposition(options: {
  platform: NodeJS.Platform
  osRelease: string
  cliHasSwitch: boolean
  persistedSetting: boolean | null
}): StartupDisableDirectCompositionResolution {
  if (options.platform !== 'win32') {
    return {
      shouldAppendSwitch: false,
      effectiveDisabled: false,
      overriddenByCli: false,
    }
  }
  if (options.cliHasSwitch) {
    return {
      shouldAppendSwitch: false,
      effectiveDisabled: true,
      overriddenByCli: true,
    }
  }
  const effectiveDisabled = sanitizeDisableDirectComposition(
    options.persistedSetting,
    options.platform,
    options.osRelease,
  )
  return {
    shouldAppendSwitch: effectiveDisabled,
    effectiveDisabled,
    overriddenByCli: false,
  }
}
