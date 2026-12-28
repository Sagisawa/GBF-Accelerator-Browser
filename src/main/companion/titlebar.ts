import type { BrowserWindow } from 'electron'
import {
  sanitizeOverflowBookmarkIndices,
  sanitizeTopBookmarkMenuMode,
  type BookmarkItem,
  type TopBarOverflowMode,
  type TopBookmarkMenuMode,
} from '@shared/bookmarks'
import type { FloatingBallState } from '@shared/floatingBall'
import type { CompanionToolbarPrefs } from '@shared/toolbar'
import type {
  AddressBarSearchEngine,
  AppLanguage,
  CompanionTabSummary,
  CompanionTitlebarActionPayload,
  CompanionTitlebarState,
  CompanionWindowKind,
  GameEntryId,
  QuickSiteFaviconMap,
  TopChromeOrder,
  TopChromeTier,
} from '@shared/types'

export interface CompanionTitlebarStateInput {
  win: BrowserWindow
  windowKind?: CompanionWindowKind
  isMuted: boolean
  mobageBarVisible: boolean
  gbfSubmenuVisible: boolean
  platform: NodeJS.Platform
  theme: 'dark' | 'light'
  language: AppLanguage
  title: string
  /** Hover tooltip for the title slot; falls back to `title` in the renderer when omitted. */
  titleTooltip?: string
  /** External-page favicon as `data:image/png;base64,...`; null on GBF-family pages. */
  pageFaviconDataUrl?: string | null
  profileColor: string
  currentUrl: string
  mobileViewportMode: boolean
  addressBarVisible: boolean
  addressBarSearchEngine: AddressBarSearchEngine
  isCurrentUrlQuickSite: boolean
  gameEntry: GameEntryId
  canGoForward?: boolean
  tabs?: CompanionTabSummary[]
  activeTabId?: string
  canOpenNewTab?: boolean
  focusAddressBarSeq?: number
  topChromeTier?: TopChromeTier
  topChromeOrder?: TopChromeOrder
  bookmarks?: BookmarkItem[]
  bookmarkTopBarOrder?: string[]
  bookmarkTopBarOverflowMode?: TopBarOverflowMode
  bookmarkFavicons?: QuickSiteFaviconMap
  floatingBallState?: FloatingBallState
  toolbarPrefs?: CompanionToolbarPrefs
}

/** Pure projection of live companion-window state into the titlebar renderer payload. */
export function buildCompanionTitlebarState(
  input: CompanionTitlebarStateInput,
): CompanionTitlebarState {
  const winAlive = !input.win.isDestroyed()
  return {
    platform: input.platform,
    theme: input.theme,
    language: input.language,
    ...(input.windowKind !== undefined ? { windowKind: input.windowKind } : {}),
    title: input.title,
    ...(input.titleTooltip !== undefined ? { titleTooltip: input.titleTooltip } : {}),
    ...(input.pageFaviconDataUrl !== undefined
      ? { pageFaviconDataUrl: input.pageFaviconDataUrl }
      : {}),
    profileColor: input.profileColor,
    isMuted: input.isMuted,
    alwaysOnTop: winAlive && input.win.isAlwaysOnTop(),
    isMaximized: winAlive && input.win.isMaximized(),
    isFullScreen: winAlive && input.win.isFullScreen(),
    hasDesktopPageBarActive:
      !input.mobileViewportMode && (input.mobageBarVisible || input.gbfSubmenuVisible),
    currentUrl: input.currentUrl,
    gameEntry: input.gameEntry,
    addressBarVisible: input.addressBarVisible,
    addressBarSearchEngine: input.addressBarSearchEngine,
    isCurrentUrlQuickSite: input.isCurrentUrlQuickSite,
    ...(input.canGoForward !== undefined ? { canGoForward: input.canGoForward } : {}),
    ...(input.tabs !== undefined ? { tabs: input.tabs } : {}),
    ...(input.activeTabId !== undefined ? { activeTabId: input.activeTabId } : {}),
    ...(input.canOpenNewTab !== undefined ? { canOpenNewTab: input.canOpenNewTab } : {}),
    ...(input.focusAddressBarSeq !== undefined
      ? { focusAddressBarSeq: input.focusAddressBarSeq }
      : {}),
    ...(input.topChromeTier !== undefined ? { topChromeTier: input.topChromeTier } : {}),
    ...(input.topChromeOrder !== undefined ? { topChromeOrder: input.topChromeOrder } : {}),
    ...(input.bookmarks !== undefined ? { bookmarks: input.bookmarks } : {}),
    ...(input.bookmarkTopBarOrder !== undefined
      ? { bookmarkTopBarOrder: input.bookmarkTopBarOrder }
      : {}),
    ...(input.bookmarkTopBarOverflowMode !== undefined
      ? { bookmarkTopBarOverflowMode: input.bookmarkTopBarOverflowMode }
      : {}),
    ...(input.bookmarkFavicons !== undefined
      ? { bookmarkFavicons: input.bookmarkFavicons }
      : {}),
    ...(input.floatingBallState !== undefined
      ? { floatingBallState: input.floatingBallState }
      : {}),
    ...(input.toolbarPrefs !== undefined ? { toolbarPrefs: input.toolbarPrefs } : {}),
  }
}

