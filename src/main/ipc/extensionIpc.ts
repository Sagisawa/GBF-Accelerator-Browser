import { dialog, ipcMain, type MenuItemConstructorOptions } from 'electron'
import type {
  CustomExtensionActionResult,
  CustomExtensionViewTarget,
} from '@shared/customExtensions'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { UserscriptActionResult, UserscriptMenuCommand } from '@shared/userscripts'
import type { TarouHostStatus, TarouMenuActionId, TarouViewTarget } from '@shared/types'
import type { ProfileRuntime } from '../profileRuntime'
import { createMenuIconFromDataUrl } from '../appIcon'
import type { IpcContext } from './context'

const VALID_TAROU_MENU_ACTIONS = new Set<string>(['reloadTarou', 'manageTarou', 'backToTarou'])

/**
 * Management IPC must not rely on the renderer hiding its controls: re-check the master
 * switch in the main process so a compromised/errant shell cannot drive a disabled feature.
 */
function rejectWhenUserscriptsDisabled(
  runtime: ProfileRuntime,
  t: (key: string, params?: Record<string, string | number>) => string,
): UserscriptActionResult | null {
  const status = runtime.userscriptHost.getStatus()
  if (status.masterEnabled) return null
  return {
    ok: false,
    status,
    error: t('settings.userscripts.errMasterDisabled'),
  }
}

function rejectWhenCustomExtensionsDisabled(
  runtime: ProfileRuntime,
  t: (key: string, params?: Record<string, string | number>) => string,
): CustomExtensionActionResult | null {
  const status = runtime.customExtensionHost.getStatus()
  if (status.masterEnabled) return null
  return {
    ok: false,
    status,
    error: t('settings.customExtensions.errMasterDisabled'),
  }
}

function syncTarouSidePanelAndNotify(runtime: ProfileRuntime, status: TarouHostStatus): void {
  runtime.windowManager.mountPrimarySidePanel(
    status.sidePanelUrl,
    runtime.sessionCtrl.getSession(),
  )
  if (status.loaded && !status.error) {
    runtime.notifyTarouReloadNeeded?.()
  }
}

async function reloadTarouForRuntime(runtime: ProfileRuntime): Promise<TarouHostStatus> {
  const gameTabId = runtime.windowManager.getGameTabInfo().id
  const status = await runtime.tarouHost.reload(gameTabId)
  syncTarouSidePanelAndNotify(runtime, status)
  return status
}

function escapeMenuLabel(text: string): string {
  return text.replace(/&/g, '&&')
}

export function buildUserscriptMenuTemplate(
  runtime: ProfileRuntime,
  commands: UserscriptMenuCommand[],
): MenuItemConstructorOptions[] {
  const grouped = new Map<string, { scriptName: string; items: UserscriptMenuCommand[] }>()
  for (const cmd of commands) {
    let group = grouped.get(cmd.scriptId)
    if (!group) {
      group = { scriptName: cmd.scriptName || cmd.scriptId, items: [] }
      grouped.set(cmd.scriptId, group)
    }
    group.items.push(cmd)
  }

  const toMenuItem = (cmd: UserscriptMenuCommand): MenuItemConstructorOptions => ({
    label: escapeMenuLabel(cmd.caption),
    ...(cmd.title ? { toolTip: cmd.title } : {}),
    click: () => {
      runtime.userscriptHost.invokeMenuCommand?.(cmd.pageId, cmd.scriptId, cmd.menuId)
    },
  })

  const groups = Array.from(grouped.values())
  if (groups.length === 1) {
    const only = groups[0]
    return [
      { label: escapeMenuLabel(only.scriptName), enabled: false },
      { type: 'separator' },
      ...only.items.map(toMenuItem),
    ]
  }

  return groups.map((group) => ({
    label: escapeMenuLabel(group.scriptName),
    submenu: group.items.map(toMenuItem),
  }))
}

