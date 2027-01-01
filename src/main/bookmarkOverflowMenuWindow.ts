import path from 'node:path'
import {
  BrowserWindow,
  Menu,
  screen,
  type BaseWindow,
  type MenuItemConstructorOptions,
  type WebContents,
} from 'electron'
import { sanitizeOverflowBookmarkIndices } from '@shared/bookmarks'
import type {
  BookmarkOverflowMenuAction,
  BookmarkOverflowRenderPayload,
} from '@shared/bookmarkOverflowMenu'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { TopChromeRowKind } from '@shared/types'
import { applyLocalWindowNavigationGuards, resolveLocalRendererUrl } from './localWindowNavigation'
import { setMacWindowExcludedFromWindowsMenu } from './macClipHelper'

export interface BookmarkOverflowMenuCallbacks {
  onActivateBookmark: (index: number) => void
  onOpenInCompanion?: (index: number) => void
  onContextMenu?: (index: number) => void
  onReorderTopBarBookmark?: (
    bookmarkIndex: number,
    targetPosition: number,
  ) => BookmarkOverflowRenderPayload | null | void
  onSyncOverflowIndices?: (
    overflowBookmarkIndices: readonly number[],
  ) => BookmarkOverflowRenderPayload | null | void
  onAddCurrentPageToTopBar?: () => void
  onOpenBookmarkManager: () => void
  onToggleLayoutRow: (row: TopChromeRowKind) => void
  onToggleLayoutOrder: () => void
}

export interface BookmarkOverflowMenuOpenOptions {
  parent: BaseWindow
  payload: BookmarkOverflowRenderPayload
  anchorX?: number
  anchorY: number
  /** When true, right-align the menu to `anchorX` (used for the trailing `>>` button). */
  alignRight?: boolean
  callbacks: BookmarkOverflowMenuCallbacks
}

const MENU_WIDTH = 228
const FLYOUT_WIDTH = 216
const FLYOUT_GAP = 4
const FLYOUT_EXTRA = FLYOUT_WIDTH + FLYOUT_GAP
const ITEM_HEIGHT = 29
const ITEM_GAP = 1
const SEPARATOR_HEIGHT = 9
const MENU_CHROME_HEIGHT = 12 // 5px top/bottom padding + 1px top/bottom border
const EDGE_MARGIN = 6
// Transparent margin so the CSS drop shadow is not clipped by the window edge.
const SHADOW_PAD = 10
const MAX_VISUAL_HEIGHT = 480
const BLUR_TOGGLE_DEBOUNCE_MS = 180
const REVEAL_FALLBACK_MS = 60
const REVEAL_HIDDEN_OPACITY = 0.01
export const DEFAULT_BOOKMARK_OVERFLOW_IDLE_DESTROY_MS = 30_000

function estimateVisualHeight(payload: BookmarkOverflowRenderPayload): number {
  let rows = payload.items.length
  const separators = payload.items.length > 0 ? 1 : 0
  if (payload.actions.addCurrentPage) rows += 1
  rows += 2 // manageBookmarks + topBarLayout
  const childrenCount = rows + separators
  const exact =
    rows * ITEM_HEIGHT +
    separators * SEPARATOR_HEIGHT +
    Math.max(0, childrenCount - 1) * ITEM_GAP +
    MENU_CHROME_HEIGHT
  return Math.max(114, Math.min(MAX_VISUAL_HEIGHT, exact))
}

function computePayloadKey(payload: BookmarkOverflowRenderPayload): string {
  return JSON.stringify({
    theme: payload.theme,
    flyoutSide: payload.flyoutSide,
    items: payload.items,
    actions: payload.actions,
    layout: payload.layout,
  })
}

