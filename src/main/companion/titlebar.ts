import type { BrowserWindow } from 'electron'
import type {
  AddressBarSearchEngine,
  AppLanguage,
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
