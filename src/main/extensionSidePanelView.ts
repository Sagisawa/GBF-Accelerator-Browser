import {
  Menu,
  WebContentsView,
  type BaseWindow,
  type BrowserWindow,
  type MenuItemConstructorOptions,
  type Session,
} from 'electron'
import type { AppLanguage, AppTheme, GameEntryId } from '@shared/types'
import { translate } from '@shared/i18n'
import { isHardReloadShortcut, isResetWindowOpacityShortcut } from '@shared/platform'
import { resolveAppIconPath, resolveExtensionWindowIconPath } from './appIcon'
import {
  GENERIC_EXTENSION_COMPAT_PROFILE,
  type ExtensionCompatProfile,
} from './extensionCompatProfile'
import { isAllowedPopupUrl, shouldOpenPopupUrlInCompanion } from './gbfDomains'

export interface CreateExtensionSidePanelViewOptions {
  gameSession: Session
  getMenuWindow: () => BaseWindow | null
  getTheme: () => AppTheme
  getLanguage: () => AppLanguage
  getGameEntry: () => GameEntryId
  getKeepRunningInBackground: () => boolean
  getAudioMuted: () => boolean
  getGameTabInfo: () => { id: number; windowId: number; url: string; title: string }
  navigateGame: (url: string) => void
  compatProfile?: ExtensionCompatProfile | null
  getCompatProfile?: () => ExtensionCompatProfile | null
  onCompanionOpenRequested?: (url?: string) => void
  onResetWindowOpacity?: () => void
  onHardReloadGame?: () => void
  trackPopupWindow?: (popup: BrowserWindow, options?: { usesAppIcon?: boolean }) => void
}

/**
 * Creates a sandboxed WebContentsView for any MV3 extension's sidePanel page and applies
 * optional extension-specific behavior via its resolved ExtensionCompatProfile.
 */
export function createExtensionSidePanelView(
  options: CreateExtensionSidePanelViewOptions,
): WebContentsView {
  const resolveCompatProfile = (): ExtensionCompatProfile => {
    if (options.compatProfile !== undefined) {
      return options.compatProfile ?? GENERIC_EXTENSION_COMPAT_PROFILE
    }
    if (options.getCompatProfile) {
      return options.getCompatProfile() ?? GENERIC_EXTENSION_COMPAT_PROFILE
    }
    return GENERIC_EXTENSION_COMPAT_PROFILE
  }

  const keepRunning = options.getKeepRunningInBackground()
  const panelView = new WebContentsView({
    webPreferences: {
      session: options.gameSession,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !keepRunning,
    },
  })

  panelView.setBackgroundColor('#0f1623')
  panelView.webContents.setBackgroundThrottling(!keepRunning)
  panelView.webContents.setAudioMuted(options.getAudioMuted())
  resolveCompatProfile().onPopupCreated?.(panelView.webContents)

  if (options.onResetWindowOpacity || options.onHardReloadGame) {
    panelView.webContents.on('before-input-event', (event, input) => {
      if (options.onResetWindowOpacity && isResetWindowOpacityShortcut(input, process.platform)) {
        options.onResetWindowOpacity()
        event.preventDefault()
        return
      }
      if (options.onHardReloadGame && isHardReloadShortcut(input, process.platform)) {
        options.onHardReloadGame()
        event.preventDefault()
      }
    })
  }

  panelView.webContents.setWindowOpenHandler(({ url, disposition }) => {
    if (!isAllowedPopupUrl(url)) return { action: 'deny' }
    const targetInterceptedUrl =
      resolveCompatProfile().resolveInterceptedTabUrl?.(
        url,
        options.getGameTabInfo().url,
        options.getGameEntry(),
      ) ?? null
    if (targetInterceptedUrl) {
      if (options.onCompanionOpenRequested) {
        options.onCompanionOpenRequested(targetInterceptedUrl)
      } else {
        options.navigateGame(targetInterceptedUrl)
      }
      return { action: 'deny' }
    }
    if (options.onCompanionOpenRequested && shouldOpenPopupUrlInCompanion(url, disposition)) {
      options.onCompanionOpenRequested(url)
      return { action: 'deny' }
    }
    const theme = options.getTheme()
    const extensionIconPath = resolveExtensionWindowIconPath({
      url,
      session: options.gameSession,
    })
    const childIconPath = extensionIconPath ?? resolveAppIconPath(theme)
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: 900,
        height: 760,
        ...(childIconPath ? { icon: childIconPath } : {}),
        autoHideMenuBar: true,
        backgroundColor: '#0b0f17',
      },
    }
  })

  panelView.webContents.on('did-create-window', (childWin) => {
    childWin.setMenuBarVisibility(false)
    childWin.webContents.setBackgroundThrottling(!options.getKeepRunningInBackground())
    // Extension child windows are untrusted documents: they may not spawn further windows,
    // and the same rule is re-applied should one ever be created.
    const denyNestedWindows = (target: typeof childWin.webContents): void => {
      target.setWindowOpenHandler(() => ({ action: 'deny' }))
      target.on('did-create-window', (nested) => {
        denyNestedWindows(nested.webContents)
      })
    }
    denyNestedWindows(childWin.webContents)
    const isExtensionUrl = childWin.webContents.getURL().startsWith('chrome-extension://')
    options.trackPopupWindow?.(childWin, { usesAppIcon: !isExtensionUrl })
  })

  panelView.webContents.on('context-menu', (_e, params) => {
    const lang = options.getLanguage()
    const profile = resolveCompatProfile()
    const ns = profile.sidePanelMenuNamespace ?? 'extensionSidePanel'
    const t = (key: string) => translate(lang, key)
    const extraItems =
      profile.getContextMenuExtras?.({
        surface: 'sidePanel',
        url: panelView.webContents.getURL(),
        language: lang,
      }) ?? []
    const template: MenuItemConstructorOptions[] = [
      ...(extraItems.length > 0 ? [...extraItems, { type: 'separator' as const }] : []),
      { label: t(`menus.${ns}.reloadPanel`), click: () => panelView.webContents.reload() },
      {
        label: t(`menus.${ns}.openDevTools`),
        click: () => panelView.webContents.openDevTools({ mode: 'detach' }),
      },
      { type: 'separator' },
      { role: 'copy', label: t(`menus.${ns}.copy`), enabled: Boolean(params.selectionText) },
      { role: 'paste', label: t(`menus.${ns}.paste`), enabled: params.isEditable },
    ]
    const menu = Menu.buildFromTemplate(template)
    const menuWin = options.getMenuWindow()
    if (menuWin && !menuWin.isDestroyed()) {
      menu.popup({ window: menuWin as BrowserWindow })
    }
  })

  return panelView
}
