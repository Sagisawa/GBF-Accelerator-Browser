import { describe, expect, it } from 'vitest'
import { hasVisibleUserWindow, type QuitCandidateWindow } from '@main/lifecycle'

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
