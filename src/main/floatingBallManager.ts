import path from 'node:path'
import {
  Menu,
  type BaseWindow,
  type Input,
  type MenuItemConstructorOptions,
  type MouseInputEvent,
  type Rectangle,
} from 'electron'
import { isExternalBrowsingUrl } from '@shared/addressBar'
import {
  describeKeyboardKey,
  formatBookmarkKeymapLabel,
  isUnsupportedMouseKeymap,
  RIGHT_CLICK_KEYMAP,
} from '@shared/bookmarks'
import {
  assignFloatingBallKeymap,
  createDefaultFloatingBallItem,
  createDefaultFloatingBallState,
  DEFAULT_FLOATING_BALL_ICON,
  DEFAULT_FLOATING_BALL_POSITION,
  FLOATING_BALL_MAX_COUNT,
  FLOATING_BALL_SIZE_PX,
  formatFloatingBallUrlLabel,
  resolveFloatingBallIcon,
  resolveFloatingBallSize,
  sanitizeFloatingBallColor,
  sanitizeFloatingBallDisplayMode,
  sanitizeFloatingBallIcon,
  sanitizeFloatingBallIconImage,
  sanitizeFloatingBallIconText,
  sanitizeFloatingBallKeymap,
  sanitizeFloatingBallName,
  sanitizeFloatingBallOpacity,
  sanitizeFloatingBallPosition,
  sanitizeFloatingBallSize,
  sanitizeFloatingBallState,
  sanitizeFloatingBallUrl,
  type FloatingBallConfigPatch,
  type FloatingBallCreateInput,
  type FloatingBallFeedbackKind,
  type FloatingBallItem,
  type FloatingBallItemPatch,
  type FloatingBallNavigateResult,
  type FloatingBallOverlaySnapshot,
  type FloatingBallPosition,
  type FloatingBallSaveResult,
  type FloatingBallSetIconImageOptions,
  type FloatingBallSetIconImageResult,
  type FloatingBallState,
} from '@shared/floatingBall'
import { translate } from '@shared/i18n'
import { isGBFGamePageHost, type AppLanguage, type AppTheme } from '@shared/types'
import {
  AtomicJsonWriter,
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  type CorruptJsonFileReport,
} from './atomicFile'
import { sanitizeFloatingBallStateIconBytes } from './floatingBallImageBytes'
import {
  normalizeFloatingBallImageBuffer,
  normalizeFloatingBallStateImages,
} from './floatingBallImageNormalizer'
import type { FloatingBallOverlayPort } from './gameSurfaceOverlay'
import {
  consumeSuppressedMouseUp,
  describeBeforeMouseEventKey,
  isRecentMouseAppCommand,
  mapBeforeMouseButton,
  mapKeyTextToMouseButtonKey,
  MOUSE_UP_SUPPRESS_TTL_MS,
  queryHardwareShiftPressed,
  RIGHT_CLICK_CONTEXT_MENU_SUPPRESS_MS,
  type FloatingBallBeforeMouseOptions,
  type MouseBaseKey,
  type RightClickGestureState,
  type SuppressedMouseButtonKey,
} from './mouseKeymapHelper'

/**
 * Only actual GBF game pages (`http(s)` on a known GBF game host) may trigger the bare
 * right-click floating-ball shortcut. Blank pages (`about:blank`), error pages, external OAuth
 * login pages (e.g. Mobage/GREE/DMM), and external websites always keep the native context menu.
 */
function isRightClickEligibleGameUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string') return false
  const trimmed = rawUrl.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false
    }
    return isGBFGamePageHost(parsed.hostname)
  } catch {
    return false
  }
}

export type {
  FloatingBallNavigateResult,
  FloatingBallSaveResult,
  FloatingBallSetIconImageResult,
}

export interface FloatingBallRuntimeHandlers {
  getHostWindow: () => BaseWindow | null
  getOverlayBounds: () => Rectangle | null
  shouldShowOverlay: () => boolean
  getCurrentGameUrl: () => string
  navigate: (url: string) => void
  reload?: () => void
  openInCompanionWindow?: (url: string) => void
  openFloatingBallSettings?: () => void
  showToastFeedback?: (payload: { title: string; message: string }) => void
  popupToolbarMenu?: (
    template: MenuItemConstructorOptions[],
    anchorX?: number,
    anchorY?: number,
  ) => void
}

interface RuntimeFloatingBallContext {
  runtimeId: string
  overlay: FloatingBallOverlayPort
  handlers: FloatingBallRuntimeHandlers
  gameInputFocused: boolean
  trackedShiftPressed: boolean
  lastMouseTrigger: { keyText: string; at: number } | null
  suppressedMouseButtons: Map<SuppressedMouseButtonKey, number>
  suppressedRightMouseUpAt: number | null
  suppressContextMenuUntil: number
}

