import path from 'node:path'
import {
  Menu,
  type BaseWindow,
  type Input,
  type MenuItemConstructorOptions,
  type MouseInputEvent,
  type Rectangle,
  type WebContents,
} from 'electron'
import {
  allocateAppendedTopBookmarkIndex,
  allocateBookmarkId,
  assignBookmarkKeymap,
  BOOKMARK_PRESET_COLORS,
  buildDefaultBookmarkNameForUrl,
  computeBookmarkEffectiveScale,
  deduplicateBookmarkIds,
  deduplicateBookmarkKeymaps,
  DEFAULT_BOOKMARK_CONFIG,
  describeKeyboardKey,
  describeMouseButton,
  ensureBookmarkIds,
  extractBookmarkUrlFromPageUrl,
  getDefaultBookmarkList,
  hasNonReloadBookmarkKeymap,
  isBookmarkShownInTopBar,
  isTopBarOrderCustomized,
  isUnsupportedMouseKeymap,
  localizeDefaultBookmarks,
  moveTopBarBookmarkInState,
  pruneTopBarOrder,
  reorderTopBarBookmarkList,
  resolveBookmarkNavigationUrl,
  sanitizeBookmarkConfig,
  sanitizeBookmarkItem,
  sanitizeBookmarkState,
  setBookmarkTopBarVisibleInState,
  shouldOpenExternalBookmarkInCompanion,
  sortBookmarkList,
  type BookmarkConfig,
  type BookmarkExportPayload,
  type BookmarkImportResult,
  type BookmarkItem,
  type BookmarkOverlayState,
  type BookmarkState,
  type TopBarMoveDirection,
} from '@shared/bookmarks'
import { isExternalBrowsingUrl } from '@shared/addressBar'
import { translate } from '@shared/i18n'
import { DEFAULT_GAME_ENTRY, type AppLanguage, type GameEntryId } from '@shared/types'
import {
  AtomicJsonWriter,
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  type CorruptJsonFileReport,
} from './atomicFile'
import type { BookmarkOverlay } from './bookmarkOverlay'

export interface BookmarkActionHandlers {
  getMainWindow: () => BaseWindow | null
  getOverlayBounds: () => Rectangle | null
  shouldShowOverlay: () => boolean
  getGameScale?: () => number
  getCurrentGameUrl: () => string
  getFallbackGameEntry?: () => GameEntryId
  navigate: (url: string) => void
  goBack: () => void
  goForward: () => void
  reload: () => void
  openBookmarkManager: (editIndex?: number) => void
  openInCompanionWindow?: (url: string) => void
  onStateChanged?: (state: BookmarkState) => void
}

type SuppressedMouseButtonKey = 'middle' | 'back' | 'forward'
type MouseBaseKey = '鼠标中键' | '鼠标侧键1' | '鼠标侧键2'

const MOUSE_UP_SUPPRESS_TTL_MS = 10_000

function mapBeforeMouseButton(
  button: string | undefined,
): { mouseButtonKey: SuppressedMouseButtonKey; buttonCode: 1 | 3 | 4; baseKey: MouseBaseKey } | null {
  switch (button) {
    case 'middle':
      return { mouseButtonKey: 'middle', buttonCode: 1, baseKey: '鼠标中键' }
    case 'back':
      return { mouseButtonKey: 'back', buttonCode: 3, baseKey: '鼠标侧键1' }
    case 'forward':
      return { mouseButtonKey: 'forward', buttonCode: 4, baseKey: '鼠标侧键2' }
    default:
      return null
  }
}

function mapKeyTextToMouseButtonKey(keyText: string): SuppressedMouseButtonKey | null {
  if (keyText === '鼠标中键' || keyText.endsWith('+鼠标中键')) return 'middle'
  if (keyText === '鼠标侧键1' || keyText.endsWith('+鼠标侧键1')) return 'back'
  if (keyText === '鼠标侧键2' || keyText.endsWith('+鼠标侧键2')) return 'forward'
  return null
}

