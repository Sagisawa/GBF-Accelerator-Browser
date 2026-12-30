import fs from 'node:fs'
import { clipboard, dialog, type MenuItemConstructorOptions } from 'electron'
import { hasGifSignature } from '@shared/imageHeaderBytes'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import { describeMouseButton } from '@shared/bookmarks'
import { formatDownloadBytes } from '@shared/downloads'
import { FLOATING_BALL_ICON_IMAGE_UPLOAD_MAX_BYTES } from '@shared/floatingBall'
import { setModifierGestureInputFocused } from '../macModifierGesture'
import type { ProfileRuntime } from '../profileRuntime'
import { isPlainTextOnlyClipboardItems } from '../raidIdAutoPaste'
import { createToolbarMenuIconHelpers } from '../toolbarMenuIcons'
import type { IpcContext } from './context'
import { handleTypedIpc, onTypedIpc } from './typedRegister'

/** Electron menus treat `&` as a mnemonic marker; user file names must be escaped. */
function escapeMenuLabel(value: string): string {
  return value.replace(/&/g, '&&')
}

export function buildDownloadsMenuTemplate(
  ctx: IpcContext,
  runtime: ProfileRuntime,
): MenuItemConstructorOptions[] {
  const { menuIcon } = createToolbarMenuIconHelpers(ctx.appSettingsManager?.getSettings?.()?.theme)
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
        ...menuIcon('download', 'accent'),
        submenu: [
          {
            label: ctx.t('menus.downloads.cancelDownload'),
            ...menuIcon('x-circle', 'warning'),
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
        ...menuIcon('check-circle', 'success'),
        submenu: [
          {
            label: ctx.t('menus.downloads.openFile'),
            ...menuIcon('external-window'),
            click: () => {
              void runtime.downloadManager.openFile(item.id)
            },
          },
          {
            label: ctx.t('menus.downloads.showInFolder'),
            ...menuIcon('folder-open'),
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
        ...menuIcon('alert-circle'),
        enabled: false,
      })
    }
  }
  if (items.some((item) => item.state !== 'progressing')) {
    template.push(
      { type: 'separator' },
      {
        label: ctx.t('menus.downloads.clearFinished'),
        ...menuIcon('trash'),
        click: () => {
          runtime.downloadManager.clearFinished()
        },
      },
    )
  }
  return template
}

