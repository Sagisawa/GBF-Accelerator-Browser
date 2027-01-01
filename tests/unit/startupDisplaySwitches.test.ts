import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseWindowsBuildNumber } from '@shared/appSettingsSchema'
import {
  readPersistedDisableDirectComposition,
  resolveStartupDisableDirectComposition,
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
  it('parses Windows build numbers from os.release() strings', () => {
    expect(parseWindowsBuildNumber('10.0.19045')).toBe(19045)
    expect(parseWindowsBuildNumber('10.0.22000')).toBe(22000)
    expect(parseWindowsBuildNumber('10.0.26200')).toBe(26200)
    expect(parseWindowsBuildNumber('10.0.19045.4529')).toBe(19045)
    expect(parseWindowsBuildNumber('24.3.0')).toBeNull()
    expect(parseWindowsBuildNumber('10.0.0')).toBeNull()
    expect(parseWindowsBuildNumber('')).toBeNull()
    expect(parseWindowsBuildNumber('invalid')).toBeNull()
    expect(parseWindowsBuildNumber(undefined)).toBeNull()
  })

  it('reads persisted disableDirectComposition strictly read-only without quarantining corrupt JSON', () => {
    const dir = makeTempDir()
    const settingsPath = path.join(dir, 'app-settings.json')

    // Missing file
    expect(readPersistedDisableDirectComposition(dir)).toBeNull()

    // Explicit booleans
    fs.writeFileSync(settingsPath, JSON.stringify({ disableDirectComposition: true }), 'utf8')
    expect(readPersistedDisableDirectComposition(dir)).toBe(true)

    fs.writeFileSync(settingsPath, JSON.stringify({ disableDirectComposition: false }), 'utf8')
    expect(readPersistedDisableDirectComposition(dir)).toBe(false)

    // Invalid types or absent key
    fs.writeFileSync(settingsPath, JSON.stringify({ disableDirectComposition: 'true' }), 'utf8')
    expect(readPersistedDisableDirectComposition(dir)).toBeNull()

    fs.writeFileSync(settingsPath, JSON.stringify({ theme: 'dark' }), 'utf8')
    expect(readPersistedDisableDirectComposition(dir)).toBeNull()

    // Corrupt JSON must return null and leave the file untouched (no .corrupt-* rename)
    const corruptPayload = '{ broken json'
    fs.writeFileSync(settingsPath, corruptPayload, 'utf8')
    expect(readPersistedDisableDirectComposition(dir)).toBeNull()
    expect(fs.readdirSync(dir)).toEqual(['app-settings.json'])
    expect(fs.readFileSync(settingsPath, 'utf8')).toBe(corruptPayload)
  })

  it('resolves Scheme B startup DirectComposition switch across win10, win11, darwin, and CLI override', () => {
    // Windows 10 (build < 22000): default ON, explicit false respected
    expect(
      resolveStartupDisableDirectComposition({
        platform: 'win32',
        osRelease: '10.0.19045',
        cliHasSwitch: false,
        persistedSetting: null,
      }),
    ).toEqual({ shouldAppendSwitch: true, effectiveDisabled: true, overriddenByCli: false })
    expect(
      resolveStartupDisableDirectComposition({
        platform: 'win32',
        osRelease: '10.0.19045',
        cliHasSwitch: false,
        persistedSetting: false,
      }),
    ).toEqual({ shouldAppendSwitch: false, effectiveDisabled: false, overriddenByCli: false })

    // Windows 11 (build >= 22000): default OFF, explicit true respected
    expect(
      resolveStartupDisableDirectComposition({
        platform: 'win32',
        osRelease: '10.0.22000',
        cliHasSwitch: false,
        persistedSetting: null,
      }),
    ).toEqual({ shouldAppendSwitch: false, effectiveDisabled: false, overriddenByCli: false })
    expect(
      resolveStartupDisableDirectComposition({
        platform: 'win32',
        osRelease: '10.0.26200',
        cliHasSwitch: false,
        persistedSetting: null,
      }),
    ).toEqual({ shouldAppendSwitch: false, effectiveDisabled: false, overriddenByCli: false })
    expect(
      resolveStartupDisableDirectComposition({
        platform: 'win32',
        osRelease: '10.0.26200',
        cliHasSwitch: false,
        persistedSetting: true,
      }),
    ).toEqual({ shouldAppendSwitch: true, effectiveDisabled: true, overriddenByCli: false })

    // CLI flag overrides persisted false without duplicating switch
    expect(
      resolveStartupDisableDirectComposition({
        platform: 'win32',
        osRelease: '10.0.26200',
        cliHasSwitch: true,
        persistedSetting: false,
      }),
    ).toEqual({ shouldAppendSwitch: false, effectiveDisabled: true, overriddenByCli: true })

    // Non-Windows always disabled regardless of persisted setting or CLI flag
    expect(
      resolveStartupDisableDirectComposition({
        platform: 'darwin',
        osRelease: '24.3.0',
        cliHasSwitch: true,
        persistedSetting: true,
      }),
    ).toEqual({ shouldAppendSwitch: false, effectiveDisabled: false, overriddenByCli: false })
  })
})