interface RuntimeBookmarkContext {
  runtimeId: string
  overlay: BookmarkOverlay
  handlers: BookmarkActionHandlers
  hoveredBookmarkIndex: number | null
  gameInputFocused: boolean
  backForwardTimer: NodeJS.Timeout | null
  lastMouseTrigger: { keyText: string; at: number } | null
  suppressedMouseButtons: Map<SuppressedMouseButtonKey, number>
}

export class BookmarkManager {
  private readonly storePath: string
  private readonly writer: AtomicJsonWriter<BookmarkState>
  private readonly runtimes = new Map<string, RuntimeBookmarkContext>()
  private readonly globalOnStateChanged?: (state: BookmarkState) => void
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void
  private readonly getLanguage: () => AppLanguage
  private state: BookmarkState

  constructor(options: {
    userDataDir: string
    overlay?: BookmarkOverlay
    handlers?: BookmarkActionHandlers
    onStateChanged?: (state: BookmarkState) => void
    getLanguage?: () => AppLanguage
    persistDebounceMs?: number
    onCorruptStorage?: (report: CorruptJsonFileReport) => void
  }) {
    this.storePath = path.join(options.userDataDir, 'bookmarks.json')
    this.writer = new AtomicJsonWriter<BookmarkState>(this.storePath, {
      debounceMs: options.persistDebounceMs ?? 150,
    })
    this.globalOnStateChanged = options.onStateChanged
    this.getLanguage = options.getLanguage ?? (() => 'zh')
    this.onCorruptStorage = options.onCorruptStorage
    this.state = this.loadState()
    if (options.overlay && options.handlers) {
      this.registerRuntime('default', options.overlay, options.handlers)
    }
  }

  registerRuntime(
    runtimeId: string,
    overlay: BookmarkOverlay,
    handlers: BookmarkActionHandlers,
  ): void {
    const existing = this.runtimes.get(runtimeId)
    if (existing?.backForwardTimer) {
      clearTimeout(existing.backForwardTimer)
    }
    this.runtimes.set(runtimeId, {
      runtimeId,
      overlay,
      handlers,
      hoveredBookmarkIndex: null,
      gameInputFocused: false,
      backForwardTimer: null,
      lastMouseTrigger: null,
      suppressedMouseButtons: new Map(),
    })
    this.syncOverlay(runtimeId)
  }

  unregisterRuntime(runtimeId: string): void {
    const ctx = this.runtimes.get(runtimeId)
    if (!ctx) return
    if (ctx.backForwardTimer) {
      clearTimeout(ctx.backForwardTimer)
      ctx.backForwardTimer = null
    }
    ctx.suppressedMouseButtons.clear()
    this.runtimes.delete(runtimeId)
  }

  private resolveContext(runtimeId?: string): RuntimeBookmarkContext | null {
    if (runtimeId) {
      return this.runtimes.get(runtimeId) ?? null
    }
    return this.runtimes.get('default') ?? this.runtimes.values().next().value ?? null
  }

  private loadState(): BookmarkState {
    const language = this.getLanguage()
    const result = readJsonFileWithQuarantine(this.storePath, { isValid: isPlainJsonObject })
    if (result.status === 'corrupt') {
      this.onCorruptStorage?.(result.report)
    } else if (result.status === 'ok') {
      try {
        return sanitizeBookmarkState(result.value, {
          fallbackToDefaultsOnEmpty: true,
          language,
        })
      } catch {
        // Ignore unserializable bookmark payloads
      }
    }
    return {
      list: getDefaultBookmarkList(language),
      config: { ...DEFAULT_BOOKMARK_CONFIG },
    }
  }

  private saveState(force = false): void {
    this.writer.schedule(() => this.state, force ? { force: true } : undefined)
  }

  flush(): void {
    this.writer.flush()
  }

