import fs from 'node:fs'
import { clipboard, dialog, ipcMain, type MenuItemConstructorOptions } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import {
  describeMouseButton,
  type BookmarkConfig,
  type BookmarkItem,
  type MouseButtonInput,
} from '@shared/bookmarks'
import { formatDownloadBytes } from '@shared/downloads'
import type {
  FloatingBallConfigPatch,
  FloatingBallCreateInput,
  FloatingBallItemPatch,
  FloatingBallPosition,
} from '@shared/floatingBall'
import type { GestureConfig } from '@shared/gestures'
import type { GesturePointerPhase } from '../gestureManager'
import { setModifierGestureInputFocused } from '../macModifierGesture'
import type { ProfileRuntime } from '../profileRuntime'
import { isPlainTextOnlyClipboardItems } from '../raidIdAutoPaste'
import type { IpcContext } from './context'

/** Electron menus treat `&` as a mnemonic marker; user file names must be escaped. */
function escapeMenuLabel(value: string): string {
  return value.replace(/&/g, '&&')
}

export function buildDownloadsMenuTemplate(
  ctx: IpcContext,
  runtime: ProfileRuntime,
): MenuItemConstructorOptions[] {
  const items = runtime.downloadManager.getDownloads().slice(0, 10)
  const template: MenuItemConstructorOptions[] = []
  if (items.length === 0) {
    template.push({ label: ctx.t('menus.downloads.empty'), enabled: false })
    return template
  }

  for (const item of items) {
    if (item.state === 'progressing') {
      const pctText =
        item.percent !== null ? `${item.percent}%` : formatDownloadBytes(item.receivedBytes)
      const speedText =
        item.speedBytesPerSec > 0 ? ` · ${formatDownloadBytes(item.speedBytesPerSec)}/s` : ''
      template.push({
        label: escapeMenuLabel(`${item.filename} — ${pctText}${speedText}`),
        submenu: [
          {
            label: ctx.t('menus.downloads.cancelDownload'),
            click: () => {
              runtime.downloadManager.cancel(item.id)
            },
          },
        ],
      })
    } else if (item.state === 'completed') {
      const sizeText = formatDownloadBytes(item.totalBytes || item.receivedBytes)
      template.push({
        label: escapeMenuLabel(`${item.filename} — ${ctx.t('menus.downloads.completed')} (${sizeText})`),
        submenu: [
          {
            label: ctx.t('menus.downloads.openFile'),
            click: () => {
              void runtime.downloadManager.openFile(item.id)
            },
          },
          {
            label: ctx.t('menus.downloads.showInFolder'),
            click: () => {
              runtime.downloadManager.showInFolder(item.id)
            },
          },
        ],
      })
    } else {
      const stateLabel =
        item.state === 'cancelled'
          ? ctx.t('menus.downloads.cancelled')
          : ctx.t('menus.downloads.interrupted')
      template.push({
        label: escapeMenuLabel(`${item.filename} — ${stateLabel}`),
        enabled: false,
      })
    }
  }
  if (items.some((item) => item.state !== 'progressing')) {
    template.push(
      { type: 'separator' },
      {
        label: ctx.t('menus.downloads.clearFinished'),
        click: () => {
          runtime.downloadManager.clearFinished()
        },
      },
    )
  }
  return template
}