export function registerToolsIpc(ctx: IpcContext): void {
  handleTypedIpc(ctx, IPC_CHANNELS.GESTURE_GET_CONFIG, () => ctx.gestureManager.getConfig())
  handleTypedIpc(ctx, IPC_CHANNELS.GESTURE_UPDATE_CONFIG, (_event, patch) =>
    ctx.gestureManager.updateConfig(patch),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.GESTURE_RESET_CONFIG, () => ctx.gestureManager.resetConfig())
  onTypedIpc(ctx, IPC_CHANNELS.GESTURE_POINTER_EVENT, (event, phase) => {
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

  handleTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_GET_STATE, (event) => {
    return ctx.bookmarkManager.getOverlayStateBySender?.(event.sender) ?? ctx.bookmarkManager.getState()
  })
  handleTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_UPDATE_CONFIG, (_event, patch) =>
    ctx.bookmarkManager.updateConfig(patch),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_SET_LIST, (_event, list) =>
    ctx.bookmarkManager.setList(list),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_RESET_DEFAULTS, () =>
    ctx.bookmarkManager.resetDefaults({ preserveTopBar: true }),
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.BOOKMARK_IMPORT_JSON,
    async (event) => {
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
    },
    { unauthorizedReturn: () => ({ canceled: true, error: 'Unauthorized IPC sender' }) },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.BOOKMARK_EXPORT_JSON,
    async (event) => {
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
    },
    { unauthorizedReturn: () => ({ canceled: true, error: 'Unauthorized IPC sender' }) },
  )
  handleTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_ACTIVATE_FROM_SHELL, (event, index) => {
    if (!Number.isInteger(index)) return { ok: false }
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return { ok: false }
    ctx.bookmarkManager.activateBookmarkByIndex(index, runtime.profileId)
    return { ok: true }
  })
  handleTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_OPEN_IN_COMPANION_FROM_SHELL, (event, index) => {
    if (!Number.isInteger(index)) return { ok: false }
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return { ok: false }
    const ok = Boolean(ctx.bookmarkManager.openBookmarkInCompanion?.(index, runtime.profileId))
    return { ok }
  })
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.BOOKMARK_REORDER_TOP_BAR,
    (_event, fromIndex, toPosition) => {
      if (!Number.isInteger(fromIndex) || !Number.isInteger(toPosition)) {
        return ctx.bookmarkManager.getState()
      }
      return ctx.bookmarkManager.reorderTopBarBookmark(fromIndex, toPosition)
    },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.BOOKMARK_OPEN_MANAGER,
    (event, target) => {
      // Policy is `'push'` because main also emits this channel; enforce shell auth here.
      if (!ctx.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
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
  onTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_ACTIVATE_INDEX, (event, index) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsGameSurfaceOverlayWebContents(event.sender)) return
    ctx.bookmarkManager.activateBookmarkByIndex(
      index,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  onTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_OPEN_IN_COMPANION, (event, index) => {
    if (!Number.isInteger(index)) return
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsGameSurfaceOverlayWebContents(event.sender)) return
    ctx.bookmarkManager.openBookmarkInCompanion?.(
      index,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  onTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_SET_HOVERED_INDEX, (event, index) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsGameSurfaceOverlayWebContents(event.sender)) return
    ctx.bookmarkManager.setHoveredIndex(
      index,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  onTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_OVERLAY_SET_INTERACTIVE, (event, interactive) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsGameSurfaceOverlayWebContents(event.sender)) return
    ctx.bookmarkManager.setOverlayInteractive(
      Boolean(interactive),
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  onTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_OVERLAY_CONTEXT_MENU, (event, index) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsGameSurfaceOverlayWebContents(event.sender)) return
    ctx.bookmarkManager.showOverlayContextMenu(
      index,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  onTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_HOVER_BIND_MOUSE, (event, payload) => {
    if (!payload || typeof payload !== 'object' || typeof payload.keymap !== 'string') return
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsGameSurfaceOverlayWebContents(event.sender)) return
    ctx.bookmarkManager.bindHoveredKeymap(
      payload.keymap,
      payload.index,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  onTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_MOUSE_INPUT, (event, payload) => {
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
  onTypedIpc(ctx, IPC_CHANNELS.GAME_RAID_ID_INPUT_CLICKED, (event) => {
    const raidAutoPasteEnabled =
      ctx.appSettingsManager.getSetting?.('raidIdAutoPasteEnabled') ??
      ctx.appSettingsManager.getSettings().raidIdAutoPasteEnabled
    if (!raidAutoPasteEnabled) return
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
  onTypedIpc(ctx, IPC_CHANNELS.GAME_INPUT_FOCUS_CHANGED, (event, focused) => {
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

  handleTypedIpc(ctx, IPC_CHANNELS.FLOATING_BALL_GET_STATE, (event) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    return runtime.floatingBallManager.getState()
  })
  handleTypedIpc(ctx, IPC_CHANNELS.FLOATING_BALL_GET_OVERLAY_SNAPSHOT, (event) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsGameSurfaceOverlayWebContents(event.sender)) return null
    return runtime.floatingBallManager.getOverlaySnapshot(
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  handleTypedIpc(ctx, IPC_CHANNELS.FLOATING_BALL_UPDATE_CONFIG, (event, patch) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    return runtime.floatingBallManager.updateConfig(patch)
  })
  handleTypedIpc(ctx, IPC_CHANNELS.FLOATING_BALL_ADD_BALL, (event, input) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    return runtime.floatingBallManager.addBall(input)
  })
  handleTypedIpc(ctx, IPC_CHANNELS.FLOATING_BALL_UPDATE_BALL, (event, ballId, patch) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    return runtime.floatingBallManager.updateBall(ballId, patch)
  })
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.FLOATING_BALL_SET_ICON_IMAGE,
    (event, ballId, imageBytes, options) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      if (typeof ballId !== 'string' || !ballId.trim()) {
        return { ok: false, state: runtime.floatingBallManager.getState(), errorCode: 'notFound' }
      }
      if (!(imageBytes instanceof Uint8Array) || imageBytes.byteLength === 0) {
        return {
          ok: false,
          state: runtime.floatingBallManager.getState(),
          errorCode: 'invalidImage',
        }
      }
      if (imageBytes.byteLength > FLOATING_BALL_ICON_IMAGE_UPLOAD_MAX_BYTES) {
        return {
          ok: false,
          state: runtime.floatingBallManager.getState(),
          errorCode: hasGifSignature(imageBytes) ? 'gifLimitExceeded' : 'tooLarge',
        }
      }
      const preserveAspect = Boolean(
        options && typeof options === 'object' && options.preserveAspect === true,
      )
      if (preserveAspect) {
        return runtime.floatingBallManager.setBallIconImage(ballId, imageBytes, {
          preserveAspect: true,
        })
      }
      return runtime.floatingBallManager.setBallIconImage(ballId, imageBytes)
    },
  )
  handleTypedIpc(ctx, IPC_CHANNELS.FLOATING_BALL_REMOVE_BALL, (event, ballId) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    return runtime.floatingBallManager.removeBall(ballId)
  })
  handleTypedIpc(ctx, IPC_CHANNELS.FLOATING_BALL_SAVE_CURRENT_URL, (event, ballId) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    // Mirrors AGENTS.md: only the shell surfaces and the game-surface overlay itself may
    // write a ball's saved URL — never the game view or another overlay.
    if (
      !ctx.isShellSender(event.sender) &&
      !runtime.ownsGameSurfaceOverlayWebContents(event.sender)
    ) {
      throw new Error('Unauthorized IPC sender')
    }
    return runtime.floatingBallManager.saveCurrentUrl(
      ballId,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  handleTypedIpc(ctx, IPC_CHANNELS.FLOATING_BALL_NAVIGATE_SAVED, (event, ballId) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) return { ok: false, navigated: false, reason: 'noRuntime' }
    if (
      !ctx.isShellSender(event.sender) &&
      !runtime.ownsGameSurfaceOverlayWebContents(event.sender)
    ) {
      throw new Error('Unauthorized IPC sender')
    }
    return runtime.floatingBallManager.navigateSaved(
      ballId,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  handleTypedIpc(ctx, IPC_CHANNELS.FLOATING_BALL_CLEAR_SAVED_URL, (event, ballId) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    return runtime.floatingBallManager.clearSavedUrl(ballId)
  })
  handleTypedIpc(ctx, IPC_CHANNELS.FLOATING_BALL_RESET_POSITION, (event, ballId) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    return runtime.floatingBallManager.resetPosition(ballId)
  })
  onTypedIpc(ctx, IPC_CHANNELS.FLOATING_BALL_COMMIT_POSITION, (event, ballId, position) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsGameSurfaceOverlayWebContents(event.sender)) return
    runtime.floatingBallManager.commitPosition(
      ballId,
      position,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  onTypedIpc(ctx, IPC_CHANNELS.FLOATING_BALL_SET_INTERACTIVE, (event, interactive) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsGameSurfaceOverlayWebContents(event.sender)) return
    runtime.floatingBallManager.setOverlayInteractive(
      Boolean(interactive),
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  onTypedIpc(ctx, IPC_CHANNELS.FLOATING_BALL_SET_INTERACTION_ACTIVE, (event, active) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsGameSurfaceOverlayWebContents(event.sender)) return
    runtime.floatingBallManager.setOverlayInteractionActive(
      Boolean(active),
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  onTypedIpc(ctx, IPC_CHANNELS.FLOATING_BALL_CONTEXT_MENU, (event, ballId) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.ownsGameSurfaceOverlayWebContents(event.sender)) return
    runtime.floatingBallManager.showContextMenu(
      ballId,
      runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
    )
  })
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.FLOATING_BALL_POPUP_TOOLBAR_CONTEXT_MENU,
    (event, ballId, anchorX) => {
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
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.FLOATING_BALL_POPUP_TOOLBAR_OVERFLOW_MENU,
    (event, ballIds, anchorX) => {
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

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.DOWNLOADS_GET_LIST,
    (event) => ctx.resolveShellRuntime(event.sender)?.downloadManager.getDownloads() ?? [],
    { unauthorizedReturn: () => [] },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.DOWNLOADS_CANCEL,
    (event, id) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime || typeof id !== 'string') return false
      return runtime.downloadManager.cancel(id)
    },
    { unauthorizedReturn: () => false },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.DOWNLOADS_OPEN_FILE,
    async (event, id) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime || typeof id !== 'string') return false
      return runtime.downloadManager.openFile(id)
    },
    { unauthorizedReturn: () => false },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.DOWNLOADS_SHOW_IN_FOLDER,
    (event, id) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime || typeof id !== 'string') return false
      return runtime.downloadManager.showInFolder(id)
    },
    { unauthorizedReturn: () => false },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.DOWNLOADS_CLEAR_FINISHED,
    (event) => ctx.resolveShellRuntime(event.sender)?.downloadManager.clearFinished() ?? [],
    { unauthorizedReturn: () => [] },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.DOWNLOADS_POPUP_MENU,
    (event, anchorX) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime) return
      const targetWin = ctx.resolveSenderWindow(event.sender, runtime)
      runtime.windowManager.popupToolbarMenu(
        buildDownloadsMenuTemplate(ctx, runtime),
        anchorX,
        undefined,
        targetWin,
      )
    },
    { unauthorizedReturn: () => undefined },
  )
}
