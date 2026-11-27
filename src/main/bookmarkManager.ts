import fs from 'node:fs'
import path from 'node:path'
import { Menu, type BrowserWindow, type Input, type MenuItemConstructorOptions, type Rectangle } from 'electron'
import {
  DEFAULT_BOOKMARK_CONFIG,
  DEFAULT_BOOKMARK_LIST,
  describeKeyboardKey,
  resolveBookmarkNavigationUrl,
  sanitizeBookmarkConfig,
  sanitizeBookmarkItem,
  sanitizeBookmarkState,
  sortBookmarkList,
  type BookmarkConfig,
  type BookmarkExportPayload,
  type BookmarkImportResult,
  type BookmarkItem,
  type BookmarkState,
} from '@shared/bookmarks'
import type { BookmarkOverlay } from './bookmarkOverlay'

export interface BookmarkActionHandlers {
  getMainWindow: () => BrowserWindow | null
  getOverlayBounds: () => Rectangle | null
  shouldShowOverlay: () => boolean
  getCurrentGameUrl: () => string
  navigate: (url: string) => void
  goBack: () => void
  goForward: () => void
  reload: () => void
  openBookmarkManager: (editIndex?: number) => void
  onStateChanged?: (state: BookmarkState) => void
}

export class BookmarkManager {
  private readonly storePath: string
  private readonly overlay: BookmarkOverlay
  private readonly handlers: BookmarkActionHandlers
  private state: BookmarkState
  private hoveredBookmarkIndex: number | null = null
  private gameInputFocused = false
  private backForwardTimer: NodeJS.Timeout | null = null

  constructor(options: {
    userDataDir: string
    overlay: BookmarkOverlay
    handlers: BookmarkActionHandlers
  }) {
    this.storePath = path.join(options.userDataDir, 'bookmarks.json')
    this.overlay = options.overlay
    this.handlers = options.handlers
    this.state = this.loadState()
  }

  private loadState(): BookmarkState {
    try {
      if (fs.existsSync(this.storePath)) {
        const raw = JSON.parse(fs.readFileSync(this.storePath, 'utf8')) as unknown
        return sanitizeBookmarkState(raw, { fallbackToDefaultsOnEmpty: true })
      }
    } catch {
      // Ignore corrupt bookmarks file
    }
    return {
      list: DEFAULT_BOOKMARK_LIST.map((item) => ({ ...item })),
      config: { ...DEFAULT_BOOKMARK_CONFIG },
    }
  }

  private saveState(): void {
    try {
      fs.writeFileSync(this.storePath, JSON.stringify(this.state, null, 2), 'utf8')
    } catch {
      // Ignore write error
    }
  }

  private cloneState(): BookmarkState {
    return {
      list: this.state.list.map((item) => ({ ...item })),
      config: { ...this.state.config },
    }
  }

  private broadcastState(): void {
    const next = this.cloneState()
    this.syncOverlay()
    this.handlers.onStateChanged?.(next)
  }

  getState(): BookmarkState {
    return this.cloneState()
  }

  updateConfig(patch: Partial<BookmarkConfig>): BookmarkState {
    const nextConfig = sanitizeBookmarkConfig({
      ...this.state.config,
      ...patch,
    })
    this.state = {
      list: this.state.list.map((item) => ({ ...item })),
      config: nextConfig,
    }
    this.saveState()
    this.broadcastState()
    return this.getState()
  }

  setList(rawList: readonly BookmarkItem[]): BookmarkState {
    const sanitized: BookmarkItem[] = []
    for (const item of rawList) {
      const next = sanitizeBookmarkItem(item)
      if (next) sanitized.push(next)
    }
    this.state = {
      list: sortBookmarkList(sanitized),
      config: { ...this.state.config },
    }
    this.hoveredBookmarkIndex = null
    this.saveState()
    this.broadcastState()
    return this.getState()
  }

  resetDefaults(): BookmarkState {
    this.state = {
      list: DEFAULT_BOOKMARK_LIST.map((item) => ({ ...item })),
      config: { ...DEFAULT_BOOKMARK_CONFIG },
    }
    this.hoveredBookmarkIndex = null
    this.saveState()
    this.broadcastState()
    return this.getState()
  }