function parseAction(raw: unknown): BookmarkOverflowMenuAction | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Record<string, unknown>
  switch (candidate.type) {
    case 'activate':
    case 'openInCompanion':
    case 'contextMenu': {
      const idx = candidate.bookmarkIndex
      if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0) return null
      return { type: candidate.type, bookmarkIndex: idx }
    }
    case 'reorder': {
      const idx = candidate.bookmarkIndex
      const targetPosition = candidate.targetPosition
      if (
        typeof idx !== 'number' ||
        !Number.isInteger(idx) ||
        idx < 0 ||
        typeof targetPosition !== 'number' ||
        !Number.isInteger(targetPosition) ||
        targetPosition < 0
      ) {
        return null
      }
      return { type: 'reorder', bookmarkIndex: idx, targetPosition }
    }
    case 'addCurrentPage':
    case 'manageBookmarks':
    case 'toggleLayoutOrder':
      return { type: candidate.type }
    case 'toggleLayoutRow': {
      if (candidate.row !== 'address' && candidate.row !== 'bookmarks') return null
      return { type: 'toggleLayoutRow', row: candidate.row }
    }
    default:
      return null
  }
}

/**
 * Lightweight frameless popup window for the top bookmark bar overflow (`>>`) and folder menus.
 *
 * Unlike Electron's native `Menu`, an HTML popup supports middle-click / Ctrl+click (open in
 * companion window) and right-click (open the bookmark's native context menu), while sitting
 * above `WebContentsView` game surfaces.
 *
 * The window is created lazily on hover prewarm or click and automatically destroyed after
 * `idleDestroyMs` of inactivity so idle overhead remains zero.
 */
export class BookmarkOverflowMenuWindow {
  private readonly preloadDir: string
  private readonly rendererDir: string
  private readonly idleDestroyMs: number
  private win: BrowserWindow | null = null
  private parent: BaseWindow | null = null
  private callbacks: BookmarkOverflowMenuCallbacks | null = null
  private openSeq = 0
  private isLoaded = false
  private isLoading = false
  private isOpen = false
  private isAwaitingReveal = false
  private isContextMenuOpen = false
  private isDisposed = false
  private visualHeight = ITEM_HEIGHT * 4 + MENU_CHROME_HEIGHT
  private flyoutSide: 'left' | 'right' = 'right'
  private lastBounds: { x: number; y: number; width: number; height: number } | null = null
  private lastRenderedKey: string | null = null
  private hasTransientExpansion = false
  private revealTimer: NodeJS.Timeout | null = null
  private anchorState: {
    anchorX?: number
    anchorY: number
    alignRight: boolean
  } | null = null
  private lastBlurClose: {
    parent: BaseWindow
    anchorX?: number
    closedAt: number
  } | null = null
  private pendingRender: {
    seq: number
    payload: BookmarkOverflowRenderPayload
  } | null = null
  private idleTimer: NodeJS.Timeout | null = null
  private attachedParent: BaseWindow | null = null
  private readonly handleParentDismiss = (): void => {
    if (this.isOpen) {
      this.close({ focusParent: false })
    }
  }

  constructor(options: { preloadDir: string; rendererDir: string; idleDestroyMs?: number }) {
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.idleDestroyMs =
      typeof options.idleDestroyMs === 'number' &&
      Number.isFinite(options.idleDestroyMs) &&
      options.idleDestroyMs >= 0
        ? options.idleDestroyMs
        : DEFAULT_BOOKMARK_OVERFLOW_IDLE_DESTROY_MS
  }

  prewarm(): void {
    if (this.isDisposed) return
    if (this.win && !this.win.isDestroyed()) {
      if (!this.isOpen && this.isLoaded) {
        this.scheduleIdleDestroy()
      }
      return
    }
    const win = this.ensureWindow()
    this.startInitialLoad(win)
  }

