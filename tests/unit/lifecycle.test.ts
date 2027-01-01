import { describe, expect, it, vi } from 'vitest'
import {
  captureWindowBossKeyVisibility,
  hasVisibleUserWindow,
  isMacOcclusionHideEvent,
  isStaleRuntimeClose,
  orderRuntimesForBossKey,
  restoreWindowBossKeyVisibility,
  shouldQuitAfterWindowClose,
  stripDevRendererUrlForRelaunch,
  type QuitAfterWindowCloseState,
  type QuitCandidateWindow,
} from '@main/lifecycle'

function windowWith(overrides: Partial<QuitCandidateWindow> = {}): QuitCandidateWindow {
  return {
    isDestroyed: () => false,
    isClosable: () => true,
    isVisible: () => true,
    isMinimized: () => false,
    ...overrides,
  }
}

describe('hasVisibleUserWindow', () => {
  it('returns false when no windows are open', () => {
    expect(hasVisibleUserWindow([])).toBe(false)
  })

  it('returns true for a visible closable window', () => {
    expect(hasVisibleUserWindow([windowWith()])).toBe(true)
  })

  it('ignores hidden transparent overlays that cannot be closed', () => {
    const overlay = windowWith({
      isClosable: () => false,
      isVisible: () => false,
    })
    expect(hasVisibleUserWindow([overlay])).toBe(false)
  })

  it('ignores hidden windows even when they are closable', () => {
    expect(hasVisibleUserWindow([windowWith({ isVisible: () => false })])).toBe(false)
  })

  it('ignores destroyed windows', () => {
    expect(hasVisibleUserWindow([windowWith({ isDestroyed: () => true })])).toBe(false)
  })

  it('keeps the app alive while another window is minimized', () => {
    const minimized = windowWith({
      isVisible: () => false,
      isMinimized: () => true,
    })
    expect(hasVisibleUserWindow([minimized])).toBe(true)
  })

  it('keeps the app alive while any companion window remains visible', () => {
    expect(
      hasVisibleUserWindow([
        windowWith({ isVisible: () => false }),
        windowWith({ isVisible: () => true }),
      ]),
    ).toBe(true)
  })
})

function quitState(overrides: Partial<QuitAfterWindowCloseState> = {}): QuitAfterWindowCloseState {
  return {
    closedByDispose: false,
    switchingProfile: false,
    installingUpdate: false,
    quitting: false,
    restarting: false,
    remainingRuntimes: 0,
    ...overrides,
  }
}

describe('shouldQuitAfterWindowClose', () => {
  it('quits after a user close when no profile runtime remains', () => {
    expect(shouldQuitAfterWindowClose(quitState())).toBe(true)
  })

  it('quits when the user closes the shell during startup', () => {
    // Startup state is intentionally absent: the shell is visible before the
    // engine settles, so an early close must still terminate the host.
    expect(shouldQuitAfterWindowClose(quitState())).toBe(true)
  })

  it('quits even when a Tarou popup or notification overlay is still open', () => {
    // Those windows belong to the closed runtime; the runtime count is the
    // source of truth, so a transient visible popup cannot block shutdown.
    expect(shouldQuitAfterWindowClose(quitState({ remainingRuntimes: 0 }))).toBe(true)
  })

  it('stays alive while another profile runtime remains', () => {
    expect(shouldQuitAfterWindowClose(quitState({ remainingRuntimes: 1 }))).toBe(false)
  })

  it('does not quit for programmatic closes', () => {
    expect(shouldQuitAfterWindowClose(quitState({ closedByDispose: true }))).toBe(false)
  })

  it('does not quit while switching profiles or installing an update', () => {
    expect(shouldQuitAfterWindowClose(quitState({ switchingProfile: true }))).toBe(false)
    expect(shouldQuitAfterWindowClose(quitState({ installingUpdate: true }))).toBe(false)
  })

  it('does not quit when a shutdown or restart is already running', () => {
    expect(shouldQuitAfterWindowClose(quitState({ quitting: true }))).toBe(false)
    expect(shouldQuitAfterWindowClose(quitState({ restarting: true }))).toBe(false)
  })
})

describe('isStaleRuntimeClose', () => {
  it('ignores a close callback whose profile slot is already owned by another runtime', () => {
    const replacing = { profileId: 'alt1' }
    const stale = { profileId: 'alt1' }
    expect(isStaleRuntimeClose(replacing, stale)).toBe(true)
  })

  it('accepts its own callback and an already-empty slot', () => {
    const runtime = { profileId: 'alt1' }
    expect(isStaleRuntimeClose(runtime, runtime)).toBe(false)
    // Slot empty (hibernate deleted it, nothing relaunched): normal cleanup must proceed,
    // otherwise the last window close would never drive the quit decision.
    expect(isStaleRuntimeClose(undefined, runtime)).toBe(false)
    expect(isStaleRuntimeClose(null, runtime)).toBe(false)
  })
})

describe('orderRuntimesForBossKey', () => {
  it('hides secondary profiles before primary and restores primary before secondary', () => {
    const list = [{ profileId: 'default' }, { profileId: 'alt1' }, { profileId: 'alt2' }]
    expect(orderRuntimesForBossKey(list, 'default', 'hide').map((r) => r.profileId)).toEqual([
      'alt1',
      'alt2',
      'default',
    ])
    expect(orderRuntimesForBossKey(list, 'default', 'restore').map((r) => r.profileId)).toEqual([
      'default',
      'alt1',
      'alt2',
    ])
  })

  it('preserves input order when there is a single runtime or no primary id', () => {
    const single = [{ profileId: 'default' }]
    expect(orderRuntimesForBossKey(single, 'default', 'hide')).toEqual(single)
    const multi = [{ profileId: 'a' }, { profileId: 'b' }]
    expect(orderRuntimesForBossKey(multi, null, 'hide')).toEqual(multi)
  })
})

