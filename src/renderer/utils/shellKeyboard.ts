import { hasNonReloadBookmarkKeymap, type BookmarkItem } from '@shared/bookmarks'
import type { FloatingBallState } from '@shared/floatingBall'
import { isHardReloadShortcut, isWindowsF5ReloadShortcut } from '@shared/platform'

export interface ShellF5KeyboardStore {
  appMeta: { platform?: NodeJS.Platform }
  layout: { isStarting?: boolean }
  appSettingsLoaded: boolean
  appSettings: { onboardingCompleted: boolean }
  bookmarkState: { list: BookmarkItem[] }
  floatingBallState?: FloatingBallState
  reloadGame: () => void
  hardReloadGame?: () => void
}

export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
}

/** Handles built-in reload shortcuts (Windows F5 + cross-platform hard reload) from shell renderers. */
export function handleShellF5ReloadKeyDown(
  event: KeyboardEvent,
  store: ShellF5KeyboardStore,
): boolean {
  if (event.defaultPrevented || event.repeat) return false
  const shortcutInput = {
    type: 'keyDown',
    key: event.key,
    code: event.code,
    alt: event.altKey,
    shift: event.shiftKey,
    control: event.ctrlKey,
    meta: event.metaKey,
    isAutoRepeat: event.repeat,
  }
  if (isHardReloadShortcut(shortcutInput, store.appMeta.platform)) {
    if (store.layout.isStarting) return false
    if (store.appSettingsLoaded && !store.appSettings.onboardingCompleted) return false
    if (isEditableKeyboardTarget(event.target)) return false
    if (typeof store.hardReloadGame !== 'function') return false
    event.preventDefault()
    store.hardReloadGame()
    return true
  }
  if (!isWindowsF5ReloadShortcut(shortcutInput, store.appMeta.platform)) {
    return false
  }
  if (store.layout.isStarting) return false
  if (store.appSettingsLoaded && !store.appSettings.onboardingCompleted) return false
  if (isEditableKeyboardTarget(event.target)) return false
  if (hasNonReloadBookmarkKeymap(store.bookmarkState.list, 'F5')) return false
  if (
    store.floatingBallState?.enabled &&
    store.floatingBallState.balls.some((ball) => ball.enabled && ball.keymap.trim() === 'F5')
  ) {
    return false
  }
  event.preventDefault()
  store.reloadGame()
  return true
}