  open(options: BookmarkOverflowMenuOpenOptions): void {
    if (this.isDisposed || options.parent.isDestroyed()) return

    // Clicking the same trigger button while the menu is open blurs and closes the menu right
    // before the trigger's click fires; suppress immediate reopen so it behaves like a toggle.
    if (
      this.lastBlurClose &&
      this.lastBlurClose.parent === options.parent &&
      Date.now() - this.lastBlurClose.closedAt <= BLUR_TOGGLE_DEBOUNCE_MS &&
      (this.lastBlurClose.anchorX === options.anchorX ||
        (typeof this.lastBlurClose.anchorX === 'number' &&
          typeof options.anchorX === 'number' &&
          Math.abs(this.lastBlurClose.anchorX - options.anchorX) <= 6))
    ) {
      this.lastBlurClose = null
      return
    }
    this.lastBlurClose = null

    const seq = ++this.openSeq
    this.clearIdleTimer()

    const visualHeight = Math.max(114, estimateVisualHeight(options.payload))
    this.detachParentLifecycle()
    this.parent = options.parent
    this.attachParentLifecycle(options.parent)
    this.callbacks = options.callbacks
    this.isOpen = true
    this.visualHeight = visualHeight
    this.anchorState = {
      anchorX: options.anchorX,
      anchorY: options.anchorY,
      alignRight: Boolean(options.alignRight),
    }

    const win = this.ensureWindow()
    this.applyWindowBounds(win, options.parent, visualHeight)

    const payloadWithSide: BookmarkOverflowRenderPayload = {
      ...options.payload,
      flyoutSide: this.flyoutSide,
      renderSeq: seq,
    }
    const payloadKey = computePayloadKey(payloadWithSide)

    if (this.isLoaded) {
      this.pendingRender = null
      if (!this.isParentPresentable(this.parent)) {
        this.close({ focusParent: false })
        return
      }
      // Reuse the existing DOM when the menu payload is unchanged, but still reveal via
      // `revealWindow` (opacity 0.01 -> double-rAF -> opacity 1) so Windows DirectComposition
      // swapchain recreation after `win.hide()` never flashes an empty frame.
      const reuseDom = !this.hasTransientExpansion && this.lastRenderedKey === payloadKey
      this.lastRenderedKey = payloadKey
      this.hasTransientExpansion = false
      this.sendRenderPayload(
        win,
        reuseDom ? { ...payloadWithSide, reuseDom: true } : payloadWithSide,
      )
      this.revealWindow(win, seq)
      return
    }

    this.lastRenderedKey = payloadKey
    this.hasTransientExpansion = false
    this.pendingRender = {
      seq,
      payload: payloadWithSide,
    }
    if (!this.isLoading) {
      this.startInitialLoad(win)
    }
  }

  close(options?: { focusParent?: boolean; fromBlur?: boolean }): void {
    const win = this.win
    const parent = this.parent
    const wasOpen = this.isOpen
    const prevAnchorX = this.anchorState?.anchorX
    this.openSeq += 1
    this.clearRevealTimer()
    this.detachParentLifecycle()
    this.pendingRender = null
    this.parent = null
    this.callbacks = null
    this.anchorState = null
    this.isAwaitingReveal = false
    this.isContextMenuOpen = false
    this.isOpen = false

    if (wasOpen && options?.fromBlur && parent && !parent.isDestroyed()) {
      this.lastBlurClose = {
        parent,
        anchorX: prevAnchorX,
        closedAt: Date.now(),
      }
    }

    if (win && !win.isDestroyed()) {
      if (typeof win.setOpacity === 'function') {
        win.setOpacity(REVEAL_HIDDEN_OPACITY)
      }
      if (
        typeof win.hide === 'function' &&
        (typeof win.isVisible !== 'function' || win.isVisible())
      ) {
        win.hide()
      }
      this.scheduleIdleDestroy()
    }

    if (wasOpen && options?.focusParent !== false && this.isParentPresentable(parent)) {
      parent.focus()
    }
  }

  closeIfParent(parent: BaseWindow | null): void {
    if (parent && this.isOpen && this.parent === parent) {
      this.close({ focusParent: false })
    }
  }

  owns(webContents: WebContents): boolean {
    return Boolean(this.win && !this.win.isDestroyed() && this.win.webContents === webContents)
  }

  handleReady(webContents: WebContents, rawSeq?: unknown): void {
    if (
      !this.owns(webContents) ||
      !this.isOpen ||
      !this.isAwaitingReveal ||
      !this.win ||
      this.win.isDestroyed()
    ) {
      return
    }
    if (typeof rawSeq === 'number' && rawSeq !== this.openSeq) return
    this.isAwaitingReveal = false
    this.clearRevealTimer()
    if (typeof this.win.setOpacity === 'function') {
      this.win.setOpacity(1)
    }
  }