describe('captureWindowBossKeyVisibility & restoreWindowBossKeyVisibility', () => {
  it('treats Win32 minimized windows (isVisible=false, isMinimized=true) as present and restores them minimized', () => {
    const order: string[] = []
    const win = {
      isDestroyed: () => false,
      isVisible: () => false,
      isMinimized: () => true,
      show: vi.fn(() => order.push('show')),
      showInactive: vi.fn(() => order.push('showInactive')),
      minimize: vi.fn(() => order.push('minimize')),
    }

    const snap = captureWindowBossKeyVisibility(win)
    expect(snap).toEqual({ wasVisible: true, wasMinimized: true })

    restoreWindowBossKeyVisibility(win, {
      ...snap,
      activate: true,
      onBeforeShow: () => order.push('before'),
      onAfterShow: () => order.push('after'),
    })
    // Minimized restore skips onBeforeShow/show(), runs onAfterShow before minimize()
    expect(order).toEqual(['showInactive', 'after', 'minimize'])
  })

  it('activates non-minimized windows when activate=true and ignores destroyed or hidden windows', () => {
    const order: string[] = []
    const win = {
      isDestroyed: () => false,
      isVisible: () => true,
      isMinimized: () => false,
      show: vi.fn(() => order.push('show')),
      showInactive: vi.fn(() => order.push('showInactive')),
      minimize: vi.fn(() => order.push('minimize')),
    }

    restoreWindowBossKeyVisibility(win, {
      wasVisible: true,
      wasMinimized: false,
      activate: true,
      onBeforeShow: () => order.push('before'),
      onAfterShow: () => order.push('after'),
    })
    expect(order).toEqual(['before', 'show', 'after'])

    expect(captureWindowBossKeyVisibility(null)).toEqual({
      wasVisible: false,
      wasMinimized: false,
    })
  })
})

describe('isMacOcclusionHideEvent', () => {
  it('returns true only on darwin for an alive, visible, non-minimized window', () => {
    expect(
      isMacOcclusionHideEvent(
        {
          isDestroyed: () => false,
          isVisible: () => true,
          isMinimized: () => false,
        },
        'darwin',
      ),
    ).toBe(true)

    expect(
      isMacOcclusionHideEvent(
        {
          isDestroyed: () => false,
          isVisible: () => true,
        },
        'darwin',
      ),
    ).toBe(true)
  })

  it('returns false on non-darwin platforms or for missing, destroyed, hidden, or minimized windows', () => {
    expect(
      isMacOcclusionHideEvent(
        { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false },
        'win32',
      ),
    ).toBe(false)
    expect(
      isMacOcclusionHideEvent(
        { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false },
        'linux',
      ),
    ).toBe(false)
    expect(isMacOcclusionHideEvent(null, 'darwin')).toBe(false)
    expect(isMacOcclusionHideEvent(undefined, 'darwin')).toBe(false)
    expect(
      isMacOcclusionHideEvent(
        { isDestroyed: () => true, isVisible: () => true, isMinimized: () => false },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isMacOcclusionHideEvent(
        { isDestroyed: () => false, isVisible: () => false, isMinimized: () => false },
        'darwin',
      ),
    ).toBe(false)
    expect(
      isMacOcclusionHideEvent(
        { isDestroyed: () => false, isVisible: () => true, isMinimized: () => true },
        'darwin',
      ),
    ).toBe(false)
    expect(isMacOcclusionHideEvent({ isDestroyed: () => false }, 'darwin')).toBe(false)
  })
})

describe('stripDevRendererUrlForRelaunch', () => {
  it('deletes ELECTRON_RENDERER_URL only in unpackaged builds with a built renderer index', () => {
    const devEnv: NodeJS.ProcessEnv = { ELECTRON_RENDERER_URL: 'http://localhost:5173' }
    expect(
      stripDevRendererUrlForRelaunch({
        isPackaged: false,
        env: devEnv,
        hasBuiltRendererIndex: true,
      }),
    ).toBe(true)
    expect(devEnv.ELECTRON_RENDERER_URL).toBeUndefined()

    const packagedEnv: NodeJS.ProcessEnv = { ELECTRON_RENDERER_URL: 'http://localhost:5173' }
    expect(
      stripDevRendererUrlForRelaunch({
        isPackaged: true,
        env: packagedEnv,
        hasBuiltRendererIndex: true,
      }),
    ).toBe(false)
    expect(packagedEnv.ELECTRON_RENDERER_URL).toBe('http://localhost:5173')

    const noBuildEnv: NodeJS.ProcessEnv = { ELECTRON_RENDERER_URL: 'http://localhost:5173' }
    expect(
      stripDevRendererUrlForRelaunch({
        isPackaged: false,
        env: noBuildEnv,
        hasBuiltRendererIndex: false,
      }),
    ).toBe(false)
    expect(noBuildEnv.ELECTRON_RENDERER_URL).toBe('http://localhost:5173')

    const cleanEnv: NodeJS.ProcessEnv = {}
    expect(
      stripDevRendererUrlForRelaunch({
        isPackaged: false,
        env: cleanEnv,
        hasBuiltRendererIndex: true,
      }),
    ).toBe(false)
  })
})