export function buildToolbarUserscriptsMenuTemplate(
  ctx: Pick<IpcContext, 't' | 'buildUserscriptMenuTemplate'>,
  runtime: ProfileRuntime,
): MenuItemConstructorOptions[] {
  const openUserscriptsSettings = (): void => {
    if (typeof runtime.windowManager.openExperimentalSection === 'function') {
      runtime.windowManager.openExperimentalSection('userscripts')
      return
    }
    runtime.windowManager.setActiveTab('experimental')
  }

  const status = runtime.userscriptHost.getStatus()
  if (!status.masterEnabled) {
    return [
      { label: ctx.t('menus.toolbar.userscriptsDisabled'), enabled: false },
      { type: 'separator' },
      {
        label: ctx.t('menus.toolbar.manageUserscripts'),
        click: openUserscriptsSettings,
      },
    ]
  }

  const template: MenuItemConstructorOptions[] = []
  if (status.scripts.length === 0) {
    template.push({ label: ctx.t('menus.toolbar.userscriptsEmpty'), enabled: false })
  } else {
    template.push({ label: ctx.t('menus.toolbar.userscriptsSectionHeader'), enabled: false })
    for (const script of status.scripts) {
      const displayName = script.meta.name || script.fileName
      template.push({
        label: escapeMenuLabel(displayName),
        type: 'checkbox',
        checked: script.enabled,
        ...(script.meta.description ? { toolTip: script.meta.description } : {}),
        click: () => {
          const nextEnabled = !script.enabled
          void runtime.userscriptHost
            .setScriptEnabled(script.id, nextEnabled)
            .then((res) => {
              const payload = {
                title: ctx.t('menus.toolbar.userscriptsToastTitle'),
                message: res.ok
                  ? ctx.t(
                      nextEnabled
                        ? 'menus.toolbar.userscriptsToggledOnToast'
                        : 'menus.toolbar.userscriptsToggledOffToast',
                      { name: displayName },
                    )
                  : res.error || ctx.t('common.unknownError'),
              }
              if (typeof runtime.notifyToolbarToast === 'function') {
                runtime.notifyToolbarToast(payload)
                return
              }
              runtime.sendToMainWindow?.(IPC_CHANNELS.TAROU_NOTIFICATION, payload)
            })
            .catch(() => {
              // Ignore toggle error in detached menu callback
            })
        },
      })
    }
  }

  const userscriptCommands = runtime.userscriptHost.getMenuCommands?.() ?? []
  if (userscriptCommands.length > 0) {
    template.push(
      { type: 'separator' },
      {
        label: ctx.t('menus.toolbar.userscriptCommands'),
        submenu: ctx.buildUserscriptMenuTemplate(runtime, userscriptCommands),
      },
    )
  }

  template.push(
    { type: 'separator' },
    {
      label: ctx.t('menus.toolbar.reloadGameToApply'),
      click: () => {
        runtime.windowManager.reload()
      },
    },
    {
      label: ctx.t('menus.toolbar.manageUserscripts'),
      click: openUserscriptsSettings,
    },
  )

  return template
}