  handleResize(webContents: WebContents, rawHeight: unknown): void {
    if (!this.owns(webContents) || !this.isOpen || !this.win || !this.parent) return
    if (typeof rawHeight !== 'number' || !Number.isFinite(rawHeight) || rawHeight <= 0) return
    const nextHeight = Math.max(
      114,
      Math.min(MAX_VISUAL_HEIGHT, Math.ceil(rawHeight)),
    )
    if (nextHeight === this.visualHeight) return
    this.hasTransientExpansion = true
    this.visualHeight = nextHeight
    this.applyWindowBounds(this.win, this.parent, nextHeight)
  }

  handleAction(webContents: WebContents, rawAction: unknown): void {
    if (!this.owns(webContents)) return
    const action = parseAction(rawAction)
    if (!action) return
    const callbacks = this.callbacks
    if (!callbacks) {
      this.close({ focusParent: false })
      return
    }

    switch (action.type) {
      case 'activate':
        this.close({ focusParent: true })
        callbacks.onActivateBookmark(action.bookmarkIndex)
        break
      case 'openInCompanion':
        this.close({ focusParent: false })
        callbacks.onOpenInCompanion?.(action.bookmarkIndex)
        break
      case 'contextMenu':
        callbacks.onContextMenu?.(action.bookmarkIndex)
        break
      case 'reorder': {
        const refreshed = callbacks.onReorderTopBarBookmark?.(
          action.bookmarkIndex,
          action.targetPosition,
        )
        if (refreshed) {
          this.updateOpenPayload(refreshed)
        }
        break
      }
      case 'addCurrentPage':
        this.close({ focusParent: true })
        callbacks.onAddCurrentPageToTopBar?.()
        break
      case 'manageBookmarks':
        this.close({ focusParent: false })
        callbacks.onOpenBookmarkManager()
        break
      case 'toggleLayoutRow':
        this.close({ focusParent: true })
        callbacks.onToggleLayoutRow(action.row)
        break
      case 'toggleLayoutOrder':
        this.close({ focusParent: true })
        callbacks.onToggleLayoutOrder()
        break
    }
  }

  /**
   * Synchronizes the open overflow popup when the parent top bookmark bar re-measures overflow
   * boundaries (for instance, when dragging a short bookmark to the top of `>>` lets it fit on
   * the visible bar). No-op when closed, owned by another window, or unchanged.
   */
  syncOverflowIndices(parent: BaseWindow | null, indices: readonly number[]): void {
    if (!this.isOpen || !parent || this.parent !== parent) return
    const sanitized = sanitizeOverflowBookmarkIndices(indices)
    const refreshed = this.callbacks?.onSyncOverflowIndices?.(sanitized)
    if (!refreshed) return
    if (refreshed.items.length === 0) {
      this.close({ focusParent: false })
      return
    }
    this.updateOpenPayload(refreshed)
  }

  /**
   * Pops a native context menu directly over the open overflow menu without hiding it first
   * (matching Chrome's bookmark overflow bar behavior).
   */
  popupContextMenu(template: MenuItemConstructorOptions[]): void {
    const win = this.win
    if (!this.isOpen || !win || win.isDestroyed() || template.length === 0) return

    let actionTriggered = false
    const wrapItems = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
      items.map((item) => {
        const wrappedSubmenu = Array.isArray(item.submenu)
          ? wrapItems(item.submenu)
          : item.submenu
        if (typeof item.click === 'function') {
          const originalClick = item.click
          return {
            ...item,
            ...(wrappedSubmenu !== undefined ? { submenu: wrappedSubmenu } : {}),
            click: (menuItem, browserWindow, event) => {
              actionTriggered = true
              this.close({ focusParent: false })
              originalClick(menuItem, browserWindow, event)
            },
          }
        }
        return wrappedSubmenu !== undefined ? { ...item, submenu: wrappedSubmenu } : item
      })

    this.isContextMenuOpen = true
    Menu.buildFromTemplate(wrapItems(template)).popup({
      window: win,
      callback: () => {
        this.isContextMenuOpen = false
        if (actionTriggered || !this.isOpen || !this.win || this.win.isDestroyed()) return
        setTimeout(() => {
          if (
            this.isOpen &&
            !this.isContextMenuOpen &&
            this.win &&
            !this.win.isDestroyed() &&
            typeof this.win.isFocused === 'function' &&
            !this.win.isFocused()
          ) {
            this.close({ focusParent: false })
          }
        }, 0)
      },
    })
  }

