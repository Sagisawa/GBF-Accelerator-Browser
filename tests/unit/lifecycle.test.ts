import { describe, expect, it } from 'vitest'
import {
  hasVisibleUserWindow,
  isStaleRuntimeClose,
  shouldQuitAfterWindowClose,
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
