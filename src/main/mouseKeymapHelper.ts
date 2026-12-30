import type { MouseInputEvent } from 'electron'
import { describeMouseButton } from '@shared/bookmarks'
import { queryMacShiftKeyPressed } from './macClipHelper'
import { queryWinShiftKeyPressed } from './winSnapHelper'

export type SuppressedMouseButtonKey = 'middle' | 'back' | 'forward'
export type MouseBaseKey = '鼠标中键' | '鼠标侧键1' | '鼠标侧键2'
export type RightClickGestureState = 'inactive' | 'active' | 'bypass'

export interface MappedBeforeMouseButton {
  mouseButtonKey: SuppressedMouseButtonKey
  buttonCode: 1 | 3 | 4
  baseKey: MouseBaseKey
}

export const MOUSE_UP_SUPPRESS_TTL_MS = 10_000
export const MOUSE_APP_COMMAND_RECENT_WINDOW_MS = 250
export const RIGHT_CLICK_CONTEXT_MENU_SUPPRESS_MS = 450

export function mapBeforeMouseButton(button: string | undefined): MappedBeforeMouseButton | null {
  switch (button) {
    case 'middle':
      return { mouseButtonKey: 'middle', buttonCode: 1, baseKey: '鼠标中键' }
    case 'back':
      return { mouseButtonKey: 'back', buttonCode: 3, baseKey: '鼠标侧键1' }
    case 'forward':
      return { mouseButtonKey: 'forward', buttonCode: 4, baseKey: '鼠标侧键2' }
    default:
      return null
  }
}

export function mapKeyTextToMouseButtonKey(keyText: string): SuppressedMouseButtonKey | null {
  if (keyText === '鼠标中键' || keyText.endsWith('+鼠标中键')) return 'middle'
  if (keyText === '鼠标侧键1' || keyText.endsWith('+鼠标侧键1')) return 'back'
  if (keyText === '鼠标侧键2' || keyText.endsWith('+鼠标侧键2')) return 'forward'
  return null
}

export function describeBeforeMouseEventKey(
  mapped: MappedBeforeMouseButton,
  modifiers: readonly string[] | undefined,
): string {
  const mods = modifiers ?? []
  return describeMouseButton({
    button: mapped.buttonCode,
    ctrlKey: mods.includes('control') || mods.includes('ctrl'),
    altKey: mods.includes('alt'),
    shiftKey: mods.includes('shift'),
    metaKey: mods.includes('meta') || mods.includes('command') || mods.includes('cmd'),
  })
}

export function consumeSuppressedMouseUp(
  suppressed: Map<SuppressedMouseButtonKey, number>,
  key: SuppressedMouseButtonKey,
  now = Date.now(),
): boolean {
  const suppressedAt = suppressed.get(key)
  suppressed.delete(key)
  return suppressedAt !== undefined && now - suppressedAt <= MOUSE_UP_SUPPRESS_TTL_MS
}

export function isRecentMouseAppCommand(
  lastTrigger: { keyText: string; at: number } | null,
  baseButtonKey: '鼠标侧键1' | '鼠标侧键2',
  now = Date.now(),
): boolean {
  return Boolean(
    lastTrigger &&
      now - lastTrigger.at <= MOUSE_APP_COMMAND_RECENT_WINDOW_MS &&
      (lastTrigger.keyText === baseButtonKey || lastTrigger.keyText.endsWith(`+${baseButtonKey}`)),
  )
}

export function queryHardwareShiftPressed(
  modifiers?: readonly string[],
  fallbackShiftPressed = false,
  options?: {
    platform?: NodeJS.Platform
    queryWin?: () => boolean | null
    queryMac?: () => boolean | null
  },
): boolean {
  if (modifiers?.includes('shift')) {
    return true
  }
  const platform = options?.platform ?? process.platform
  if (platform === 'win32') {
    const nativeShift = (options?.queryWin ?? queryWinShiftKeyPressed)()
    if (nativeShift !== null) return nativeShift
  } else if (platform === 'darwin') {
    const nativeShift = (options?.queryMac ?? queryMacShiftKeyPressed)()
    if (nativeShift !== null) return nativeShift
  }
  return Boolean(fallbackShiftPressed)
}

export interface BookmarkMouseKeymapHandler {
  isHoverBindPending(runtimeId?: string): boolean
  shouldDeferBeforeMouseEvent(
    mouse: MouseInputEvent,
    source: 'game' | 'shell',
    runtimeId?: string,
  ): boolean
  handleBeforeMouseEvent(
    mouse: MouseInputEvent,
    source: 'game' | 'shell',
    runtimeId?: string,
  ): boolean
}

export interface FloatingBallBeforeMouseOptions {
  deferRightClickToGesture?: boolean
  disableRightClick?: boolean
}

export interface FloatingBallMouseKeymapHandler {
  shouldDeferBeforeMouseEvent(mouse: MouseInputEvent, source: 'game' | 'shell'): boolean
  handleBeforeMouseEvent(
    mouse: MouseInputEvent,
    source: 'game' | 'shell',
    runtimeId?: string,
    options?: FloatingBallBeforeMouseOptions,
  ): boolean
}

/**
 * Coordinates `before-mouse-event` dispatch across bookmarks and floating balls.
 *
 * Electron v45 omits `modifiers` on `before-mouse-event`. If either bookmarks or floating
 * balls binds a modified mouse button (e.g. `Shift+鼠标侧键1`), both must defer `mouseDown`
 * to `gamePreload.ts` (`BOOKMARK_MOUSE_INPUT`) so an unmodified binding on the other manager
 * never hijacks the modified click.
 */
export function dispatchBeforeMouseKeymap(params: {
  mouse: MouseInputEvent
  source: 'game' | 'shell'
  runtimeId: string
  bookmarkManager?: BookmarkMouseKeymapHandler | null
  floatingBallManager?: FloatingBallMouseKeymapHandler | null
  deferRightClickToGesture?: boolean
  disableRightClick?: boolean
}): boolean {
  const {
    mouse,
    source,
    runtimeId,
    bookmarkManager,
    floatingBallManager,
    deferRightClickToGesture,
    disableRightClick,
  } = params
  if (mouse.type !== 'mouseDown' && mouse.type !== 'mouseUp') {
    return false
  }
  if (
    !bookmarkManager?.isHoverBindPending(runtimeId) &&
    (bookmarkManager?.shouldDeferBeforeMouseEvent(mouse, source, runtimeId) ||
      floatingBallManager?.shouldDeferBeforeMouseEvent(mouse, source))
  ) {
    return false
  }
  return Boolean(
    bookmarkManager?.handleBeforeMouseEvent(mouse, source, runtimeId) ||
      floatingBallManager?.handleBeforeMouseEvent(mouse, source, runtimeId, {
        deferRightClickToGesture,
        disableRightClick,
      }),
  )
}