export function buildToolbarCustomExtensionsMenuTemplate(
  ctx: Pick<IpcContext, 't'>,
  runtime: ProfileRuntime,
): MenuItemConstructorOptions[] {
  const openExtensionsSettings = (): void => {
    if (typeof runtime.windowManager.openExperimentalSection === 'function') {
      runtime.windowManager.openExperimentalSection('extensions')
      return
    }
    runtime.windowManager.setActiveTab('experimental')
  }

  const notifyExtensionToast = (message: string): void => {
    const payload = {
      title: ctx.t('menus.toolbar.customExtensionsToastTitle'),
      message,
    }
    if (typeof runtime.notifyToolbarToast === 'function') {
      runtime.notifyToolbarToast(payload)
      return
    }
    runtime.sendToMainWindow?.(IPC_CHANNELS.TAROU_NOTIFICATION, payload)
  }

  const status = runtime.customExtensionHost.getStatus()
  if (!status.masterEnabled) {
    return [
      { label: ctx.t('menus.toolbar.customExtensionsDisabled'), enabled: false },
      { type: 'separator' },
      {
        label: ctx.t('menus.toolbar.manageCustomExtensions'),
        click: openExtensionsSettings,
      },
    ]
  }

  const template: MenuItemConstructorOptions[] = []
  if (status.extensions.length === 0) {
    template.push({ label: ctx.t('menus.toolbar.customExtensionsEmpty'), enabled: false })
  } else {
    template.push({ label: ctx.t('menus.toolbar.customExtensionsSectionHeader'), enabled: false })
    for (const ext of status.extensions) {
      const displayName = ext.manifest.name || ext.sourceDir
      const sidePanelPath = ext.resolvedSidePanelPath ?? ext.manifest.sidePanelPath
      const openView = (target: CustomExtensionViewTarget): void => {
        const res = runtime.customExtensionHost.openView(ext.id, target)
        if (!res.ok) {
          notifyExtensionToast(res.error || ctx.t('common.unknownError'))
        }
      }
      const submenu: MenuItemConstructorOptions[] = []
      if (ext.loaded) {
        if (ext.manifest.actionPopupPath) {
          submenu.push({
            label: ctx.t('menus.toolbar.customExtensionOpenPopup'),
            click: () => openView('popup'),
          })
        } else {
          submenu.push({
            label: ctx.t('menus.toolbar.customExtensionTriggerAction'),
            click: () => {
              const res = runtime.customExtensionHost.triggerAction(ext.id)
              if (!res.ok) {
                notifyExtensionToast(res.error || ctx.t('common.unknownError'))
              }
            },
          })
        }
        if (sidePanelPath) {
          submenu.push({
            label: ctx.t('menus.toolbar.customExtensionOpenSidePanel'),
            click: () => openView('sidePanel'),
          })
        }
        if (ext.manifest.optionsPath) {
          submenu.push({
            label: ctx.t('menus.toolbar.customExtensionOpenOptions'),
            click: () => openView('options'),
          })
        }
        submenu.push({ type: 'separator' })
      }

      submenu.push(
        {
          label: ctx.t('menus.toolbar.customExtensionEnabled'),
          type: 'checkbox',
          checked: ext.enabled,
          click: () => {
            const nextEnabled = !ext.enabled
            const gameTabId = runtime.windowManager.getGameTabInfo().id
            void runtime.customExtensionHost
              .setExtensionEnabled(ext.id, nextEnabled, gameTabId)
              .then((res) => {
                notifyExtensionToast(
                  res.ok
                    ? ctx.t(
                        nextEnabled
                          ? 'menus.toolbar.customExtensionsToggledOnToast'
                          : 'menus.toolbar.customExtensionsToggledOffToast',
                        { name: displayName },
                      )
                    : res.error || ctx.t('common.unknownError'),
                )
              })
              .catch(() => {})
          },
        },
        {
          label: ctx.t('menus.toolbar.customExtensionReload'),
          click: () => {
            const gameTabId = runtime.windowManager.getGameTabInfo().id
            void runtime.customExtensionHost
              .reloadExtension(ext.id, gameTabId)
              .then((res) => {
                notifyExtensionToast(
                  res.ok
                    ? ctx.t('menus.toolbar.customExtensionsReloadedToast', { name: displayName })
                    : res.error || ctx.t('common.unknownError'),
                )
              })
              .catch(() => {})
          },
        },
      )

      const badgeSuffix = ext.badgeText ? ` [${ext.badgeText}]` : ''
      const icon = createMenuIconFromDataUrl(ext.iconDataUrl)
      template.push({
        label: `${escapeMenuLabel(displayName)}${badgeSuffix}`,
        ...(icon ? { icon } : {}),
        submenu,
      })
    }
  }

  template.push(
    { type: 'separator' },
    {
      label: ctx.t('menus.toolbar.customExtensionsReloadAll'),
      enabled: status.extensions.some((ext) => ext.enabled),
      click: () => {
        const gameTabId = runtime.windowManager.getGameTabInfo().id
        void runtime.customExtensionHost
          .reloadAll(gameTabId)
          .then((res) => {
            if (!res.ok) {
              notifyExtensionToast(res.error || ctx.t('common.unknownError'))
            }
          })
          .catch(() => {})
      },
    },
    {
      label: ctx.t('menus.toolbar.reloadGameToApply'),
      click: () => {
        runtime.windowManager.reload()
      },
    },
    {
      label: ctx.t('menus.toolbar.manageCustomExtensions'),
      click: openExtensionsSettings,
    },
  )

  return template
}