export class FloatingBallManager {
  private readonly storePath: string
  private readonly writer: AtomicJsonWriter<FloatingBallState>
  private readonly runtimes = new Map<string, RuntimeFloatingBallContext>()
  private readonly getLanguage: () => AppLanguage
  private readonly getTheme: () => AppTheme
  private readonly onStateChanged?: (state: FloatingBallState) => void
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void
  private readonly isShiftPressed: (
    modifiers?: readonly string[],
    fallbackShiftPressed?: boolean,
  ) => boolean
  private state: FloatingBallState
  private nextFeedbackId = 1

  constructor(options: {
    profileDataDir: string
    getLanguage?: () => AppLanguage
    getTheme?: () => AppTheme
    onStateChanged?: (state: FloatingBallState) => void
    persistDebounceMs?: number
    onCorruptStorage?: (report: CorruptJsonFileReport) => void
    isShiftPressed?: (modifiers?: readonly string[], fallbackShiftPressed?: boolean) => boolean
  }) {
    this.storePath = path.join(options.profileDataDir, 'floating-ball.json')
    this.writer = new AtomicJsonWriter<FloatingBallState>(this.storePath, {
      debounceMs: options.persistDebounceMs ?? 0,
    })
    this.getLanguage = options.getLanguage ?? (() => 'zh')
    this.getTheme = options.getTheme ?? (() => 'light')
    this.onStateChanged = options.onStateChanged
    this.onCorruptStorage = options.onCorruptStorage
    this.isShiftPressed = options.isShiftPressed ?? queryHardwareShiftPressed
    this.state = this.loadState()
  }

  registerRuntime(
    runtimeId: string,
    overlay: FloatingBallOverlayPort,
    handlers: FloatingBallRuntimeHandlers,
  ): void {
    this.runtimes.set(runtimeId, {
      runtimeId,
      overlay,
      handlers,
      gameInputFocused: false,
      trackedShiftPressed: false,
      lastMouseTrigger: null,
      suppressedMouseButtons: new Map(),
      suppressedRightMouseUpAt: null,
      suppressContextMenuUntil: 0,
    })
    this.syncOverlay(runtimeId)
  }

  unregisterRuntime(runtimeId: string): void {
    this.runtimes.delete(runtimeId)
  }

  private resolveContext(runtimeId?: string): RuntimeFloatingBallContext | null {
    if (runtimeId) {
      return this.runtimes.get(runtimeId) ?? null
    }
    return this.runtimes.values().next().value ?? null
  }

  private findBallIndex(ballId: string): number {
    return this.state.balls.findIndex((b) => b.id === ballId)
  }

  private loadState(): FloatingBallState {
    const result = readJsonFileWithQuarantine(this.storePath, { isValid: isPlainJsonObject })
    if (result.status === 'corrupt') {
      this.onCorruptStorage?.(result.report)
    } else if (result.status === 'ok') {
      try {
        return sanitizeFloatingBallStateIconBytes(sanitizeFloatingBallState(result.value))
      } catch {
        // Ignore unserializable floating ball payloads
      }
    }
    return createDefaultFloatingBallState()
  }

  private saveState(force = false): void {
    this.writer.schedule(() => this.state, force ? { force: true } : undefined)
  }

  flush(): void {
    this.writer.flush()
  }

  private cloneState(): FloatingBallState {
    return {
      enabled: this.state.enabled,
      reloadOnSameUrl: this.state.reloadOnSameUrl,
      balls: this.state.balls.map((item) => ({
        ...item,
        position: { ...item.position },
      })),
    }
  }

  private broadcastState(): void {
    this.syncOverlay()
    if (this.onStateChanged) {
      this.onStateChanged(this.cloneState())
    }
  }

  private replaceBallAt(idx: number, updated: FloatingBallItem): FloatingBallState {
    const balls = [...this.state.balls]
    balls[idx] = updated
    this.state = {
      ...this.state,
      balls,
    }
    this.saveState()
    this.broadcastState()
    return this.getState()
  }

  private emitFeedback(
    runtimeId: string | undefined,
    ballId: string,
    kind: FloatingBallFeedbackKind,
    text: string,
  ): void {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return
    const ball = this.state.balls.find((item) => item.id === ballId)
    if (ball?.displayMode === 'toolbar') {
      const baseTitle = this.t('tabs.floatingBall')
      const title = `${baseTitle} · ${ball.name}`
      ctx.handlers.showToastFeedback?.({ title, message: text })
      return
    }
    ctx.overlay.showFeedback({
      id: this.nextFeedbackId++,
      ballId,
      kind,
      text,
    })
  }

  private t(key: string, params?: Record<string, string | number>): string {
    return translate(this.getLanguage(), key, params)
  }

  getState(): FloatingBallState {
    return this.cloneState()
  }

  getOverlaySnapshot(runtimeId?: string): FloatingBallOverlaySnapshot | null {
    return this.resolveContext(runtimeId)?.overlay.getCurrentSnapshot() ?? null
  }