export interface CompanionTitlebarActionHooks {
  back(): void
  forward?(): void
  reload(): void
  hardReload?(): void
  toggleMute(): void
  toggleAlwaysOnTop(): void
  popupMenu(anchorX?: number): void
  popupQuickSites(anchorX?: number): void
  toggleQuickSite(): void
  navigate(url: string): void
  focusGame(): void
  newTab?(): void
  activateTab?(tabId: string): void
  closeTab?(tabId: string): void
  popupTabContextMenu?(tabId: string, anchorX?: number): void
  minimize(): void
  toggleMaximize(): void
  close(): void
  setTopChromeTier?(tier: TopChromeTier): void
  setTopChromeOrder?(order: TopChromeOrder): void
  topChromeDragPreview?(extraHeight: number | null, animateBack?: boolean): void
  activateBookmark?(index: number): void
  openBookmarkInCompanion?(index: number): void
  popupBookmarkMenu?(payload: {
    mode: TopBookmarkMenuMode
    anchorX?: number
    bookmarkIndex?: number
    parentId?: number
    overflowBookmarkIndices?: number[]
  }): void
  prewarmBookmarkOverflow?(): void
  syncBookmarkOverflow?(overflowBookmarkIndices: number[]): void
  openBookmarkManager?(): void
  reorderTopBarBookmark?(fromIndex: number, toPosition: number): void
  floatingBallNavigate?(ballId: string): void
  floatingBallSave?(ballId: string): void
  floatingBallContextMenu?(ballId: string, anchorX?: number): void
  floatingBallOverflowMenu?(ballIds: string[], anchorX?: number): void
}