export function registerExtensionIpc(ctx: IpcContext): void {
  ipcMain.handle(IPC_CHANNELS.TAROU_GET_STATUS, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    return runtime.tarouHost.getStatus()
  })

  ipcMain.handle(IPC_CHANNELS.TAROU_SELECT_DIR, async (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    const win = ctx.resolveSenderWindow(event.sender, runtime)
    const dialogOpts: Electron.OpenDialogOptions = {
      title: ctx.t('menus.selectTarouDirTitle'),
      properties: ['openDirectory'],
    }
    const result = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts)

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true, status: runtime.tarouHost.getStatus() }
    }
    const gameTabId = runtime.windowManager.getGameTabInfo().id
    const status = await runtime.tarouHost.setSourceDir(result.filePaths[0], gameTabId)
    syncTarouSidePanelAndNotify(runtime, status)
    return { canceled: false, status }
  })

  ipcMain.handle(IPC_CHANNELS.TAROU_SET_ENABLED, async (event, enabled: boolean) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    const gameTabId = runtime.windowManager.getGameTabInfo().id
    const status = await runtime.tarouHost.setEnabled(enabled, gameTabId)
    syncTarouSidePanelAndNotify(runtime, status)
    return status
  })

  ipcMain.handle(IPC_CHANNELS.TAROU_SET_SOUND_ENABLED, (event, enabled: boolean) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    return runtime.setTarouSoundEnabled(Boolean(enabled))
  })

  ipcMain.handle(IPC_CHANNELS.TAROU_SET_AUTO_SCALE_ENABLED, (event, enabled: boolean) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    return runtime.setTarouAutoScaleEnabled(Boolean(enabled))
  })

  ipcMain.handle(IPC_CHANNELS.TAROU_RELOAD, async (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    return reloadTarouForRuntime(runtime)
  })

  ipcMain.handle(IPC_CHANNELS.TAROU_OPEN_VIEW, (event, target: TarouViewTarget) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return
    const status = runtime.tarouHost.getStatus()
    if (!status.loaded) return
    const gameTabId = runtime.windowManager.getGameTabInfo().id
    const viewPath = runtime.extensionBridge.resolveQuickViewPath?.(target, gameTabId)
    if (!viewPath) return
    runtime.extensionBridge.openExtensionPopup(viewPath)
  })

  ipcMain.handle(
    IPC_CHANNELS.TAROU_OPEN_ACTION_MENU,
    (
      event,
      payload?: {
        items?: Array<{ id?: string; label?: string }>
        anchor?: { left?: number; top?: number; right?: number; bottom?: number }
        theme?: string
      },
    ) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime) return
      const parentWin = ctx.resolveSenderWindow(event.sender, runtime)
      if (!parentWin) return
      const items: Array<{ id: TarouMenuActionId; label: string }> = []
      for (const item of Array.isArray(payload?.items) ? payload.items : []) {
        if (!item || typeof item.id !== 'string' || typeof item.label !== 'string') continue
        if (!VALID_TAROU_MENU_ACTIONS.has(item.id)) continue
        items.push({ id: item.id as TarouMenuActionId, label: item.label })
      }
      if (items.length === 0) return
      const anchor = payload?.anchor ?? {}
      const offset = ctx.resolveSenderContentOffset?.(event.sender, runtime) ?? { x: 0, y: 0 }
      ctx.tabOverflowMenu.open({
        parent: parentWin,
        items,
        anchor: {
          left: (Number(anchor.left) || 0) + offset.x,
          top: (Number(anchor.top) || 0) + offset.y,
          right: (Number(anchor.right) || 0) + offset.x,
          bottom: (Number(anchor.bottom) || 0) + offset.y,
        },
        theme: payload?.theme === 'dark' ? 'dark' : 'light',
        width: 268,
        onSelect: (id) => {
          if (id === 'reloadTarou') {
            void reloadTarouForRuntime(runtime)
          } else if (id === 'manageTarou') {
            runtime.windowManager.setTarouManageOpen(true)
          } else if (id === 'backToTarou') {
            runtime.windowManager.setTarouManageOpen(false)
          }
        },
      })
    },
  )

  ipcMain.handle(IPC_CHANNELS.USERSCRIPTS_GET_STATUS, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    return runtime.userscriptHost.getStatus()
  })

  ipcMain.handle(
    IPC_CHANNELS.USERSCRIPTS_SET_MASTER_ENABLED,
    async (event, enabled: boolean, riskAcknowledged?: boolean) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      return runtime.userscriptHost.setMasterEnabled(Boolean(enabled), {
        riskAcknowledged: riskAcknowledged === true,
      })
    },
  )

  ipcMain.handle(
    IPC_CHANNELS.USERSCRIPTS_SET_CLIPBOARD_READ_ENABLED,
    async (event, enabled: boolean) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      const blocked = rejectWhenUserscriptsDisabled(runtime, ctx.t)
      if (blocked) return blocked
      return runtime.userscriptHost.setClipboardReadEnabled(Boolean(enabled))
    },
  )

  ipcMain.handle(IPC_CHANNELS.USERSCRIPTS_IMPORT_FILE, async (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    const blocked = rejectWhenUserscriptsDisabled(runtime, ctx.t)
    if (blocked) return { ...blocked, canceled: false }
    const win = ctx.resolveSenderWindow(event.sender, runtime)
    const dialogOpts: Electron.OpenDialogOptions = {
      title: ctx.t('menus.selectUserscriptTitle'),
      properties: ['openFile'],
      filters: [
        { name: ctx.t('menus.userscriptFilterName'), extensions: ['js'] },
        { name: ctx.t('menus.allFilesFilterName'), extensions: ['*'] },
      ],
    }
    const result = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts)
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, canceled: true, status: runtime.userscriptHost.getStatus() }
    }
    const imported = await runtime.userscriptHost.importFile(result.filePaths[0])
    return { ...imported, canceled: false }
  })

  ipcMain.handle(IPC_CHANNELS.USERSCRIPTS_IMPORT_URL, async (event, rawUrl: string) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    const blocked = rejectWhenUserscriptsDisabled(runtime, ctx.t)
    if (blocked) return blocked
    return runtime.userscriptHost.importUrl(String(rawUrl || ''))
  })

  ipcMain.handle(
    IPC_CHANNELS.USERSCRIPTS_SET_SCRIPT_ENABLED,
    async (event, scriptId: string, enabled: boolean) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      const blocked = rejectWhenUserscriptsDisabled(runtime, ctx.t)
      if (blocked) return blocked
      return runtime.userscriptHost.setScriptEnabled(String(scriptId || ''), Boolean(enabled))
    },
  )

  ipcMain.handle(IPC_CHANNELS.USERSCRIPTS_RELOAD_SCRIPT, async (event, scriptId: string) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    const blocked = rejectWhenUserscriptsDisabled(runtime, ctx.t)
    if (blocked) return blocked
    return runtime.userscriptHost.reloadScriptFromSource(String(scriptId || ''))
  })

  ipcMain.handle(IPC_CHANNELS.USERSCRIPTS_RELOAD_ALL, async (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    const blocked = rejectWhenUserscriptsDisabled(runtime, ctx.t)
    if (blocked) return blocked
    return runtime.userscriptHost.reloadAllScripts()
  })

  ipcMain.handle(IPC_CHANNELS.USERSCRIPTS_CLEAR_STORAGE, async (event, scriptId: string) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    const blocked = rejectWhenUserscriptsDisabled(runtime, ctx.t)
    if (blocked) return blocked
    return runtime.userscriptHost.clearScriptStorage(String(scriptId || ''))
  })

  ipcMain.handle(IPC_CHANNELS.USERSCRIPTS_REMOVE_SCRIPT, async (event, scriptId: string) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    const blocked = rejectWhenUserscriptsDisabled(runtime, ctx.t)
    if (blocked) return blocked
    return runtime.userscriptHost.removeScript(String(scriptId || ''))
  })

  ipcMain.handle(IPC_CHANNELS.CUSTOM_EXTENSIONS_GET_STATUS, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    return runtime.customExtensionHost.getStatus()
  })

  ipcMain.handle(
    IPC_CHANNELS.CUSTOM_EXTENSIONS_SET_MASTER_ENABLED,
    async (event, enabled: boolean, riskAcknowledged?: boolean) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      const gameTabId = runtime.windowManager.getGameTabInfo().id
      return runtime.customExtensionHost.setMasterEnabled(Boolean(enabled), gameTabId, {
        riskAcknowledged: riskAcknowledged === true,
      })
    },
  )

  ipcMain.handle(IPC_CHANNELS.CUSTOM_EXTENSIONS_IMPORT_DIR, async (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    const blocked = rejectWhenCustomExtensionsDisabled(runtime, ctx.t)
    if (blocked) return blocked
    const win = ctx.resolveSenderWindow(event.sender, runtime)
    const dialogOpts: Electron.OpenDialogOptions = {
      title: ctx.t('menus.selectCustomExtensionDirTitle'),
      properties: ['openDirectory'],
    }
    const result = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts)
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, canceled: true, status: runtime.customExtensionHost.getStatus() }
    }
    const gameTabId = runtime.windowManager.getGameTabInfo().id
    const imported = await runtime.customExtensionHost.importDirectory(
      result.filePaths[0],
      gameTabId,
      { tarouSourceDir: runtime.tarouHost.getStatus().sourceDir },
    )
    return { ...imported, canceled: false }
  })

  ipcMain.handle(
    IPC_CHANNELS.CUSTOM_EXTENSIONS_SET_ENABLED,
    async (event, id: string, enabled: boolean) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      const blocked = rejectWhenCustomExtensionsDisabled(runtime, ctx.t)
      if (blocked) return blocked
      const gameTabId = runtime.windowManager.getGameTabInfo().id
      return runtime.customExtensionHost.setExtensionEnabled(
        String(id || ''),
        Boolean(enabled),
        gameTabId,
      )
    },
  )

  ipcMain.handle(IPC_CHANNELS.CUSTOM_EXTENSIONS_RELOAD, async (event, id: string) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    const blocked = rejectWhenCustomExtensionsDisabled(runtime, ctx.t)
    if (blocked) return blocked
    const gameTabId = runtime.windowManager.getGameTabInfo().id
    return runtime.customExtensionHost.reloadExtension(String(id || ''), gameTabId)
  })

  ipcMain.handle(IPC_CHANNELS.CUSTOM_EXTENSIONS_RELOAD_ALL, async (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    const blocked = rejectWhenCustomExtensionsDisabled(runtime, ctx.t)
    if (blocked) return blocked
    const gameTabId = runtime.windowManager.getGameTabInfo().id
    return runtime.customExtensionHost.reloadAll(gameTabId)
  })

  ipcMain.handle(IPC_CHANNELS.CUSTOM_EXTENSIONS_REMOVE, async (event, id: string) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    const blocked = rejectWhenCustomExtensionsDisabled(runtime, ctx.t)
    if (blocked) return blocked
    return runtime.customExtensionHost.removeExtension(String(id || ''))
  })

  ipcMain.handle(IPC_CHANNELS.CUSTOM_EXTENSIONS_TRIGGER_ACTION, (event, id: string) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    const blocked = rejectWhenCustomExtensionsDisabled(runtime, ctx.t)
    if (blocked) return blocked
    return runtime.customExtensionHost.triggerAction(String(id || ''))
  })

  ipcMain.handle(
    IPC_CHANNELS.CUSTOM_EXTENSIONS_OPEN_VIEW,
    (event, id: string, target: CustomExtensionViewTarget) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      const blocked = rejectWhenCustomExtensionsDisabled(runtime, ctx.t)
      if (blocked) return blocked
      const validTarget: CustomExtensionViewTarget =
        target === 'sidePanel' || target === 'options' ? target : 'popup'
      return runtime.customExtensionHost.openView(String(id || ''), validTarget)
    },
  )

  ipcMain.handle(IPC_CHANNELS.EXTENSION_NOTIFICATION_GET_SNAPSHOT, (event) => {
    if (!ctx.extensionNotificationOverlay?.ownsWebContents(event.sender)) return null
    return ctx.extensionNotificationOverlay.getSnapshot()
  })
  ipcMain.on(IPC_CHANNELS.EXTENSION_NOTIFICATION_DISMISS, (event, id: string) => {
    if (!ctx.extensionNotificationOverlay?.ownsWebContents(event.sender)) return
    if (typeof id === 'string' && id) {
      ctx.extensionNotificationOverlay.dismiss(id)
    }
  })
  ipcMain.on(IPC_CHANNELS.EXTENSION_NOTIFICATION_CLICK, (event, id: string) => {
    if (!ctx.extensionNotificationOverlay?.ownsWebContents(event.sender)) return
    if (typeof id === 'string' && id) {
      ctx.extensionNotificationOverlay.click(id)
    }
  })
  ipcMain.on(IPC_CHANNELS.EXTENSION_NOTIFICATION_SET_HOVER, (event, id: string | null) => {
    if (!ctx.extensionNotificationOverlay?.ownsWebContents(event.sender)) return
    ctx.extensionNotificationOverlay.setHover(typeof id === 'string' ? id : null)
  })
  ipcMain.on(IPC_CHANNELS.EXTENSION_NOTIFICATION_SET_INTERACTIVE, (event, interactive: boolean) => {
    if (!ctx.extensionNotificationOverlay?.ownsWebContents(event.sender)) return
    ctx.extensionNotificationOverlay.setInteractive(Boolean(interactive))
  })
}