  syncOverlay(runtimeId?: string): void {
    const targets = runtimeId
      ? [this.runtimes.get(runtimeId)].filter((c): c is RuntimeFloatingBallContext => Boolean(c))
      : Array.from(this.runtimes.values())

    const theme = this.getTheme()
    const language = this.getLanguage()
    const hasOverlayBall = this.state.balls.some(
      (ball) => ball.enabled && ball.displayMode === 'overlay',
    )
    for (const ctx of targets) {
      const visible = this.state.enabled && hasOverlayBall && ctx.handlers.shouldShowOverlay()
      const clipBounds = visible ? ctx.handlers.getOverlayBounds() : null
      ctx.overlay.syncLayout({
        visible,
        clipBounds,
        state: this.cloneState(),
        theme,
        language,
      })
    }
  }

  setOverlayInteractive(interactive: boolean, runtimeId?: string): void {
    this.resolveContext(runtimeId)?.overlay.setInteractive(Boolean(interactive))
  }

  setOverlayInteractionActive(active: boolean, runtimeId?: string): void {
    this.resolveContext(runtimeId)?.overlay.setInteractionActive(Boolean(active))
  }

  updateConfig(patch: FloatingBallConfigPatch): FloatingBallState {
    const nextEnabled =
      typeof patch.enabled === 'boolean' ? patch.enabled : this.state.enabled
    const nextReloadOnSameUrl =
      typeof patch.reloadOnSameUrl === 'boolean'
        ? patch.reloadOnSameUrl
        : this.state.reloadOnSameUrl
    if (
      nextEnabled === this.state.enabled &&
      nextReloadOnSameUrl === this.state.reloadOnSameUrl
    ) {
      return this.getState()
    }
    this.state = {
      ...this.state,
      enabled: nextEnabled,
      reloadOnSameUrl: nextReloadOnSameUrl,
    }
    this.saveState()
    this.broadcastState()
    return this.getState()
  }

  replaceState(raw: unknown): FloatingBallState {
    this.state = normalizeFloatingBallStateImages(sanitizeFloatingBallState(raw))
    this.saveState(true)
    this.broadcastState()
    return this.getState()
  }

  resetDefaults(): FloatingBallState {
    this.state = createDefaultFloatingBallState()
    this.saveState(true)
    this.broadcastState()
    return this.getState()
  }

  addBall(input?: FloatingBallCreateInput): FloatingBallState {
    if (this.state.balls.length >= FLOATING_BALL_MAX_COUNT) {
      return this.getState()
    }
    const base = createDefaultFloatingBallItem(this.state.balls.length + 1, this.state.balls)
    const keymap = sanitizeFloatingBallKeymap(input?.keymap)
    const size = sanitizeFloatingBallSize(input?.size, FLOATING_BALL_SIZE_PX)
    const iconText = sanitizeFloatingBallIconText(input?.iconText)
    const icon = iconText
      ? DEFAULT_FLOATING_BALL_ICON
      : sanitizeFloatingBallIcon(input?.icon, DEFAULT_FLOATING_BALL_ICON)
    const nextBall: FloatingBallItem = {
      ...base,
      name: sanitizeFloatingBallName(input?.name, base.name),
      displayMode: sanitizeFloatingBallDisplayMode(input?.displayMode, base.displayMode),
      color: sanitizeFloatingBallColor(input?.color, base.color),
      opacity: sanitizeFloatingBallOpacity(input?.opacity, base.opacity),
      ...(size !== FLOATING_BALL_SIZE_PX ? { size } : {}),
      ...(icon !== DEFAULT_FLOATING_BALL_ICON ? { icon } : {}),
      ...(iconText ? { iconText } : {}),
      keymap,
      position: input?.position ? sanitizeFloatingBallPosition(input.position) : base.position,
    }
    const appended = [...this.state.balls, nextBall]
    this.state = {
      ...this.state,
      balls: keymap ? assignFloatingBallKeymap(appended, nextBall.id, keymap) : appended,
    }
    this.saveState()
    this.broadcastState()
    return this.getState()
  }

