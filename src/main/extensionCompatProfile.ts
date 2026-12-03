import type { WebContents } from 'electron'
import { translate } from '@shared/i18n'
import type { AppLanguage, GameEntryId } from '@shared/types'
import { isGBFGameApiHost, resolveTarouGbfWindowOpenUrl } from './gbfDomains'
import { attachTarouSidePanelNormalization } from './tarouPanelStyle'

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
  resolveQuickViewPath?(target: string, gameTabId: number): string | null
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
  allowGenericScriptingApi: true,
  autoSizePopup: true,
  getPopupDockKey(popupKey: string, extensionId?: string): string {
    return extensionId && extensionId !== '__default__'
      ? `extPopup:${extensionId}:${popupKey}`
      : `extPopup:${popupKey}`
  },
  getPopupDefaultBounds(): { width: number; height: number } {
    return GENERIC_DEFAULT_POPUP_BOUNDS
  },
}

export function createTarouCompatProfile(): ExtensionCompatProfile {
  const isTarouExclusivePopup = (entry: { metaUrl: string; liveUrl: string }): boolean =>
    entry.metaUrl.includes('WindowPanel') ||
    entry.liveUrl.includes('WindowPanel') ||
    entry.liveUrl.includes('src/views/sidePanel/main.html')

  return {
    id: 'tarou',
    fallbackSidePanelPath: 'src/views/sidePanel/main.html',
    defaultPopupPath: 'src/views/popup/main.html',
    sidePanelMenuNamespace: 'tarouPanelMenu',
    reusePopupOnCreate: true,
    tabsQueryFallbackToGameTab: true,
    // Tarou's executeScript calls are sound triggers only; never let them run inside the game page.
    allowGenericScriptingApi: false,
    autoSizePopup: false,
    resolveQuickViewPath(target: string, gameTabId: number): string | null {
      switch (target) {
        case 'WindowPanel':
          return `src/views/popup/main.html?WindowPanel${gameTabId}`
        case 'ArtifactBox':
          return 'src/views/popup/main.html?ArtifactBox'
        case 'BuildCompare':
          return 'src/views/popup/main.html?BuildCompare'
        case 'options':
          return 'src/views/options/main.html'
        case 'panel':
          return 'src/views/panel/main.html'
        default:
          return null
      }
    },
    getDefaultContextMenus(language: AppLanguage): ExtensionContextMenuItem[] {
      return [
        { id: 'openSidePanel', title: translate(language, 'tarou.ctxOpenSidePanel'), contexts: ['all'] },
        { id: 'openWindowPanel', title: translate(language, 'tarou.ctxOpenWindowPanel'), contexts: ['all'] },
        { id: 'pushInTargetItem', title: translate(language, 'tarou.ctxPushInTargetItem'), contexts: ['image'] },
      ]
    },
    dispatchContextMenuClick(params: ExtensionContextMenuDispatchParams): boolean {
      let onGameHost = false
      try {
        onGameHost = isGBFGameApiHost(new URL(params.pageUrl).hostname)
      } catch {
        onGameHost = false
      }
      if (!onGameHost) {
        if (params.notify) {
          const lang = params.language ?? 'zh'
          params.notify(translate(lang, 'tarou.notifyTitle'), translate(lang, 'tarou.gamePageOnlyMessage'))
        } else {
          params.notifyGamePageOnly()
        }
        return true
      }

      if (params.menuItemId === 'openSidePanel') {
        if (params.closeExclusivePopups) {
          params.closeExclusivePopups()
        } else {
          params.closeWindowPanelPopups()
        }
        params.openSidePanel()
        params.ensureWorker()
        return true
      }

      if (params.menuItemId === 'openWindowPanel') {
        params.openPopup(`src/views/popup/main.html?WindowPanel${params.gameTab.id}`)
        params.ensureWorker()
        return true
      }

      return false
    },
    isExclusivePopup: isTarouExclusivePopup,
    isWindowPanelPopup: isTarouExclusivePopup,
    onPopupOpening(
      popupKey: string,
      hooks: { onExclusivePopupOpening?: () => void; onWindowPanelOpening?: () => void },
    ): void {
      if (popupKey.includes('WindowPanel')) {
        hooks.onExclusivePopupOpening?.()
        hooks.onWindowPanelOpening?.()
      }
    },
    getPopupDockKey(popupKey: string): string {
      if (popupKey.includes('WindowPanel')) return 'tarouPopup:WindowPanel'
      if (popupKey.includes('ArtifactBox')) return 'tarouPopup:ArtifactBox'
      if (popupKey.includes('BuildCompare')) return 'tarouPopup:BuildCompare'
      if (popupKey.includes('/views/options/')) return 'tarouPopup:options'
      if (popupKey.includes('/views/panel/')) return 'tarouPopup:panel'
      return `tarouPopup:${popupKey}`
    },
    getPopupDefaultBounds(popupKey: string): { width: number; height: number } {
      if (popupKey.includes('WindowPanel')) return { width: 380, height: 780 }
      if (popupKey.includes('ArtifactBox')) return { width: 1280, height: 860 }
      if (popupKey.includes('BuildCompare')) return { width: 1100, height: 860 }
      return GENERIC_DEFAULT_POPUP_BOUNDS
    },
    onPopupCreated(wc: WebContents): void {
      attachTarouSidePanelNormalization(wc)
    },
    resolveInterceptedTabUrl(
      rawUrl: string,
      currentGameUrl: string,
      fallbackEntry?: GameEntryId,
    ): string | null {
      return resolveTarouGbfWindowOpenUrl(rawUrl, currentGameUrl, fallbackEntry)
    },
    handleScriptingExecuteScript(
      details: { args?: unknown[] },
      options: { soundEnabled: boolean; playAudio: (audioUrl: string, volume?: number) => void },
    ): boolean {
      const audioUrl = details.args?.[0]
      if (
        typeof audioUrl === 'string' &&
        audioUrl.startsWith('https://') &&
        /\.(?:mp3|ogg|m4a|wav)(?:$|\?)/i.test(audioUrl)
      ) {
        const rawVolume = details.args?.[1]
        let volume = 1
        if (typeof rawVolume === 'number' || typeof rawVolume === 'string') {
          const parsed = Number(rawVolume)
          if (Number.isFinite(parsed)) {
            volume = Math.min(1, Math.max(0, parsed))
          }
        }
        if (options.soundEnabled && volume > 0) {
          options.playAudio(audioUrl, volume)
        }
        return true
      }
      return false
    },
  }
}

export function isTarouExtensionMeta(meta: CompatProfileMatchInfo): boolean {
  const name = meta.name?.trim().toLowerCase() ?? ''
  if (name.includes('tarou')) return true
  const dir = meta.dir?.trim().toLowerCase() ?? ''
  return dir.endsWith('\\tarou') || dir.endsWith('/tarou') || dir.includes('chrome-extension-tarou')
}

export function resolveExtensionCompatProfile(meta: CompatProfileMatchInfo): ExtensionCompatProfile {
  if (isTarouExtensionMeta(meta)) {
    return createTarouCompatProfile()
  }
  return GENERIC_EXTENSION_COMPAT_PROFILE
}