/** Dispatches a titlebar IPC action to the narrow hook it maps to. */
export function dispatchCompanionTitlebarAction(
  payload: CompanionTitlebarActionPayload,
  hooks: CompanionTitlebarActionHooks,
): void {
  if (!payload || typeof payload.action !== 'string') return
  switch (payload.action) {
    case 'back':
      hooks.back()
      return
    case 'forward':
      hooks.forward?.()
      return
    case 'reload':
      hooks.reload()
      return
    case 'hardReload':
      hooks.hardReload?.()
      return
    case 'toggleMute':
      hooks.toggleMute()
      return
    case 'toggleAlwaysOnTop':
      hooks.toggleAlwaysOnTop()
      return
    case 'popupMenu':
      hooks.popupMenu(payload.anchorX)
      return
    case 'popupQuickSites':
      hooks.popupQuickSites(payload.anchorX)
      return
    case 'toggleQuickSite':
      hooks.toggleQuickSite()
      return
    case 'navigate':
      if (typeof payload.url === 'string') hooks.navigate(payload.url)
      return
    case 'focusGame':
      hooks.focusGame()
      return
    case 'newTab':
      hooks.newTab?.()
      return
    case 'activateTab':
      if (typeof payload.tabId === 'string') hooks.activateTab?.(payload.tabId)
      return
    case 'closeTab':
      if (typeof payload.tabId === 'string') hooks.closeTab?.(payload.tabId)
      return
    case 'popupTabContextMenu':
      if (typeof payload.tabId === 'string') {
        hooks.popupTabContextMenu?.(payload.tabId, payload.anchorX)
      }
      return
    case 'minimize':
      hooks.minimize()
      return
    case 'toggleMaximize':
      hooks.toggleMaximize()
      return
    case 'close':
      hooks.close()
      return
    case 'setTopChromeTier':
      if (payload.tier === 0 || payload.tier === 1 || payload.tier === 2) {
        hooks.setTopChromeTier?.(payload.tier)
      }
      return
    case 'setTopChromeOrder':
      if (payload.order === 'address-first' || payload.order === 'bookmarks-first') {
        hooks.setTopChromeOrder?.(payload.order)
      }
      return
    case 'topChromeDragPreview': {
      const raw = payload.extraHeight
      const extraHeight = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
      hooks.topChromeDragPreview?.(extraHeight, Boolean(payload.animateBack))
      return
    }
    case 'activateBookmark':
      if (typeof payload.bookmarkIndex === 'number' && Number.isFinite(payload.bookmarkIndex)) {
        hooks.activateBookmark?.(payload.bookmarkIndex)
      }
      return
    case 'openBookmarkInCompanion':
      if (typeof payload.bookmarkIndex === 'number' && Number.isFinite(payload.bookmarkIndex)) {
        hooks.openBookmarkInCompanion?.(payload.bookmarkIndex)
      }
      return
    case 'popupBookmarkMenu': {
      const mode = sanitizeTopBookmarkMenuMode(payload.bookmarkMenuMode)
      hooks.popupBookmarkMenu?.({
        mode,
        anchorX: payload.anchorX,
        bookmarkIndex: payload.bookmarkIndex,
        parentId: payload.parentId,
        ...(mode === 'overflow'
          ? {
              overflowBookmarkIndices: sanitizeOverflowBookmarkIndices(
                payload.overflowBookmarkIndices,
              ),
            }
          : {}),
      })
      return
    }
    case 'prewarmBookmarkOverflow':
      hooks.prewarmBookmarkOverflow?.()
      return
    case 'syncBookmarkOverflow':
      hooks.syncBookmarkOverflow?.(
        sanitizeOverflowBookmarkIndices(payload.overflowBookmarkIndices),
      )
      return
    case 'openBookmarkManager':
      hooks.openBookmarkManager?.()
      return
    case 'reorderTopBarBookmark':
      if (
        typeof payload.bookmarkIndex === 'number' &&
        Number.isInteger(payload.bookmarkIndex) &&
        typeof payload.targetPosition === 'number' &&
        Number.isInteger(payload.targetPosition)
      ) {
        hooks.reorderTopBarBookmark?.(payload.bookmarkIndex, payload.targetPosition)
      }
      return
    case 'floatingBallNavigate':
      if (typeof payload.ballId === 'string' && payload.ballId) {
        hooks.floatingBallNavigate?.(payload.ballId)
      }
      return
    case 'floatingBallSave':
      if (typeof payload.ballId === 'string' && payload.ballId) {
        hooks.floatingBallSave?.(payload.ballId)
      }
      return
    case 'floatingBallContextMenu':
      if (typeof payload.ballId === 'string' && payload.ballId) {
        hooks.floatingBallContextMenu?.(payload.ballId, payload.anchorX)
      }
      return
    case 'floatingBallOverflowMenu':
      hooks.floatingBallOverflowMenu?.(
        Array.isArray(payload.ballIds)
          ? payload.ballIds.filter((id): id is string => typeof id === 'string')
          : [],
        payload.anchorX,
      )
      return
    default:
      return
  }
}