  updateBall(ballId: string, patch: FloatingBallItemPatch): FloatingBallState {
    const idx = this.findBallIndex(ballId)
    if (idx < 0) return this.getState()

    const current = this.state.balls[idx]
    const nextKeymap =
      patch.keymap !== undefined ? sanitizeFloatingBallKeymap(patch.keymap) : current.keymap
    const nextSize =
      patch.size !== undefined
        ? sanitizeFloatingBallSize(patch.size, resolveFloatingBallSize(current.size))
        : resolveFloatingBallSize(current.size)

    let nextIconImage = sanitizeFloatingBallIconImage(current.iconImage)
    let nextIconText =
      patch.iconText !== undefined
        ? sanitizeFloatingBallIconText(patch.iconText)
        : sanitizeFloatingBallIconText(current.iconText)
    let nextIcon =
      patch.icon !== undefined
        ? sanitizeFloatingBallIcon(patch.icon, resolveFloatingBallIcon(current.icon))
        : resolveFloatingBallIcon(current.icon)

    if (patch.iconImage === '') {
      nextIconImage = ''
    }
    if (patch.icon !== undefined && patch.iconText === undefined) {
      nextIconText = ''
      nextIconImage = ''
    } else if (patch.iconText !== undefined && nextIconText) {
      nextIcon = DEFAULT_FLOATING_BALL_ICON
      nextIconImage = ''
    } else if (patch.icon !== undefined) {
      nextIconImage = ''
    }

    if (nextIconImage) {
      nextIcon = DEFAULT_FLOATING_BALL_ICON
      nextIconText = ''
    }

    const next: FloatingBallItem = {
      id: current.id,
      name:
        patch.name !== undefined
          ? sanitizeFloatingBallName(patch.name, current.name)
          : current.name,
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
      displayMode:
        patch.displayMode !== undefined
          ? sanitizeFloatingBallDisplayMode(patch.displayMode, current.displayMode)
          : current.displayMode,
      color:
        patch.color !== undefined
          ? sanitizeFloatingBallColor(patch.color, current.color)
          : current.color,
      opacity:
        patch.opacity !== undefined
          ? sanitizeFloatingBallOpacity(patch.opacity, current.opacity)
          : current.opacity,
      ...(nextSize !== FLOATING_BALL_SIZE_PX ? { size: nextSize } : {}),
      ...(nextIcon !== DEFAULT_FLOATING_BALL_ICON ? { icon: nextIcon } : {}),
      ...(nextIconText ? { iconText: nextIconText } : {}),
      ...(nextIconImage ? { iconImage: nextIconImage } : {}),
      keymap: nextKeymap,
      savedUrl: current.savedUrl,
      savedAt: current.savedAt,
      position: { ...current.position },
    }

    if (patch.keymap !== undefined) {
      const updatedBalls = [...this.state.balls]
      updatedBalls[idx] = next
      this.state = {
        ...this.state,
        balls: assignFloatingBallKeymap(updatedBalls, ballId, nextKeymap),
      }
      this.saveState()
      this.broadcastState()
      return this.getState()
    }

    return this.replaceBallAt(idx, next)
  }

  setBallIconImage(
    ballId: string,
    rawBytes: Uint8Array,
    options?: FloatingBallSetIconImageOptions,
  ): FloatingBallSetIconImageResult {
    const idx = this.findBallIndex(ballId)
    if (idx < 0) {
      return { ok: false, state: this.getState(), errorCode: 'notFound' }
    }
    const normalized = normalizeFloatingBallImageBuffer(rawBytes, options)
    if (!normalized.ok) {
      return { ok: false, state: this.getState(), errorCode: normalized.reason }
    }
    const current = this.state.balls[idx]
    const { icon: _dropIcon, iconText: _dropText, ...rest } = current
    const updated: FloatingBallItem = {
      ...rest,
      iconImage: normalized.dataUrl,
      position: { ...current.position },
    }
    return {
      ok: true,
      state: this.replaceBallAt(idx, updated),
    }
  }

  removeBall(ballId: string): FloatingBallState {
    const idx = this.findBallIndex(ballId)
    if (idx < 0) return this.getState()
    this.state = {
      ...this.state,
      balls: this.state.balls.filter((b) => b.id !== ballId),
    }
    this.saveState()
    this.broadcastState()
    return this.getState()
  }

  private focusHostWindow(ctx: RuntimeFloatingBallContext | null): void {
    const win = ctx?.handlers.getHostWindow()
    if (!win || win.isDestroyed() || win.isMinimized() || win.isFocused()) {
      return
    }
    win.focus()
  }

  commitPosition(ballId: string, position: FloatingBallPosition, runtimeId?: string): FloatingBallState {
    const idx = this.findBallIndex(ballId)
    if (idx < 0) return this.getState()

    if (runtimeId) {
      this.focusHostWindow(this.resolveContext(runtimeId))
    }

    const current = this.state.balls[idx]
    return this.replaceBallAt(idx, {
      ...current,
      position: sanitizeFloatingBallPosition(position),
    })
  }

  resetPosition(ballId: string): FloatingBallState {
    const idx = this.findBallIndex(ballId)
    if (idx < 0) return this.getState()

    const current = this.state.balls[idx]
    const fallback = createDefaultFloatingBallItem(idx + 1)
    return this.replaceBallAt(idx, {
      ...current,
      position: idx === 0 ? { ...DEFAULT_FLOATING_BALL_POSITION } : fallback.position,
    })
  }

