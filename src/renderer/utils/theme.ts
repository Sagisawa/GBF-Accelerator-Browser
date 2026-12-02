import type { AppTheme } from '@shared/types'

export const THEME_STORAGE_KEY = 'gbf_browser_theme'
const THEME_TRANSITION_DURATION_MS = 720
const THEME_ENTER_CLASS_DURATION_MS = 960
const VIEW_TRANSITION_READY_IPC_TIMEOUT_MS = 120
const ENTERING_DARK_CLASS = 'theme-entering-dark'
const ENTERING_LIGHT_CLASS = 'theme-entering-light'
const TRANSITION_PREPARING_CLASS = 'theme-transition-preparing'

export type ThemeTransitionOrigin =
  | { x: number; y: number }
  | MouseEvent
  | Event

interface ViewTransitionLike {
  ready: Promise<void>
  finished: Promise<void>
  skipTransition?: () => void
}

let themeEnterTimer: ReturnType<typeof setTimeout> | null = null

export function getStoredTheme(): AppTheme {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      return window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light'
    } catch {
      // Ignore storage access errors
    }
  }
  return 'light'
}

function clearThemeEnterClasses(): void {
  if (themeEnterTimer !== null) {
    clearTimeout(themeEnterTimer)
    themeEnterTimer = null
  }
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove(
      ENTERING_DARK_CLASS,
      ENTERING_LIGHT_CLASS,
      TRANSITION_PREPARING_CLASS,
    )
  }
}

function triggerThemeEnterClass(next: AppTheme, options?: { paused?: boolean }): void {
  if (typeof document === 'undefined') return
  clearThemeEnterClasses()
  const activeClass = next === 'dark' ? ENTERING_DARK_CLASS : ENTERING_LIGHT_CLASS
  if (options?.paused) {
    document.documentElement.classList.add(TRANSITION_PREPARING_CLASS)
  }
  document.documentElement.classList.add(activeClass)
  themeEnterTimer = setTimeout(() => {
    themeEnterTimer = null
    document.documentElement.classList.remove(
      ENTERING_DARK_CLASS,
      ENTERING_LIGHT_CLASS,
      TRANSITION_PREPARING_CLASS,
    )
  }, THEME_ENTER_CLASS_DURATION_MS)
}

function releasePausedThemeAnimation(): void {
  if (typeof document === 'undefined') return
  document.documentElement.classList.remove(TRANSITION_PREPARING_CLASS)
}

export function applyDomTheme(
  theme: AppTheme,
  options?: { animateCap?: boolean; paused?: boolean },
): void {
  const next: AppTheme = theme === 'light' ? 'light' : 'dark'
  if (typeof document !== 'undefined') {
    const wasDark = document.documentElement.classList.contains('dark')
    const changed = wasDark !== (next === 'dark')
    document.documentElement.classList.toggle('dark', next === 'dark')
    if (changed) {
      if (options?.animateCap) {
        triggerThemeEnterClass(next, { paused: options.paused })
      } else {
        clearThemeEnterClasses()
      }
    }
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // Ignore storage write errors
    }
  }
}

function resolveOriginPoint(origin?: ThemeTransitionOrigin | null): { x: number; y: number } {
  if (origin && 'x' in origin && typeof origin.x === 'number' && typeof origin.y === 'number') {
    return { x: origin.x, y: origin.y }
  }
  if (origin && typeof MouseEvent !== 'undefined' && origin instanceof MouseEvent) {
    if (origin.clientX > 0 || origin.clientY > 0) {
      return { x: origin.clientX, y: origin.clientY }
    }
    if (origin.currentTarget instanceof HTMLElement) {
      const rect = origin.currentTarget.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      }
    }
  }
  if (origin && 'currentTarget' in origin && origin.currentTarget instanceof HTMLElement) {
    const rect = origin.currentTarget.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) {
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    }
  }
  if (typeof window !== 'undefined') {
    return { x: Math.max(0, window.innerWidth - 28), y: 56 }
  }
  return { x: 0, y: 0 }
}

/**
 * Applies the next theme using a radial View Transition ripple expanding from
 * the interaction origin. Holds icon keyframes at 0% until `transition.ready`
 * so snapshot capture latency on Windows never swallows the animation, and
 * resolves once the transition has started so main-process window updates do not
 * race snapshot capture.
 */
export function applyDomThemeWithTransition(
  theme: AppTheme,
  origin?: ThemeTransitionOrigin | null,
): Promise<void> {
  const next: AppTheme = theme === 'light' ? 'light' : 'dark'
  if (typeof document === 'undefined') {
    applyDomTheme(next)
    return Promise.resolve()
  }

  const currentIsDark = document.documentElement.classList.contains('dark')
  const nextIsDark = next === 'dark'
  if (currentIsDark === nextIsDark) {
    applyDomTheme(next)
    return Promise.resolve()
  }

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => ViewTransitionLike
  }

  if (prefersReducedMotion || typeof doc.startViewTransition !== 'function') {
    applyDomTheme(next, { animateCap: true })
    return Promise.resolve()
  }

  const { x, y } = resolveOriginPoint(origin)
  const vw = typeof window !== 'undefined' ? window.innerWidth : 0
  const vh = typeof window !== 'undefined' ? window.innerHeight : 0
  const endRadius = Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y))

  try {
    const transition = doc.startViewTransition(() => {
      applyDomTheme(next, { animateCap: true, paused: true })
    })
    void transition.finished?.catch(() => {
      // Ignore aborted or skipped view transitions
    })
    const readyDone = transition.ready
      .then(() => {
        releasePausedThemeAnimation()
        if (typeof document.documentElement.animate !== 'function') return
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${endRadius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: THEME_TRANSITION_DURATION_MS,
            easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
            pseudoElement: '::view-transition-new(root)',
          },
        )
      })
      .catch(() => {
        releasePausedThemeAnimation()
      })

    return new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        resolve()
      }
      const timer = setTimeout(finish, VIEW_TRANSITION_READY_IPC_TIMEOUT_MS)
      void readyDone.finally(() => {
        clearTimeout(timer)
        finish()
      })
    })
  } catch {
    applyDomTheme(next, { animateCap: true })
    return Promise.resolve()
  }
}

export function initDomThemeSync(): AppTheme {
  const initial = getStoredTheme()
  applyDomTheme(initial)
  return initial
}