  private cloneState(): BookmarkState {
    return {
      list: this.state.list.map((item) => ({ ...item })),
      config: {
        ...this.state.config,
        ...(this.state.config.topBarOrder
          ? { topBarOrder: [...this.state.config.topBarOrder] }
          : {}),
      },
    }
  }

  private broadcastState(): void {
    const next = this.cloneState()
    this.syncOverlay()
    this.globalOnStateChanged?.(next)
    for (const ctx of this.runtimes.values()) {
      ctx.handlers.onStateChanged?.(this.cloneState())
    }
  }

  getState(): BookmarkState {
    return this.cloneState()
  }

  /**
   * Returns the full overlay payload (`effectiveScale` + `language`) when `sender` belongs to
   * a registered `BookmarkOverlay`, so its initial `getState()` pull renders with the exact
   * live scale and locale instead of briefly flashing constructor defaults (`zh` / `1x`).
   */
  getOverlayStateBySender(sender: WebContents): BookmarkOverlayState | null {
    for (const ctx of this.runtimes.values()) {
      if (!ctx.overlay.ownsWebContents(sender)) continue
      const gameScale = ctx.handlers.getGameScale?.() ?? 1
      return {
        ...this.cloneState(),
        effectiveScale: computeBookmarkEffectiveScale(this.state.config, gameScale),
        language: this.getLanguage(),
      }
    }
    return null
  }

  updateConfig(patch: Partial<BookmarkConfig>): BookmarkState {
    const rawConfig = sanitizeBookmarkConfig({
      ...this.state.config,
      ...patch,
    })
    const prunedOrder = pruneTopBarOrder(this.state.list, rawConfig.topBarOrder)
    const nextOrder =
      prunedOrder && isTopBarOrderCustomized(this.state.list, prunedOrder) ? prunedOrder : undefined
    const nextConfig: BookmarkConfig = nextOrder
      ? { ...rawConfig, topBarOrder: nextOrder }
      : (() => {
          const cleaned = { ...rawConfig }
          delete cleaned.topBarOrder
          return cleaned
        })()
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
    const nextList = deduplicateBookmarkIds(deduplicateBookmarkKeymaps(sortBookmarkList(sanitized)))
    const prunedOrder = pruneTopBarOrder(nextList, this.state.config.topBarOrder)
    const nextOrder =
      prunedOrder && isTopBarOrderCustomized(nextList, prunedOrder) ? prunedOrder : undefined
    const nextConfig: BookmarkConfig = { ...this.state.config }
    if (nextOrder) {
      nextConfig.topBarOrder = nextOrder
    } else {
      delete nextConfig.topBarOrder
    }
    this.state = {
      list: nextList,
      config: nextConfig,
    }
    for (const ctx of this.runtimes.values()) {
      ctx.hoveredBookmarkIndex = null
    }
    this.saveState(true)
    this.broadcastState()
    return this.getState()
  }

  reorderTopBarBookmark(fromOriginalIndex: number, toTopBarPosition: number): BookmarkState {
    this.state = reorderTopBarBookmarkList(this.state, fromOriginalIndex, toTopBarPosition)
    this.saveState(true)
    this.broadcastState()
    return this.getState()
  }

  moveTopBarBookmark(originalIndex: number, direction: TopBarMoveDirection): BookmarkState {
    this.state = moveTopBarBookmarkInState(this.state, originalIndex, direction)
    this.saveState(true)
    this.broadcastState()
    return this.getState()
  }

  setBookmarkTopBarVisible(originalIndex: number, visible: boolean): BookmarkState {
    this.state = setBookmarkTopBarVisibleInState(this.state, originalIndex, visible)
    this.saveState(true)
    this.broadcastState()
    return this.getState()
  }

  resetTopBarOrder(): BookmarkState {
    return this.updateConfig({ topBarOrder: [] })
  }