  saveCurrentUrl(ballId: string, runtimeId?: string): FloatingBallSaveResult {
    const idx = this.findBallIndex(ballId)
    if (idx < 0) {
      return { ok: false, state: this.getState() }
    }
    const ctx = this.resolveContext(runtimeId)
    this.focusHostWindow(ctx)
    const rawUrl = ctx?.handlers.getCurrentGameUrl() ?? ''
    const cleanUrl = sanitizeFloatingBallUrl(rawUrl)
    if (!cleanUrl) {
      this.emitFeedback(runtimeId, ballId, 'error', this.t('settings.floatingBall.toastInvalidUrl'))
      return { ok: false, state: this.getState() }
    }

    const current = this.state.balls[idx]
    const balls = [...this.state.balls]
    balls[idx] = {
      ...current,
      position: { ...current.position },
      savedUrl: cleanUrl,
      savedAt: Date.now(),
    }
    this.state = {
      ...this.state,
      balls,
    }
    this.saveState()
    this.broadcastState()
    const target = formatFloatingBallUrlLabel(cleanUrl)
    this.emitFeedback(
      runtimeId,
      ballId,
      'saved',
      this.t('settings.floatingBall.toastSaved', { target }),
    )
    return { ok: true, state: this.getState() }
  }

  clearSavedUrl(ballId: string): FloatingBallState {
    const idx = this.findBallIndex(ballId)
    if (idx < 0) return this.getState()
    const current = this.state.balls[idx]
    if (!current.savedUrl && current.savedAt === null) {
      return this.getState()
    }
    return this.replaceBallAt(idx, {
      ...current,
      position: { ...current.position },
      savedUrl: null,
      savedAt: null,
    })
  }

  navigateSaved(ballId: string, runtimeId?: string): FloatingBallNavigateResult {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) {
      return { ok: false, navigated: false, reason: 'noRuntime' }
    }
    const idx = this.findBallIndex(ballId)
    if (idx < 0) {
      return { ok: false, navigated: false, reason: 'notFound' }
    }
    this.focusHostWindow(ctx)
    const ball = this.state.balls[idx]
    const savedUrl = ball.savedUrl
    if (!savedUrl) {
      this.emitFeedback(
        ctx.runtimeId,
        ball.id,
        'empty',
        this.t(
          ball.displayMode === 'toolbar'
            ? 'settings.floatingBall.toastEmptyToolbar'
            : 'settings.floatingBall.toastEmpty',
        ),
      )
      return { ok: false, navigated: false, reason: 'empty' }
    }

    const currentUrl = sanitizeFloatingBallUrl(ctx.handlers.getCurrentGameUrl())
    if (currentUrl && currentUrl === savedUrl) {
      if (this.state.reloadOnSameUrl && ctx.handlers.reload) {
        ctx.handlers.reload()
        return { ok: true, navigated: true }
      }
      this.emitFeedback(
        ctx.runtimeId,
        ball.id,
        'sameUrl',
        this.t('settings.floatingBall.toastSameUrl'),
      )
      return { ok: true, navigated: false, reason: 'sameUrl' }
    }