  dispose(): void {
    this.isDisposed = true
    this.clearIdleTimer()
    this.destroyWindow()
  }

  private applyWindowBounds(win: BrowserWindow, parent: BaseWindow, visualHeight: number): void {
    if (win.isDestroyed() || parent.isDestroyed() || !this.anchorState) return
    const content = parent.getContentBounds()
    const rawAnchorX =
      typeof this.anchorState.anchorX === 'number' && Number.isFinite(this.anchorState.anchorX)
        ? Math.round(this.anchorState.anchorX)
        : Math.max(0, content.width - 8)
    const rawAnchorY = Math.round(this.anchorState.anchorY)

    const baseWidth = MENU_WIDTH + SHADOW_PAD * 2
    const area = screen.getDisplayNearestPoint({
      x: content.x + rawAnchorX,
      y: content.y + rawAnchorY,
    }).workArea
    const maxAllowedVisualHeight = Math.max(
      114,
      Math.min(MAX_VISUAL_HEIGHT, area.height - EDGE_MARGIN * 2 - SHADOW_PAD * 2),
    )
    const clampedVisualHeight = Math.min(visualHeight, maxAllowedVisualHeight)
    const height = clampedVisualHeight + SHADOW_PAD * 2

    let baseX = this.anchorState.alignRight
      ? content.x + rawAnchorX + 24 - MENU_WIDTH - SHADOW_PAD
      : content.x + rawAnchorX - SHADOW_PAD
    let y = content.y + rawAnchorY + 2 - SHADOW_PAD

    baseX = Math.max(
      area.x + EDGE_MARGIN,
      Math.min(area.x + area.width - baseWidth - EDGE_MARGIN, baseX),
    )
    if (y + height > area.y + area.height - EDGE_MARGIN) {
      y = Math.max(area.y + EDGE_MARGIN, area.y + area.height - height - EDGE_MARGIN)
    } else {
      y = Math.max(area.y + EDGE_MARGIN, y)
    }

    const canOpenRight =
      baseX + baseWidth + FLYOUT_EXTRA <= area.x + area.width - EDGE_MARGIN
    const canOpenLeft = baseX - FLYOUT_EXTRA >= area.x + EDGE_MARGIN
    this.flyoutSide = canOpenRight || !canOpenLeft ? 'right' : 'left'

    // Keep the transparent window width fixed at `baseWidth + FLYOUT_EXTRA` for the entire open
    // session so hovering the "Top Bar Layout" side flyout is a pure in-DOM toggle with zero
    // `setBounds` surface reallocation flicker on Windows DWM.
    const width = baseWidth + FLYOUT_EXTRA
    const rawX = this.flyoutSide === 'left' ? baseX - FLYOUT_EXTRA : baseX
    const maxX = Math.max(area.x + EDGE_MARGIN, area.x + area.width - width - EDGE_MARGIN)
    const x = Math.max(area.x + EDGE_MARGIN, Math.min(maxX, rawX))

    if (
      !this.lastBounds ||
      this.lastBounds.x !== x ||
      this.lastBounds.y !== y ||
      this.lastBounds.width !== width ||
      this.lastBounds.height !== height
    ) {
      this.lastBounds = { x, y, width, height }
      win.setBounds({ x, y, width, height })
    }
  }

  private isParentPresentable(parent: BaseWindow | null): parent is BaseWindow {
    return Boolean(
      parent &&
        !parent.isDestroyed() &&
        (typeof parent.isVisible !== 'function' || parent.isVisible()) &&
        (typeof parent.isMinimized !== 'function' || !parent.isMinimized()),
    )
  }