  addCurrentPageToTopBar(runtimeId?: string): BookmarkState | null {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return null
    const bookmarkUrl = extractBookmarkUrlFromPageUrl(ctx.handlers.getCurrentGameUrl())
    if (!bookmarkUrl || bookmarkUrl === 'none') return null

    if (
      this.state.list.some((item) => item.url === bookmarkUrl && isBookmarkShownInTopBar(item))
    ) {
      return this.getState()
    }

    const existingHiddenIdx = this.state.list.findIndex(
      (item) => item.url === bookmarkUrl && !isBookmarkShownInTopBar(item),
    )
    if (existingHiddenIdx !== -1) {
      return this.setBookmarkTopBarVisible(existingHiddenIdx, true)
    }

    const listWithIds = ensureBookmarkIds(this.state.list)
    const nextIdx = allocateAppendedTopBookmarkIndex(listWithIds)
    const newId = allocateBookmarkId(listWithIds)
    const color = BOOKMARK_PRESET_COLORS[listWithIds.length % BOOKMARK_PRESET_COLORS.length] ?? '#297fc8'
    const newItem: BookmarkItem = {
      id: newId,
      name: buildDefaultBookmarkNameForUrl(bookmarkUrl, this.getLanguage()),
      url: bookmarkUrl,
      background: color,
      index: nextIdx,
      parent: 0,
      keymap: '',
      showInOverlay: false,
    }
    const nextList = deduplicateBookmarkKeymaps(sortBookmarkList([...listWithIds, newItem]))
    const hadCustomOrder =
      Array.isArray(this.state.config.topBarOrder) && this.state.config.topBarOrder.length > 0
    const nextOrder = hadCustomOrder
      ? [...(pruneTopBarOrder(nextList, this.state.config.topBarOrder) ?? []), newId]
      : undefined
    const nextConfig: BookmarkConfig = sanitizeBookmarkConfig({
      ...this.state.config,
      topBarOrder: nextOrder && isTopBarOrderCustomized(nextList, nextOrder) ? nextOrder : [],
    })
    this.state = {
      list: nextList,
      config: nextConfig,
    }
    for (const runtimeCtx of this.runtimes.values()) {
      runtimeCtx.hoveredBookmarkIndex = null
    }
    this.saveState(true)
    this.broadcastState()
    return this.getState()
  }

  openBookmarkInCompanion(index: number, runtimeId?: string): boolean {
    if (!Number.isInteger(index) || index < 0 || index >= this.state.list.length) {
      return false
    }
    const item = this.state.list[index]
    if (!item) return false
    const ctx = this.resolveContext(runtimeId)
    if (!ctx?.handlers.openInCompanionWindow) return false
    const resolved = resolveBookmarkNavigationUrl(
      item.url,
      ctx.handlers.getCurrentGameUrl(),
      ctx.handlers.getFallbackGameEntry?.() ?? DEFAULT_GAME_ENTRY,
    )
    if (!resolved || resolved.kind !== 'url') return false
    ctx.handlers.openInCompanionWindow(resolved.url)
    return true
  }

  resetDefaults(): BookmarkState {
    this.state = {
      list: getDefaultBookmarkList(this.getLanguage()),
      config: { ...DEFAULT_BOOKMARK_CONFIG },
    }
    for (const ctx of this.runtimes.values()) {
      ctx.hoveredBookmarkIndex = null
    }
    this.saveState(true)
    this.broadcastState()
    return this.getState()
  }

  syncLanguage(): boolean {
    const { list, changed } = localizeDefaultBookmarks(this.state.list, this.getLanguage())
    if (!changed) return false
    this.state = {
      list,
      config: this.cloneState().config,
    }
    this.saveState()
    this.broadcastState()
    return true
  }

