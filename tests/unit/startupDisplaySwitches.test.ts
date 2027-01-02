import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  readPersistedUseAngleOpenGL,
  resolveStartupUseAngleOpenGL,
} from '@main/startupDisplaySwitches'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-startup-display-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('startupDisplaySwitches', () => {
  it('reads persisted useAngleOpenGL strictly read-only without quarantining corrupt JSON', () => {
    const dir = makeTempDir()
    const settingsPath = path.join(dir, 'app-settings.json')

    // Missing file
    expect(readPersistedUseAngleOpenGL(dir)).toBeNull()

    // Explicit booleans
    fs.writeFileSync(settingsPath, JSON.stringify({ useAngleOpenGL: true }), 'utf8')
    expect(readPersistedUseAngleOpenGL(dir)).toBe(true)

    fs.writeFileSync(settingsPath, JSON.stringify({ useAngleOpenGL: false }), 'utf8')
    expect(readPersistedUseAngleOpenGL(dir)).toBe(false)

    // Tolerates UTF-8 BOM written by Windows editors (matches readJsonFileWithQuarantine)
    fs.writeFileSync(settingsPath, `\uFEFF${JSON.stringify({ useAngleOpenGL: true })}`, 'utf8')
    expect(readPersistedUseAngleOpenGL(dir)).toBe(true)

    // Invalid types or absent key (including legacy disableDirectComposition-only config)
    fs.writeFileSync(settingsPath, JSON.stringify({ useAngleOpenGL: 'true' }), 'utf8')
    expect(readPersistedUseAngleOpenGL(dir)).toBeNull()

    fs.writeFileSync(settingsPath, JSON.stringify({ disableDirectComposition: true }), 'utf8')
    expect(readPersistedUseAngleOpenGL(dir)).toBeNull()

    // Corrupt JSON must return null and leave the file untouched (no .corrupt-* rename)
    const corruptPayload = '{ broken json'
    fs.writeFileSync(settingsPath, corruptPayload, 'utf8')
    expect(readPersistedUseAngleOpenGL(dir)).toBeNull()
    expect(fs.readdirSync(dir)).toEqual(['app-settings.json'])
    expect(fs.readFileSync(settingsPath, 'utf8')).toBe(corruptPayload)
  })

  it('resolves startup --use-angle=gl switch across win32, non-win32, and CLI overrides', () => {
    // Default off on win32; opt-in persisted true appends switch
    expect(
      resolveStartupUseAngleOpenGL({
        platform: 'win32',
        cliHasSwitch: false,
        persistedSetting: null,
      }),
    ).toEqual({
      shouldAppendSwitch: false,
      effectiveEnabled: false,
      overriddenByCli: false,
      cliBackend: null,
      cliFlag: null,
    })
    expect(
      resolveStartupUseAngleOpenGL({
        platform: 'win32',
        cliHasSwitch: false,
        persistedSetting: true,
      }),
    ).toEqual({
      shouldAppendSwitch: true,
      effectiveEnabled: true,
      overriddenByCli: false,
      cliBackend: null,
      cliFlag: null,
    })

    // CLI --use-angle=gl (case-insensitive) activates OpenGL without duplicating switch
    expect(
      resolveStartupUseAngleOpenGL({
        platform: 'win32',
        cliHasSwitch: true,
        cliSwitchValue: 'GL',
        persistedSetting: false,
      }),
    ).toEqual({
      shouldAppendSwitch: false,
      effectiveEnabled: true,
      overriddenByCli: true,
      cliBackend: 'gl',
      cliFlag: '--use-angle=gl',
    })

    // Explicit CLI backend other than gl (e.g. d3d11 or bare --use-angle) is respected and never overwritten
    expect(
      resolveStartupUseAngleOpenGL({
        platform: 'win32',
        cliHasSwitch: true,
        cliSwitchValue: 'd3d11',
        persistedSetting: true,
      }),
    ).toEqual({
      shouldAppendSwitch: false,
      effectiveEnabled: false,
      overriddenByCli: true,
      cliBackend: 'd3d11',
      cliFlag: '--use-angle=d3d11',
    })
    expect(
      resolveStartupUseAngleOpenGL({
        platform: 'win32',
        cliHasSwitch: true,
        cliSwitchValue: '',
        persistedSetting: true,
      }),
    ).toEqual({
      shouldAppendSwitch: false,
      effectiveEnabled: false,
      overriddenByCli: true,
      cliBackend: null,
      cliFlag: '--use-angle',
    })

    // Non-Windows always disabled regardless of persisted setting or CLI flag
    expect(
      resolveStartupUseAngleOpenGL({
        platform: 'darwin',
        cliHasSwitch: true,
        cliSwitchValue: 'gl',
        persistedSetting: true,
      }),
    ).toEqual({
      shouldAppendSwitch: false,
      effectiveEnabled: false,
      overriddenByCli: false,
      cliBackend: null,
      cliFlag: null,
    })
  })
})
