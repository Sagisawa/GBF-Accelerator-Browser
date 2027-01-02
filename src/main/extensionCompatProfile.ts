import type { MenuItemConstructorOptions, WebContents } from 'electron'
import { translate } from '@shared/i18n'
import type { AppLanguage, GameEntryId } from '@shared/types'
import { createTarouCompatProfile, isTarouExtensionMeta } from './tarouCompatProfile'

export interface ExtensionContextMenuItem {
  id: string
  title: string
  contexts: string[]
}

export interface CompatProfileMatchInfo {
  name?: string | null
  url?: string | null
  dir?: string | null
}

export interface ExtensionQuickViewContext {
  optionsPath?: string | null
  /** Host-supplied relative file existence check against the extension's active directory. */
  hasExtensionFile?: (relPath: string) => boolean
}

export interface ExtensionPopupContext {
  popupKey: string
  metaUrl: string
  liveUrl: string
}

export interface ExtensionContextMenuDispatchParams {
  menuItemId: string
  extra?: { srcUrl?: string; pageUrl?: string }
  pageUrl: string
  language?: AppLanguage
  gameTab: { id: number; windowId: number; url: string; title: string }
  notify?(title: string, message: string): void
  notifyGamePageOnly(): void
  closeExclusivePopups?(): void
  closeWindowPanelPopups(): void
  openSidePanel(): void
  openPopup(pathAndQuery: string): void
  ensureWorker(): void
}

export interface ExtensionCompatProfile {
  readonly id: string
  readonly fallbackSidePanelPath: string | null
  readonly defaultPopupPath?: string | null
  readonly sidePanelMenuNamespace?: 'extensionSidePanel' | 'tarouPanelMenu'
  /** i18n namespace for an extension popup's context menu. */
  readonly popupMenuNamespace?: 'extensionPopupMenu' | 'tarouPopupMenu'
  /** Notification shown when a context-menu action is invoked outside the game page. */
  gamePageOnlyNotification?(lang: AppLanguage): { title: string; message: string }
  /**
   * Host convenience for built-in panels: `windows.create` focuses an existing window with
   * the same URL instead of opening another one. Chrome always creates; leave unset for that.
   */
  readonly reusePopupOnCreate?: boolean
  /**
   * Legacy compat: `tabs.query` falls back to the game tab when the filter matches nothing.
   * Chrome returns an empty array; only enable this for extensions that relied on the fallback.
   */
  readonly tabsQueryFallbackToGameTab?: boolean
  /**
   * Single-game-tab compat: when `tabs.get` or `tabs.update` receives a positive tab ID that
   * does not match any open extension popup (e.g. a persisted tab ID from an earlier session
   * or recreated game WebContents), fall back to the active game tab instead of failing.
   */
  readonly fallbackStaleTabIdToGameTab?: boolean
  resolveQuickViewPath?(
    target: string,
    gameTabId: number,
    context?: ExtensionQuickViewContext,
  ): string | null
  getDefaultContextMenus?(language: AppLanguage): ExtensionContextMenuItem[]
  dispatchContextMenuClick?(params: ExtensionContextMenuDispatchParams): boolean
  isExclusivePopup?(entry: { metaUrl: string; liveUrl: string }): boolean
  isWindowPanelPopup?(entry: { metaUrl: string; liveUrl: string }): boolean
  onPopupOpening?(
    popupKey: string,
    hooks: { onExclusivePopupOpening?: () => void; onWindowPanelOpening?: () => void },
  ): void
  getPopupDockKey?(popupKey: string, extensionId?: string): string | undefined
  getPopupDefaultBounds?(popupKey: string): { width: number; height: number } | undefined
  onPopupCreated?(wc: WebContents): void
  /**
   * Optional profile-specific menu items prepended into the extension sidePanel or popup
   * context menu (for example, a view scaling toggle).
   */
  getContextMenuExtras?(context: {
    surface: 'sidePanel' | 'popup'
    url: string
    language: AppLanguage
  }): MenuItemConstructorOptions[]
  resolveInterceptedTabUrl?(
    rawUrl: string,
    currentGameUrl: string,
    fallbackEntry?: GameEntryId,
  ): string | null
  /**
   * When the shim intercepts `chrome.scripting.executeScript`, decides whether calls the profile
   * did not handle itself may fall through to the generic host executor. Generic extensions keep
   * Chrome semantics; profiles that only exist to swallow the call (e.g. Tarou audio) opt out.
   */
  readonly allowGenericScriptingApi?: boolean
  /**
   * Size an action popup window to its own content the first time it opens (Chrome does this).
   * Profiles with a fixed layout (Tarou panels) leave it off.
   */
  readonly autoSizePopup?: boolean
  handleScriptingExecuteScript?(
    details: { args?: unknown[] },
    options: { soundEnabled: boolean; playAudio: (audioUrl: string, volume?: number) => void },
  ): boolean
}

const GENERIC_DEFAULT_POPUP_BOUNDS = { width: 820, height: 760 }

export const GENERIC_EXTENSION_COMPAT_PROFILE: ExtensionCompatProfile = {
  id: 'generic',
  fallbackSidePanelPath: null,
  defaultPopupPath: null,
  sidePanelMenuNamespace: 'extensionSidePanel',
  popupMenuNamespace: 'extensionPopupMenu',
  allowGenericScriptingApi: true,
  autoSizePopup: true,
  gamePageOnlyNotification(lang: AppLanguage): { title: string; message: string } {
    return {
      title: translate(lang, 'extensionNotice.title'),
      message: translate(lang, 'extensionNotice.gamePageOnly'),
    }
  },
  getPopupDockKey(popupKey: string, extensionId?: string): string {
    return extensionId && extensionId !== '__default__'
      ? `extPopup:${extensionId}:${popupKey}`
      : `extPopup:${popupKey}`
  },
  getPopupDefaultBounds(): { width: number; height: number } {
    return GENERIC_DEFAULT_POPUP_BOUNDS
  },
}


export function resolveExtensionCompatProfile(meta: CompatProfileMatchInfo): ExtensionCompatProfile {
  if (isTarouExtensionMeta(meta)) {
    return createTarouCompatProfile()
  }
  return GENERIC_EXTENSION_COMPAT_PROFILE
}

export { createTarouCompatProfile, isTarouExtensionMeta }
