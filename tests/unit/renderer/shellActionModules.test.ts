// @vitest-environment happy-dom
import { isProxy, reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookmarkState } from '@shared/bookmarks'
import type { FloatingBallState } from '@shared/floatingBall'
import { createBookmarksActions } from '@renderer/stores/shell/bookmarksActions'
import { createExtensionsActions } from '@renderer/stores/shell/extensionsActions'
import { createFloatingBallActions } from '@renderer/stores/shell/floatingBallActions'
import { createLayoutSettingsActions } from '@renderer/stores/shell/layoutSettingsActions'
import { createShellStoreState } from '@renderer/stores/shell/state'

describe('shell domain action modules', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    ;(window as unknown as { gbfShell?: Record<string, unknown> }).gbfShell = {}
  })

  it('bookmarksActions clones payload fields cleanly and updates pending bookmark targets', async () => {
    const state = createShellStoreState()
    const setActiveTab = vi.fn(async () => {})

    const nextState: BookmarkState = {
      ...state.bookmarkState.value,
      list: [
        {
          id: 'b-1',
          name: 'MyPage',
          url: '#mypage',
          background: '#38bdf8',
          index: 1,
          parent: 0,
          keymap: 'Digit1',
          icon: 'star',
          showInTopBar: true,
        },
      ],
    }

    const gbfShell = {
      setBookmarkList: vi.fn(async () => nextState),
      reorderTopBarBookmark: vi.fn(async () => nextState),
      popupTopBookmarkMenu: vi.fn(async () => {}),
    }
    ;(window as unknown as { gbfShell: unknown }).gbfShell = gbfShell

    const actions = createBookmarksActions({
      bookmarkState: state.bookmarkState,
      pendingBookmarkEditIndex: state.pendingBookmarkEditIndex,
      pendingBookmarkTopBarFocus: state.pendingBookmarkTopBarFocus,
      setActiveTab,
    })

    await actions.setBookmarkList(nextState.list)
    expect(gbfShell.setBookmarkList).toHaveBeenCalledWith(nextState.list)
    expect(state.bookmarkState.value.list).toHaveLength(1)

    await actions.openBookmarkManager(2)
    expect(actions.consumePendingBookmarkEditIndex()).toBe(2)
    expect(actions.consumePendingBookmarkEditIndex()).toBeNull()
    expect(setActiveTab).toHaveBeenCalledWith('bookmarks')

    await actions.openBookmarkManager('top-bar')
    expect(actions.consumePendingBookmarkTopBarFocus()).toBe(true)
    expect(actions.consumePendingBookmarkTopBarFocus()).toBe(false)
  })

  it('floatingBallActions syncs floatingBallState across mutations and popup helpers', async () => {
    const state = createShellStoreState()
    const updatedState: FloatingBallState = {
      ...state.floatingBallState.value,
      enabled: false,
      balls: [
        {
          id: 'ball-1',
          name: 'Poker',
          enabled: true,
          displayMode: 'overlay',
          color: '#38bdf8',
          opacity: 0.9,
          keymap: '',
          savedUrl: '#casino',
          savedAt: null,
          position: { xRatio: 0.2, yRatio: 0.3 },
        },
      ],
    }
    const gbfShell = {
      updateFloatingBallConfig: vi.fn(async () => updatedState),
      addFloatingBall: vi.fn(async () => updatedState),
      updateFloatingBall: vi.fn(async () => updatedState),
      saveCurrentFloatingBallUrl: vi.fn(async () => ({ ok: true, state: updatedState })),
      popupFloatingBallToolbarContextMenu: vi.fn(async () => {}),
    }
    ;(window as unknown as { gbfShell: unknown }).gbfShell = gbfShell

    const actions = createFloatingBallActions({ floatingBallState: state.floatingBallState })

    await actions.setFloatingBallEnabled(false)
    expect(gbfShell.updateFloatingBallConfig).toHaveBeenCalledWith({ enabled: false })
    expect(state.floatingBallState.value.enabled).toBe(false)

    await actions.addFloatingBall({ name: '火团', size: 54, icon: 'flame', iconText: '' })
    expect(gbfShell.addFloatingBall).toHaveBeenCalledWith({
      name: '火团',
      size: 54,
      icon: 'flame',
      iconText: '',
    })

    await actions.updateFloatingBall('ball-1', { size: 36, icon: 'default', iconText: '古' })
    expect(gbfShell.updateFloatingBall).toHaveBeenCalledWith('ball-1', {
      size: 36,
      icon: 'default',
      iconText: '古',
    })

    const saveRes = await actions.saveCurrentFloatingBallUrl('ball-1')
    expect(saveRes.ok).toBe(true)
    expect(state.floatingBallState.value.balls[0]?.id).toBe('ball-1')

    await actions.popupFloatingBallToolbarContextMenu('ball-1', 120)
    expect(gbfShell.popupFloatingBallToolbarContextMenu).toHaveBeenCalledWith('ball-1', 120)
  })

  it('extensionsActions updates userscript and custom extension status refs', async () => {
    const state = createShellStoreState()
    const gbfShell = {
      setUserscriptsMasterEnabled: vi.fn(async () => ({
        ok: true,
        status: { ...state.userscriptStatus.value, masterEnabled: true },
      })),
      setCustomExtensionsMasterEnabled: vi.fn(async () => ({
        ok: false,
        error: 'Risk acknowledgment required',
        status: state.customExtensionsStatus.value,
      })),
    }
    ;(window as unknown as { gbfShell: unknown }).gbfShell = gbfShell

    const actions = createExtensionsActions({
      userscriptStatus: state.userscriptStatus,
      customExtensionsStatus: state.customExtensionsStatus,
    })

    const usRes = await actions.setUserscriptsMasterEnabled(true, true)
    expect(usRes.ok).toBe(true)
    expect(state.userscriptStatus.value.masterEnabled).toBe(true)

    const extRes = await actions.setCustomExtensionsMasterEnabled(true, false)
    expect(extRes.ok).toBe(false)
    expect(state.customExtensionsStatus.value.masterEnabled).toBe(false)
  })

  it('layoutSettingsActions handles pending font scale, chrome popups, and search triggers', async () => {
    const state = createShellStoreState()
    const flushPendingSse = vi.fn()
    const refreshAllSnapshots = vi.fn(async () => {})
    const refreshEngineState = vi.fn(async () => {})

    const gbfShell = {
      patchAppSettings: vi.fn(async (_group: string, patch: Record<string, unknown>) => ({
        ...state.appSettings.value,
        ...patch,
      })),
      completeOnboarding: vi.fn(async (completed = true) => ({
        ...state.appSettings.value,
        onboardingCompleted: completed,
      })),
      updateBossKey: vi.fn(async (patch: Record<string, unknown>) => ({
        ...state.appSettings.value,
        bossKey: { ...state.appSettings.value.bossKey, ...patch },
      })),
      setActiveTab: vi.fn(async (tab: typeof state.layout.value.activeTab) => ({
        ...state.layout.value,
        activeTab: tab,
      })),
      goBack: vi.fn(),
      focusGameView: vi.fn(),
      setAddressBarFocused: vi.fn(),
      popupDownloadsMenu: vi.fn(async () => {}),
      onWindowMaxButtonState: vi.fn(() => () => {}),
    }
    ;(window as unknown as { gbfShell: unknown }).gbfShell = gbfShell

    const actions = createLayoutSettingsActions({
      layout: state.layout,
      appSettings: state.appSettings,
      appSettingsLoaded: state.appSettingsLoaded,
      trackpadSwipeSystemEnabled: state.trackpadSwipeSystemEnabled,
      updateState: state.updateState,
      dockState: state.dockState,
      gestureConfig: state.gestureConfig,
      quickSiteFavicons: state.quickSiteFavicons,
      pendingExperimentalSection: state.pendingExperimentalSection,
      pendingSettingsSearchFocus: state.pendingSettingsSearchFocus,
      pendingHealthCheckRun: state.pendingHealthCheckRun,
      statusMessage: state.statusMessage,
      flushPendingSse,
      refreshAllSnapshots,
      refreshEngineState,
    })

    const nextSettings = await actions.setPanelFontScale(1.1)
    expect(nextSettings.panelFontScale).toBe(1.1)
    expect(actions.getPendingPanelFontScale()).toBeNull()

    // Grouped patches unwrap nested Vue reactive proxies before IPC structured cloning
    const reactiveNav = reactive({
      homePage: { mode: 'custom' as const, customUrl: 'https://gbf.wiki' },
    })
    await actions.patchNavigationSettings(reactiveNav)
    const [navGroup, navPayload] = gbfShell.patchAppSettings.mock.calls.at(-1)!
    expect(navGroup).toBe('navigation')
    expect(isProxy(navPayload)).toBe(false)
    expect(isProxy((navPayload as { homePage: unknown }).homePage)).toBe(false)
    expect(navPayload).toEqual({
      homePage: { mode: 'custom', customUrl: 'https://gbf.wiki' },
    })

    // Command actions invoke dedicated command IPCs rather than APP_PATCH_SETTINGS
    const patchCallsBeforeCommands = gbfShell.patchAppSettings.mock.calls.length
    const reactiveBossKey = reactive({ enabled: true, accelerator: 'Alt+Q' })
    await actions.updateBossKey(reactiveBossKey)
    expect(gbfShell.updateBossKey).toHaveBeenCalledTimes(1)
    expect(isProxy(gbfShell.updateBossKey.mock.calls[0]![0])).toBe(false)
    expect(gbfShell.updateBossKey).toHaveBeenCalledWith({ enabled: true, accelerator: 'Alt+Q' })

    await actions.completeOnboarding(true)
    expect(gbfShell.completeOnboarding).toHaveBeenCalledWith(true)
    expect(gbfShell.patchAppSettings).toHaveBeenCalledTimes(patchCallsBeforeCommands)

    actions.goBackGame()
    actions.focusGameView()
    actions.setAddressBarFocused(true)
    await actions.popupDownloadsMenu(88)
    expect(gbfShell.goBack).toHaveBeenCalledTimes(1)
    expect(gbfShell.focusGameView).toHaveBeenCalledTimes(1)
    expect(gbfShell.setAddressBarFocused).toHaveBeenCalledWith(true)
    expect(gbfShell.popupDownloadsMenu).toHaveBeenCalledWith(88)

    actions.requestSettingsSearch()
    expect(actions.consumePendingSettingsSearch()).toBe(true)
    expect(actions.consumePendingSettingsSearch()).toBe(false)
    expect(state.engineInfo.value.mode).toBe('unavailable')
  })
})