  importFromJsonText(jsonText: string): BookmarkImportResult {
    const language = this.getLanguage()
    try {
      const parsed = JSON.parse(jsonText) as unknown
      if (!parsed || typeof parsed !== 'object') {
        const invalidRootMsg =
          language === 'en'
            ? 'Invalid import file format: root must be a JSON object'
            : language === 'ja'
              ? 'インポートファイルの形式が無効です：ルートは JSON オブジェクトである必要があります'
              : '导入文件格式无效：根节点必须是 JSON 对象'
        return {
          ok: false,
          state: this.getState(),
          warnings: [],
          error: invalidRootMsg,
        }
      }
      const rec = parsed as Record<string, unknown>
      const hasList = Array.isArray(rec.list) || Array.isArray(rec.data)
      if (!hasList) {
        const missingListMsg =
          language === 'en'
            ? 'Import file is missing a valid bookmark array (data or list)'
            : language === 'ja'
              ? 'インポートファイルに有効なブックマーク配列（data または list）がありません'
              : '导入文件缺少有效的书签数组（data 或 list）'
        return {
          ok: false,
          state: this.getState(),
          warnings: [],
          error: missingListMsg,
        }
      }

      const warnings: string[] = []
      const nextState = sanitizeBookmarkState(parsed, {
        fallbackToDefaultsOnEmpty: false,
        warnings,
        language,
      })

      this.state = nextState
      for (const ctx of this.runtimes.values()) {
        ctx.hoveredBookmarkIndex = null
      }
      this.saveState(true)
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

  syncOverlay(runtimeId?: string): void {
    const targets = runtimeId
      ? [this.runtimes.get(runtimeId)].filter((c): c is RuntimeBookmarkContext => Boolean(c))
      : Array.from(this.runtimes.values())
    for (const ctx of targets) {
      const visible = this.state.config.enabled && ctx.handlers.shouldShowOverlay()
      const clipBounds = visible ? ctx.handlers.getOverlayBounds() : null
      const gameScale = ctx.handlers.getGameScale?.() ?? 1
      ctx.overlay.syncLayout({
        visible,
        clipBounds,
        state: this.cloneState(),
        gameScale,
        language: this.getLanguage(),
      })
    }
  }

  setOverlayInteractive(interactive: boolean, runtimeId?: string): void {
    const ctx = this.resolveContext(runtimeId)
    ctx?.overlay.setInteractive(interactive)
  }

  setHoveredIndex(index: number | null, runtimeId?: string): void {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return
    if (index === null || !Number.isInteger(index) || index < 0 || index >= this.state.list.length) {
      ctx.hoveredBookmarkIndex = null
      return
    }
    ctx.hoveredBookmarkIndex = index
  }

  setGameInputFocused(focused: boolean, runtimeId?: string): void {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return
    ctx.gameInputFocused = focused
  }

  private focusHostWindow(ctx: RuntimeBookmarkContext): void {
    const win = ctx.handlers.getMainWindow()
    if (!win || win.isDestroyed() || win.isMinimized() || win.isFocused()) {
      return
    }
    win.focus()
  }

  activateBookmarkByIndex(index: number, runtimeId?: string): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.state.list.length) {
      return
    }
    const item = this.state.list[index]
    if (!item) return
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return
    const resolved = resolveBookmarkNavigationUrl(
      item.url,
      ctx.handlers.getCurrentGameUrl(),
      ctx.handlers.getFallbackGameEntry?.() ?? DEFAULT_GAME_ENTRY,
    )
    const openingExternalInCompanion =
      resolved?.kind === 'url' &&
      shouldOpenExternalBookmarkInCompanion(this.state.config) &&
      isExternalBrowsingUrl(resolved.url) &&
      Boolean(ctx.handlers.openInCompanionWindow)
    if (!openingExternalInCompanion) {
      this.focusHostWindow(ctx)
    }
    this.activateBookmarkItem(item, ctx)
  }

