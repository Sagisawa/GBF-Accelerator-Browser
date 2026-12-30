import { describe, expect, it } from 'vitest'
import { DEFAULT_TOP_TOOLBAR_CONFIG, setToolbarItemConfig } from '@shared/toolbar'
import { DEFAULT_APP_SETTINGS, type AppSettings } from '@shared/types'
import {
  diffAppSettingsChanges,
  shouldResyncImmersiveHandle,
  type AppSettingsChangeSet,
} from '../../src/main/settingsSyncDiff'

function makeSettings(patch: Partial<AppSettings> = {}): AppSettings {
  return {
    ...DEFAULT_APP_SETTINGS,
    bossKey: { ...DEFAULT_APP_SETTINGS.bossKey },
    homePage: { ...DEFAULT_APP_SETTINGS.homePage },
    companionStartPage: { ...DEFAULT_APP_SETTINGS.companionStartPage },
    addressBarQuickSites: DEFAULT_APP_SETTINGS.addressBarQuickSites.map((site) => ({ ...site })),
    ...patch,
  }
}

function changedGroups(changes: AppSettingsChangeSet): string[] {
  return Object.entries(changes)
    .filter(([key, value]) => key !== 'initial' && value === true)
    .map(([key]) => key)
    .sort()
}

describe('diffAppSettingsChanges', () => {
  it('reports every group when there is no previous snapshot', () => {
    const changes = diffAppSettingsChanges(null, makeSettings())

    expect(changes.initial).toBe(true)
    expect(changedGroups(changes)).toEqual(
      [
        'addressBar',
        'addressBarQuickSites',
        'companionToolbarPrefs',
        'extensionDesktopNotification',
        'gameEntry',
        'homePage',
        'immersiveHandle',
        'immersiveHoverArea',
        'immersiveHoverCenterAnchor',
        'immersiveHoverDelayMs',
        'immersiveToolbarHideDelayMs',
        'immersiveToolbarTrigger',
        'keepRunningInBackground',
        'language',
        'onboarding',
        'overlayPersistentWhenUnfocused',
        'theme',
        'toolPanelAttachment',
        'topChromeLayout',
        'trackpadSwipe',
        'windowOpacity',
      ].sort(),
    )
  })

  it('only flags the "now disabled" transition on the baseline-less snapshot when notifications are off', () => {
    // Notifications are on by default: a first observation must not claim they were switched off.
    expect(
      diffAppSettingsChanges(null, makeSettings({ extensionDesktopNotificationEnabled: true }))
        .extensionDesktopNotificationDisabled,
    ).toBe(false)

    const offBaseline = diffAppSettingsChanges(
      null,
      makeSettings({ extensionDesktopNotificationEnabled: false }),
    )
    expect(offBaseline.extensionDesktopNotificationDisabled).toBe(true)
    expect(offBaseline.extensionDesktopNotification).toBe(true)
  })

  it('ignores fields that carry no native side effect', () => {
    const prev = makeSettings()
    const next = makeSettings({
      raidIdAutoPasteEnabled: !prev.raidIdAutoPasteEnabled,
      windowAutoSnapEnabled: !prev.windowAutoSnapEnabled,
    })

    const changes = diffAppSettingsChanges(prev, next)

    expect(changes.initial).toBe(false)
    expect(changedGroups(changes)).toEqual([])
  })

  it('does not flag theme, language, entry or address bar for an unrelated single-field edit', () => {
    const prev = makeSettings()
    const next = makeSettings({ bossKey: { ...prev.bossKey, enabled: !prev.bossKey.enabled } })

    const changes = diffAppSettingsChanges(prev, next)

    expect(changes.theme).toBe(false)
    expect(changes.language).toBe(false)
    expect(changes.gameEntry).toBe(false)
    expect(changes.addressBar).toBe(false)
    expect(changes.homePage).toBe(false)
    expect(changes.trackpadSwipe).toBe(false)
    expect(changedGroups(changes)).toEqual([])
  })

  it('flags only the theme group when the theme flips', () => {
    const prev = makeSettings({ theme: 'light' })
    const next = makeSettings({ theme: 'dark' })

    expect(changedGroups(diffAppSettingsChanges(prev, next))).toEqual(['theme'])
  })

  it('flags only the language group when the language flips', () => {
    const prev = makeSettings({ language: 'zh' })
    const next = makeSettings({ language: 'en' })

    expect(changedGroups(diffAppSettingsChanges(prev, next))).toEqual(['language'])
  })

  it('detects nested homePage changes but not an identical copy', () => {
    const prev = makeSettings({ homePage: { mode: 'top', customUrl: '' } })

    expect(
      diffAppSettingsChanges(prev, makeSettings({ homePage: { mode: 'top', customUrl: '' } }))
        .homePage,
    ).toBe(false)
    expect(
      diffAppSettingsChanges(prev, makeSettings({ homePage: { mode: 'custom', customUrl: '' } }))
        .homePage,
    ).toBe(true)
    expect(
      diffAppSettingsChanges(prev, makeSettings({ homePage: { mode: 'top', customUrl: 'https://x' } }))
        .homePage,
    ).toBe(true)
  })

  it('compares quick sites structurally rather than by array identity', () => {
    const quickSites = [
      { id: 'a', title: 'A', url: 'https://a.example' },
      { id: 'b', title: 'B', url: 'https://b.example' },
    ]
    const prev = makeSettings({ addressBarQuickSites: quickSites.map((site) => ({ ...site })) })

    // Fresh array + fresh objects with identical content: no sync.
    expect(
      diffAppSettingsChanges(
        prev,
        makeSettings({ addressBarQuickSites: quickSites.map((site) => ({ ...site })) }),
      ).addressBar,
    ).toBe(false)

    // Reordered entries are a real change.
    expect(
      diffAppSettingsChanges(
        prev,
        makeSettings({ addressBarQuickSites: [quickSites[1], quickSites[0]] }),
      ).addressBar,
    ).toBe(true)

    // Editing a URL in place is a real change too.
    expect(
      diffAppSettingsChanges(
        prev,
        makeSettings({
          addressBarQuickSites: [
            { ...quickSites[0], url: 'https://a2.example' },
            { ...quickSites[1] },
          ],
        }),
      ).addressBar,
    ).toBe(true)

    // Adding an entry is a real change.
    expect(
      diffAppSettingsChanges(
        prev,
        makeSettings({
          addressBarQuickSites: [...quickSites, { id: 'c', title: 'C', url: 'https://c.example' }],
        }),
      ).addressBar,
    ).toBe(true)
  })

  it('flags the narrower quick-site group only when the saved list itself changes', () => {
    const prev = makeSettings({
      addressBarQuickSites: [{ id: 'a', title: 'A', url: 'https://a.example' }],
    })

    // Visibility / search-engine edits are address-bar changes, not favicon triggers.
    const visibilityOnly = diffAppSettingsChanges(
      prev,
      makeSettings({
        addressBarVisible: !prev.addressBarVisible,
        addressBarQuickSites: [{ id: 'a', title: 'A', url: 'https://a.example' }],
      }),
    )
    expect(visibilityOnly.addressBar).toBe(true)
    expect(visibilityOnly.addressBarQuickSites).toBe(false)

    const addedSite = diffAppSettingsChanges(
      prev,
      makeSettings({
        addressBarQuickSites: [
          { id: 'a', title: 'A', url: 'https://a.example' },
          { id: 'b', title: 'B', url: 'https://b.example' },
        ],
      }),
    )
    expect(addedSite.addressBar).toBe(true)
    expect(addedSite.addressBarQuickSites).toBe(true)
  })

  it('separates the desktop-notification toggle from its "now disabled" transition', () => {
    const enabled = makeSettings({ extensionDesktopNotificationEnabled: true })
    const disabled = makeSettings({ extensionDesktopNotificationEnabled: false })

    const turnedOff = diffAppSettingsChanges(enabled, disabled)
    expect(turnedOff.extensionDesktopNotification).toBe(true)
    expect(turnedOff.extensionDesktopNotificationDisabled).toBe(true)

    const turnedOn = diffAppSettingsChanges(disabled, enabled)
    expect(turnedOn.extensionDesktopNotification).toBe(true)
    expect(turnedOn.extensionDesktopNotificationDisabled).toBe(false)

    expect(
      diffAppSettingsChanges(enabled, makeSettings({ extensionDesktopNotificationEnabled: true }))
        .extensionDesktopNotification,
    ).toBe(false)
  })

  it('groups the macOS swipe switch with its direction setting', () => {
    const prev = makeSettings({ trackpadSwipeEnabled: true, trackpadSwipeBackDirection: 'left' })

    expect(
      diffAppSettingsChanges(prev, makeSettings({ ...prev, trackpadSwipeEnabled: false }))
        .trackpadSwipe,
    ).toBe(true)
    expect(
      diffAppSettingsChanges(prev, makeSettings({ ...prev, trackpadSwipeBackDirection: 'right' }))
        .trackpadSwipe,
    ).toBe(true)
    expect(
      diffAppSettingsChanges(prev, makeSettings({ ...prev })).trackpadSwipe,
    ).toBe(false)
  })

  it('groups the immersive drag band and handle opacity', () => {
    const prev = makeSettings({ immersiveDragAreaHeightPx: 8, immersiveHandleOpacity: 0.4 })

    const dragChanged = diffAppSettingsChanges(
      prev,
      makeSettings({ ...prev, immersiveDragAreaHeightPx: 12 }),
    )
    expect(dragChanged.immersiveHandle).toBe(true)
    expect(dragChanged.immersiveToolbarTrigger).toBe(false)
    expect(dragChanged.immersiveHoverCenterAnchor).toBe(false)
    expect(dragChanged.immersiveToolbarHideDelayMs).toBe(false)

    const opacityChanged = diffAppSettingsChanges(
      prev,
      makeSettings({ ...prev, immersiveHandleOpacity: 0.8 }),
    )
    expect(opacityChanged.immersiveHandle).toBe(true)

    const triggerChanged = diffAppSettingsChanges(
      prev,
      makeSettings({ ...prev, immersiveToolbarTrigger: 'hover' }),
    )
    expect(triggerChanged.immersiveToolbarTrigger).toBe(true)
    expect(triggerChanged.immersiveHandle).toBe(false)
  })

  it('tracks immersive hover center anchor and toolbar hide delay independently', () => {
    const prev = makeSettings({
      immersiveHoverCenterAnchor: 'main',
      immersiveToolbarHideDelayMs: 200,
    })

    expect(
      changedGroups(
        diffAppSettingsChanges(prev, makeSettings({ ...prev, immersiveHoverCenterAnchor: 'window' })),
      ),
    ).toEqual(['immersiveHoverCenterAnchor'])
    expect(
      changedGroups(
        diffAppSettingsChanges(prev, makeSettings({ ...prev, immersiveToolbarHideDelayMs: 1200 })),
      ),
    ).toEqual(['immersiveToolbarHideDelayMs'])
  })

  it('re-syncs the immersive handle for theme, language and onboarding changes too', () => {
    const base = makeSettings({ onboardingCompleted: true })

    const cases: Array<[string, Partial<AppSettings>]> = [
      ['theme', { theme: base.theme === 'dark' ? 'light' : 'dark' }],
      ['language', { language: base.language === 'en' ? 'ja' : 'en' }],
      ['onboarding', { onboardingCompleted: !base.onboardingCompleted }],
      ['trigger', { immersiveToolbarTrigger: base.immersiveToolbarTrigger === 'handle' ? 'hover' : 'handle' }],
      ['handle geometry', { immersiveHandleOpacity: base.immersiveHandleOpacity > 0.5 ? 0.2 : 0.9 }],
    ]

    for (const [label, patch] of cases) {
      const changes = diffAppSettingsChanges(base, makeSettings({ ...base, ...patch }))
      expect(shouldResyncImmersiveHandle(changes), label).toBe(true)
    }

    // Unrelated edits must not touch the overlay at all.
    expect(
      shouldResyncImmersiveHandle(
        diffAppSettingsChanges(base, makeSettings({ ...base, raidIdAutoPasteEnabled: !base.raidIdAutoPasteEnabled })),
      ),
    ).toBe(false)
  })

  it('flags only topChromeLayout when topChromeTier or topChromeOrder changes', () => {
    const prev = makeSettings({ topChromeTier: 0, topChromeOrder: 'address-first' })

    const barChanged = diffAppSettingsChanges(
      prev,
      makeSettings({ ...prev, topChromeTier: 2 }),
    )
    expect(changedGroups(barChanged)).toEqual(['topChromeLayout'])

    const orderChanged = diffAppSettingsChanges(
      prev,
      makeSettings({ ...prev, topChromeOrder: 'bookmarks-first' }),
    )
    expect(changedGroups(orderChanged)).toEqual(['topChromeLayout'])
  })

  it('flags only windowOpacity when windowOpacity or windowOpacityOnlyWhenUnfocused changes', () => {
    const prev = makeSettings({ windowOpacity: 1, windowOpacityOnlyWhenUnfocused: false })

    expect(
      changedGroups(diffAppSettingsChanges(prev, makeSettings({ ...prev, windowOpacity: 0.6 }))),
    ).toEqual(['windowOpacity'])
    expect(
      changedGroups(
        diffAppSettingsChanges(
          prev,
          makeSettings({ ...prev, windowOpacityOnlyWhenUnfocused: true }),
        ),
      ),
    ).toEqual(['windowOpacity'])
  })

  it('flags companionToolbarPrefs only when mute or alwaysOnTop visibility changes in topToolbar', () => {
    const prev = makeSettings({ topToolbar: DEFAULT_TOP_TOOLBAR_CONFIG })

    const mutePinned = diffAppSettingsChanges(
      prev,
      makeSettings({
        topToolbar: setToolbarItemConfig(DEFAULT_TOP_TOOLBAR_CONFIG, 'mute', {
          visibility: 'always',
        }),
      }),
    )
    expect(changedGroups(mutePinned)).toEqual(['companionToolbarPrefs'])

    const homeHidden = diffAppSettingsChanges(
      prev,
      makeSettings({
        topToolbar: setToolbarItemConfig(DEFAULT_TOP_TOOLBAR_CONFIG, 'home', {
          visibility: 'hidden',
        }),
      }),
    )
    expect(changedGroups(homeHidden)).toEqual([])
  })
})
