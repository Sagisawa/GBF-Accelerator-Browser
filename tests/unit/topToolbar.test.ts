import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppSettingsManager } from '@main/appSettingsManager'
import { diffAppSettingsChanges } from '@main/settingsSyncDiff'
import {
  createDefaultTopToolbarConfig,
  extractCompanionToolbarPrefs,
  getToolbarItemVisibility,
  reorderToolbarItemInZone,
  sanitizeTopToolbarConfig,
  setToolbarItemConfig,
} from '@shared/toolbar'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-toolbar-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('TopToolbar shared schema & AppSettingsManager sync', () => {
  it('migrates legacy toolbar booleans, resolves legacy aliases, allows hiding reload, and keeps panel on right', () => {
    const migrated = sanitizeTopToolbarConfig(undefined, {
      tarouToolbarButtonEnabled: true,
      userscriptsToolbarButtonEnabled: true,
      customExtensionsToolbarButtonEnabled: false,
    })
    expect(getToolbarItemVisibility(migrated, 'primaryExtensionPanel')).toBe('always')
    expect(getToolbarItemVisibility(migrated, 'userscripts')).toBe('always')
    expect(getToolbarItemVisibility(migrated, 'customExtensions')).toBe('hidden')

    const sanitized = sanitizeTopToolbarConfig({
      version: 1,
      items: [
        { id: 'tarou', zone: 'left', visibility: 'always' },
        { id: 'reload', zone: 'left', visibility: 'hidden' },
        { id: 'panel', zone: 'left', visibility: 'always' },
        { id: 'mute', zone: 'right', visibility: 'invalid-mode' },
        { id: 'unknown-item', zone: 'left', visibility: 'always' },
      ],
    })
    expect(getToolbarItemVisibility(sanitized, 'primaryExtensionPanel')).toBe('always')
    expect(getToolbarItemVisibility(sanitized, 'reload')).toBe('hidden')
    expect(sanitized.items.find((i) => i.id === 'panel')?.zone).toBe('right')
    expect(getToolbarItemVisibility(sanitized, 'mute')).toBe('when-active')
    expect(new Set(sanitized.items.map((i) => i.id)).size).toBe(sanitized.items.length)
  })

  it('reorders items within a zone and extracts companion toolbar prefs cleanly', () => {
    let cfg = createDefaultTopToolbarConfig()
    cfg = reorderToolbarItemInZone(cfg, 'companion', 'left', 0)
    const leftVisible = cfg.items
      .filter((i) => i.zone === 'left' && i.visibility !== 'hidden')
      .map((i) => i.id)
    expect(leftVisible[0]).toBe('companion')

    cfg = setToolbarItemConfig(cfg, 'mute', { visibility: 'always' })
    cfg = setToolbarItemConfig(cfg, 'alwaysOnTop', { visibility: 'always' })
    expect(extractCompanionToolbarPrefs(cfg)).toEqual({
      muteVisibility: 'always',
      alwaysOnTopVisibility: 'always',
    })
  })

  it('syncs topToolbar bidirectionally with legacy booleans in AppSettingsManager and persists atomically', () => {
    const dir = makeTempDir()
    const mgr = new AppSettingsManager({ userDataDir: dir })

    const s1 = mgr.setTarouToolbarButtonEnabled(true)
    expect(s1.tarouToolbarButtonEnabled).toBe(true)
    expect(getToolbarItemVisibility(s1.topToolbar, 'primaryExtensionPanel')).toBe('always')

    let customToolbar = setToolbarItemConfig(s1.topToolbar, 'mute', { visibility: 'always' })
    customToolbar = setToolbarItemConfig(customToolbar, 'alwaysOnTop', { visibility: 'always' })
    const s2 = mgr.setTopToolbar(customToolbar)
    expect(s2.tarouToolbarButtonEnabled).toBe(true)
    expect(getToolbarItemVisibility(s2.topToolbar, 'mute')).toBe('always')

    const diffMutePin = diffAppSettingsChanges(s1, s2)
    expect(diffMutePin.companionToolbarPrefs).toBe(true)

    const s3 = mgr.setTopToolbar(setToolbarItemConfig(s2.topToolbar, 'home', { visibility: 'hidden' }))
    const diffHomeOnly = diffAppSettingsChanges(s2, s3)
    expect(diffHomeOnly.companionToolbarPrefs).toBe(false)

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(getToolbarItemVisibility(reloaded.getSettings().topToolbar, 'mute')).toBe('always')
    expect(getToolbarItemVisibility(reloaded.getSettings().topToolbar, 'home')).toBe('hidden')
    expect(reloaded.getSettings().tarouToolbarButtonEnabled).toBe(true)

    const reset = reloaded.resetToDefaults({ keepOnboardingCompleted: true })
    expect(getToolbarItemVisibility(reset.topToolbar, 'mute')).toBe('when-active')
    expect(reset.tarouToolbarButtonEnabled).toBe(false)

    mgr.dispose()
    reloaded.dispose()
  })
})