  private activateBookmarkItem(item: BookmarkItem, ctx: RuntimeBookmarkContext): void {
    const currentUrl = ctx.handlers.getCurrentGameUrl()
    const resolved = resolveBookmarkNavigationUrl(
      item.url,
      currentUrl,
      ctx.handlers.getFallbackGameEntry?.() ?? DEFAULT_GAME_ENTRY,
    )
    if (!resolved) return

    if (resolved.kind === 'action') {
      switch (resolved.action) {
        case 'reload':
          ctx.handlers.reload()
          break
        case 'back':
          ctx.handlers.goBack()
          break
        case 'forward':
          ctx.handlers.goForward()
          break
        case 'back&forward':
          ctx.handlers.goBack()
          if (ctx.backForwardTimer) {
            clearTimeout(ctx.backForwardTimer)
          }
          ctx.backForwardTimer = setTimeout(() => {
            ctx.backForwardTimer = null
            ctx.handlers.goForward()
          }, 100)
          break
        case 'none':
          break
      }
      return
    }

    if (
      shouldOpenExternalBookmarkInCompanion(this.state.config) &&
      isExternalBrowsingUrl(resolved.url) &&
      ctx.handlers.openInCompanionWindow
    ) {
      ctx.handlers.openInCompanionWindow(resolved.url)
      return
    }

    if (resolved.url === currentUrl) {
      // Opt-in: re-activating the bookmark for the page already shown refreshes it.
      if (this.state.config.reloadOnSameUrl) {
        ctx.handlers.reload()
      }
      return
    }
    ctx.handlers.navigate(resolved.url)
  }

  handleBeforeInputEvent(input: Input, source: 'game' | 'shell', runtimeId?: string): boolean {
    if (input.type !== 'keyDown' || input.isAutoRepeat) {
      return false
    }
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return false

    const keyText = describeKeyboardKey({
      key: input.key,
      code: input.code,
      ctrlKey: input.control,
      altKey: input.alt,
      shiftKey: input.shift,
      metaKey: input.meta,
    })
    if (!keyText) return false

    if (this.state.config.hoverBindEnabled && ctx.hoveredBookmarkIndex !== null) {
      if (this.applyHoveredKeymap(ctx.hoveredBookmarkIndex, keyText)) {
        return true
      }
    }

    if (
      source !== 'game' ||
      !this.state.config.keymapEnabled ||
      ctx.gameInputFocused ||
      isExternalBrowsingUrl(ctx.handlers.getCurrentGameUrl())
    ) {
      return false
    }

    const matched = this.state.list.find(
      (item) => item.keymap === keyText && item.url && item.url !== 'none',
    )
    if (!matched) {
      return false
    }

    this.activateBookmarkItem(matched, ctx)
    return true
  }

  hasNonReloadBookmarkForKey(keymap: string): boolean {
    return hasNonReloadBookmarkKeymap(this.state.list, keymap)
  }

  private applyHoveredKeymap(targetIndex: number, keymap: string): boolean {
    if (targetIndex < 0 || targetIndex >= this.state.list.length) {
      return false
    }
    const nextList = assignBookmarkKeymap(this.state.list, targetIndex, keymap)
    const changed = nextList.some((item, idx) => item.keymap !== this.state.list[idx]?.keymap)
    if (changed) {
      this.state = {
        list: nextList,
        config: { ...this.state.config },
      }
      this.saveState()
      this.broadcastState()
    }
    return true
  }

  bindHoveredKeymap(keymap: string, index: number | null, runtimeId?: string): boolean {
    if (!this.state.config.hoverBindEnabled) return false
    const cleaned = typeof keymap === 'string' ? keymap.trim() : ''
    if (!cleaned || isUnsupportedMouseKeymap(cleaned)) return false

    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return false

    const targetIndex =
      index !== null && Number.isInteger(index) ? index : ctx.hoveredBookmarkIndex
    if (targetIndex === null) {
      return false
    }
    return this.applyHoveredKeymap(targetIndex, cleaned)
  }

