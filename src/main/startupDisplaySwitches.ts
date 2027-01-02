import fs from 'node:fs'
import path from 'node:path'
import { sanitizeUseAngleOpenGL } from '@shared/appSettingsSchema'

export const ANGLE_SWITCH_NAME = 'use-angle'
export const ANGLE_OPENGL_BACKEND = 'gl'

export interface StartupUseAngleOpenGLResolution {
  shouldAppendSwitch: boolean
  effectiveEnabled: boolean
  overriddenByCli: boolean
  cliBackend: string | null
  cliFlag: string | null
}

/**
 * Reads `useAngleOpenGL` from `app-settings.json` strictly read-only before `app.whenReady()`.
 * Never writes or quarantines corrupt files; atomic quarantine remains owned by
 * `AppSettingsManager`.
 */
export function readPersistedUseAngleOpenGL(userDataDir: string): boolean | null {
  try {
    const raw = fs.readFileSync(path.join(userDataDir, 'app-settings.json'), 'utf8')
    // Tolerate a UTF-8 BOM written by external editors on Windows (matching atomicFile.ts).
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const value = (parsed as Record<string, unknown>).useAngleOpenGL
    return typeof value === 'boolean' ? value : null
  } catch {
    return null
  }
}

export function resolveStartupUseAngleOpenGL(options: {
  platform: NodeJS.Platform
  cliHasSwitch: boolean
  cliSwitchValue?: string | null
  persistedSetting: boolean | null
}): StartupUseAngleOpenGLResolution {
  if (options.platform !== 'win32') {
    return {
      shouldAppendSwitch: false,
      effectiveEnabled: false,
      overriddenByCli: false,
      cliBackend: null,
      cliFlag: null,
    }
  }
  if (options.cliHasSwitch) {
    const normalized =
      typeof options.cliSwitchValue === 'string' ? options.cliSwitchValue.trim().toLowerCase() : ''
    const isOpenGL = normalized === ANGLE_OPENGL_BACKEND
    const cliBackend = normalized.length > 0 ? normalized : null
    return {
      shouldAppendSwitch: false,
      effectiveEnabled: isOpenGL,
      overriddenByCli: true,
      cliBackend,
      cliFlag: cliBackend ? `--${ANGLE_SWITCH_NAME}=${cliBackend}` : `--${ANGLE_SWITCH_NAME}`,
    }
  }
  const effectiveEnabled = sanitizeUseAngleOpenGL(options.persistedSetting, options.platform)
  return {
    shouldAppendSwitch: effectiveEnabled,
    effectiveEnabled,
    overriddenByCli: false,
    cliBackend: null,
    cliFlag: null,
  }
}
