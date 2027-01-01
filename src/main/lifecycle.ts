/**
 * Decides whether closing the last main window should terminate the host.
 *
 * Electron only emits `window-all-closed` once every BrowserWindow has been
 * destroyed. The app keeps hidden transparent overlays (Tarou notifications,
 * floating ball, gesture/bookmark overlays) alive for reuse; those windows are
 * created with `closable: false` and must not keep the process running after
 * the user clicks the main window's close button.
 */
export interface QuitCandidateWindow {
  isDestroyed(): boolean
  isClosable(): boolean
  isVisible(): boolean
  isMinimized(): boolean
}

export function hasVisibleUserWindow(windows: readonly QuitCandidateWindow[]): boolean {
  return windows.some((window) => {
    if (window.isDestroyed()) return false
    if (!window.isClosable()) return false
    // On Windows a minimized window reports isVisible() === false, but it is
    // still an open user window that must keep the host alive.
    return window.isVisible() || window.isMinimized()
  })
}

export interface QuitAfterWindowCloseState {
  closedByDispose: boolean
  switchingProfile: boolean
  installingUpdate: boolean
  quitting: boolean
  restarting: boolean
  /**
   * Profile runtimes still open after the closing window was removed. Tarou
   * popups and notification overlays belong to a runtime, so they must not
   * keep the host alive once the last profile window is gone.
   */
  remainingRuntimes: number
}

/**
 * A user-initiated close must terminate the host even while startup is still
 * running: the shell is shown before the engine settles, so closing it during
 * that window used to leave a resident process holding the instance lock.
 */
export function shouldQuitAfterWindowClose(state: QuitAfterWindowCloseState): boolean {
  if (
    state.closedByDispose ||
    state.switchingProfile ||
    state.installingUpdate ||
    state.quitting ||
    state.restarting
  ) {
    return false
  }
  return state.remainingRuntimes === 0
}

/**
 * Detects a runtime close callback from an instance that was already replaced for the same
 * profile id. Hibernate / account switch removes the runtime from the registry *before*
 * awaiting `dispose()`, so a re-launch can already own the slot when the stale callback
 * lands; that callback must not evict the live replacement, rotate the primary id, unregister
 * its dock window or drive the quit decision.
 */
export function isStaleRuntimeClose(
  current: unknown,
  closing: unknown,
): boolean {
  if (current === undefined || current === null) return false
  return current !== closing
}

/**
 * Orders profile runtimes for Boss Key transitions so secondary profile windows
 * docked to the primary anchor capture and hide their own visibility BEFORE the
 * primary main window hides and triggers dock hide sync, and restore AFTER the
 * primary anchor is back.
 */
export function orderRuntimesForBossKey<T extends { profileId: string }>(
  runtimes: readonly T[],
  primaryProfileId: string | null,
  action: 'hide' | 'restore',
): T[] {
  if (runtimes.length <= 1 || !primaryProfileId) {
    return [...runtimes]
  }
  const primary: T[] = []
  const secondary: T[] = []
  for (const runtime of runtimes) {
    if (runtime.profileId === primaryProfileId) {
      primary.push(runtime)
    } else {
      secondary.push(runtime)
    }
  }
  return action === 'hide' ? [...secondary, ...primary] : [...primary, ...secondary]
}

export interface WindowVisibilityState {
  isDestroyed(): boolean
  isVisible(): boolean
  isMinimized(): boolean
}

export type WindowVisibilityProbe = Pick<WindowVisibilityState, 'isDestroyed'> &
  Partial<Omit<WindowVisibilityState, 'isDestroyed'>>

export interface BossKeyTargetWindow extends WindowVisibilityState {
  show(): void
  showInactive(): void
  hide(): void
  minimize(): void
}

export interface BossKeyWindowVisibility {
  wasVisible: boolean
  wasMinimized: boolean
}

/**
 * Captures whether a window is currently open on screen or on the taskbar/Dock.
 * On Windows, a minimized window reports `isVisible() === false` while `isMinimized() === true`,
 * so Boss Key hide/restore must treat `isVisible() || isMinimized()` as present.
 */
export function captureWindowBossKeyVisibility(
  win: WindowVisibilityState | null | undefined,
): BossKeyWindowVisibility {
  if (!win || win.isDestroyed()) {
    return { wasVisible: false, wasMinimized: false }
  }
  const wasMinimized = win.isMinimized()
  return {
    wasVisible: win.isVisible() || wasMinimized,
    wasMinimized,
  }
}

/**
 * Restores a window hidden by Boss Key while preserving minimized state across Windows/macOS.
 * `onAfterShow` runs before re-minimizing so always-on-top sync never un-minimizes an iconic HWND.
 */
export function restoreWindowBossKeyVisibility(
  win:
    | Pick<BossKeyTargetWindow, 'isDestroyed' | 'show' | 'showInactive' | 'minimize'>
    | null
    | undefined,
  options: {
    wasVisible: boolean
    wasMinimized: boolean
    activate?: boolean
    onBeforeShow?: () => void
    onAfterShow?: () => void
  },
): void {
  if (!win || win.isDestroyed() || !options.wasVisible) return
  if (!options.wasMinimized) {
    options.onBeforeShow?.()
  }
  if (options.activate && !options.wasMinimized) {
    win.show()
  } else {
    win.showInactive()
  }
  options.onAfterShow?.()
  if (options.wasMinimized) {
    win.minimize()
  }
}

/**
 * On macOS, Electron emits `'hide'` from `NSWindowDidChangeOcclusionStateNotification`
 * whenever a window is completely covered by another window (such as a larger popup
 * or download window), while `isVisible()` stays `true` and `isMinimized()` stays `false`.
 * Explicit `win.hide()`, Boss Key, and `app.hide()` (Cmd+H) all flip `isVisible()` to `false`.
 */
export function isMacOcclusionHideEvent(
  win: WindowVisibilityProbe | null | undefined,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (platform !== 'darwin' || !win || win.isDestroyed()) return false
  if (typeof win.isVisible !== 'function' || !win.isVisible()) return false
  if (typeof win.isMinimized === 'function' && win.isMinimized()) return false
  return true
}

/**
 * Under `electron-vite dev`, closing the Electron child immediately tears down the Vite renderer
 * server (`ELECTRON_RENDERER_URL`), while `app.relaunch()` inherits that dead URL and leaves the
 * shell/tool panels blank. When a built `out/renderer/index.html` exists, drop the env var before
 * `app.relaunch()` so the restarted process falls back cleanly to local `file://` renderer assets.
 */
export function stripDevRendererUrlForRelaunch(options: {
  isPackaged: boolean
  env: NodeJS.ProcessEnv
  hasBuiltRendererIndex: boolean
}): boolean {
  if (options.isPackaged || !options.env.ELECTRON_RENDERER_URL || !options.hasBuiltRendererIndex) {
    return false
  }
  delete options.env.ELECTRON_RENDERER_URL
  return true
}
