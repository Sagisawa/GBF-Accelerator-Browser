import type { AppTheme } from '@shared/types'

export const THEME_STORAGE_KEY = 'gbf_browser_theme'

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

export function applyDomTheme(theme: AppTheme): void {
  const next: AppTheme = theme === 'light' ? 'light' : 'dark'
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', next === 'dark')
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // Ignore storage write errors
    }
  }
}

export function initDomThemeSync(): AppTheme {
  const initial = getStoredTheme()
  applyDomTheme(initial)
  return initial
}
