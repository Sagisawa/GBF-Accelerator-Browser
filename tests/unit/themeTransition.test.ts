import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyDomTheme,
  applyDomThemeWithTransition,
  THEME_STORAGE_KEY,
} from '../../src/renderer/utils/theme'

function createClassList() {
  const classes = new Set<string>()
  return {
    add: (...names: string[]) => names.forEach((n) => classes.add(n)),
    remove: (...names: string[]) => names.forEach((n) => classes.delete(n)),
    contains: (name: string) => classes.has(name),
    toggle: (name: string, force?: boolean) => {
      if (force === undefined) {
        if (classes.has(name)) {
          classes.delete(name)
          return false
        }
        classes.add(name)
        return true
      }
      if (force) {
        classes.add(name)
        return true
      }
      classes.delete(name)
      return false
    },
  }
}

describe('theme transition helper', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    const storage = new Map<string, string>()
    const classList = createClassList()
    const animateMock = vi.fn()
    const startViewTransitionMock = vi.fn((cb: () => void) => {
      cb()
      return {
        ready: Promise.resolve(),
        finished: Promise.resolve(),
      }
    })

    vi.stubGlobal('document', {
      documentElement: {
        classList,
        animate: animateMock,
      },
      startViewTransition: startViewTransitionMock,
    })

    vi.stubGlobal('window', {
      innerWidth: 1200,
      innerHeight: 800,
      matchMedia: vi.fn(() => ({ matches: false })),
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, val: string) => storage.set(key, val),
      },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('adds and auto-clears theme-entering-dark only when entering dark mode with animateCap', () => {
    applyDomTheme('dark', { animateCap: false })
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.classList.contains('theme-entering-dark')).toBe(false)

    applyDomTheme('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)

    applyDomTheme('dark', { animateCap: true })
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.classList.contains('theme-entering-dark')).toBe(true)

    vi.advanceTimersByTime(980)
    expect(document.documentElement.classList.contains('theme-entering-dark')).toBe(false)

    applyDomTheme('light', { animateCap: true })
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(document.documentElement.classList.contains('theme-entering-light')).toBe(true)

    vi.advanceTimersByTime(980)
    expect(document.documentElement.classList.contains('theme-entering-light')).toBe(false)
  })

  it('runs a radial View Transition from the click origin, unpauses animations on ready, and persists theme', async () => {
    let resolveReady!: () => void
    const readyPromise = new Promise<void>((resolve) => {
      resolveReady = resolve
    })
    const doc = document as unknown as {
      startViewTransition: ReturnType<typeof vi.fn>
      documentElement: { animate: ReturnType<typeof vi.fn> }
    }
    doc.startViewTransition.mockImplementationOnce((cb: () => void) => {
      cb()
      return {
        ready: readyPromise,
        finished: Promise.resolve(),
      }
    })

    const transitionDone = applyDomThemeWithTransition('dark', { x: 1180, y: 50 })

    expect(doc.startViewTransition).toHaveBeenCalledTimes(1)
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.classList.contains('theme-entering-dark')).toBe(true)
    // Animation is held at 0% while View Transition captures the Windows/GPU snapshot.
    expect(document.documentElement.classList.contains('theme-transition-preparing')).toBe(true)
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')

    // Subsequent IPC confirmation for the same theme must not cancel the active animation.
    applyDomTheme('dark')
    expect(document.documentElement.classList.contains('theme-entering-dark')).toBe(true)

    resolveReady()
    await transitionDone

    expect(document.documentElement.classList.contains('theme-transition-preparing')).toBe(false)
    expect(doc.documentElement.animate).toHaveBeenCalledTimes(1)
    const [keyframes, options] = doc.documentElement.animate.mock.calls[0]
    expect(keyframes.clipPath[0]).toBe('circle(0px at 1180px 50px)')
    expect(keyframes.clipPath[1]).toContain('at 1180px 50px)')
    expect(options.duration).toBe(720)
    expect(options.pseudoElement).toBe('::view-transition-new(root)')
  })

  it('releases theme-transition-preparing cleanly even if transition.ready rejects', async () => {
    const doc = document as unknown as {
      startViewTransition: ReturnType<typeof vi.fn>
    }
    doc.startViewTransition.mockImplementationOnce((cb: () => void) => {
      cb()
      return {
        ready: Promise.reject(new Error('skipped')),
        finished: Promise.reject(new Error('skipped')),
      }
    })

    await applyDomThemeWithTransition('dark', { x: 100, y: 100 })
    expect(document.documentElement.classList.contains('theme-transition-preparing')).toBe(false)
    expect(document.documentElement.classList.contains('theme-entering-dark')).toBe(true)
  })

  it('skips redundant View Transition when theme is unchanged', () => {
    applyDomTheme('dark')
    applyDomThemeWithTransition('dark', { x: 10, y: 10 })

    const doc = document as unknown as { startViewTransition: ReturnType<typeof vi.fn> }
    expect(doc.startViewTransition).not.toHaveBeenCalled()
  })

  it('falls back cleanly when prefers-reduced-motion is enabled', () => {
    ;(window.matchMedia as ReturnType<typeof vi.fn>).mockReturnValue({ matches: true })
    applyDomThemeWithTransition('dark', { x: 500, y: 200 })

    const doc = document as unknown as { startViewTransition: ReturnType<typeof vi.fn> }
    expect(doc.startViewTransition).not.toHaveBeenCalled()
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.classList.contains('theme-entering-dark')).toBe(true)
  })
})
