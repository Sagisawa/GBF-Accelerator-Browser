// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { handleShellF5ReloadKeyDown } from '@renderer/utils/shellKeyboard'

describe('shellKeyboard hard reload handling', () => {
  function makeEvent(overrides: Partial<KeyboardEvent> = {}): KeyboardEvent {
    return {
      defaultPrevented: false,
      repeat: false,
      key: 'R',
      code: 'KeyR',
      altKey: false,
      shiftKey: true,
      ctrlKey: true,
      metaKey: false,
      target: null,
      preventDefault: vi.fn(),
      ...overrides,
    } as unknown as KeyboardEvent
  }

  it('dispatches hardReloadGame for Ctrl+Shift+R and Ctrl+F5 while respecting onboarding', () => {
    const reloadGame = vi.fn()
    const hardReloadGame = vi.fn()
    const baseStore = {
      appMeta: { platform: 'win32' as const },
      layout: { isStarting: false },
      appSettingsLoaded: true,
      appSettings: { onboardingCompleted: true },
      bookmarkState: { list: [] },
      reloadGame,
      hardReloadGame,
    }

    const ev1 = makeEvent()
    expect(handleShellF5ReloadKeyDown(ev1, baseStore)).toBe(true)
    expect(ev1.preventDefault).toHaveBeenCalledTimes(1)
    expect(hardReloadGame).toHaveBeenCalledTimes(1)
    expect(reloadGame).not.toHaveBeenCalled()

    const ev2 = makeEvent({ key: 'F5', code: 'F5', shiftKey: false, ctrlKey: true })
    expect(handleShellF5ReloadKeyDown(ev2, baseStore)).toBe(true)
    expect(hardReloadGame).toHaveBeenCalledTimes(2)

    const evOnboarding = makeEvent()
    expect(
      handleShellF5ReloadKeyDown(evOnboarding, {
        ...baseStore,
        appSettings: { onboardingCompleted: false },
      }),
    ).toBe(false)
    expect(hardReloadGame).toHaveBeenCalledTimes(2)
  })
})
