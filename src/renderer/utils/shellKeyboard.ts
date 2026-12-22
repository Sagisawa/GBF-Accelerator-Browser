import { hasNonReloadBookmarkKeymap, type BookmarkItem } from '@shared/bookmarks'
import type { FloatingBallState } from '@shared/floatingBall'
import { isWindowsF5ReloadShortcut } from '@shared/platform'

export interface ShellF5KeyboardStore {
  appMeta: { platform?: NodeJS.Platform }
  layout: { isStarting?: boolean }
  appSettingsLoaded: boolean
  appSettings: { onboardingCompleted: boolean }
  bookmarkState: { list: BookmarkItem[] }
  floatingBallState?: FloatingBallState
  reloadGame: () => void
}

export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
}

/** Handles the Windows F5 game reload shortcut from shell renderers with input and keymap guards. */
export function handleShellF5ReloadKeyDown(
  event: KeyboardEvent,
  store: ShellF5KeyboardStore,
): boolean {
  if (event.defaultPrevented || event.repeat) return false
  if (
    !isWindowsF5ReloadShortcut(
      {
        type: 'keyDown',
        key: event.key,
        code: event.code,
        alt: event.altKey,
        shift: event.shiftKey,
        control: event.ctrlKey,
        meta: event.metaKey,
        isAutoRepeat: event.repeat,
      },
      store.appMeta.platform,
    )
  ) {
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