    ctx.handlers.navigate(savedUrl)
    return { ok: true, navigated: true }
  }

  setGameInputFocused(focused: boolean, runtimeId?: string): void {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return
    ctx.gameInputFocused = Boolean(focused)
  }

  resetInputTracking(runtimeId?: string): void {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return
    ctx.trackedShiftPressed = false
  }

  private findActiveBallByKeymap(keymap: string): FloatingBallItem | null {
    const cleaned = keymap.trim()
    if (!this.state.enabled || !cleaned) return null
    return this.state.balls.find((ball) => ball.enabled && ball.keymap === cleaned) ?? null
  }

  hasActiveKeymap(keymap: string): boolean {
    return Boolean(this.findActiveBallByKeymap(keymap))
  }

  private resolveRightClickContext(
    runtimeId?: string,
  ): { ctx: RuntimeFloatingBallContext; ball: FloatingBallItem } | null {
    const ball = this.findActiveBallByKeymap(RIGHT_CLICK_KEYMAP)
    if (!ball) return null
    const ctx = this.resolveContext(runtimeId)
    if (
      !ctx ||
      ctx.gameInputFocused ||
      !isRightClickEligibleGameUrl(ctx.handlers.getCurrentGameUrl())
    ) {
      return null
    }
    return { ctx, ball }
  }

  hasActiveRightClickKeymap(runtimeId?: string): boolean {
    return this.resolveRightClickContext(runtimeId) !== null
  }

  getRightClickGestureState(runtimeId?: string): RightClickGestureState {
    const resolved = this.resolveRightClickContext(runtimeId)
    if (!resolved) return 'inactive'
    if (this.isShiftPressed(undefined, resolved.ctx.trackedShiftPressed)) {
      resolved.ctx.suppressContextMenuUntil = 0
      return 'bypass'
    }
    return 'active'
  }

  shouldBypassRightClickGesture(runtimeId?: string): boolean {
    return this.getRightClickGestureState(runtimeId) === 'bypass'
  }

  tryHandleRightClickTap(runtimeId?: string, modifiers?: readonly string[]): boolean {
    const resolved = this.resolveRightClickContext(runtimeId)
    if (!resolved) return false
    if (this.isShiftPressed(modifiers, resolved.ctx.trackedShiftPressed)) {
      resolved.ctx.suppressContextMenuUntil = 0
      return false
    }
    this.navigateSaved(resolved.ball.id, resolved.ctx.runtimeId)
    return true
  }

  shouldSuppressContextMenu(runtimeId?: string): boolean {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return false
    if (Date.now() <= ctx.suppressContextMenuUntil) {
      ctx.suppressContextMenuUntil = 0
      return true
    }
    return false
  }

  handleBeforeInputEvent(input: Input, source: 'game' | 'shell', runtimeId?: string): boolean {
    if (source !== 'game') {
      return false
    }
    if (input.key === 'Shift') {
      if (!input.isAutoRepeat) {
        const ctx = this.resolveContext(runtimeId)
        if (ctx) {
          ctx.trackedShiftPressed = input.type === 'keyDown'
        }
      }
      return false
    }
    if (input.type !== 'keyDown' || input.isAutoRepeat) {
      return false
    }
    const ctx = this.resolveContext(runtimeId)
    if (ctx && typeof input.shift === 'boolean') {
      ctx.trackedShiftPressed = input.shift
    }
    if (!this.state.enabled) {
      return false
    }
    if (!ctx || ctx.gameInputFocused || isExternalBrowsingUrl(ctx.handlers.getCurrentGameUrl())) {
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

    const matched = this.findActiveBallByKeymap(keyText)
    if (!matched) return false

    this.navigateSaved(matched.id, ctx.runtimeId)
    return true
  }

  handleMouseKeymap(keyText: string, source: 'game' | 'shell', runtimeId?: string): boolean {
    const cleaned = typeof keyText === 'string' ? keyText.trim() : ''
    if (!cleaned || isUnsupportedMouseKeymap(cleaned)) return false
    if (source !== 'game' || !this.state.enabled) return false

    const ctx = this.resolveContext(runtimeId)
    if (!ctx || isExternalBrowsingUrl(ctx.handlers.getCurrentGameUrl())) {
      return false
    }

    const matched = this.findActiveBallByKeymap(cleaned)
    if (!matched) return false

    ctx.lastMouseTrigger = { keyText: cleaned, at: Date.now() }
    const mouseButtonKey = mapKeyTextToMouseButtonKey(cleaned)
    if (mouseButtonKey) {
      ctx.suppressedMouseButtons.set(mouseButtonKey, ctx.lastMouseTrigger.at)
    }
    this.navigateSaved(matched.id, ctx.runtimeId)
    return true
  }

  private hasModifiedMouseKeymap(baseButtonKey: MouseBaseKey): boolean {
    if (!this.state.enabled) return false
    const suffix = `+${baseButtonKey}`
    return this.state.balls.some((ball) => ball.enabled && ball.keymap.endsWith(suffix))
  }

  /**
   * Returns true when a `before-mouse-event` mouseDown lacks modifiers and this manager has a
   * modified binding for that button, so callers defer mouseDown to `gamePreload.ts` before
   * either bookmarks or floating balls can hijack it as an unmodified click.
   */
  shouldDeferBeforeMouseEvent(mouse: MouseInputEvent, source: 'game' | 'shell'): boolean {
    if (source !== 'game' || mouse.type !== 'mouseDown' || mouse.modifiers !== undefined) {
      return false
    }
    const mapped = mapBeforeMouseButton(mouse.button as string | undefined)
    if (!mapped) return false
    return this.hasModifiedMouseKeymap(mapped.baseKey)
  }

  private handleBeforeRightMouseEvent(
    mouse: MouseInputEvent,
    source: 'game' | 'shell',
    runtimeId?: string,
    options?: FloatingBallBeforeMouseOptions,
  ): boolean {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return false

    if (mouse.type === 'mouseUp') {
      const suppressedAt = ctx.suppressedRightMouseUpAt
      ctx.suppressedRightMouseUpAt = null
      if (suppressedAt !== null && Date.now() - suppressedAt <= MOUSE_UP_SUPPRESS_TTL_MS) {
        ctx.suppressContextMenuUntil = Date.now() + RIGHT_CLICK_CONTEXT_MENU_SUPPRESS_MS
        return true
      }
      return false
    }

    if (mouse.type !== 'mouseDown') return false

    if (source !== 'game' || options?.disableRightClick || options?.deferRightClickToGesture) {
      ctx.suppressedRightMouseUpAt = null
      ctx.suppressContextMenuUntil = 0
      return false
    }

    if (this.tryHandleRightClickTap(ctx.runtimeId, mouse.modifiers)) {
      const now = Date.now()
      ctx.suppressedRightMouseUpAt = now
      ctx.suppressContextMenuUntil = now + RIGHT_CLICK_CONTEXT_MENU_SUPPRESS_MS
      return true
    }

    ctx.suppressedRightMouseUpAt = null
    ctx.suppressContextMenuUntil = 0
    return false
  }

  handleBeforeMouseEvent(
    mouse: MouseInputEvent,
    source: 'game' | 'shell',
    runtimeId?: string,
    options?: FloatingBallBeforeMouseOptions,
  ): boolean {
    if ((mouse.button as string | undefined) === 'right') {
      return this.handleBeforeRightMouseEvent(mouse, source, runtimeId, options)
    }

    const mapped = mapBeforeMouseButton(mouse.button as string | undefined)
    if (!mapped) return false

    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return false

    if (mouse.type === 'mouseUp') {
      return consumeSuppressedMouseUp(ctx.suppressedMouseButtons, mapped.mouseButtonKey)
    }

    if (mouse.type !== 'mouseDown') return false

    // Defer modified mouse bindings to gamePreload.ts when before-mouse-event lacks modifiers.
    if (
      source === 'game' &&
      mouse.modifiers === undefined &&
      this.hasModifiedMouseKeymap(mapped.baseKey)
    ) {
      ctx.suppressedMouseButtons.delete(mapped.mouseButtonKey)
      return false
    }

    const keyText = describeBeforeMouseEventKey(mapped, mouse.modifiers)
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

    if (isRecentMouseAppCommand(ctx.lastMouseTrigger, baseButtonKey)) {
      return true
    }

    if (!this.state.enabled || isExternalBrowsingUrl(ctx.handlers.getCurrentGameUrl())) {
      return false
    }

    return this.state.balls.some(
      (ball) =>
        ball.enabled &&
        (ball.keymap === baseButtonKey || ball.keymap.endsWith(`+${baseButtonKey}`)),
    )
  }

  private escapeMenuLabel(text: string): string {
    return text.replace(/&/g, '&&')
  }

  private popupContextTemplate(
    ctx: RuntimeFloatingBallContext,
    template: MenuItemConstructorOptions[],
    options?: { anchorX?: number; anchorY?: number; fromToolbar?: boolean },
  ): void {
    const win = ctx.handlers.getHostWindow()
    if (!win || win.isDestroyed()) return
    if (options?.fromToolbar && ctx.handlers.popupToolbarMenu) {
      ctx.handlers.popupToolbarMenu(template, options.anchorX, options.anchorY)
      return
    }
    const popupOpts: { window: BaseWindow; x?: number; y?: number } = { window: win }
    if (typeof options?.anchorX === 'number' && Number.isFinite(options.anchorX)) {
      popupOpts.x = Math.round(options.anchorX)
    }
    if (typeof options?.anchorY === 'number' && Number.isFinite(options.anchorY)) {
      popupOpts.y = Math.round(options.anchorY)
    }
    Menu.buildFromTemplate(template).popup(popupOpts)
  }

  private buildBallActionItems(
    ctx: RuntimeFloatingBallContext,
    ball: FloatingBallItem,
  ): MenuItemConstructorOptions[] {
    const savedUrl = ball.savedUrl
    const targetLabel = savedUrl ? formatFloatingBallUrlLabel(savedUrl) : ''
    const keymapLabel = ball.keymap
      ? formatBookmarkKeymapLabel(ball.keymap, this.getLanguage())
      : ''
    const safeName = this.escapeMenuLabel(ball.name)
    const safeTarget = this.escapeMenuLabel(targetLabel)
    const safeKeymap = this.escapeMenuLabel(keymapLabel)

    const items: MenuItemConstructorOptions[] = [
      {
        label: savedUrl
          ? this.t('menus.floatingBallMenu.savedTarget', { name: safeName, target: safeTarget })
          : this.t('menus.floatingBallMenu.unsavedTarget', { name: safeName }),
        enabled: false,
      },
      { type: 'separator' },
      {
        label: safeKeymap
          ? `${this.t('menus.floatingBallMenu.navigateSaved')} (${safeKeymap})`
          : this.t('menus.floatingBallMenu.navigateSaved'),
        enabled: Boolean(savedUrl),
        click: () => {
          this.navigateSaved(ball.id, ctx.runtimeId)
        },
      },
    ]

    if (ctx.handlers.openInCompanionWindow) {
      items.push({
        label: this.t('menus.floatingBallMenu.openInCompanion'),
        enabled: Boolean(savedUrl),
        click: () => {
          if (savedUrl) {
            ctx.handlers.openInCompanionWindow?.(savedUrl)
          }
        },
      })
    }

    const isToolbar = ball.displayMode === 'toolbar'
    items.push(
      {
        label: this.t(
          isToolbar ? 'menus.floatingBallMenu.saveCurrentToolbar' : 'menus.floatingBallMenu.saveCurrent',
        ),
        click: () => {
          this.saveCurrentUrl(ball.id, ctx.runtimeId)
        },
      },
      {
        label: this.t('menus.floatingBallMenu.clearSaved'),
        enabled: Boolean(savedUrl),
        click: () => {
          this.clearSavedUrl(ball.id)
        },
      },
    )
    return items
  }

  showContextMenu(
    ballId: string,
    runtimeId?: string,
    options?: { anchorX?: number; anchorY?: number; fromToolbar?: boolean },
  ): void {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return
    const win = ctx.handlers.getHostWindow()
    if (!win || win.isDestroyed()) return
    const ball = this.state.balls.find((b) => b.id === ballId)
    if (!ball) return

    const isToolbar = ball.displayMode === 'toolbar'
    const template: MenuItemConstructorOptions[] = [
      ...this.buildBallActionItems(ctx, ball),
      { type: 'separator' },
      {
        label: this.t('menus.floatingBallMenu.reloadOnSameUrl'),
        type: 'checkbox',
        checked: this.state.reloadOnSameUrl,
        click: () => {
          this.updateConfig({ reloadOnSameUrl: !this.state.reloadOnSameUrl })
        },
      },
      {
        label: isToolbar
          ? this.t('menus.floatingBallMenu.switchToOverlay')
          : this.t('menus.floatingBallMenu.pinToToolbar'),
        click: () => {
          this.updateBall(ball.id, {
            displayMode: isToolbar ? 'overlay' : 'toolbar',
          })
        },
      },
      { type: 'separator' },
    ]

    if (!isToolbar) {
      template.push({
        label: this.t('menus.floatingBallMenu.resetPosition'),
        click: () => {
          this.resetPosition(ball.id)
        },
      })
    }

    template.push({
      label: this.t(
        isToolbar ? 'menus.floatingBallMenu.hideBallToolbar' : 'menus.floatingBallMenu.hideBall',
      ),
      click: () => {
        this.updateBall(ball.id, { enabled: false })
      },
    })

    if (ctx.handlers.openFloatingBallSettings) {
      template.push(
        { type: 'separator' },
        {
          label: this.t('menus.floatingBallMenu.manageSettings'),
          click: () => {
            ctx.handlers.openFloatingBallSettings?.()
          },
        },
      )
    }

    this.popupContextTemplate(ctx, template, options)
  }

  showToolbarOverflowMenu(
    ballIds: readonly string[],
    runtimeId?: string,
    options?: { anchorX?: number; anchorY?: number },
  ): void {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return
    const win = ctx.handlers.getHostWindow()
    if (!win || win.isDestroyed()) return

    const requestedIds = new Set(
      Array.isArray(ballIds) ? ballIds.filter((id): id is string => typeof id === 'string') : [],
    )
    const toolbarBalls = this.state.balls.filter(
      (ball) => ball.enabled && ball.displayMode === 'toolbar',
    )
    const targetBalls =
      requestedIds.size > 0
        ? toolbarBalls.filter((ball) => requestedIds.has(ball.id))
        : toolbarBalls
    const resolvedBalls = targetBalls.length > 0 ? targetBalls : toolbarBalls

    const template: MenuItemConstructorOptions[] = []
    for (const ball of resolvedBalls) {
      const targetLabel = ball.savedUrl ? formatFloatingBallUrlLabel(ball.savedUrl) : ''
      const keymapLabel = ball.keymap
        ? formatBookmarkKeymapLabel(ball.keymap, this.getLanguage())
        : ''
      const safeName = this.escapeMenuLabel(ball.name)
      const safeTarget = this.escapeMenuLabel(targetLabel)
      const baseLabel = targetLabel ? `${safeName} · ${safeTarget}` : safeName
      const submenuLabel = keymapLabel
        ? `${baseLabel} (${this.escapeMenuLabel(keymapLabel)})`
        : baseLabel

      template.push({
        label: submenuLabel,
        submenu: [
          ...this.buildBallActionItems(ctx, ball),
          { type: 'separator' },
          {
            label: this.t('menus.floatingBallMenu.switchToOverlay'),
            click: () => {
              this.updateBall(ball.id, { displayMode: 'overlay' })
            },
          },
          {
            label: this.t('menus.floatingBallMenu.hideBallToolbar'),
            click: () => {
              this.updateBall(ball.id, { enabled: false })
            },
          },
        ],
      })
    }

    if (template.length > 0) {
      template.push({ type: 'separator' })
    }

    template.push({
      label: this.t('menus.floatingBallMenu.reloadOnSameUrl'),
      type: 'checkbox',
      checked: this.state.reloadOnSameUrl,
      click: () => {
        this.updateConfig({ reloadOnSameUrl: !this.state.reloadOnSameUrl })
      },
    })

    if (ctx.handlers.openFloatingBallSettings) {
      template.push(
        { type: 'separator' },
        {
          label: this.t('menus.floatingBallMenu.manageSettings'),
          click: () => {
            ctx.handlers.openFloatingBallSettings?.()
          },
        },
      )
    }

    this.popupContextTemplate(ctx, template, {
      ...options,
      fromToolbar: true,
    })
  }

  dispose(): void {
    this.runtimes.clear()
    this.writer.dispose()
  }
}