  handleMouseKeymap(keyText: string, source: 'game' | 'shell', runtimeId?: string): boolean {
    const cleaned = typeof keyText === 'string' ? keyText.trim() : ''
    if (!cleaned || isUnsupportedMouseKeymap(cleaned)) return false

    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return false

    if (this.state.config.hoverBindEnabled && ctx.hoveredBookmarkIndex !== null) {
      return this.bindHoveredKeymap(cleaned, ctx.hoveredBookmarkIndex, runtimeId)
    }

    if (
      source !== 'game' ||
      !this.state.config.keymapEnabled ||
      isExternalBrowsingUrl(ctx.handlers.getCurrentGameUrl())
    ) {
      return false
    }

    const matched = this.state.list.find(
      (item) => item.keymap === cleaned && item.url && item.url !== 'none',
    )
    if (!matched) {
      return false
    }

    ctx.lastMouseTrigger = { keyText: cleaned, at: Date.now() }
    const mouseButtonKey = mapKeyTextToMouseButtonKey(cleaned)
    if (mouseButtonKey) {
      ctx.suppressedMouseButtons.set(mouseButtonKey, ctx.lastMouseTrigger.at)
    }
    this.activateBookmarkItem(matched, ctx)
    return true
  }

  private hasModifiedMouseKeymap(baseButtonKey: MouseBaseKey): boolean {
    if (!this.state.config.keymapEnabled) {
      return false
    }
    const suffix = `+${baseButtonKey}`
    return this.state.list.some(
      (item) => Boolean(item.url && item.url !== 'none' && item.keymap.endsWith(suffix)),
    )
  }

  handleBeforeMouseEvent(
    mouse: MouseInputEvent,
    source: 'game' | 'shell',
    runtimeId?: string,
  ): boolean {
    // Electron emits 'back' / 'forward' on before-mouse-event (narrowly typed in .d.ts).
    const mapped = mapBeforeMouseButton(mouse.button as string | undefined)
    if (!mapped) {
      return false
    }
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) {
      return false
    }

    if (mouse.type === 'mouseUp') {
      const suppressedAt = ctx.suppressedMouseButtons.get(mapped.mouseButtonKey)
      ctx.suppressedMouseButtons.delete(mapped.mouseButtonKey)
      return suppressedAt !== undefined && Date.now() - suppressedAt <= MOUSE_UP_SUPPRESS_TTL_MS
    }

    if (mouse.type !== 'mouseDown') {
      return false
    }

    // Electron v45 Converter<blink::WebMouseEvent>::ToV8 does not populate `modifiers` on
    // `before-mouse-event`. When any modified binding exists for this button, defer mouseDown
    // to gamePreload.ts so DOM MouseEvent modifier flags dispatch accurately via BOOKMARK_MOUSE_INPUT,
    // while handleMouseKeymap arms suppressedMouseButtons so the matching mouseUp is still blocked.
    if (
      source === 'game' &&
      mouse.modifiers === undefined &&
      !(this.state.config.hoverBindEnabled && ctx.hoveredBookmarkIndex !== null) &&
      this.hasModifiedMouseKeymap(mapped.baseKey)
    ) {
      ctx.suppressedMouseButtons.delete(mapped.mouseButtonKey)
      return false
    }

    const mods = mouse.modifiers ?? []
    const keyText = describeMouseButton({
      button: mapped.buttonCode,
      ctrlKey: mods.includes('control') || mods.includes('ctrl'),
      altKey: mods.includes('alt'),
      shiftKey: mods.includes('shift'),
      metaKey: mods.includes('meta') || mods.includes('command') || mods.includes('cmd'),
    })
    if (!keyText) {
      ctx.suppressedMouseButtons.delete(mapped.mouseButtonKey)
      return false
    }

    const handled = this.handleMouseKeymap(keyText, source, runtimeId)
    if (handled) {
      ctx.suppressedMouseButtons.set(mapped.mouseButtonKey, Date.now())
      return true
    }

