import {
  Menu,
  WebContentsView,
  type BaseWindow,
  type BrowserWindow,
  type Session,
} from 'electron'
import type { AppLanguage, AppTheme, GameEntryId } from '@shared/types'
import { translate } from '@shared/i18n'
import { resolveAppIconPath, resolveExtensionWindowIconPath } from './appIcon'
import { createTarouCompatProfile, type ExtensionCompatProfile } from './extensionCompatProfile'
import { isAllowedPopupUrl } from './gbfDomains'

export interface CreateTarouSidePanelViewOptions {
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
  trackPopupWindow?: (popup: BrowserWindow, options?: { usesAppIcon?: boolean }) => void
}

/**
 * Creates a sandboxed WebContentsView for an extension's sidePanel page and applies
 * extension-specific behaviors via its resolved ExtensionCompatProfile.
 */
export function createTarouSidePanelView(
  options: CreateTarouSidePanelViewOptions,
): WebContentsView {
  const resolveCompatProfile = (): ExtensionCompatProfile | null => {
    if (options.compatProfile !== undefined) return options.compatProfile
    if (options.getCompatProfile) return options.getCompatProfile()
    return createTarouCompatProfile()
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
  resolveCompatProfile()?.onPopupCreated?.(panelView.webContents)

  panelView.webContents.setWindowOpenHandler(({ url }) => {
    if (!isAllowedPopupUrl(url)) return { action: 'deny' }
    const targetInterceptedUrl =
      resolveCompatProfile()?.resolveInterceptedTabUrl?.(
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
    const isExtensionUrl = childWin.webContents.getURL().startsWith('chrome-extension://')
    options.trackPopupWindow?.(childWin, { usesAppIcon: !isExtensionUrl })
  })

  panelView.webContents.on('context-menu', (_e, params) => {
    const lang = options.getLanguage()
    const t = (key: string) => translate(lang, key)
    const menu = Menu.buildFromTemplate([
      { label: t('menus.tarouPanelMenu.reloadPanel'), click: () => panelView.webContents.reload() },
      {
        label: t('menus.tarouPanelMenu.openDevTools'),
        click: () => panelView.webContents.openDevTools({ mode: 'detach' }),
      },
      { type: 'separator' },
      { role: 'copy', label: t('menus.tarouPanelMenu.copy'), enabled: Boolean(params.selectionText) },
      { role: 'paste', label: t('menus.tarouPanelMenu.paste'), enabled: params.isEditable },
    ])
    const menuWin = options.getMenuWindow()
    if (menuWin && !menuWin.isDestroyed()) {
      menu.popup({ window: menuWin as BrowserWindow })
    }
  })

  return panelView
}