  private sendRenderPayload(win: BrowserWindow, payload: BookmarkOverflowRenderPayload): void {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return
    if (typeof win.webContents.send === 'function') {
      win.webContents.send(IPC_CHANNELS.BOOKMARK_OVERFLOW_RENDER, payload)
    }
  }

  private clearRevealTimer(): void {
    if (this.revealTimer) {
      clearTimeout(this.revealTimer)
      this.revealTimer = null
    }
  }

  private updateOpenPayload(nextPayload: BookmarkOverflowRenderPayload): void {
    const win = this.win
    const parent = this.parent
    if (
      !this.isOpen ||
      !this.isLoaded ||
      !win ||
      win.isDestroyed() ||
      !parent ||
      parent.isDestroyed()
    ) {
      return
    }
    const payloadWithMeta: BookmarkOverflowRenderPayload = {
      ...nextPayload,
      flyoutSide: this.flyoutSide,
      renderSeq: this.openSeq,
      inPlaceUpdate: true,
    }
    const nextKey = computePayloadKey(payloadWithMeta)
    if (nextKey === this.lastRenderedKey) return

    const nextVisualHeight = Math.max(114, estimateVisualHeight(nextPayload))
    if (!this.hasTransientExpansion && nextVisualHeight !== this.visualHeight) {
      this.visualHeight = nextVisualHeight
      this.applyWindowBounds(win, parent, nextVisualHeight)
    }
    this.lastRenderedKey = nextKey
    this.sendRenderPayload(win, payloadWithMeta)
  }

  private restoreIfMinimized(win: BrowserWindow): void {
    if (
      typeof win.isMinimized === 'function' &&
      win.isMinimized() &&
      typeof win.restore === 'function'
    ) {
      win.restore()
    }
  }

  private revealWindow(win: BrowserWindow, seq: number): void {
    this.clearRevealTimer()
    if (typeof win.setOpacity === 'function') {
      this.isAwaitingReveal = true
      win.setOpacity(REVEAL_HIDDEN_OPACITY)
      this.restoreIfMinimized(win)
      win.show()
      win.focus()
      this.revealTimer = setTimeout(() => {
        this.revealTimer = null
        if (this.isOpen && this.openSeq === seq && this.win === win && !win.isDestroyed()) {
          this.isAwaitingReveal = false
          win.setOpacity(1)
        }
      }, REVEAL_FALLBACK_MS)
      this.revealTimer.unref?.()
      return
    }
    this.isAwaitingReveal = false
    this.restoreIfMinimized(win)
    win.show()
    win.focus()
  }

  private attachParentLifecycle(parent: BaseWindow): void {
    if (parent.isDestroyed() || typeof parent.on !== 'function') return
    this.attachedParent = parent
    parent.on('hide', this.handleParentDismiss)
    parent.on('minimize', this.handleParentDismiss)
    parent.on('close', this.handleParentDismiss)
  }

