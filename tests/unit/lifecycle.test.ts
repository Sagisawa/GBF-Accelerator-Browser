import { describe, expect, it } from 'vitest'
import {
  hasVisibleUserWindow,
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
    hasVisibleUserWindow: false,
    ...overrides,
  }
}

describe('shouldQuitAfterWindowClose', () => {
  it('quits after a user close when no user window remains', () => {
    expect(shouldQuitAfterWindowClose(quitState())).toBe(true)
  })

  it('quits when the user closes the shell during startup', () => {
    // Startup state is intentionally absent: the shell is visible before the
    // engine settles, so an early close must still terminate the host.
    expect(shouldQuitAfterWindowClose(quitState())).toBe(true)
  })

  it('stays alive while another user window remains', () => {
    expect(shouldQuitAfterWindowClose(quitState({ hasVisibleUserWindow: true }))).toBe(false)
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
