import type { MenuItemConstructorOptions, WebContents } from 'electron'
import { translate } from '@shared/i18n'
import type { AppLanguage, GameEntryId } from '@shared/types'
import { normalizeExtensionViewPath } from './extensionStaging'
import { isGBFGameApiHost, resolveTarouGbfWindowOpenUrl } from './gbfDomains'
import type {
  CompatProfileMatchInfo,
  ExtensionCompatProfile,
  ExtensionContextMenuDispatchParams,
  ExtensionContextMenuItem,
  ExtensionQuickViewContext,
} from './extensionCompatProfile'
import {
  attachTarouSidePanelNormalization,
  type TarouSidePanelStyleController,
} from './tarouPanelStyle'

/** Mirrors the generic default so this profile stays import-cycle free. */
const TAROU_FALLBACK_POPUP_BOUNDS = { width: 820, height: 760 }
const TAROU_LEGACY_OPTIONS_PATH = 'src/views/options/main.html'
const TAROU_V4_SETTINGS_PATH = 'src/views/popup/main.html?Settings'
const TAROU_LEGACY_PANEL_PATH = 'src/views/panel/main.html'
const TAROU_COMBAT_PANEL_PATH = 'src/views/combatPanel/main.html'
const TAROU_SIDE_PANEL_PATH = 'src/views/sidePanel/main.html'

function isTarouSettingsPopupKey(popupKey: string): boolean {
  return popupKey.includes('/views/options/') || /\?Settings(?:$|#)/.test(popupKey)
}

function pickFirstExistingView(
  candidates: readonly string[],
  hasFile: (relPath: string) => boolean,
): string | null {
  for (const candidate of candidates) {
    if (hasFile(candidate)) return candidate
  }
  return null
}

export interface TarouCompatProfileOptions {
  styleController?: TarouSidePanelStyleController
  isAutoScaleEnabled?: () => boolean
  onToggleAutoScale?: (enabled: boolean) => void
}

export function createTarouCompatProfile(
  options?: TarouCompatProfileOptions,
): ExtensionCompatProfile {
  const isTarouExclusivePopup = (entry: { metaUrl: string; liveUrl: string }): boolean =>
    entry.metaUrl.includes('WindowPanel') ||
    entry.liveUrl.includes('WindowPanel') ||
    entry.liveUrl.includes('src/views/sidePanel/main.html')

  return {
    id: 'tarou',
    fallbackSidePanelPath: 'src/views/sidePanel/main.html',
    defaultPopupPath: 'src/views/popup/main.html',
    sidePanelMenuNamespace: 'tarouPanelMenu',
    popupMenuNamespace: 'tarouPopupMenu',
    gamePageOnlyNotification(lang: AppLanguage): { title: string; message: string } {
      return {
        title: translate(lang, 'tarou.notifyTitle'),
        message: translate(lang, 'tarou.gamePageOnlyMessage'),
      }
    },
    reusePopupOnCreate: true,
    tabsQueryFallbackToGameTab: true,
    fallbackStaleTabIdToGameTab: true,
    // Tarou's executeScript calls are sound triggers only; never let them run inside the game page.
    allowGenericScriptingApi: false,
    autoSizePopup: false,
    resolveQuickViewPath(
      target: string,
      gameTabId: number,
      context?: ExtensionQuickViewContext,
    ): string | null {
      switch (target) {
        case 'WindowPanel':
          return `src/views/popup/main.html?WindowPanel${gameTabId}`
        case 'ArtifactBox':
          return 'src/views/popup/main.html?ArtifactBox'
        case 'BuildCompare':
          return 'src/views/popup/main.html?BuildCompare'
        case 'options': {
          const manifestOptions = normalizeExtensionViewPath(context?.optionsPath)
          const hasFile = context?.hasExtensionFile
          if (manifestOptions && (!hasFile || hasFile(manifestOptions))) {
            return manifestOptions
          }
          if (!hasFile) {
            return TAROU_V4_SETTINGS_PATH
          }
          return pickFirstExistingView(
            [TAROU_LEGACY_OPTIONS_PATH, TAROU_V4_SETTINGS_PATH],
            hasFile,
          )
        }
        case 'panel': {
          const hasFile = context?.hasExtensionFile
          if (!hasFile) {
            return TAROU_LEGACY_PANEL_PATH
          }
          return pickFirstExistingView(
            [TAROU_LEGACY_PANEL_PATH, TAROU_COMBAT_PANEL_PATH, TAROU_SIDE_PANEL_PATH],
            hasFile,
          )
        }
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
        const lang = params.language ?? 'zh'
        const notice = this.gamePageOnlyNotification?.(lang)
        if (params.notify && notice) {
          params.notify(notice.title, notice.message)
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
      if (isTarouSettingsPopupKey(popupKey)) return 'tarouPopup:options'
      if (popupKey.includes('/views/panel/')) return 'tarouPopup:panel'
      return `tarouPopup:${popupKey}`
    },
    getPopupDefaultBounds(popupKey: string): { width: number; height: number } {
      if (popupKey.includes('WindowPanel')) return { width: 380, height: 780 }
      if (popupKey.includes('ArtifactBox')) return { width: 1280, height: 860 }
      if (popupKey.includes('BuildCompare')) return { width: 1100, height: 860 }
      if (isTarouSettingsPopupKey(popupKey)) return { width: 760, height: 780 }
      return TAROU_FALLBACK_POPUP_BOUNDS
    },
    onPopupCreated(wc: WebContents): void {
      if (options?.styleController) {
        options.styleController.attach(wc)
        return
      }
      attachTarouSidePanelNormalization(wc)
    },
    getContextMenuExtras(context: {
      surface: 'sidePanel' | 'popup'
      url: string
      language: AppLanguage
    }): MenuItemConstructorOptions[] {
      if (!options?.onToggleAutoScale) return []
      const isTarouSidePanelView =
        context.surface === 'sidePanel' ||
        context.url.includes('src/views/sidePanel/main.html') ||
        context.url.includes('WindowPanel')
      if (!isTarouSidePanelView) return []
      const checked = Boolean(
        options.isAutoScaleEnabled?.() ?? options.styleController?.isAutoScaleEnabled(),
      )
      const menuNs = context.surface === 'sidePanel' ? 'tarouPanelMenu' : 'tarouPopupMenu'
      return [
        {
          label: translate(context.language, `menus.${menuNs}.autoScale`),
          type: 'checkbox',
          checked,
          click: () => {
            options.onToggleAutoScale?.(!checked)
          },
        },
      ]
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
