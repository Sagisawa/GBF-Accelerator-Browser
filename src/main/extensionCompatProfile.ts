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
  gameTab: { id: number; windowId: number; url: string; title: string }
  notifyGamePageOnly(): void
  closeWindowPanelPopups(): void
  openSidePanel(): void
  openPopup(pathAndQuery: string): void
  ensureWorker(): void
}

export interface ExtensionCompatProfile {
  readonly id: string
  readonly fallbackSidePanelPath: string | null
  readonly defaultPopupPath?: string | null
  resolveQuickViewPath?(target: string, gameTabId: number): string | null
  getDefaultContextMenus?(language: AppLanguage): ExtensionContextMenuItem[]
  dispatchContextMenuClick?(params: ExtensionContextMenuDispatchParams): boolean
  isWindowPanelPopup?(entry: { metaUrl: string; liveUrl: string }): boolean
  onPopupOpening?(popupKey: string, hooks: { onWindowPanelOpening?: () => void }): void
  getPopupDockKey?(popupKey: string): string | undefined
  getPopupDefaultBounds?(popupKey: string): { width: number; height: number } | undefined
  onPopupCreated?(wc: WebContents): void
  resolveInterceptedTabUrl?(
    rawUrl: string,
    currentGameUrl: string,
    fallbackEntry?: GameEntryId,
  ): string | null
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
  getPopupDockKey(popupKey: string): string {
    return `extPopup:${popupKey}`
  },
  getPopupDefaultBounds(): { width: number; height: number } {
    return GENERIC_DEFAULT_POPUP_BOUNDS
  },
}

export function createTarouCompatProfile(): ExtensionCompatProfile {
  return {
    id: 'tarou',
    fallbackSidePanelPath: 'src/views/sidePanel/main.html',
    defaultPopupPath: 'src/views/popup/main.html',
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
        params.notifyGamePageOnly()
        return true
      }

      if (params.menuItemId === 'openSidePanel') {
        params.closeWindowPanelPopups()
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
    isWindowPanelPopup(entry: { metaUrl: string; liveUrl: string }): boolean {
      return (
        entry.metaUrl.includes('WindowPanel') ||
        entry.liveUrl.includes('WindowPanel') ||
        entry.liveUrl.includes('src/views/sidePanel/main.html')
      )
    },
    onPopupOpening(popupKey: string, hooks: { onWindowPanelOpening?: () => void }): void {
      if (popupKey.includes('WindowPanel')) {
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
