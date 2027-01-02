import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyAppSettingsFieldPatch,
  cloneAppSettings,
  createDefaultAppSettings,
  extractExportableAppSettings,
  extractImportedAppSettingsPatch,
  isAppSettingsGroupName,
  pickAppSettingsGroupPatch,
  sanitizeBossKeyPatch,
  sanitizeUseAngleOpenGL,
} from '@shared/appSettingsSchema'
import { getToolbarItemVisibility } from '@shared/toolbar'
import { AppSettingsManager } from '@main/appSettingsManager'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-settings-schema-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('appSettingsSchema & grouped patch architecture', () => {
  it('validates group names and strictly isolates keys per group via pickAppSettingsGroupPatch', () => {
    expect(isAppSettingsGroupName('immersive')).toBe(true)
    expect(isAppSettingsGroupName('topBar')).toBe(true)
    // Command-driven flows (bossKey, onboarding) stay outside generic data-config groups
    expect(isAppSettingsGroupName('bossKey')).toBe(false)
    expect(isAppSettingsGroupName('unknown')).toBe(false)
    expect(isAppSettingsGroupName(null)).toBe(false)

    // Cross-group, unknown, and non-patchable command/internal keys are stripped
    const filteredImmersive = pickAppSettingsGroupPatch('immersive', {
      immersiveToolbarTrigger: 'hover',
      immersiveHoverCenterAnchor: 'window',
      immersiveToolbarHideDelayMs: 1200,
      theme: 'dark',
      debugMode: true,
      onboardingCompleted: true,
      ignoredUpdateVersion: 'v9.9.9',
      evilProto: 'nope',
    })
    expect(filteredImmersive).toEqual({
      immersiveToolbarTrigger: 'hover',
      immersiveHoverCenterAnchor: 'window',
      immersiveToolbarHideDelayMs: 1200,
    })

    // Non-patchable keys (ignoredUpdateVersion, onboardingCompleted) are rejected even on general
    const filteredGeneral = pickAppSettingsGroupPatch('general', {
      theme: 'dark',
      onboardingCompleted: true,
      ignoredUpdateVersion: 'v9.9.9',
      windowOpacity: 0.5,
    })
    expect(filteredGeneral).toEqual({ theme: 'dark' })

    // BossKey command sanitizer strictly validates booleans (ignores non-boolean strings like 'false')
    expect(
      sanitizeBossKeyPatch({
        enabled: true,
        accelerator: 'Alt+Q',
        muteOnHide: false,
        theme: 'dark',
      }),
    ).toEqual({ enabled: true, accelerator: 'Alt+Q', muteOnHide: false })
    expect(
      sanitizeBossKeyPatch({
        enabled: 'false',
        accelerator: 123,
        muteOnHide: 'yes',
      }),
    ).toEqual({})
    expect(sanitizeBossKeyPatch(null)).toEqual({})
    expect(sanitizeBossKeyPatch(['enabled'])).toEqual({})

    // Non-object or array payloads produce an empty patch
    expect(pickAppSettingsGroupPatch('window', null)).toEqual({})
    expect(pickAppSettingsGroupPatch('window', ['windowOpacity'])).toEqual({})
  })

  it('applies atomic multi-field patches with deep equality checks and bidirectional topToolbar sync', () => {
    const base = createDefaultAppSettings('win32')

    // No-op patch returns identical reference and empty changedKeys
    const noop = applyAppSettingsFieldPatch(
      base,
      {
        theme: base.theme,
        homePage: { ...base.homePage },
        addressBarQuickSites: [],
      },
      { platform: 'win32' },
    )
    expect(noop.next).toBe(base)
    expect(noop.changedKeys.size).toBe(0)

    // Atomic topBar patch flips order + tier + legacy flag together and syncs topToolbar
    const topRes = applyAppSettingsFieldPatch(
      base,
      {
        topChromeOrder: 'bookmarks-first',
        topChromeTier: 2,
        tarouToolbarButtonEnabled: true,
      },
      { platform: 'win32' },
    )
    expect(topRes.next.topChromeOrder).toBe('bookmarks-first')
    expect(topRes.next.topChromeTier).toBe(2)
    expect(topRes.next.tarouToolbarButtonEnabled).toBe(true)
    expect(getToolbarItemVisibility(topRes.next.topToolbar, 'primaryExtensionPanel')).toBe('always')
    expect(Array.from(topRes.changedKeys).sort()).toEqual([
      'tarouToolbarButtonEnabled',
      'topChromeOrder',
      'topChromeTier',
      'topToolbar',
    ])
  })

  it('emits once per atomic multi-field patchSettingsGroup call with change metadata and isolates groups', () => {
    const dir = makeTempDir()
    const recordedMeta: Array<{ group: string; changedKeys: readonly string[] } | null> = []
    const onSettingsChanged = vi.fn(() => {
      recordedMeta.push(mgr.getLastChangeMeta())
    })
    const onDebugModeChanged = vi.fn()
    const registered: string[] = []
    const mgr = new AppSettingsManager({
      userDataDir: dir,
      onSettingsChanged,
      onDebugModeChanged,
      shortcutAdapter: {
        register: (accel) => {
          registered.push(accel)
          return true
        },
        unregister: () => {},
        unregisterAll: () => {},
      },
    })

    expect(mgr.getLastChangeMeta()).toBeNull()

    const next = mgr.patchSettingsGroup('immersive', {
      immersiveToolbarTrigger: 'hover',
      immersiveHoverArea: 'center',
      immersiveHoverCenterAnchor: 'window',
      immersiveToolbarHideDelayMs: 900,
      // Attempt cross-group / command mutation -> must be ignored
      ...({ debugMode: true, theme: 'dark', onboardingCompleted: true } as Record<string, unknown>),
    })
    expect(onSettingsChanged).toHaveBeenCalledTimes(1)
    expect(onSettingsChanged).toHaveBeenLastCalledWith(
      expect.objectContaining({
        immersiveToolbarTrigger: 'hover',
        immersiveHoverCenterAnchor: 'window',
        immersiveToolbarHideDelayMs: 900,
      }),
    )
    expect(recordedMeta.at(-1)).toEqual({
      group: 'immersive',
      changedKeys: [
        'immersiveToolbarTrigger',
        'immersiveHoverCenterAnchor',
        'immersiveToolbarHideDelayMs',
      ],
    })
    expect(onDebugModeChanged).not.toHaveBeenCalled()
    expect(next.immersiveToolbarTrigger).toBe('hover')
    expect(next.immersiveHoverCenterAnchor).toBe('window')
    expect(next.immersiveToolbarHideDelayMs).toBe(900)
    expect(next.debugMode).toBe(false)
    expect(next.theme).toBe('light')
    expect(next.onboardingCompleted).toBe(false)

    // Zero-clone narrow getter returns current primitive without full clone
    expect(mgr.getSetting('immersiveHoverCenterAnchor')).toBe('window')
    expect(mgr.getSetting('immersiveToolbarHideDelayMs')).toBe(900)

    // Re-applying identical values does not write or emit
    mgr.patchSettingsGroup('immersive', {
      immersiveHoverCenterAnchor: 'window',
      immersiveToolbarHideDelayMs: 900,
    })
    expect(onSettingsChanged).toHaveBeenCalledTimes(1)

    // General group debugMode triggers onDebugModeChanged once and tags metadata
    mgr.patchSettingsGroup('general', { debugMode: true })
    expect(onDebugModeChanged).toHaveBeenCalledTimes(1)
    expect(onDebugModeChanged).toHaveBeenLastCalledWith(true)
    expect(recordedMeta.at(-1)).toEqual({
      group: 'general',
      changedKeys: ['debugMode'],
    })

    // Command channels carry distinct diagnostic groups
    mgr.completeOnboarding(true)
    expect(recordedMeta.at(-1)).toEqual({
      group: 'onboarding',
      changedKeys: ['onboardingCompleted'],
    })

    const bk = mgr.updateBossKey({ enabled: true, accelerator: 'Alt+W' })
    expect(bk.bossKeyRegistered).toBe(true)
    expect(registered).toContain('Alt+W')
    expect(recordedMeta.at(-1)).toEqual({
      group: 'bossKey',
      changedKeys: ['bossKey'],
    })

    // Persisted cleanly across reload
    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().immersiveHoverCenterAnchor).toBe('window')
    expect(reloaded.getSettings().immersiveToolbarHideDelayMs).toBe(900)
    expect(reloaded.getSettings().debugMode).toBe(true)
    expect(reloaded.getSettings().onboardingCompleted).toBe(true)
  })

  it('persists non-bossKey imported fields even when conflicting bossKey registration rolls back', () => {
    const dir = makeTempDir()
    const recordedMeta: Array<{ group: string; changedKeys: readonly string[] } | null> = []
    const onSettingsChanged = vi.fn(() => {
      recordedMeta.push(mgr.getLastChangeMeta())
    })
    const mgr = new AppSettingsManager({
      userDataDir: dir,
      onSettingsChanged,
      shortcutAdapter: {
        register: (accel) => accel !== 'Alt+Conflict',
        unregister: () => {},
        unregisterAll: () => {},
      },
    })

    // Pure updateBossKey failure rolls back without writing to disk
    const failedBk = mgr.updateBossKey({ enabled: true, accelerator: 'Alt+Conflict' })
    expect(failedBk.bossKeyRegistered).toBe(false)
    expect(failedBk.bossKeyError).toBeTruthy()
    expect(fs.existsSync(path.join(dir, 'app-settings.json'))).toBe(false)
    expect(recordedMeta.at(-1)).toEqual({
      group: 'bossKey',
      changedKeys: ['bossKeyError'],
    })

    // Importing non-bossKey fields + conflicting bossKey rolls back ONLY bossKey and persists the rest
    const imported = mgr.applyImportedSettings({
      theme: 'dark',
      immersiveHoverCenterAnchor: 'window',
      bossKey: { enabled: true, accelerator: 'Alt+Conflict' },
    })
    expect(imported.theme).toBe('dark')
    expect(imported.immersiveHoverCenterAnchor).toBe('window')
    expect(imported.bossKey.enabled).toBe(false)
    expect(imported.bossKeyError).toBeTruthy()
    expect(recordedMeta.at(-1)).toEqual({
      group: 'import',
      changedKeys: ['theme', 'immersiveHoverCenterAnchor', 'bossKeyError'],
    })

    // Reload verifies non-bossKey imported fields survived on disk
    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().theme).toBe('dark')
    expect(reloaded.getSettings().immersiveHoverCenterAnchor).toBe('window')
    expect(reloaded.getSettings().bossKey.enabled).toBe(false)
  })

  it('extracts exportable settings without runtime/internal fields, clones nested objects, and sanitizes backup imports', () => {
    const settings = {
      ...createDefaultAppSettings('win32'),
      onboardingCompleted: true,
      debugMode: true,
      ignoredUpdateVersion: 'v2.0.0',
      bossKeyRegistered: true,
      bossKeyError: 'err',
      addressBarQuickSites: [{ id: 's1', title: 'Wiki', url: 'https://gbf.wiki' }],
    }
    const cloned = cloneAppSettings(settings)
    expect(cloned).toEqual(settings)
    expect(cloned.bossKey).not.toBe(settings.bossKey)
    expect(cloned.homePage).not.toBe(settings.homePage)
    expect(cloned.companionStartPage).not.toBe(settings.companionStartPage)
    expect(cloned.topToolbar).not.toBe(settings.topToolbar)
    expect(cloned.addressBarQuickSites).not.toBe(settings.addressBarQuickSites)
    expect(cloned.addressBarQuickSites[0]).not.toBe(settings.addressBarQuickSites[0])

    const exported = extractExportableAppSettings(settings) as Record<string, unknown>
    expect(exported).not.toHaveProperty('onboardingCompleted')
    expect(exported).not.toHaveProperty('debugMode')
    expect(exported).not.toHaveProperty('ignoredUpdateVersion')
    expect(exported).not.toHaveProperty('bossKeyRegistered')
    expect(exported).not.toHaveProperty('bossKeyError')
    expect(exported.immersiveHoverCenterAnchor).toBe('main')
    expect(exported.immersiveToolbarHideDelayMs).toBe(200)

    const rawHomePage = { mode: 'custom', customUrl: 'javascript:alert(1)' }
    const imported = extractImportedAppSettingsPatch(
      {
        theme: 'invalid-theme',
        language: 'fr',
        keepRunningInBackground: 'yes',
        windowOpacity: 99,
        homePage: rawHomePage,
        immersiveHoverCenterAnchor: 'window',
        immersiveToolbarHideDelayMs: 99999,
        trackpadSwipeEnabled: true,
        debugMode: true,
        ignoredUpdateVersion: 'v9.9.9',
        bossKey: { enabled: true, accelerator: 'Alt+X', muteOnHide: 'bad' },
      },
      { platform: 'win32' },
    )
    expect(imported.theme).toBeUndefined()
    expect(imported.language).toBeUndefined()
    expect(imported.keepRunningInBackground).toBeUndefined()
    expect(imported.debugMode).toBeUndefined()
    expect(imported.ignoredUpdateVersion).toBeUndefined()
    // Values are sanitized and reference-isolated right out of extractImportedAppSettingsPatch
    expect(imported.windowOpacity).toBe(1)
    expect(imported.homePage).not.toBe(rawHomePage)
    expect(imported.homePage?.customUrl).toBe('')
    expect(imported.immersiveHoverCenterAnchor).toBe('window')
    expect(imported.immersiveToolbarHideDelayMs).toBe(3000)
    expect(imported.trackpadSwipeEnabled).toBe(false)
    expect(imported.bossKey).toEqual({ enabled: true, accelerator: 'Alt+X' })
  })

  it('defaults useAngleOpenGL to false, forces false outside win32, ignores legacy disableDirectComposition, and marks it non-exportable', () => {
    expect(sanitizeUseAngleOpenGL(undefined, 'win32')).toBe(false)
    expect(sanitizeUseAngleOpenGL('true', 'win32')).toBe(false)
    expect(sanitizeUseAngleOpenGL(true, 'win32')).toBe(true)
    expect(sanitizeUseAngleOpenGL(false, 'win32')).toBe(false)
    expect(sanitizeUseAngleOpenGL(true, 'darwin')).toBe(false)
    expect(sanitizeUseAngleOpenGL(true, 'linux')).toBe(false)

    const winDefaults = createDefaultAppSettings('win32')
    expect(winDefaults.useAngleOpenGL).toBe(false)
    const exported = extractExportableAppSettings({
      ...winDefaults,
      useAngleOpenGL: true,
    }) as Record<string, unknown>
    expect(exported).not.toHaveProperty('useAngleOpenGL')

    const imported = extractImportedAppSettingsPatch(
      { useAngleOpenGL: true, disableDirectComposition: true, theme: 'dark' },
      { platform: 'win32' },
    )
    expect(imported).not.toHaveProperty('useAngleOpenGL')
    expect(imported).not.toHaveProperty('disableDirectComposition')
    expect(imported.theme).toBe('dark')

    const dirWin = makeTempDir()
    const mgrWin = new AppSettingsManager({
      userDataDir: dirWin,
      platform: 'win32',
    })
    expect(mgrWin.getSettings().useAngleOpenGL).toBe(false)
    mgrWin.patchSettingsGroup('window', { useAngleOpenGL: true })
    expect(mgrWin.getSettings().useAngleOpenGL).toBe(true)
    mgrWin.resetToDefaults()
    expect(mgrWin.getSettings().useAngleOpenGL).toBe(false)

    // Upgrading an existing v1.11.x config with legacy `disableDirectComposition` loads cleanly
    const upgradeDir = makeTempDir()
    fs.writeFileSync(
      path.join(upgradeDir, 'app-settings.json'),
      JSON.stringify({ disableDirectComposition: true, theme: 'dark' }),
      'utf8',
    )
    const upgraded = new AppSettingsManager({
      userDataDir: upgradeDir,
      platform: 'win32',
    })
    expect(upgraded.getSettings().useAngleOpenGL).toBe(false)
    expect(upgraded.getSettings().theme).toBe('dark')
    expect(fs.readdirSync(upgradeDir)).toEqual(['app-settings.json'])

    const dirMac = makeTempDir()
    const mgrMac = new AppSettingsManager({
      userDataDir: dirMac,
      platform: 'darwin',
    })
    expect(mgrMac.getSettings().useAngleOpenGL).toBe(false)
    mgrMac.patchSettingsGroup('window', { useAngleOpenGL: true })
    expect(mgrMac.getSettings().useAngleOpenGL).toBe(false)
  })
})
