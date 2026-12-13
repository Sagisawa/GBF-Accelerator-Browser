import path from 'node:path'
import { Menu, type BaseWindow, type MenuItemConstructorOptions, type Rectangle } from 'electron'
import {
  createDefaultFloatingBallItem,
  createDefaultFloatingBallState,
  DEFAULT_FLOATING_BALL_POSITION,
  FLOATING_BALL_MAX_COUNT,
  formatFloatingBallUrlLabel,
  sanitizeFloatingBallColor,
  sanitizeFloatingBallName,
  sanitizeFloatingBallOpacity,
  sanitizeFloatingBallPosition,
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
  type FloatingBallState,
} from '@shared/floatingBall'
import { translate } from '@shared/i18n'
import type { AppLanguage, AppTheme } from '@shared/types'
import {
  AtomicJsonWriter,
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  type CorruptJsonFileReport,
} from './atomicFile'
import type { FloatingBallOverlay } from './floatingBallOverlay'

export type { FloatingBallNavigateResult, FloatingBallSaveResult }

export interface FloatingBallRuntimeHandlers {
  getHostWindow: () => BaseWindow | null
  getOverlayBounds: () => Rectangle | null
  shouldShowOverlay: () => boolean
  getCurrentGameUrl: () => string
  navigate: (url: string) => void
  reload?: () => void
  openInCompanionWindow?: (url: string) => void
  openFloatingBallSettings?: () => void
}

interface RuntimeFloatingBallContext {
  runtimeId: string
  overlay: FloatingBallOverlay
  handlers: FloatingBallRuntimeHandlers
}

export class FloatingBallManager {
  private readonly storePath: string
  private readonly writer: AtomicJsonWriter<FloatingBallState>
  private readonly runtimes = new Map<string, RuntimeFloatingBallContext>()
  private readonly getLanguage: () => AppLanguage
  private readonly getTheme: () => AppTheme
  private readonly onStateChanged?: (state: FloatingBallState) => void
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void
  private state: FloatingBallState
  private nextFeedbackId = 1

  constructor(options: {
    profileDataDir: string
    getLanguage?: () => AppLanguage
    getTheme?: () => AppTheme
    onStateChanged?: (state: FloatingBallState) => void
    persistDebounceMs?: number
    onCorruptStorage?: (report: CorruptJsonFileReport) => void
  }) {
    this.storePath = path.join(options.profileDataDir, 'floating-ball.json')
    this.writer = new AtomicJsonWriter<FloatingBallState>(this.storePath, {
      debounceMs: options.persistDebounceMs ?? 0,
    })
    this.getLanguage = options.getLanguage ?? (() => 'zh')
    this.getTheme = options.getTheme ?? (() => 'light')
    this.onStateChanged = options.onStateChanged
    this.onCorruptStorage = options.onCorruptStorage
    this.state = this.loadState()
  }

  registerRuntime(
    runtimeId: string,
    overlay: FloatingBallOverlay,
    handlers: FloatingBallRuntimeHandlers,
  ): void {
    this.runtimes.set(runtimeId, {
      runtimeId,
      overlay,
      handlers,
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
        return sanitizeFloatingBallState(result.value)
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
    for (const ctx of targets) {
      const visible = this.state.enabled && ctx.handlers.shouldShowOverlay()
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
    this.state = sanitizeFloatingBallState(raw)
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
    const nextBall: FloatingBallItem = {
      ...base,
      name: sanitizeFloatingBallName(input?.name, base.name),
      color: sanitizeFloatingBallColor(input?.color, base.color),
      opacity: sanitizeFloatingBallOpacity(input?.opacity, base.opacity),
      position: input?.position ? sanitizeFloatingBallPosition(input.position) : base.position,
    }
    this.state = {
      ...this.state,
      balls: [...this.state.balls, nextBall],
    }
    this.saveState()
    this.broadcastState()
    return this.getState()
  }

  updateBall(ballId: string, patch: FloatingBallItemPatch): FloatingBallState {
    const idx = this.findBallIndex(ballId)
    if (idx < 0) return this.getState()

    const current = this.state.balls[idx]
    const next: FloatingBallItem = {
      ...current,
      position: { ...current.position },
      ...(patch.name !== undefined
        ? { name: sanitizeFloatingBallName(patch.name, current.name) }
        : {}),
      ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
      ...(patch.color !== undefined
        ? { color: sanitizeFloatingBallColor(patch.color, current.color) }
        : {}),
      ...(patch.opacity !== undefined
        ? { opacity: sanitizeFloatingBallOpacity(patch.opacity, current.opacity) }
        : {}),
    }

    return this.replaceBallAt(idx, next)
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
        this.t('settings.floatingBall.toastEmpty'),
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

  showContextMenu(ballId: string, runtimeId?: string): void {
    const ctx = this.resolveContext(runtimeId)
    if (!ctx) return
    const win = ctx.handlers.getHostWindow()
    if (!win || win.isDestroyed()) return
    const ball = this.state.balls.find((b) => b.id === ballId)
    if (!ball) return

    const savedUrl = ball.savedUrl
    const targetLabel = savedUrl ? formatFloatingBallUrlLabel(savedUrl) : ''

    const template: MenuItemConstructorOptions[] = [
      {
        label: savedUrl
          ? this.t('menus.floatingBallMenu.savedTarget', { name: ball.name, target: targetLabel })
          : this.t('menus.floatingBallMenu.unsavedTarget', { name: ball.name }),
        enabled: false,
      },
      { type: 'separator' },
      {
        label: this.t('menus.floatingBallMenu.navigateSaved'),
        enabled: Boolean(savedUrl),
        click: () => {
          this.navigateSaved(ball.id, ctx.runtimeId)
        },
      },
    ]

    if (ctx.handlers.openInCompanionWindow) {
      template.push({
        label: this.t('menus.floatingBallMenu.openInCompanion'),
        enabled: Boolean(savedUrl),
        click: () => {
          if (savedUrl) {
            ctx.handlers.openInCompanionWindow?.(savedUrl)
          }
        },
      })
    }

    template.push(
      {
        label: this.t('menus.floatingBallMenu.saveCurrent'),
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
      { type: 'separator' },
      {
        label: this.t('menus.floatingBallMenu.reloadOnSameUrl'),
        type: 'checkbox',
        checked: this.state.reloadOnSameUrl,
        click: () => {
          this.updateConfig({ reloadOnSameUrl: !this.state.reloadOnSameUrl })
        },
      },
      { type: 'separator' },
      {
        label: this.t('menus.floatingBallMenu.resetPosition'),
        click: () => {
          this.resetPosition(ball.id)
        },
      },
      {
        label: this.t('menus.floatingBallMenu.hideBall'),
        click: () => {
          this.updateBall(ball.id, { enabled: false })
        },
      },
    )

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

    Menu.buildFromTemplate(template).popup({ window: win })
  }

  dispose(): void {
    this.runtimes.clear()
    this.writer.dispose()
  }
}