  private detachParentLifecycle(): void {
    const parent = this.attachedParent
    this.attachedParent = null
    if (!parent || parent.isDestroyed() || typeof parent.removeListener !== 'function') return
    parent.removeListener('hide', this.handleParentDismiss)
    parent.removeListener('minimize', this.handleParentDismiss)
    parent.removeListener('close', this.handleParentDismiss)
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  private scheduleIdleDestroy(): void {
    this.clearIdleTimer()
    if (this.isDisposed || this.isOpen || !this.win || this.win.isDestroyed()) return
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (!this.isOpen) {
        this.destroyWindow()
      }
    }, this.idleDestroyMs)
    this.idleTimer.unref?.()
  }

  private destroyWindow(): void {
    this.clearIdleTimer()
    this.clearRevealTimer()
    this.detachParentLifecycle()
    const win = this.win
    this.win = null
    this.parent = null
    this.callbacks = null
    this.anchorState = null
    this.lastBounds = null
    this.lastRenderedKey = null
    this.hasTransientExpansion = false
    this.isLoaded = false
    this.isLoading = false
    this.isOpen = false
    this.isAwaitingReveal = false
    this.isContextMenuOpen = false
    this.pendingRender = null
    if (win && !win.isDestroyed()) {
      win.destroy()
    }
  }

  private startInitialLoad(win: BrowserWindow): void {
    this.isLoading = true
    win.webContents.removeAllListeners('did-finish-load')
    win.webContents.once('did-finish-load', () => {
      if (this.win !== win || win.isDestroyed() || this.isDisposed) return
      this.isLoading = false
      this.isLoaded = true
      const pending = this.pendingRender
      this.pendingRender = null
      if (!pending || pending.seq !== this.openSeq || !this.isOpen) {
        this.scheduleIdleDestroy()
        return
      }
      if (!this.isParentPresentable(this.parent)) {
        this.close({ focusParent: false })
        return
      }
      this.sendRenderPayload(win, pending.payload)
      this.revealWindow(win, pending.seq)
    })

    const baseUrl = process.env.ELECTRON_RENDERER_URL
    if (baseUrl) {
      const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
      const url = new URL('bookmarkOverflowMenu.html', normalizedBase)
      void win.loadURL(url.toString()).catch(() => {})
    } else {
      void win.loadFile(path.join(this.rendererDir, 'bookmarkOverflowMenu.html')).catch(() => {})
    }
  }

  private ensureWindow(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) {
      return this.win
    }
    this.isLoaded = false
    this.isLoading = false
    const win = new BrowserWindow({
      width: MENU_WIDTH + FLYOUT_EXTRA + SHADOW_PAD * 2,
      height: ITEM_HEIGHT * 4 + MENU_CHROME_HEIGHT + SHADOW_PAD * 2,
      show: false,
      frame: false,
      thickFrame: false,
      transparent: true,
      resizable: false,
      movable: false,
      // Keep `minimizable: true` on Windows: Electron 45.8.3 / Chromium 156 flips the
      // whole process from `gpu_compositing: enabled` to `disabled_software` (`webgl:
      // enabled_readback`) under `--disable-direct-composition` when any frameless
      // transparent window with `alwaysOnTop` (at creation or via `setAlwaysOnTop`)
      // sets `minimizable: false`, regardless of `focusable` or `parent`.
      minimizable: process.platform === 'win32',
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      focusable: true,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(this.preloadDir, 'bookmarkOverflowMenuPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    })
    win.setMenuBarVisibility(false)
    applyLocalWindowNavigationGuards(
      win.webContents,
      resolveLocalRendererUrl(this.rendererDir, 'bookmarkOverflowMenu.html'),
    )
    setMacWindowExcludedFromWindowsMenu(win, true)
    win.setAlwaysOnTop(true, 'pop-up-menu')
    win.on('blur', () => {
      if (this.isOpen && !this.isContextMenuOpen) {
        this.close({ focusParent: false, fromBlur: true })
      }
    })
    win.on('minimize', () => {
      if (this.win === win && this.isOpen) {
        this.close({ focusParent: false })
      }
    })
    if (typeof win.webContents.on === 'function') {
      win.webContents.on(
        'did-fail-load',
        (_event, _errorCode, _errorDescription, _validatedURL, isMainFrame) => {
          if (isMainFrame === false) return
          if (this.win === win) {
            this.destroyWindow()
          }
        },
      )
      win.webContents.on('render-process-gone', () => {
        if (this.win === win) {
          this.destroyWindow()
        }
      })
    }
    win.on('closed', () => {
      if (this.win === win) {
        this.clearIdleTimer()
        this.clearRevealTimer()
        this.detachParentLifecycle()
        this.win = null
        this.parent = null
        this.callbacks = null
        this.anchorState = null
        this.lastBounds = null
        this.lastRenderedKey = null
        this.hasTransientExpansion = false
        this.isLoaded = false
        this.isLoading = false
        this.isOpen = false
        this.isAwaitingReveal = false
        this.pendingRender = null
      }
    })
    this.win = win
    return win
  }
}
