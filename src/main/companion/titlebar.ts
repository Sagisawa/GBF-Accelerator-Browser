import type { BrowserWindow } from 'electron'
import type {
  AddressBarSearchEngine,
  AppLanguage,
  CompanionTitlebarActionPayload,
  CompanionTitlebarState,
  GameEntryId,
} from '@shared/types'

export interface CompanionTitlebarStateInput {
  win: BrowserWindow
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
  }
}

export interface CompanionTitlebarActionHooks {
  back(): void
  reload(): void
  toggleMute(): void
  toggleAlwaysOnTop(): void
  popupMenu(anchorX?: number): void
  popupQuickSites(anchorX?: number): void
  toggleQuickSite(): void
  navigate(url: string): void
  focusGame(): void
  minimize(): void
  toggleMaximize(): void
  close(): void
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
    case 'reload':
      hooks.reload()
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
    case 'minimize':
      hooks.minimize()
      return
    case 'toggleMaximize':
      hooks.toggleMaximize()
      return
    case 'close':
      hooks.close()
      return
    default:
      return
  }
}
