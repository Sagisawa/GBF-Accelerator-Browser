import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  globalShortcut: {
    register: vi.fn(() => true),
    unregister: vi.fn(),
    unregisterAll: vi.fn(),
  },
}))

import {
  AppSettingsManager,
  defaultDisableDirectComposition,
  defaultTrackpadSwipeEnabled,
  sanitizeAppSettings,
  sanitizeBossKeyConfig,
  type GlobalShortcutAdapter,
} from '../../src/main/appSettingsManager'
import { DEFAULT_TOP_TOOLBAR_CONFIG } from '@shared/toolbar'
import {
  clampPanelFontScale,
  DEFAULT_APP_SETTINGS,
  DEFAULT_BOSS_KEY_CONFIG,
  DEFAULT_COMPANION_START_PAGE,
  DEFAULT_PANEL_FONT_SCALE,
  MAX_PANEL_FONT_SCALE,
  MIN_PANEL_FONT_SCALE,
  resolveCompanionStartPageUrl,
  resolveHomePageUrl,
  sanitizeCompanionStartPage,
  sanitizeCompanionStartPageUrl,
  sanitizeHomePageUrl,
} from '../../src/shared/types'

const tempDirs: string[] = []

function makeTempDir(prefix = 'app-settings-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('AppSettingsManager', () => {
  it('starts with onboardingCompleted=false on a clean userData directory', () => {
    const dir = makeTempDir()
    const mgr = new AppSettingsManager({ userDataDir: dir })

    expect(mgr.getSettings()).toEqual({
      ...DEFAULT_APP_SETTINGS,
      // Platform-derived on purpose: macOS ships the trackpad gesture on.
      trackpadSwipeEnabled: defaultTrackpadSwipeEnabled(),
    })
    expect(fs.existsSync(path.join(dir, 'app-settings.json'))).toBe(false)
  })

  it('auto-skips onboarding for existing users with layout.json or tarou-host.json', () => {
    const dirWithLayout = makeTempDir()
    fs.writeFileSync(path.join(dirWithLayout, 'layout.json'), '{}', 'utf8')
    const mgr1 = new AppSettingsManager({ userDataDir: dirWithLayout })
    expect(mgr1.getSettings().onboardingCompleted).toBe(true)
    expect(fs.existsSync(path.join(dirWithLayout, 'app-settings.json'))).toBe(true)

    const dirWithTarou = makeTempDir()
    fs.writeFileSync(path.join(dirWithTarou, 'tarou-host.json'), '{}', 'utf8')
    const mgr2 = new AppSettingsManager({ userDataDir: dirWithTarou })
    expect(mgr2.getSettings().onboardingCompleted).toBe(true)
  })

  it('persists onboarding completion and allows reopening onboarding', () => {
    const dir = makeTempDir()
    const mgr = new AppSettingsManager({ userDataDir: dir })
    expect(mgr.getSettings().onboardingCompleted).toBe(false)

    mgr.completeOnboarding(true)
    expect(mgr.getSettings().onboardingCompleted).toBe(true)

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().onboardingCompleted).toBe(true)

    reloaded.completeOnboarding(false)
    expect(reloaded.getSettings().onboardingCompleted).toBe(false)

    const reopened = new AppSettingsManager({ userDataDir: dir })
    expect(reopened.getSettings().onboardingCompleted).toBe(false)
  })

  it('registers, updates, unregisters, and rolls back conflicting boss keys cleanly', () => {
    const dir = makeTempDir()
    const registered = new Map<string, () => void>()
    let failOnAccel: string | null = null

    const adapter: GlobalShortcutAdapter = {
      register: vi.fn((accel, cb) => {
        if (accel === failOnAccel || registered.has(accel)) return false
        registered.set(accel, cb)
        return true
      }),
      unregister: vi.fn((accel) => {
        registered.delete(accel)
      }),
      unregisterAll: vi.fn(() => {
        registered.clear()
      }),
    }

    const onTriggered = vi.fn()
    const mgr = new AppSettingsManager({
      userDataDir: dir,
      shortcutAdapter: adapter,
      onBossKeyTriggered: onTriggered,
    })

    // Enable Alt+Q successfully
    const s1 = mgr.updateBossKey({ enabled: true, accelerator: 'Alt+Q', muteOnHide: true })
    expect(s1.bossKey).toEqual({ enabled: true, accelerator: 'Alt+Q', muteOnHide: true })
    expect(s1.bossKeyRegistered).toBe(true)
    expect(s1.bossKeyError).toBeNull()
    expect(registered.has('Alt+Q')).toBe(true)

    // Simulate triggering registered callback
    registered.get('Alt+Q')?.()
    expect(onTriggered).toHaveBeenCalledTimes(1)

    // Attempt to switch to a conflicting shortcut -> rolls back to Alt+Q with error reported
    failOnAccel = 'Ctrl+Shift+H'
    const s2 = mgr.updateBossKey({ enabled: true, accelerator: 'Ctrl+Shift+H' })
    expect(s2.bossKey.accelerator).toBe('Alt+Q')
    expect(s2.bossKey.enabled).toBe(true)
    expect(s2.bossKeyRegistered).toBe(true)
    expect(s2.bossKeyError).toContain('Ctrl+Shift+H')
    expect(registered.has('Alt+Q')).toBe(true)

    // Disable boss key -> unregisters cleanly and clears error
    const s3 = mgr.updateBossKey({ enabled: false })
    expect(s3.bossKey.enabled).toBe(false)
    expect(s3.bossKeyRegistered).toBe(false)
    expect(s3.bossKeyError).toBeNull()
    expect(registered.size).toBe(0)

    // Re-enable on clean reload via initBossKey()
    failOnAccel = null
    mgr.updateBossKey({ enabled: true, accelerator: 'Alt+W' })
    registered.clear()
    const mgrReloaded = new AppSettingsManager({
      userDataDir: dir,
      shortcutAdapter: adapter,
      onBossKeyTriggered: onTriggered,
    })
    const initState = mgrReloaded.initBossKey()
    expect(initState.bossKeyRegistered).toBe(true)
    expect(initState.bossKey.accelerator).toBe('Alt+W')

    mgrReloaded.dispose()
    expect(adapter.unregisterAll).toHaveBeenCalled()
    expect(mgrReloaded.getSettings().bossKeyRegistered).toBe(false)
  })

  it('sanitizes malformed bossKey and appSettings payloads', () => {
    expect(sanitizeAppSettings(null).trackpadSwipeEnabled).toBe(defaultTrackpadSwipeEnabled())
    expect(sanitizeBossKeyConfig(null)).toEqual(DEFAULT_BOSS_KEY_CONFIG)
    expect(
      sanitizeBossKeyConfig({
        enabled: 'yes',
        accelerator: '   ',
        muteOnHide: false,
      }),
    ).toEqual({
      enabled: false,
      accelerator: 'Alt+Q',
      muteOnHide: false,
    })

    expect(
      sanitizeAppSettings({
        onboardingCompleted: true,
        gameEntry: 'steam',
        theme: 'light',
        language: 'ja',
        keepRunningInBackground: false,
        bossKey: { accelerator: 'F9', enabled: true },
        autoCheckUpdates: false,
        ignoredUpdateVersion: 'v1.2.3',
      }),
    ).toEqual({
      onboardingCompleted: true,
      gameEntry: 'steam',
      theme: 'light',
      language: 'ja',
      panelFontScale: 1,
      keepRunningInBackground: false,
      bossKey: { enabled: true, accelerator: 'F9', muteOnHide: true },
      bossKeyRegistered: false,
      bossKeyError: null,
      autoCheckUpdates: false,
      ignoredUpdateVersion: 'v1.2.3',
      debugMode: false,
      homePage: { mode: 'top', customUrl: '' },
      companionStartPage: { mode: 'current', customUrl: '' },
      companionAudioMode: 'follow-main',
      tarouToolbarButtonEnabled: false,
      userscriptsToolbarButtonEnabled: false,
      customExtensionsToolbarButtonEnabled: false,
      overlayPersistentWhenUnfocused: true,
      windowAutoSnapEnabled: true,
      raidIdAutoPasteEnabled: true,
      trackpadSwipeEnabled: defaultTrackpadSwipeEnabled(),
      trackpadSwipeBackDirection: 'left',
      toolPanelAttachment: 'detached',
      immersiveToolbarTrigger: 'handle',
      immersiveHoverDelayMs: 200,
      immersiveHoverArea: 'center',
      immersiveHoverCenterAnchor: 'main',
      immersiveToolbarHideDelayMs: 200,
      immersiveDragAreaHeightPx: 12,
      immersiveHandleOpacity: 0.5,
      windowOpacity: 1,
      windowOpacityOnlyWhenUnfocused: false,
      disableDirectComposition: defaultDisableDirectComposition(process.platform, os.release()),
      extensionInGameToastEnabled: true,
      extensionDesktopNotificationEnabled: true,
      addressBarVisible: false,
      addressBarSearchEngine: 'google',
      addressBarQuickSites: [],
      topChromeTier: 0,
      topChromeOrder: 'address-first',
      topToolbar: DEFAULT_TOP_TOOLBAR_CONFIG,
    })

    expect(
      sanitizeAppSettings({
        onboardingCompleted: true,
        gameEntry: 'gree',
      }).gameEntry,
    ).toBe('gree')

    expect(
      sanitizeAppSettings({
        onboardingCompleted: false,
        gameEntry: 'invalid-entry',
        theme: 'invalid-theme',
        language: 'fr',
        keepRunningInBackground: 'nope',
        autoCheckUpdates: 'invalid',
        ignoredUpdateVersion: '   ',
      }),
    ).toEqual({
      onboardingCompleted: false,
      gameEntry: 'web',
      theme: 'light',
      language: 'zh',
      panelFontScale: 1,
      keepRunningInBackground: true,
      bossKey: DEFAULT_BOSS_KEY_CONFIG,
      bossKeyRegistered: false,
      bossKeyError: null,
      autoCheckUpdates: true,
      ignoredUpdateVersion: null,
      debugMode: false,
      homePage: { mode: 'top', customUrl: '' },
      companionStartPage: { mode: 'current', customUrl: '' },
      companionAudioMode: 'follow-main',
      tarouToolbarButtonEnabled: false,
      userscriptsToolbarButtonEnabled: false,
      customExtensionsToolbarButtonEnabled: false,
      overlayPersistentWhenUnfocused: true,
      windowAutoSnapEnabled: true,
      raidIdAutoPasteEnabled: true,
      trackpadSwipeEnabled: defaultTrackpadSwipeEnabled(),
      trackpadSwipeBackDirection: 'left',
      toolPanelAttachment: 'detached',
      immersiveToolbarTrigger: 'handle',
      immersiveHoverDelayMs: 200,
      immersiveHoverArea: 'center',
      immersiveHoverCenterAnchor: 'main',
      immersiveToolbarHideDelayMs: 200,
      immersiveDragAreaHeightPx: 12,
      immersiveHandleOpacity: 0.5,
      windowOpacity: 1,
      windowOpacityOnlyWhenUnfocused: false,
      disableDirectComposition: defaultDisableDirectComposition(process.platform, os.release()),
      extensionInGameToastEnabled: true,
      extensionDesktopNotificationEnabled: true,
      addressBarVisible: false,
      addressBarSearchEngine: 'google',
      addressBarQuickSites: [],
      topChromeTier: 0,
      topChromeOrder: 'address-first',
      topToolbar: DEFAULT_TOP_TOOLBAR_CONFIG,
    })
  })

  it('persists, sanitizes, imports, and resets addressBarVisible and addressBarSearchEngine', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().addressBarVisible).toBe(false)
    expect(mgr.getSettings().addressBarSearchEngine).toBe('google')

    mgr.setAddressBarVisible(true)
    mgr.setAddressBarSearchEngine('bing')
    expect(onSettingsChanged).toHaveBeenCalledTimes(2)

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().addressBarVisible).toBe(true)
    expect(reloaded.getSettings().addressBarSearchEngine).toBe('bing')

    reloaded.applyImportedSettings({ addressBarVisible: false, addressBarSearchEngine: 'none' })
    expect(reloaded.getSettings().addressBarVisible).toBe(false)
    expect(reloaded.getSettings().addressBarSearchEngine).toBe('none')

    const reset = reloaded.resetToDefaults({ keepOnboardingCompleted: true })
    expect(reset.addressBarVisible).toBe(false)
    expect(reset.addressBarSearchEngine).toBe('google')
  })

  it('clamps, persists, imports, and resets panelFontScale cleanly', () => {
    expect(clampPanelFontScale(undefined)).toBe(DEFAULT_PANEL_FONT_SCALE)
    expect(clampPanelFontScale('1.3')).toBe(DEFAULT_PANEL_FONT_SCALE)
    expect(clampPanelFontScale(Number.NaN)).toBe(DEFAULT_PANEL_FONT_SCALE)
    expect(clampPanelFontScale(0.5)).toBe(MIN_PANEL_FONT_SCALE)
    expect(clampPanelFontScale(2.4)).toBe(MAX_PANEL_FONT_SCALE)
    expect(clampPanelFontScale(1.24)).toBe(1.2)
    expect(clampPanelFontScale(1.26)).toBe(1.3)
    expect(clampPanelFontScale(1.1 + 0.1)).toBe(1.2)

    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().panelFontScale).toBe(1)

    const updated = mgr.setPanelFontScale(1.34)
    expect(updated.panelFontScale).toBe(1.3)
    expect(onSettingsChanged).toHaveBeenCalledTimes(1)

    // No-op when rounded value is unchanged
    mgr.setPanelFontScale(1.31)
    expect(onSettingsChanged).toHaveBeenCalledTimes(1)

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().panelFontScale).toBe(1.3)

    const imported = reloaded.applyImportedSettings({ panelFontScale: 1.5 })
    expect(imported.panelFontScale).toBe(1.5)

    const reset = reloaded.resetToDefaults({ keepOnboardingCompleted: true })
    expect(reset.panelFontScale).toBe(1)
  })

  it('persists, toggles, merges presets, imports, and resets addressBarQuickSites', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().addressBarQuickSites).toEqual([])

    const toggledOn = mgr.toggleAddressBarQuickSite({
      url: 'https://gbf.wiki/',
      title: 'GBF Wiki',
    })
    expect(toggledOn.added).toBe(true)
    expect(toggledOn.settings.addressBarQuickSites).toEqual([
      { id: 'site-1', title: 'GBF Wiki', url: 'https://gbf.wiki/' },
    ])

    const withPresets = mgr.applyAddressBarQuickSitePresets()
    expect(withPresets.addressBarQuickSites.length).toBeGreaterThanOrEqual(4)

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().addressBarQuickSites).toEqual(withPresets.addressBarQuickSites)

    const toggledOff = reloaded.toggleAddressBarQuickSite({ url: 'https://gbf.wiki/' })
    expect(toggledOff.added).toBe(false)
    expect(toggledOff.settings.addressBarQuickSites.some((s) => s.url === 'https://gbf.wiki/')).toBe(false)

    const imported = reloaded.applyImportedSettings({
      addressBarQuickSites: [
        { id: 'custom-1', title: 'Custom', url: 'bbs.nga.cn/thread.php?fid=560' },
        { id: 'bad', title: 'Bad', url: 'javascript:alert(1)' },
      ],
    })
    expect(imported.addressBarQuickSites).toEqual([
      { id: 'custom-1', title: 'Custom', url: 'https://bbs.nga.cn/thread.php?fid=560' },
    ])

    const reset = reloaded.resetToDefaults({ keepOnboardingCompleted: true })
    expect(reset.addressBarQuickSites).toEqual([])
  })

  it('defaults tarouToolbarButtonEnabled to false and persists opt-in changes', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().tarouToolbarButtonEnabled).toBe(false)

    const enabled = mgr.setTarouToolbarButtonEnabled(true)
    expect(enabled.tarouToolbarButtonEnabled).toBe(true)
    expect(onSettingsChanged).toHaveBeenCalledWith(
      expect.objectContaining({ tarouToolbarButtonEnabled: true }),
    )

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().tarouToolbarButtonEnabled).toBe(true)

    reloaded.setTarouToolbarButtonEnabled(false)
    expect(
      new AppSettingsManager({ userDataDir: dir }).getSettings().tarouToolbarButtonEnabled,
    ).toBe(false)
  })

  it('defaults customExtensionsToolbarButtonEnabled to false and persists opt-in changes', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().customExtensionsToolbarButtonEnabled).toBe(false)

    const enabled = mgr.setCustomExtensionsToolbarButtonEnabled(true)
    expect(enabled.customExtensionsToolbarButtonEnabled).toBe(true)
    expect(onSettingsChanged).toHaveBeenCalledWith(
      expect.objectContaining({ customExtensionsToolbarButtonEnabled: true }),
    )

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().customExtensionsToolbarButtonEnabled).toBe(true)

    reloaded.setCustomExtensionsToolbarButtonEnabled(false)
    expect(
      new AppSettingsManager({ userDataDir: dir }).getSettings()
        .customExtensionsToolbarButtonEnabled,
    ).toBe(false)
  })

  it('defaults userscriptsToolbarButtonEnabled to false and persists opt-in changes', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().userscriptsToolbarButtonEnabled).toBe(false)

    const enabled = mgr.setUserscriptsToolbarButtonEnabled(true)
    expect(enabled.userscriptsToolbarButtonEnabled).toBe(true)
    expect(onSettingsChanged).toHaveBeenCalledWith(
      expect.objectContaining({ userscriptsToolbarButtonEnabled: true }),
    )

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().userscriptsToolbarButtonEnabled).toBe(true)

    reloaded.setUserscriptsToolbarButtonEnabled(false)
    expect(
      new AppSettingsManager({ userDataDir: dir }).getSettings().userscriptsToolbarButtonEnabled,
    ).toBe(false)
  })

  it('defaults overlayPersistentWhenUnfocused to true and persists opt-out changes', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().overlayPersistentWhenUnfocused).toBe(true)

    const disabled = mgr.setOverlayPersistentWhenUnfocused(false)
    expect(disabled.overlayPersistentWhenUnfocused).toBe(false)
    expect(onSettingsChanged).toHaveBeenCalledWith(
      expect.objectContaining({ overlayPersistentWhenUnfocused: false }),
    )

    expect(
      new AppSettingsManager({ userDataDir: dir }).getSettings().overlayPersistentWhenUnfocused,
    ).toBe(false)

    mgr.setOverlayPersistentWhenUnfocused(true)
    expect(
      new AppSettingsManager({ userDataDir: dir }).getSettings().overlayPersistentWhenUnfocused,
    ).toBe(true)
  })

  it('defaults windowAutoSnapEnabled to true and persists opt-out changes', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().windowAutoSnapEnabled).toBe(true)

    const disabled = mgr.setWindowAutoSnapEnabled(false)
    expect(disabled.windowAutoSnapEnabled).toBe(false)
    expect(onSettingsChanged).toHaveBeenCalledWith(
      expect.objectContaining({ windowAutoSnapEnabled: false }),
    )

    expect(
      new AppSettingsManager({ userDataDir: dir }).getSettings().windowAutoSnapEnabled,
    ).toBe(false)

    mgr.setWindowAutoSnapEnabled(true)
    expect(
      new AppSettingsManager({ userDataDir: dir }).getSettings().windowAutoSnapEnabled,
    ).toBe(true)
  })

  it('defaults companionAudioMode to follow-main, persists valid modes, and sanitizes invalid values', () => {
    const dir = makeTempDir()
    const mgr = new AppSettingsManager({ userDataDir: dir })
    expect(mgr.getSettings().companionAudioMode).toBe('follow-main')

    expect(
      mgr.patchSettingsGroup('window', { companionAudioMode: 'muted' }).companionAudioMode,
    ).toBe('muted')
    expect(new AppSettingsManager({ userDataDir: dir }).getSettings().companionAudioMode).toBe(
      'muted',
    )

    expect(
      mgr.patchSettingsGroup('window', { companionAudioMode: 'unmuted' }).companionAudioMode,
    ).toBe('unmuted')
    expect(new AppSettingsManager({ userDataDir: dir }).getSettings().companionAudioMode).toBe(
      'unmuted',
    )

    expect(
      mgr.patchSettingsGroup('window', { companionAudioMode: 'bogus' as never }).companionAudioMode,
    ).toBe('follow-main')
  })

  it('defaults trackpad swipe per platform, remembers direction and opt-out', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    const platformDefault = defaultTrackpadSwipeEnabled()
    expect(mgr.getSettings().trackpadSwipeEnabled).toBe(platformDefault)
    expect(mgr.getSettings().trackpadSwipeBackDirection).toBe('left')

    // Flip away from the platform default. The feature is macOS-only, so off-platform the
    // setter must pin the value to false instead of persisting an enable it cannot honour
    // (which also makes it a no-op: unchanged value, no write, no notification).
    const isMac = process.platform === 'darwin'
    const flippedEnabled = !platformDefault
    const updated = mgr.setTrackpadSwipeEnabled(flippedEnabled)
    expect(updated.trackpadSwipeEnabled).toBe(isMac ? flippedEnabled : false)
    if (isMac) {
      expect(onSettingsChanged).toHaveBeenCalledWith(
        expect.objectContaining({ trackpadSwipeEnabled: flippedEnabled }),
      )
    } else {
      expect(onSettingsChanged).not.toHaveBeenCalled()
    }

    const flipped = mgr.setTrackpadSwipeBackDirection('right')
    expect(flipped.trackpadSwipeBackDirection).toBe('right')

    // An explicit choice must survive a reload on the same platform.
    expect(
      new AppSettingsManager({ userDataDir: dir }).getSettings(),
    ).toEqual(
      expect.objectContaining({
        trackpadSwipeEnabled: isMac ? flippedEnabled : false,
        trackpadSwipeBackDirection: 'right',
      }),
    )
  })

  it('pins trackpadSwipeEnabled to false off-platform, including an imported profile', () => {
    const dir = makeTempDir()
    const isMac = process.platform === 'darwin'
    const mgr = new AppSettingsManager({ userDataDir: dir })

    // A profile exported from a Mac carries `trackpadSwipeEnabled: true`; macOS honours it,
    // every other platform must refuse to store an enable no monitor can ever serve.
    const imported = mgr.applyImportedSettings({ trackpadSwipeEnabled: true })
    expect(imported.trackpadSwipeEnabled).toBe(isMac)

    // The pinning has to survive a reload, not just the in-memory write.
    expect(
      new AppSettingsManager({ userDataDir: dir }).getSettings().trackpadSwipeEnabled,
    ).toBe(isMac)
  })

  it('restores the platform trackpad default when settings are reset', () => {
    const dir = makeTempDir()
    const mgr = new AppSettingsManager({ userDataDir: dir })

    // Turn it off first, so the reset has something to restore on macOS.
    mgr.setTrackpadSwipeEnabled(false)
    const reset = mgr.resetToDefaults({ keepOnboardingCompleted: true })
    expect(reset.trackpadSwipeEnabled).toBe(defaultTrackpadSwipeEnabled())

    // The restored value must be what a fresh install would get, and must be persisted.
    expect(
      new AppSettingsManager({ userDataDir: dir }).getSettings().trackpadSwipeEnabled,
    ).toBe(defaultTrackpadSwipeEnabled())
  })

  it('treats an unknown trackpad direction as left', () => {
    expect(
      new AppSettingsManager({ userDataDir: makeTempDir() }).applyImportedSettings({
        trackpadSwipeBackDirection: 'sideways' as never,
      }).trackpadSwipeBackDirection,
    ).toBe('left')
  })

  it('defaults raidIdAutoPasteEnabled to true and persists opt-out changes', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().raidIdAutoPasteEnabled).toBe(true)

    const disabled = mgr.setRaidIdAutoPasteEnabled(false)
    expect(disabled.raidIdAutoPasteEnabled).toBe(false)
    expect(onSettingsChanged).toHaveBeenCalledWith(
      expect.objectContaining({ raidIdAutoPasteEnabled: false }),
    )

    expect(
      new AppSettingsManager({ userDataDir: dir }).getSettings().raidIdAutoPasteEnabled,
    ).toBe(false)

    mgr.setRaidIdAutoPasteEnabled(true)
    expect(
      new AppSettingsManager({ userDataDir: dir }).getSettings().raidIdAutoPasteEnabled,
    ).toBe(true)
  })

  it('defaults extension notification channels to true, persists toggles, sanitizes invalid values, and resets to defaults', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().extensionInGameToastEnabled).toBe(true)
    expect(mgr.getSettings().extensionDesktopNotificationEnabled).toBe(true)

    const inGameDisabled = mgr.setExtensionInGameToastEnabled(false)
    expect(inGameDisabled.extensionInGameToastEnabled).toBe(false)
    expect(inGameDisabled.extensionDesktopNotificationEnabled).toBe(true)
    expect(onSettingsChanged).toHaveBeenCalledWith(
      expect.objectContaining({
        extensionInGameToastEnabled: false,
        extensionDesktopNotificationEnabled: true,
      }),
    )

    const desktopDisabled = mgr.setExtensionDesktopNotificationEnabled(false)
    expect(desktopDisabled.extensionInGameToastEnabled).toBe(false)
    expect(desktopDisabled.extensionDesktopNotificationEnabled).toBe(false)
    expect(onSettingsChanged).toHaveBeenCalledWith(
      expect.objectContaining({
        extensionInGameToastEnabled: false,
        extensionDesktopNotificationEnabled: false,
      }),
    )

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().extensionInGameToastEnabled).toBe(false)
    expect(reloaded.getSettings().extensionDesktopNotificationEnabled).toBe(false)

    const sanitized = sanitizeAppSettings({
      extensionInGameToastEnabled: 'invalid',
      extensionDesktopNotificationEnabled: 0,
    })
    expect(sanitized.extensionInGameToastEnabled).toBe(true)
    expect(sanitized.extensionDesktopNotificationEnabled).toBe(true)

    const reset = reloaded.resetToDefaults()
    expect(reset.extensionInGameToastEnabled).toBe(true)
    expect(reset.extensionDesktopNotificationEnabled).toBe(true)
  })

  it('defaults debugMode to false and persists toggle changes', () => {
    const dir = makeTempDir()
    const onDebugModeChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onDebugModeChanged })
    expect(mgr.getSettings().debugMode).toBe(false)

    const enabled = mgr.setDebugMode(true)
    expect(enabled.debugMode).toBe(true)
    expect(onDebugModeChanged).toHaveBeenCalledWith(true)

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().debugMode).toBe(true)
    expect(reloaded.setDebugMode(false).debugMode).toBe(false)
  })

  it('sanitizes and persists the startup home page', () => {
    const dir = makeTempDir()
    const mgr = new AppSettingsManager({ userDataDir: dir })
    expect(mgr.getSettings().homePage).toEqual({ mode: 'top', customUrl: '' })

    const mypage = mgr.setHomePage({ mode: 'mypage', customUrl: '' })
    expect(mypage.homePage.mode).toBe('mypage')

    const custom = mgr.setHomePage({
      mode: 'custom',
      customUrl: 'https://game.granbluefantasy.jp/#party/index/0/npc/0',
    })
    expect(custom.homePage.customUrl).toBe('https://game.granbluefantasy.jp/#party/index/0/npc/0')

    const invalid = mgr.setHomePage({ mode: 'custom', customUrl: 'https://example.com/' })
    expect(invalid.homePage.customUrl).toBe('')

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().homePage.mode).toBe('custom')
  })

  it('resolves the startup page per game entry (Web vs Steam)', () => {
    // top follows the entry origin
    expect(resolveHomePageUrl({ mode: 'top', customUrl: '' }, 'web')).toBe(
      'https://game.granbluefantasy.jp/',
    )
    expect(resolveHomePageUrl({ mode: 'top', customUrl: '' }, 'steam')).toBe(
      'https://steam.granbluefantasy.com/',
    )

    // mypage uses the matching entry domain
    expect(resolveHomePageUrl({ mode: 'mypage', customUrl: '' }, 'web')).toBe(
      'https://game.granbluefantasy.jp/#mypage',
    )
    expect(resolveHomePageUrl({ mode: 'mypage', customUrl: '' }, 'steam')).toBe(
      'https://steam.granbluefantasy.com/#mypage',
    )

    // custom keeps the full URL even on the Steam entry
    expect(
      resolveHomePageUrl(
        { mode: 'custom', customUrl: 'https://steam.granbluefantasy.com/#party/index/0/npc/0' },
        'steam',
      ),
    ).toBe('https://steam.granbluefantasy.com/#party/index/0/npc/0')

    // a custom URL from the other entry is still a valid GBF game domain
    expect(
      resolveHomePageUrl(
        { mode: 'custom', customUrl: 'https://game.granbluefantasy.jp/#mypage' },
        'steam',
      ),
    ).toBe('https://game.granbluefantasy.jp/#mypage')

    // invalid custom URL falls back to the current entry's top page
    expect(resolveHomePageUrl({ mode: 'custom', customUrl: 'https://example.com/' }, 'steam')).toBe(
      'https://steam.granbluefantasy.com/',
    )
  })

  it('defaults autoCheckUpdates to true and persists toggle and ignoredUpdateVersion', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().autoCheckUpdates).toBe(true)
    expect(mgr.getSettings().ignoredUpdateVersion).toBeNull()

    const disabled = mgr.setAutoCheckUpdates(false)
    expect(disabled.autoCheckUpdates).toBe(false)
    expect(onSettingsChanged).toHaveBeenCalledWith(
      expect.objectContaining({ autoCheckUpdates: false }),
    )

    const skipped = mgr.setIgnoredUpdateVersion(' 2.0.0 ')
    expect(skipped.ignoredUpdateVersion).toBe('2.0.0')

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().autoCheckUpdates).toBe(false)
    expect(reloaded.getSettings().ignoredUpdateVersion).toBe('2.0.0')

    reloaded.setAutoCheckUpdates(true)
    reloaded.setIgnoredUpdateVersion(null)
    const reloadedAgain = new AppSettingsManager({ userDataDir: dir })
    expect(reloadedAgain.getSettings().autoCheckUpdates).toBe(true)
    expect(reloadedAgain.getSettings().ignoredUpdateVersion).toBeNull()
  })

  it('persists theme preference and allows switching between light and dark', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().theme).toBe('light')

    const updated = mgr.setTheme('dark')
    expect(updated.theme).toBe('dark')
    expect(onSettingsChanged).toHaveBeenCalledWith(expect.objectContaining({ theme: 'dark' }))

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().theme).toBe('dark')

    reloaded.setTheme('light')
    expect(new AppSettingsManager({ userDataDir: dir }).getSettings().theme).toBe('light')
  })

  it('persists language preference across zh, ja, and en', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().language).toBe('zh')

    const updated = mgr.setLanguage('ja')
    expect(updated.language).toBe('ja')
    expect(onSettingsChanged).toHaveBeenCalledWith(expect.objectContaining({ language: 'ja' }))

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().language).toBe('ja')

    reloaded.setLanguage('en')
    expect(new AppSettingsManager({ userDataDir: dir }).getSettings().language).toBe('en')
  })

  it('persists default gameEntry preference across web and steam', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().gameEntry).toBe('web')

    const updated = mgr.setGameEntry('steam')
    expect(updated.gameEntry).toBe('steam')
    expect(onSettingsChanged).toHaveBeenCalledWith(expect.objectContaining({ gameEntry: 'steam' }))

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().gameEntry).toBe('steam')

    reloaded.setGameEntry('web')
    expect(new AppSettingsManager({ userDataDir: dir }).getSettings().gameEntry).toBe('web')
  })

  it('defaults keepRunningInBackground to true and persists updates', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().keepRunningInBackground).toBe(true)

    const disabled = mgr.setKeepRunningInBackground(false)
    expect(disabled.keepRunningInBackground).toBe(false)
    expect(onSettingsChanged).toHaveBeenCalledWith(
      expect.objectContaining({ keepRunningInBackground: false }),
    )

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().keepRunningInBackground).toBe(false)

    reloaded.setKeepRunningInBackground(true)
    expect(
      new AppSettingsManager({ userDataDir: dir }).getSettings().keepRunningInBackground,
    ).toBe(true)
  })

  it('defaults toolPanelAttachment to detached, sanitizes invalid values, and persists inline mode', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().toolPanelAttachment).toBe('detached')

    const inline = mgr.setToolPanelAttachment('inline')
    expect(inline.toolPanelAttachment).toBe('inline')
    expect(onSettingsChanged).toHaveBeenCalledWith(
      expect.objectContaining({ toolPanelAttachment: 'inline' }),
    )

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().toolPanelAttachment).toBe('inline')

    // @ts-expect-error testing invalid runtime input sanitization
    expect(reloaded.setToolPanelAttachment('invalid').toolPanelAttachment).toBe('detached')
    expect(new AppSettingsManager({ userDataDir: dir }).getSettings().toolPanelAttachment).toBe(
      'detached',
    )
  })

  it('defaults immersiveToolbarTrigger to handle, sanitizes invalid values, and persists mode changes', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().immersiveToolbarTrigger).toBe('handle')

    const hover = mgr.setImmersiveToolbarTrigger('hover')
    expect(hover.immersiveToolbarTrigger).toBe('hover')
    expect(onSettingsChanged).toHaveBeenCalledWith(
      expect.objectContaining({ immersiveToolbarTrigger: 'hover' }),
    )

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().immersiveToolbarTrigger).toBe('hover')

    const shortcut = reloaded.setImmersiveToolbarTrigger('shortcut')
    expect(shortcut.immersiveToolbarTrigger).toBe('shortcut')
    expect(new AppSettingsManager({ userDataDir: dir }).getSettings().immersiveToolbarTrigger).toBe(
      'shortcut',
    )

    // @ts-expect-error testing invalid runtime input sanitization
    expect(reloaded.setImmersiveToolbarTrigger('invalid').immersiveToolbarTrigger).toBe('handle')
    expect(new AppSettingsManager({ userDataDir: dir }).getSettings().immersiveToolbarTrigger).toBe(
      'handle',
    )
  })

  it('defaults immersiveHoverDelayMs to 200 and immersiveHoverArea to center, clamps/sanitizes, and persists', () => {
    const dir = makeTempDir()
    const mgr = new AppSettingsManager({ userDataDir: dir })
    expect(mgr.getSettings().immersiveHoverDelayMs).toBe(200)
    expect(mgr.getSettings().immersiveHoverArea).toBe('center')
    expect(mgr.getSettings().immersiveHoverCenterAnchor).toBe('main')
    expect(mgr.getSettings().immersiveToolbarHideDelayMs).toBe(200)

    expect(mgr.setImmersiveHoverDelayMs(0).immersiveHoverDelayMs).toBe(0)
    expect(mgr.setImmersiveHoverDelayMs(540).immersiveHoverDelayMs).toBe(500)
    expect(mgr.setImmersiveHoverDelayMs(9999).immersiveHoverDelayMs).toBe(1000)
    expect(mgr.setImmersiveHoverDelayMs(-100).immersiveHoverDelayMs).toBe(0)
    expect(mgr.setImmersiveHoverArea('full').immersiveHoverArea).toBe('full')
    expect(mgr.setImmersiveHoverCenterAnchor('window').immersiveHoverCenterAnchor).toBe('window')
    expect(mgr.setImmersiveToolbarHideDelayMs(0).immersiveToolbarHideDelayMs).toBe(0)
    expect(mgr.setImmersiveToolbarHideDelayMs(1540).immersiveToolbarHideDelayMs).toBe(1500)
    expect(mgr.setImmersiveToolbarHideDelayMs(9999).immersiveToolbarHideDelayMs).toBe(3000)
    expect(mgr.setImmersiveToolbarHideDelayMs(-50).immersiveToolbarHideDelayMs).toBe(0)
    expect(mgr.setImmersiveToolbarHideDelayMs(1200).immersiveToolbarHideDelayMs).toBe(1200)

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().immersiveHoverDelayMs).toBe(0)
    expect(reloaded.getSettings().immersiveHoverArea).toBe('full')
    expect(reloaded.getSettings().immersiveHoverCenterAnchor).toBe('window')
    expect(reloaded.getSettings().immersiveToolbarHideDelayMs).toBe(1200)

    // @ts-expect-error testing invalid runtime input sanitization
    expect(reloaded.setImmersiveHoverArea('invalid').immersiveHoverArea).toBe('center')
    expect(reloaded.setImmersiveHoverDelayMs(Number.NaN).immersiveHoverDelayMs).toBe(200)
    expect(
      // @ts-expect-error testing invalid runtime input sanitization
      reloaded.setImmersiveHoverCenterAnchor('invalid').immersiveHoverCenterAnchor,
    ).toBe('main')
    expect(reloaded.setImmersiveToolbarHideDelayMs(Number.NaN).immersiveToolbarHideDelayMs).toBe(
      200,
    )
    expect(
      reloaded.applyImportedSettings({
        immersiveHoverCenterAnchor: 'window',
        immersiveToolbarHideDelayMs: 2500,
      }),
    ).toMatchObject({
      immersiveHoverCenterAnchor: 'window',
      immersiveToolbarHideDelayMs: 2500,
    })
  })

  it('defaults immersiveDragAreaHeightPx to 12, clamps to 0..40 in 4px steps, and persists', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().immersiveDragAreaHeightPx).toBe(12)

    expect(mgr.setImmersiveDragAreaHeightPx(12).immersiveDragAreaHeightPx).toBe(12)
    expect(onSettingsChanged).not.toHaveBeenCalled()
    expect(mgr.setImmersiveDragAreaHeightPx(0).immersiveDragAreaHeightPx).toBe(0)
    expect(mgr.setImmersiveDragAreaHeightPx(13).immersiveDragAreaHeightPx).toBe(12)
    expect(mgr.setImmersiveDragAreaHeightPx(999).immersiveDragAreaHeightPx).toBe(40)
    expect(mgr.setImmersiveDragAreaHeightPx(-8).immersiveDragAreaHeightPx).toBe(0)
    expect(onSettingsChanged).toHaveBeenCalled()

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().immersiveDragAreaHeightPx).toBe(0)
    expect(reloaded.setImmersiveDragAreaHeightPx(Number.NaN).immersiveDragAreaHeightPx).toBe(12)
    expect(
      reloaded.applyImportedSettings({ immersiveDragAreaHeightPx: 28 }).immersiveDragAreaHeightPx,
    ).toBe(28)
  })

  it('defaults immersiveHandleOpacity to 0.5, clamps to 0.0..1.0 in 0.05 steps, and persists', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().immersiveHandleOpacity).toBe(0.5)

    expect(mgr.setImmersiveHandleOpacity(0.5).immersiveHandleOpacity).toBe(0.5)
    expect(onSettingsChanged).not.toHaveBeenCalled()
    expect(mgr.setImmersiveHandleOpacity(0.37).immersiveHandleOpacity).toBe(0.35)
    expect(mgr.setImmersiveHandleOpacity(9).immersiveHandleOpacity).toBe(1)
    expect(mgr.setImmersiveHandleOpacity(-1).immersiveHandleOpacity).toBe(0)
    expect(onSettingsChanged).toHaveBeenCalled()

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().immersiveHandleOpacity).toBe(0)
    expect(reloaded.setImmersiveHandleOpacity(Number.NaN).immersiveHandleOpacity).toBe(0.5)
    expect(
      reloaded.applyImportedSettings({ immersiveHandleOpacity: 0.8 }).immersiveHandleOpacity,
    ).toBe(0.8)
  })

  it('sanitizes and resolves companionStartPage for current, mypage, #hash, GBF URL, and external guide URL', () => {
    expect(sanitizeCompanionStartPage(null)).toEqual(DEFAULT_COMPANION_START_PAGE)
    expect(sanitizeCompanionStartPage({ mode: 'bogus', customUrl: 'javascript:alert(1)' })).toEqual({
      mode: 'current',
      customUrl: '',
    })

    expect(sanitizeCompanionStartPageUrl('  #quest/assist  ')).toBe('#quest/assist')
    expect(sanitizeCompanionStartPageUrl('#')).toBe('')
    expect(sanitizeCompanionStartPageUrl('#bad hash')).toBe('')
    expect(sanitizeCompanionStartPageUrl('https://gbf.wiki/Main_Page')).toBe(
      'https://gbf.wiki/Main_Page',
    )
    expect(sanitizeCompanionStartPageUrl('HTTPS://gbf.wiki/Main_Page')).toBe(
      'https://gbf.wiki/Main_Page',
    )
    expect(sanitizeCompanionStartPageUrl('https://gbf.wiki/\nMain_Page')).toBe('')
    expect(sanitizeCompanionStartPageUrl('javascript:alert(1)')).toBe('')
    expect(sanitizeCompanionStartPageUrl('file:///etc/passwd')).toBe('')
    expect(sanitizeCompanionStartPageUrl('data:text/html,hi')).toBe('')
    expect(sanitizeCompanionStartPageUrl('not a url')).toBe('')

    const current = 'https://game.granbluefantasy.jp/#raid/123'
    expect(
      resolveCompanionStartPageUrl({ mode: 'current', customUrl: '' }, { currentUrl: current, entry: 'web' }),
    ).toBe(current)
    expect(
      resolveCompanionStartPageUrl({ mode: 'mypage', customUrl: '' }, { currentUrl: current, entry: 'web' }),
    ).toBe('https://game.granbluefantasy.jp/#mypage')
    expect(
      resolveCompanionStartPageUrl({ mode: 'mypage', customUrl: '' }, { currentUrl: current, entry: 'steam' }),
    ).toBe('https://steam.granbluefantasy.com/#mypage')
    expect(
      resolveCompanionStartPageUrl({ mode: 'mypage', customUrl: '' }, { currentUrl: current, entry: 'gree' }),
    ).toBe('https://game.granbluefantasy.jp/#mypage')

    expect(
      resolveCompanionStartPageUrl(
        { mode: 'custom', customUrl: '#quest/assist' },
        { currentUrl: current, entry: 'steam' },
      ),
    ).toBe('https://steam.granbluefantasy.com/#quest/assist')
    expect(
      resolveCompanionStartPageUrl(
        { mode: 'custom', customUrl: 'https://gbf.wiki/Main_Page' },
        { currentUrl: current, entry: 'web' },
      ),
    ).toBe('https://gbf.wiki/Main_Page')
    expect(
      resolveCompanionStartPageUrl(
        { mode: 'custom', customUrl: 'javascript:alert(1)' },
        { currentUrl: current, entry: 'web' },
      ),
    ).toBe(current)
  })

  it('persists, imports, and resets companionStartPage', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })
    expect(mgr.getSettings().companionStartPage).toEqual(DEFAULT_COMPANION_START_PAGE)

    const unchanged = mgr.setCompanionStartPage({ mode: 'current', customUrl: '' })
    expect(unchanged.companionStartPage).toEqual(DEFAULT_COMPANION_START_PAGE)
    expect(onSettingsChanged).not.toHaveBeenCalled()

    const updated = mgr.setCompanionStartPage({
      mode: 'custom',
      customUrl: 'https://gbf.wiki/Main_Page',
    })
    expect(updated.companionStartPage).toEqual({
      mode: 'custom',
      customUrl: 'https://gbf.wiki/Main_Page',
    })
    expect(onSettingsChanged).toHaveBeenCalledTimes(1)

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().companionStartPage).toEqual({
      mode: 'custom',
      customUrl: 'https://gbf.wiki/Main_Page',
    })

    expect(
      reloaded.applyImportedSettings({
        companionStartPage: { mode: 'mypage', customUrl: '#quest/assist' },
      }).companionStartPage,
    ).toEqual({ mode: 'mypage', customUrl: '#quest/assist' })

    expect(reloaded.resetToDefaults({ keepOnboardingCompleted: true }).companionStartPage).toEqual(
      DEFAULT_COMPANION_START_PAGE,
    )
  })

  it('sanitizeHomePageUrl rejects control chars and oversized URLs and normalizes valid ones', () => {
    expect(sanitizeHomePageUrl('https://game.granbluefantasy.jp')).toBe(
      'https://game.granbluefantasy.jp/',
    )
    expect(sanitizeHomePageUrl('https://game.granbluefantasy.jp/#mypage\n')).toBe(
      'https://game.granbluefantasy.jp/#mypage',
    )
    expect(sanitizeHomePageUrl('https://game.granbluefantasy.jp/#my\u0007page')).toBe('')
    expect(
      sanitizeHomePageUrl(`https://game.granbluefantasy.jp/#${'a'.repeat(2050)}`),
    ).toBe('')
  })

  it('persists, sanitizes, imports, and resets topChromeTier', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })

    expect(mgr.getSettings().topChromeTier).toBe(0)

    expect(mgr.setTopChromeTier(1).topChromeTier).toBe(1)
    expect(mgr.setTopChromeTier(2).topChromeTier).toBe(2)
    expect(onSettingsChanged).toHaveBeenCalledTimes(2)

    // No-op when value is unchanged
    mgr.setTopChromeTier(2)
    expect(onSettingsChanged).toHaveBeenCalledTimes(2)

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().topChromeTier).toBe(2)

    // Invalid values fall back to 0
    expect(
      sanitizeAppSettings({
        topChromeTier: 99,
      }),
    ).toMatchObject({
      topChromeTier: 0,
    })

    const imported = reloaded.applyImportedSettings({
      topChromeTier: 1,
      topChromeOrder: 'bookmarks-first',
    })
    expect(imported.topChromeTier).toBe(1)
    expect(imported.topChromeOrder).toBe('bookmarks-first')

    expect(reloaded.setTopChromeOrder('address-first').topChromeOrder).toBe('address-first')
    expect(reloaded.setTopChromeOrder('bookmarks-first').topChromeOrder).toBe('bookmarks-first')
    const reloadedAgain = new AppSettingsManager({ userDataDir: dir })
    expect(reloadedAgain.getSettings().topChromeOrder).toBe('bookmarks-first')
    expect(
      sanitizeAppSettings({
        topChromeOrder: 'weird',
      }).topChromeOrder,
    ).toBe('address-first')

    const reset = reloaded.resetToDefaults({ keepOnboardingCompleted: true })
    expect(reset.topChromeOrder).toBe('address-first')
    expect(reset.topChromeTier).toBe(0)
  })

  it('persists, sanitizes, imports, and resets windowOpacity settings', () => {
    const dir = makeTempDir()
    const onSettingsChanged = vi.fn()
    const mgr = new AppSettingsManager({ userDataDir: dir, onSettingsChanged })

    expect(mgr.getSettings().windowOpacity).toBe(1)
    expect(mgr.getSettings().windowOpacityOnlyWhenUnfocused).toBe(false)

    // Clamps below safety floor to 0.05 and steps to 0.05
    expect(mgr.setWindowOpacity(0.02).windowOpacity).toBe(0.05)
    expect(mgr.setWindowOpacity(0.54).windowOpacity).toBe(0.55)
    expect(mgr.setWindowOpacityOnlyWhenUnfocused(true).windowOpacityOnlyWhenUnfocused).toBe(true)
    expect(onSettingsChanged).toHaveBeenCalledTimes(3)

    // No-op when unchanged
    mgr.setWindowOpacity(0.55)
    mgr.setWindowOpacityOnlyWhenUnfocused(true)
    expect(onSettingsChanged).toHaveBeenCalledTimes(3)

    const reloaded = new AppSettingsManager({ userDataDir: dir })
    expect(reloaded.getSettings().windowOpacity).toBe(0.55)
    expect(reloaded.getSettings().windowOpacityOnlyWhenUnfocused).toBe(true)

    expect(
      sanitizeAppSettings({ windowOpacity: -1, windowOpacityOnlyWhenUnfocused: 'yes' }),
    ).toMatchObject({
      windowOpacity: 0.05,
      windowOpacityOnlyWhenUnfocused: false,
    })

    const imported = reloaded.applyImportedSettings({
      windowOpacity: 0.75,
      windowOpacityOnlyWhenUnfocused: false,
    })
    expect(imported.windowOpacity).toBe(0.75)
    expect(imported.windowOpacityOnlyWhenUnfocused).toBe(false)

    const reset = reloaded.resetToDefaults({ keepOnboardingCompleted: true })
    expect(reset.windowOpacity).toBe(1)
    expect(reset.windowOpacityOnlyWhenUnfocused).toBe(false)
  })
})