    ctx.suppressedMouseButtons.delete(mapped.mouseButtonKey)
    return false
  }

  handleAppCommand(baseButtonKey: '鼠标侧键1' | '鼠标侧键2', runtimeId?: string): boolean {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return false

    const now = Date.now()
    if (
      ctx.lastMouseTrigger &&
      now - ctx.lastMouseTrigger.at <= 250 &&
      (ctx.lastMouseTrigger.keyText === baseButtonKey ||
        ctx.lastMouseTrigger.keyText.endsWith(`+${baseButtonKey}`))
    ) {
      return true
    }

    if (
      !this.state.config.keymapEnabled ||
      isExternalBrowsingUrl(ctx.handlers.getCurrentGameUrl())
    ) {
      return false
    }

    return this.state.list.some(
      (item) =>
        item.url &&
        item.url !== 'none' &&
        (item.keymap === baseButtonKey || item.keymap.endsWith(`+${baseButtonKey}`)),
    )
  }

  showOverlayContextMenu(index: number | null, runtimeId?: string): void {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return
    const win = ctx.handlers.getMainWindow()
    if (!win || win.isDestroyed()) return

    const hasValidItem =
      index !== null && Number.isInteger(index) && index >= 0 && index < this.state.list.length
    const targetItem = hasValidItem ? this.state.list[index] : null

    const t = (key: string, params?: Record<string, string | number>) =>
      translate(this.getLanguage(), key, params)

    const template: MenuItemConstructorOptions[] = [
      {
        label: t('menus.bookmarkMenu.manageBookmarks'),
        click: () => ctx.handlers.openBookmarkManager(),
      },
    ]

    if (targetItem) {
      template.push({
        label: t('menus.bookmarkMenu.editItem', { name: targetItem.name }),
        click: () => ctx.handlers.openBookmarkManager(index ?? undefined),
      })
      const resolvedForCompanion = resolveBookmarkNavigationUrl(
        targetItem.url,
        ctx.handlers.getCurrentGameUrl(),
        ctx.handlers.getFallbackGameEntry?.() ?? DEFAULT_GAME_ENTRY,
      )
      if (resolvedForCompanion?.kind === 'url' && ctx.handlers.openInCompanionWindow) {
        const companionUrl = resolvedForCompanion.url
        template.push({
          label: t('menus.bookmarkMenu.openInCompanion'),
          click: () => ctx.handlers.openInCompanionWindow?.(companionUrl),
        })
      }
    }

    template.push(
      { type: 'separator' },
      {
        label: t('menus.bookmarkMenu.enableKeymap'),
        type: 'checkbox',
        checked: this.state.config.keymapEnabled,
        click: () => {
          this.updateConfig({ keymapEnabled: !this.state.config.keymapEnabled })
        },
      },
      {
        label: t('menus.bookmarkMenu.hoverBind'),
        type: 'checkbox',
        checked: this.state.config.hoverBindEnabled,
        click: () => {
          this.updateConfig({ hoverBindEnabled: !this.state.config.hoverBindEnabled })
        },
      },
      {
        label: t('menus.bookmarkMenu.reloadOnSameUrl'),
        type: 'checkbox',
        checked: this.state.config.reloadOnSameUrl,
        click: () => {
          this.updateConfig({ reloadOnSameUrl: !this.state.config.reloadOnSameUrl })
        },
      },
      { type: 'separator' },
      {
        label: t('menus.bookmarkMenu.hideBar'),
        click: () => {
          this.updateConfig({ enabled: false })
        },
      },
    )

    Menu.buildFromTemplate(template).popup({ window: win })
  }

  dispose(): void {
    for (const ctx of this.runtimes.values()) {
      if (ctx.backForwardTimer) {
        clearTimeout(ctx.backForwardTimer)
        ctx.backForwardTimer = null
      }
      ctx.hoveredBookmarkIndex = null
      ctx.suppressedMouseButtons.clear()
    }
    this.runtimes.clear()
    this.writer.dispose()
  }
}