export function registerToolsIpc(ctx: IpcContext): void {
  /**
   * Management/write channels below are shell-only (main shell, inline tool panel view, detached
   * tool panel window) because only `shellPreload.ts` exposes them.
   *
   * Do NOT apply this to overlay-owned channels: `floatingBallOverlayPreload.ts`
   * (saveCurrentUrl / navigateSaved / getOverlaySnapshot / commitPosition / setInteractive /
   * context menu),
   * `bookmarkOverlayPreload.ts` (getState / activateIndex / hovered / context menu) and
   * `gamePreload.ts` (metrics / gesture pointer / input focus / mouse keymap) legitimately
   * arrive from non-shell webContents.
   */
  const requireShellSender = (sender: Electron.WebContents): void => {
    if (!ctx.isShellSender(sender)) throw new Error('Unauthorized IPC sender')
  }
  const isShellSender = (sender: Electron.WebContents): boolean => ctx.isShellSender(sender)

  ipcMain.handle(IPC_CHANNELS.GESTURE_GET_CONFIG, () => ctx.gestureManager.getConfig())
  ipcMain.handle(IPC_CHANNELS.GESTURE_UPDATE_CONFIG, (event, patch: Partial<GestureConfig>) => {
    requireShellSender(event.sender)
    return ctx.gestureManager.updateConfig(patch)
  })
  ipcMain.handle(IPC_CHANNELS.GESTURE_RESET_CONFIG, (event) => {
    requireShellSender(event.sender)
    return ctx.gestureManager.resetConfig()
  })
  ipcMain.on(IPC_CHANNELS.GESTURE_POINTER_EVENT, (event, phase: GesturePointerPhase) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) return
    const isMainGame = event.sender === runtime.windowManager.getAliveGameWebContents()
    const isCompanionGame = runtime.companionWindows.isAliveGameWebContents(event.sender)
    if (!isMainGame && !isCompanionGame) return
    // While GREE touch emulation is applied on this view, main-process `before-mouse-event`
    // owns right-button gesture tracking; ignore any renderer IPC to prevent duplicate events.
    if (runtime.isTouchEmulationAppliedForWebContents?.(event.sender)) return
    if (phase === 'down' || phase === 'move' || phase === 'up' || phase === 'cancel') {
      ctx.gestureManager.handlePointerEvent(
        phase,
        runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
      )
    }
  })

  ipcMain.handle(IPC_CHANNELS.BOOKMARK_GET_STATE, (event) => {
    return ctx.bookmarkManager.getOverlayStateBySender?.(event.sender) ?? ctx.bookmarkManager.getState()
  })
  ipcMain.handle(IPC_CHANNELS.BOOKMARK_UPDATE_CONFIG, (event, patch: Partial<BookmarkConfig>) => {
    requireShellSender(event.sender)
    return ctx.bookmarkManager.updateConfig(patch)
  })
  ipcMain.handle(IPC_CHANNELS.BOOKMARK_SET_LIST, (event, list: BookmarkItem[]) => {
    requireShellSender(event.sender)
    return ctx.bookmarkManager.setList(list)
  })
  ipcMain.handle(IPC_CHANNELS.BOOKMARK_RESET_DEFAULTS, (event) => {
    requireShellSender(event.sender)
    return ctx.bookmarkManager.resetDefaults({ preserveTopBar: true })
  })
  ipcMain.handle(IPC_CHANNELS.BOOKMARK_IMPORT_JSON, async (event) => {
    if (!isShellSender(event.sender)) {
      return { canceled: true, error: 'Unauthorized IPC sender' }
    }
    const win = ctx.resolveRuntime(event.sender)?.getMainWindow() ?? null
    const opts: Electron.OpenDialogOptions = {
      title: ctx.t('menus.importBookmarkTitle'),
      properties: ['openFile'],
      filters: [{ name: ctx.t('menus.jsonFilterName'), extensions: ['json'] }],
    }
    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true }
    }
    try {
      const MAX_IMPORT_BYTES = 10 * 1024 * 1024
      const stat = fs.statSync(result.filePaths[0])
      if (!stat.isFile() || stat.size > MAX_IMPORT_BYTES) {
        return {
          canceled: false,
          result: {
            ok: false,
            state: ctx.bookmarkManager.getState(),
            warnings: [],
            error: ctx.t('settings.dataManagement.errFileTooLarge'),
          },
        }
      }
      const content = fs.readFileSync(result.filePaths[0], 'utf8')
      return {
        canceled: false,
        result: ctx.bookmarkManager.importFromJsonText(content, { preserveTopBar: 'auto' }),
      }
    } catch (err) {
      return {
        canceled: false,
        result: {
          ok: false,
          state: ctx.bookmarkManager.getState(),
          warnings: [],
          error: err instanceof Error ? err.message : String(err),
        },
      }
    }
  })
  ipcMain.handle(IPC_CHANNELS.BOOKMARK_EXPORT_JSON, async (event) => {
    if (!isShellSender(event.sender)) {
      return { canceled: true, error: 'Unauthorized IPC sender' }
    }
    const win = ctx.resolveRuntime(event.sender)?.getMainWindow() ?? null
    const opts: Electron.SaveDialogOptions = {
      title: ctx.t('menus.exportBookmarkTitle'),
      defaultPath: 'GBF-Bookmark-Config.json',
      filters: [{ name: ctx.t('menus.jsonFilterName'), extensions: ['json'] }],
    }
    const result = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (result.canceled || !result.filePath) {
      return { canceled: true }
    }
    try {
      const payload = ctx.bookmarkManager.exportPayload()
      fs.writeFileSync(result.filePath, JSON.stringify(payload, null, 2), 'utf8')
      return { canceled: false, filePath: result.filePath }
    } catch (err) {
      return {
        canceled: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  })
  ipcMain.handle(IPC_CHANNELS.BOOKMARK_ACTIVATE_FROM_SHELL, (event, index: number) => {
    requireShellSender(event.sender)
    if (!Number.isInteger(index)) return { ok: false }
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return { ok: false }
    ctx.bookmarkManager.activateBookmarkByIndex(index, runtime.profileId)
    return { ok: true }
  })
  ipcMain.handle(IPC_CHANNELS.BOOKMARK_OPEN_IN_COMPANION_FROM_SHELL, (event, index: number) => {
    requireShellSender(event.sender)
    if (!Number.isInteger(index)) return { ok: false }
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return { ok: false }
    const ok = Boolean(ctx.bookmarkManager.openBookmarkInCompanion?.(index, runtime.profileId))
    return { ok }
  })
  ipcMain.handle(
    IPC_CHANNELS.BOOKMARK_REORDER_TOP_BAR,
    (event, fromIndex: number, toPosition: number) => {
      requireShellSender(event.sender)
      if (!Number.isInteger(fromIndex) || !Number.isInteger(toPosition)) {
        return ctx.bookmarkManager.getState()
      }
      return ctx.bookmarkManager.reorderTopBarBookmark(fromIndex, toPosition)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.BOOKMARK_OPEN_MANAGER,
    (event, target?: number | 'top-bar') => {
      requireShellSender(event.sender)
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime) return
      const safeTarget =
        target === 'top-bar' ||
        (typeof target === 'number' && Number.isInteger(target) && target >= 0)
          ? target
          : undefined
      runtime.windowManager.openBookmarkManager(safeTarget)
    },
  )
  ipcMain.on(IPC_CHANNELS.BOOKMARK_ACTIVATE_INDEX, (event, index: number) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsBookmarkOverlayWebContents(event.sender)) return
    ctx.bookmarkManager.activateBookmarkByIndex(
      index,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  ipcMain.on(IPC_CHANNELS.BOOKMARK_OPEN_IN_COMPANION, (event, index: number) => {
    if (!Number.isInteger(index)) return
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsBookmarkOverlayWebContents(event.sender)) return
    ctx.bookmarkManager.openBookmarkInCompanion?.(
      index,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  ipcMain.on(IPC_CHANNELS.BOOKMARK_SET_HOVERED_INDEX, (event, index: number | null) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsBookmarkOverlayWebContents(event.sender)) return
    ctx.bookmarkManager.setHoveredIndex(
      index,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  ipcMain.on(IPC_CHANNELS.BOOKMARK_OVERLAY_SET_INTERACTIVE, (event, interactive: boolean) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsBookmarkOverlayWebContents(event.sender)) return
    ctx.bookmarkManager.setOverlayInteractive(
      Boolean(interactive),
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  ipcMain.on(IPC_CHANNELS.BOOKMARK_OVERLAY_CONTEXT_MENU, (event, index: number | null) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsBookmarkOverlayWebContents(event.sender)) return
    ctx.bookmarkManager.showOverlayContextMenu(
      index,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  ipcMain.on(
    IPC_CHANNELS.BOOKMARK_HOVER_BIND_MOUSE,
    (event, payload: { index: number | null; keymap: string }) => {
      if (!payload || typeof payload !== 'object' || typeof payload.keymap !== 'string') return
      const runtime = ctx.resolveRuntime(event.sender)
      if (!runtime || !runtime.ownsBookmarkOverlayWebContents(event.sender)) return
      ctx.bookmarkManager.bindHoveredKeymap(
        payload.keymap,
        payload.index,
        runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
      )
    },
  )
  ipcMain.on(IPC_CHANNELS.BOOKMARK_MOUSE_INPUT, (event, payload: MouseButtonInput) => {
    if (!payload || typeof payload !== 'object' || typeof payload.button !== 'number') return
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) return
    const isMainGame = event.sender === runtime.windowManager.getAliveGameWebContents()
    const isCompanionGame = runtime.companionWindows.isAliveGameWebContents(event.sender)
    if (!isMainGame && !isCompanionGame) return
    const keyText = describeMouseButton(payload)
    if (!keyText) return
    const runtimeId = runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId
    if (!ctx.bookmarkManager.handleMouseKeymap(keyText, 'game', runtimeId)) {
      runtime.floatingBallManager.handleMouseKeymap?.(keyText, 'game', runtimeId)
    }
  })
  ipcMain.on(IPC_CHANNELS.GAME_RAID_ID_INPUT_CLICKED, (event) => {
    if (!ctx.appSettingsManager.getSettings().raidIdAutoPasteEnabled) return
    if (!ctx.isRaidIdGameSender(event.sender)) return
    void ctx.raidIdAutoPaster
      .tryPaste({
        target: event.sender,
        readClipboardText: () => clipboard.readText(),
        writeClipboardText: (text) => clipboard.writeText(text),
        canTrimClipboard: async () => isPlainTextOnlyClipboardItems(await clipboard.read()),
      })
      .catch(() => {})
  })
  ipcMain.on(IPC_CHANNELS.GAME_INPUT_FOCUS_CHANGED, (event, focused: boolean) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) return
    const isMainGame = event.sender === runtime.windowManager.getAliveGameWebContents()
    const isCompanionGame = runtime.companionWindows.isAliveGameWebContents(event.sender)
    if (!isMainGame && !isCompanionGame) return
    const runtimeId = runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId
    ctx.bookmarkManager.setGameInputFocused(Boolean(focused), runtimeId)
    runtime.floatingBallManager.setGameInputFocused?.(Boolean(focused), runtimeId)
    // macOS modifier glide shares this read-only signal so typing (raid ID, chat) can
    // never start a gesture. No extra IPC channel and no shell sender assertion.
    setModifierGestureInputFocused(runtimeId, Boolean(focused))
  })

  ipcMain.handle(IPC_CHANNELS.FLOATING_BALL_GET_STATE, (event) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    return runtime.floatingBallManager.getState()
  })
  ipcMain.handle(IPC_CHANNELS.FLOATING_BALL_GET_OVERLAY_SNAPSHOT, (event) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsFloatingBallOverlayWebContents(event.sender)) return null
    return runtime.floatingBallManager.getOverlaySnapshot(
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  ipcMain.handle(
    IPC_CHANNELS.FLOATING_BALL_UPDATE_CONFIG,
    (event, patch: FloatingBallConfigPatch) => {
      requireShellSender(event.sender)
      const runtime = ctx.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.floatingBallManager.updateConfig(patch)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.FLOATING_BALL_ADD_BALL,
    (event, input?: FloatingBallCreateInput) => {
      requireShellSender(event.sender)
      const runtime = ctx.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.floatingBallManager.addBall(input)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.FLOATING_BALL_UPDATE_BALL,
    (event, ballId: string, patch: FloatingBallItemPatch) => {
      requireShellSender(event.sender)
      const runtime = ctx.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.floatingBallManager.updateBall(ballId, patch)
    },
  )
  ipcMain.handle(IPC_CHANNELS.FLOATING_BALL_REMOVE_BALL, (event, ballId: string) => {
    requireShellSender(event.sender)
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    return runtime.floatingBallManager.removeBall(ballId)
  })
  ipcMain.handle(IPC_CHANNELS.FLOATING_BALL_SAVE_CURRENT_URL, (event, ballId: string) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    // Mirrors AGENTS.md: only the shell surfaces and the floating-ball overlay itself may
    // write a ball's saved URL — never the game view or another overlay.
    if (
      !ctx.isShellSender(event.sender) &&
      !runtime.ownsFloatingBallOverlayWebContents(event.sender)
    ) {
      throw new Error('Unauthorized IPC sender')
    }
    return runtime.floatingBallManager.saveCurrentUrl(
      ballId,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  ipcMain.handle(IPC_CHANNELS.FLOATING_BALL_NAVIGATE_SAVED, (event, ballId: string) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) return { ok: false, navigated: false, reason: 'noRuntime' }
    if (
      !ctx.isShellSender(event.sender) &&
      !runtime.ownsFloatingBallOverlayWebContents(event.sender)
    ) {
      throw new Error('Unauthorized IPC sender')
    }
    return runtime.floatingBallManager.navigateSaved(
      ballId,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  ipcMain.handle(IPC_CHANNELS.FLOATING_BALL_CLEAR_SAVED_URL, (event, ballId: string) => {
    requireShellSender(event.sender)
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    return runtime.floatingBallManager.clearSavedUrl(ballId)
  })
  ipcMain.handle(IPC_CHANNELS.FLOATING_BALL_RESET_POSITION, (event, ballId: string) => {
    requireShellSender(event.sender)
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    return runtime.floatingBallManager.resetPosition(ballId)
  })
  ipcMain.on(
    IPC_CHANNELS.FLOATING_BALL_COMMIT_POSITION,
    (event, ballId: string, position: FloatingBallPosition) => {
      const runtime = ctx.resolveRuntime(event.sender)
      if (!runtime || !runtime.ownsFloatingBallOverlayWebContents(event.sender)) return
      runtime.floatingBallManager.commitPosition(
        ballId,
        position,
        runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
      )
    },
  )
  ipcMain.on(IPC_CHANNELS.FLOATING_BALL_SET_INTERACTIVE, (event, interactive: boolean) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsFloatingBallOverlayWebContents(event.sender)) return
    runtime.floatingBallManager.setOverlayInteractive(
      Boolean(interactive),
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  ipcMain.on(IPC_CHANNELS.FLOATING_BALL_SET_INTERACTION_ACTIVE, (event, active: boolean) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsFloatingBallOverlayWebContents(event.sender)) return
    runtime.floatingBallManager.setOverlayInteractionActive(
      Boolean(active),
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  ipcMain.on(IPC_CHANNELS.FLOATING_BALL_CONTEXT_MENU, (event, ballId: string) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsFloatingBallOverlayWebContents(event.sender)) return
    runtime.floatingBallManager.showContextMenu(
      ballId,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  ipcMain.handle(
    IPC_CHANNELS.FLOATING_BALL_POPUP_TOOLBAR_CONTEXT_MENU,
    (event, ballId: string, anchorX?: number) => {
      requireShellSender(event.sender)
      const runtime = ctx.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      if (typeof ballId !== 'string' || !ballId) return
      const safeAnchorX =
        typeof anchorX === 'number' && Number.isFinite(anchorX) ? anchorX : undefined
      runtime.floatingBallManager.showContextMenu(ballId, runtime.profileId, {
        anchorX: safeAnchorX,
        fromToolbar: true,
      })
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.FLOATING_BALL_POPUP_TOOLBAR_OVERFLOW_MENU,
    (event, ballIds: string[], anchorX?: number) => {
      requireShellSender(event.sender)
      const runtime = ctx.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      const safeIds = Array.isArray(ballIds)
        ? ballIds.filter((id): id is string => typeof id === 'string')
        : []
      const safeAnchorX =
        typeof anchorX === 'number' && Number.isFinite(anchorX) ? anchorX : undefined
      runtime.floatingBallManager.showToolbarOverflowMenu(safeIds, runtime.profileId, {
        anchorX: safeAnchorX,
      })
    },
  )

  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_GET_LIST, (event) => {
    return ctx.resolveShellRuntime(event.sender)?.downloadManager.getDownloads() ?? []
  })
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_CANCEL, (event, id: string) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || typeof id !== 'string') return false
    return runtime.downloadManager.cancel(id)
  })
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_OPEN_FILE, async (event, id: string) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || typeof id !== 'string') return false
    return runtime.downloadManager.openFile(id)
  })
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_SHOW_IN_FOLDER, (event, id: string) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || typeof id !== 'string') return false
    return runtime.downloadManager.showInFolder(id)
  })
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_CLEAR_FINISHED, (event) => {
    return ctx.resolveShellRuntime(event.sender)?.downloadManager.clearFinished() ?? []
  })
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_POPUP_MENU, (event, anchorX?: number) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return
    const targetWin = ctx.resolveSenderWindow(event.sender, runtime)
    runtime.windowManager.popupToolbarMenu(
      buildDownloadsMenuTemplate(ctx, runtime),
      anchorX,
      undefined,
      targetWin,
    )
  })
}
