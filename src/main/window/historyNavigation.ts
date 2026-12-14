import type { WebContents } from 'electron'
import { isExternalBrowsingUrl, sanitizeRestoredExternalPageTitle } from '@shared/addressBar'
import { isGBFGameApiHost } from '../gbfDomains'

function isGbfGameUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false
    }
    return isGBFGameApiHost(parsed.hostname)
  } catch {
    return false
  }
}

/**
 * Checks whether stepping one history entry backward or forward stays within GBF game hosts.
 * Using `goToOffset` inside GBF's hash-routed SPA bypasses Chromium's History Manipulation
 * Intervention (`should_skip_on_back_forward_ui`), which can mark same-document entries as
 * skippable when GBF redirects without user activation (e.g. supporter -> result_multi).
 */
function shouldUseExactOffsetStep(wc: WebContents, offset: -1 | 1): boolean {
  const history = wc.navigationHistory
  if (
    !history ||
    typeof history.canGoToOffset !== 'function' ||
    typeof history.goToOffset !== 'function' ||
    typeof history.getActiveIndex !== 'function' ||
    typeof history.getEntryAtIndex !== 'function'
  ) {
    return false
  }
  if (!history.canGoToOffset(offset)) {
    return false
  }
  const currentUrl = typeof wc.getURL === 'function' ? wc.getURL() : ''
  if (!isGbfGameUrl(currentUrl)) {
    return false
  }
  const activeIndex = history.getActiveIndex()
  const targetEntry = history.getEntryAtIndex(activeIndex + offset)
  return Boolean(targetEntry && isGbfGameUrl(targetEntry.url))
}

/**
 * Returns true if the given `WebContents` can navigate one step backward,
 * preserving exact one-step back navigation across GBF game SPA entries.
 */
export function canNavigateHistoryBack(wc: WebContents): boolean {
  if (wc.isDestroyed()) return false
  if (shouldUseExactOffsetStep(wc, -1)) return true
  return Boolean(wc.navigationHistory?.canGoBack())
}

/**
 * Navigates one step backward, using `goToOffset(-1)` when both current and
 * target entries are GBF game URLs and falling back to `goBack()` otherwise.
 */
export function navigateHistoryBack(wc: WebContents): boolean {
  if (wc.isDestroyed()) return false
  if (shouldUseExactOffsetStep(wc, -1)) {
    wc.navigationHistory.goToOffset(-1)
    return true
  }
  if (typeof wc.navigationHistory?.canGoBack === 'function' && wc.navigationHistory.canGoBack()) {
    wc.navigationHistory.goBack()
    return true
  }
  return false
}

/**
 * Returns true if the given `WebContents` can navigate one step forward,
 * preserving exact one-step forward navigation across GBF game SPA entries.
 */
export function canNavigateHistoryForward(wc: WebContents): boolean {
  if (wc.isDestroyed()) return false
  if (shouldUseExactOffsetStep(wc, 1)) return true
  return Boolean(
    typeof wc.navigationHistory?.canGoForward === 'function' && wc.navigationHistory.canGoForward(),
  )
}

/**
 * Navigates one step forward, using `goToOffset(1)` when both current and
 * target entries are GBF game URLs and falling back to `goForward()` otherwise.
 */
export function navigateHistoryForward(wc: WebContents): boolean {
  if (wc.isDestroyed()) return false
  if (shouldUseExactOffsetStep(wc, 1)) {
    wc.navigationHistory.goToOffset(1)
    return true
  }
  if (
    typeof wc.navigationHistory?.canGoForward === 'function' &&
    wc.navigationHistory.canGoForward()
  ) {
    wc.navigationHistory.goForward()
    return true
  }
  return false
}

/**
 * Reads the committed navigation history entry's saved `<title>` for an external URL.
 *
 * Used on `did-navigate` so BFCache back/forward restores (which may not re-emit
 * `page-title-updated`) recover their real page title immediately, while fresh network
 * navigations (empty entry title) and URL-only placeholders return `''`.
 */
export function getCommittedExternalNavigationTitle(
  wc: WebContents,
  committedUrl: string,
): string {
  if (wc.isDestroyed() || !isExternalBrowsingUrl(committedUrl)) return ''
  const history = wc.navigationHistory
  if (
    !history ||
    typeof history.getActiveIndex !== 'function' ||
    typeof history.getEntryAtIndex !== 'function'
  ) {
    return ''
  }
  try {
    const activeIndex = history.getActiveIndex()
    if (!Number.isInteger(activeIndex) || activeIndex < 0) return ''
    const navEntry = history.getEntryAtIndex(activeIndex)
    if (!navEntry || navEntry.url !== committedUrl) return ''
    return sanitizeRestoredExternalPageTitle(navEntry.title, committedUrl)
  } catch {
    return ''
  }
}
