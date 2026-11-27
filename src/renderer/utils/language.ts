import type { AppLanguage } from '@shared/types'
import { getHtmlLangForLanguage, normalizeAppLanguage } from '@shared/i18n'

export const LANGUAGE_STORAGE_KEY = 'gbf_browser_language'

export function getStoredLanguage(): AppLanguage {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
      if (raw === 'zh' || raw === 'ja' || raw === 'en') {
        return raw
      }
    } catch {
      // Ignore storage access errors
    }
  }
  return 'zh'
}

export function applyDomLanguage(language: AppLanguage): void {
  const next = normalizeAppLanguage(language)
  if (typeof document !== 'undefined') {
    document.documentElement.lang = getHtmlLangForLanguage(next)
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next)
    } catch {
      // Ignore storage write errors
    }
  }
}

export function initDomLanguageSync(): AppLanguage {
  const initial = getStoredLanguage()
  applyDomLanguage(initial)
  return initial
}