  importFromJsonText(jsonText: string): BookmarkImportResult {
    try {
      const parsed = JSON.parse(jsonText) as unknown
      if (!parsed || typeof parsed !== 'object') {
        return {
          ok: false,
          state: this.getState(),
          warnings: [],
          error: '导入文件格式无效：根节点必须是 JSON 对象',
        }
      }
      const rec = parsed as Record<string, unknown>
      const hasList = Array.isArray(rec.list) || Array.isArray(rec.data)
      if (!hasList) {
        return {
          ok: false,
          state: this.getState(),
          warnings: [],
          error: '导入文件缺少有效的书签数组（data 或 list）',
        }
      }

      const warnings: string[] = []
      const nextState = sanitizeBookmarkState(parsed, {
        fallbackToDefaultsOnEmpty: false,
        warnings,
      })

      this.state = nextState
      this.hoveredBookmarkIndex = null
      this.saveState()
      this.broadcastState()

      return {
        ok: true,
        state: this.getState(),
        warnings,
      }
    } catch (err) {
      return {
        ok: false,
        state: this.getState(),
        warnings: [],
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  exportPayload(): BookmarkExportPayload {
    const snapshot = this.cloneState()
    return {
      data: snapshot.list,
      config: snapshot.config,
    }
  }

  syncOverlay(): void {
    const visible = this.state.config.enabled && this.handlers.shouldShowOverlay()
    const clipBounds = visible ? this.handlers.getOverlayBounds() : null
    this.overlay.syncLayout({
      visible,
      clipBounds,
      state: this.cloneState(),
    })
  }

  setOverlayInteractive(interactive: boolean): void {
    this.overlay.setInteractive(interactive)
  }

  setHoveredIndex(index: number | null): void {
    if (index === null || !Number.isInteger(index) || index < 0 || index >= this.state.list.length) {
      this.hoveredBookmarkIndex = null
      return
    }
    this.hoveredBookmarkIndex = index
  }

  setGameInputFocused(focused: boolean): void {
    this.gameInputFocused = focused
  }

  activateBookmarkByIndex(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.state.list.length) {
      return
    }
    const item = this.state.list[index]
    if (!item) return
    this.activateBookmarkItem(item)
  }

  private activateBookmarkItem(item: BookmarkItem): void {
    const currentUrl = this.handlers.getCurrentGameUrl()
    const resolved = resolveBookmarkNavigationUrl(item.url, currentUrl)
    if (!resolved) return

    if (resolved.kind === 'action') {
      switch (resolved.action) {
        case 'reload':
          this.handlers.reload()
          break
        case 'back':
          this.handlers.goBack()
          break
        case 'forward':
          this.handlers.goForward()
          break
        case 'back&forward':
          this.handlers.goBack()
          if (this.backForwardTimer) {
            clearTimeout(this.backForwardTimer)
          }
          this.backForwardTimer = setTimeout(() => {
            this.backForwardTimer = null
            this.handlers.goForward()
          }, 100)
          break
        case 'none':
          break
      }
      return
    }

    if (resolved.url === currentUrl) {
      return
    }
    this.handlers.navigate(resolved.url)
  }

  handleBeforeInputEvent(input: Input, source: 'game' | 'shell'): boolean {
    if (input.type !== 'keyDown' || input.isAutoRepeat) {
      return false
    }

    const keyText = describeKeyboardKey({
      key: input.key,
      code: input.code,
      ctrlKey: input.control,
      altKey: input.alt,
      shiftKey: input.shift,
      metaKey: input.meta,
    })
    if (!keyText) return false

    if (this.state.config.hoverBindEnabled && this.hoveredBookmarkIndex !== null) {
      const targetIndex = this.hoveredBookmarkIndex
      const target = this.state.list[targetIndex]
      if (target) {
        this.state.list[targetIndex] = { ...target, keymap: keyText }
        this.saveState()
        this.broadcastState()
        return true
      }
    }

    if (source !== 'game' || !this.state.config.keymapEnabled || this.gameInputFocused) {
      return false
    }

    const matched = this.state.list.find(
      (item) => item.keymap === keyText && item.url && item.url !== 'none',
    )
    if (!matched) {
      return false
    }

    this.activateBookmarkItem(matched)
    return true
  }

  showOverlayContextMenu(index: number | null): void {
    const win = this.handlers.getMainWindow()
    if (!win || win.isDestroyed()) return

    const hasValidItem =
      index !== null && Number.isInteger(index) && index >= 0 && index < this.state.list.length
    const targetItem = hasValidItem ? this.state.list[index] : null

    const template: MenuItemConstructorOptions[] = [
      {
        label: '管理书签与外观设置...',
        click: () => this.handlers.openBookmarkManager(),
      },
    ]

    if (targetItem) {
      template.push({
        label: `编辑「${targetItem.name}」...`,
        click: () => this.handlers.openBookmarkManager(index ?? undefined),
      })
    }

    template.push(
      { type: 'separator' },
      {
        label: '启用书签快捷键',
        type: 'checkbox',
        checked: this.state.config.keymapEnabled,
        click: () => {
          this.updateConfig({ keymapEnabled: !this.state.config.keymapEnabled })
        },
      },
      {
        label: '悬停书签直接绑定按键',
        type: 'checkbox',
        checked: this.state.config.hoverBindEnabled,
        click: () => {
          this.updateConfig({ hoverBindEnabled: !this.state.config.hoverBindEnabled })
        },
      },
      { type: 'separator' },
      {
        label: '隐藏悬浮书签栏',
        click: () => {
          this.updateConfig({ enabled: false })
        },
      },
    )

    Menu.buildFromTemplate(template).popup({ window: win })
  }

  dispose(): void {
    if (this.backForwardTimer) {
      clearTimeout(this.backForwardTimer)
      this.backForwardTimer = null
    }
    this.hoveredBookmarkIndex = null
  }
}
