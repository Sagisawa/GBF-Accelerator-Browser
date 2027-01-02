import crypto from 'node:crypto'
import http from 'node:http'
import type { Socket } from 'node:net'
import path from 'node:path'
import {
  BaseWindow,
  BrowserWindow,
  Menu,
  Notification,
  screen,
  type MenuItemConstructorOptions,
  type WebContents,
} from 'electron'
import { translate } from '@shared/i18n'
import type { AppLanguage, WindowDockSide } from '@shared/types'
import {
  DEFAULT_EXTENSION_BADGE_ICON_SIZES,
  findLoadedExtensionForUrl,
  resolveAppIconPath,
  resolveAppNotificationIconPath,
  resolveExtensionAssetFilePath,
  resolveExtensionWindowIconPath,
  scheduleDevNotificationShortcutCleanup,
} from './appIcon'
import {
  GENERIC_EXTENSION_COMPAT_PROFILE,
  type ExtensionCompatProfile,
  type ExtensionContextMenuItem,
} from './extensionCompatProfile'
import { isAllowedPopupUrl, shouldOpenPopupUrlInCompanion } from './gbfDomains'
import {
  captureWindowBossKeyVisibility,
  restoreWindowBossKeyVisibility,
} from './lifecycle'
import { isExistingDirectory, normalizeExtensionRelPath } from './extensionStaging'
import { pickSafePort } from './extensionBridge/netPorts'
import { ScriptingGateExecutor } from './extensionBridge/scriptingGateExecutor'
import { SharedCdpSessionManager } from './extensionBridge/sharedCdpManager'
import type { WindowDockManager } from './windowDockManager'
import {
  buildWsHandshakeResponse,
  consumeWsFrames,
  encodeWsFrame,
  encodeWsTextFrame,
} from './wsCodec'

export { encodeWsFrame, encodeWsTextFrame }

export type TarouContextMenuItem = ExtensionContextMenuItem

import {
  MAX_ASSET_EXISTENCE_CACHE,
  MAX_NOTIFICATION_ICON_CACHE,
  MAX_NOTIFICATION_ICON_BYTES,
  MAX_POPUP_AUTOSIZE_HEIGHT,
  MAX_POPUP_AUTOSIZE_WIDTH,
  MAX_WS_BUFFER_BYTES,
  MAX_WS_FRAME_BYTES,
  MIN_POPUP_AUTOSIZE_HEIGHT,
  MIN_POPUP_AUTOSIZE_WIDTH,
  createEmptyExtensionState,
  type BridgeExtensionState,
  type ScriptingCssPayload,
  type ScriptingInjectionPayload,
  type BridgeHostAdapter,
  type ExtensionRegistration,
  type PopupWindowEntry,
} from './extensionBridge/types'
import {
  buildFrameDetails,
  extractExtensionIdFromUrl,
  getExtensionOrigin,
  matchesChromeUrlPattern,
  normalizeStartNavigation,
  readImageFileAsDataUrl,
  stripUrlFragment,
} from './extensionBridge/urlAndIconUtils'
import { createElectronSessionFetch } from './electronFetch'
import { fetchWithSafeRedirects, readResponseBytesLimited } from './userscripts/remoteFetch'
import { applyOpacityToWindow } from './windowOpacityController'
export type {
  BridgeExtensionState,
  BridgeHostAdapter,
  ExtensionRegistration,
  PopupWindowEntry,
} from './extensionBridge/types'


export class ExtensionHostBridge {
  private readonly adapter: BridgeHostAdapter
  private readonly token: string
  private server: http.Server | null = null
  private port = 0
  private readonly defaultState: BridgeExtensionState
  private readonly extensions = new Map<string, BridgeExtensionState>()
  /**
   * Tokens issued by `issueBridgeToken()` before the Chromium extension id is known.
   * A client that connects during that window is bound to a provisional state that
   * `registerExtension()` later adopts, so no early request is silently misattributed.
   */
  private readonly pendingTokenStates = new Map<string, BridgeExtensionState>()
  private primaryExtensionId: string | null = null
  private popupWindows = new Map<number, PopupWindowEntry>()
  private wsClients = new Set<Socket>()
  private swClients = new Set<Socket>()
  private swWaiters = new Set<(ok: boolean) => void>()
  private socketExtensions = new WeakMap<Socket, string>()
  private heartbeatTimer: NodeJS.Timeout | null = null
  private wiredGameWebContents = new WeakSet<WebContents>()
  /** Last committed main-frame URL per WebContents, used to classify in-page navigations. */
  private lastMainFrameUrl = new WeakMap<WebContents, string>()
  private readonly sharedCdp: SharedCdpSessionManager
  private readonly scriptingGate: ScriptingGateExecutor
  private dockManager: WindowDockManager | null = null
  private getLanguageFn: (() => AppLanguage) | null = null
  private popupOpacity = 1

  constructor(adapter: BridgeHostAdapter) {
    this.adapter = adapter
    const initialProfile = adapter.compatProfile ?? GENERIC_EXTENSION_COMPAT_PROFILE
    this.defaultState = createEmptyExtensionState('__default__', initialProfile, true)
    this.token = this.defaultState.bridgeToken
    this.sharedCdp = new SharedCdpSessionManager({
      canDetachDebugger: () => this.adapter.canDetachDebugger?.() !== false,
    })
    this.scriptingGate = new ScriptingGateExecutor({
      getExtensions: () => this.extensions.values(),
      getGameTabInfo: () => this.adapter.getGameTabInfo(),
      getGameWebContents: () => this.adapter.getGameWebContents(),
      getPopupWindows: () => this.popupWindows.values(),
      canAccessPopupEntry: (entry, state) => this.canAccessPopupEntry(entry, state),
    })
  }

  private getActiveState(): BridgeExtensionState {
    if (this.primaryExtensionId) {
      const primary = this.extensions.get(this.primaryExtensionId)
      if (primary) return primary
    }
    return this.defaultState
  }

  private resolveExtensionState(hint?: {
    extensionId?: string | null
    senderHref?: string | null
    origin?: string | null
  }): BridgeExtensionState {
    if (hint?.extensionId) {
      const byId = this.extensions.get(hint.extensionId)
      if (byId) return byId
    }
    const hrefId = extractExtensionIdFromUrl(hint?.senderHref)
    if (hrefId) {
      const byHref = this.extensions.get(hrefId)
      if (byHref) return byHref
    }
    const originId = extractExtensionIdFromUrl(hint?.origin)
    if (originId) {
      const byOrigin = this.extensions.get(originId)
      if (byOrigin) return byOrigin
    }
    return this.getActiveState()
  }

  /**
   * Issues a fresh per-extension bridge token. The caller writes it into that extension's
   * staged `bridge-config.json` and passes it back through `registerExtension()`.
   */
  issueBridgeToken(): string {
    // Bound the map: a staging failure must not accumulate provisional states forever.
    while (this.pendingTokenStates.size >= 8) {
      const oldest = this.pendingTokenStates.keys().next().value
      if (oldest === undefined) break
      this.pendingTokenStates.delete(oldest)
    }
    const token = crypto.randomBytes(24).toString('hex')
    this.pendingTokenStates.set(
      token,
      createEmptyExtensionState('__pending__', this.defaultState.compatProfile, this.defaultState.audioEnabled, token),
    )
    return token
  }

  /**
   * Resolves the extension state that owns `candidate`. Every registered state and every
   * pre-issued (not yet claimed) token participates; comparison is constant-time and a
   * token can only ever resolve to its own extension.
   */
  private resolveExtensionStateByToken(
    candidate: string | string[] | undefined | null,
  ): BridgeExtensionState | null {
    const raw = Array.isArray(candidate) ? candidate[0] : candidate
    if (typeof raw !== 'string' || !raw) return null
    const probe = Buffer.from(raw, 'utf8')
    for (const state of [this.defaultState, ...this.extensions.values()]) {
      if (this.tokenMatches(probe, state.bridgeToken)) return state
    }
    for (const token of this.pendingTokenStates.keys()) {
      if (this.tokenMatches(probe, token)) {
        return this.pendingTokenStates.get(token) ?? null
      }
    }
    return null
  }

  private tokenMatches(probe: Buffer, expected: string): boolean {
    if (!expected) return false
    const expectedBuf = Buffer.from(expected, 'utf8')
    return probe.length === expectedBuf.length && crypto.timingSafeEqual(probe, expectedBuf)
  }

  private hasRegisteredExtensionOrigin(origin: string): boolean {
    if (!origin) return false
    for (const state of [this.defaultState, ...this.extensions.values()]) {
      if (state.extOrigin && state.extOrigin === origin) return true
    }
    return false
  }

  /**
   * Strict `chrome-extension://<host>` origin: no path, query, fragment, port or whitespace.
   * A booting service worker whose host id is not registered yet may still present its own
   * origin; the token remains the actual authentication factor.
   */
  private isValidChromeExtensionOrigin(origin: string): boolean {
    if (typeof origin !== 'string' || !origin || origin !== origin.trim()) return false
    const match = /^chrome-extension:\/\/([^/?#\s]+)$/i.exec(origin)
    return Boolean(match && match[1].length > 0)
  }

  /**
   * Origin policy for a request authenticated by `extState`:
   *  - a fully registered extension only accepts its own origin;
   *  - a pre-registration pending token accepts any valid extension origin that no other
   *    registered extension already owns, and pins it on first use.
   * Returns null when the origin is acceptable, otherwise the rejection message.
   */
  private validateRequestOrigin(
    extState: BridgeExtensionState,
    origin: string,
  ): string | null {
    if (!origin) return null
    if (extState.extensionId !== '__pending__') {
      return origin === extState.extOrigin ? null : 'Forbidden'
    }
    if (
      !this.isValidChromeExtensionOrigin(origin) ||
      this.hasRegisteredExtensionOrigin(origin)
    ) {
      return 'Forbidden'
    }
    if (extState.extOrigin) {
      return origin === extState.extOrigin ? null : 'Forbidden'
    }
    extState.extOrigin = origin
    return null
  }

  registerExtension(
    reg: ExtensionRegistration,
    options?: { primary?: boolean },
  ): void {
    const extBaseUrl = reg.extBaseUrl.endsWith('/') ? reg.extBaseUrl : `${reg.extBaseUrl}/`
    const existing = this.extensions.get(reg.extensionId)
    const issuedToken = typeof reg.bridgeToken === 'string' && reg.bridgeToken ? reg.bridgeToken : null
    // Adopt the provisional state an early client already authenticated against, so its
    // sockets and events survive the id becoming known.
    const pendingState = issuedToken ? this.pendingTokenStates.get(issuedToken) ?? null : null
    if (pendingState) {
      this.pendingTokenStates.delete(issuedToken!)
    }
    const state =
      existing ??
      pendingState ??
      createEmptyExtensionState(
        reg.extensionId,
        reg.compatProfile ?? GENERIC_EXTENSION_COMPAT_PROFILE,
        reg.audioEnabled ?? this.defaultState.audioEnabled,
        issuedToken ?? undefined,
      )

    const nextExtOrigin = getExtensionOrigin(extBaseUrl)
    const canAdoptPendingSockets =
      !pendingState || !pendingState.extOrigin || pendingState.extOrigin === nextExtOrigin

    if (pendingState && !canAdoptPendingSockets) {
      // The pre-registration client spoke for a different extension origin. Never hand its
      // sockets (or their events) to the extension that just registered under another origin.
      for (const sock of pendingState.wsClients) {
        try {
          sock.destroy()
        } catch {
          // Ignore teardown errors
        }
      }
      for (const sock of pendingState.swClients) {
        try {
          sock.destroy()
        } catch {
          // Ignore teardown errors
        }
      }
      pendingState.wsClients.clear()
      pendingState.swClients.clear()
      pendingState.swWaiters.clear()
    } else if (pendingState) {
      // Sockets that connected before the id became known now belong to the real extension.
      for (const sock of pendingState.wsClients) {
        this.socketExtensions.set(sock, reg.extensionId)
      }
      for (const sock of pendingState.swClients) {
        this.socketExtensions.set(sock, reg.extensionId)
      }
      // A client that connected before registration keeps its sockets and waiters when the
      // already-registered state is reused (e.g. a worker-cache reload with a fresh token).
      if (existing) {
        for (const sock of pendingState.wsClients) existing.wsClients.add(sock)
        for (const sock of pendingState.swClients) {
          existing.swClients.add(sock)
          this.swClients.add(sock)
        }
        for (const waiter of pendingState.swWaiters) existing.swWaiters.add(waiter)
        pendingState.wsClients.clear()
        pendingState.swClients.clear()
        pendingState.swWaiters.clear()
      }
    }

    state.extensionId = reg.extensionId
    if (issuedToken) {
      state.bridgeToken = issuedToken
    }
    state.extBaseUrl = extBaseUrl
    state.extOrigin = nextExtOrigin
    state.extDir = reg.extensionDir ? path.resolve(reg.extensionDir) : null
    state.extSourceDir = reg.extensionSourceDir ? path.resolve(reg.extensionSourceDir) : null
    state.extName = reg.extensionName?.trim() || 'Extension'
    state.actionTitle = state.extName
    state.actionPopupPath = reg.actionPopupPath ?? null
    state.dynamicSidePanelPath = reg.sidePanelPath ?? null
    state.optionsPath = reg.optionsPath ?? null
    state.badgeIconDataUrl = undefined
    this.resetExtensionAssetCache(state)
    if (reg.permissions !== undefined) {
      state.permissions = reg.permissions.filter((p): p is string => typeof p === 'string' && !!p.trim())
    }
    if (reg.hostPermissions !== undefined) {
      state.hostPermissions = Array.from(
        new Set(
          reg.hostPermissions.filter((p): p is string => typeof p === 'string' && !!p.trim()),
        ),
      )
    }
    if (reg.compatProfile !== undefined) {
      state.compatProfile = reg.compatProfile ?? GENERIC_EXTENSION_COMPAT_PROFILE
    }
    if (reg.audioEnabled !== undefined) {
      state.audioEnabled = Boolean(reg.audioEnabled)
    }
    if (reg.wakeWorker !== undefined) {
      state.wakeWorkerFn = reg.wakeWorker
    }
    state.pendingOnInstalled =
      reg.onInstalledReason === 'install' || reg.onInstalledReason === 'update'
        ? {
            reason: reg.onInstalledReason,
            ...(reg.previousVersion ? { previousVersion: reg.previousVersion } : {}),
          }
        : null

    if (!existing) {
      this.extensions.set(reg.extensionId, state)
    }
    const assignedPrimary =
      options?.primary === true
        ? true
        : options?.primary === false
          ? false
          : (state.isPrimary ?? !this.primaryExtensionId)
    state.isPrimary = assignedPrimary
    if (assignedPrimary) {
      this.primaryExtensionId = reg.extensionId
    } else if (this.primaryExtensionId === reg.extensionId) {
      this.primaryExtensionId = null
    }
    if (state.menuItems.size > 0) {
      this.emitContextMenuItemsChanged(state)
    }
    // The service worker may already be connected (re-registration); deliver immediately.
    this.flushPendingOnInstalled(state)
  }

  /**
   * Replays `chrome.runtime.onInstalled`, which Electron declares but never dispatches.
   * Held until a client of this extension can receive it, so a slow worker start still gets it.
   */
  private flushPendingOnInstalled(state: BridgeExtensionState): void {
    const pending = state.pendingOnInstalled
    if (!pending) return
    const hasClient = this.hasActiveSwInSet(state.swClients) || state.wsClients.size > 0
    if (!hasClient) return
    state.pendingOnInstalled = null
    this.sendToExtensionWorkerOrBroadcast(state, {
      type: 'runtime.onInstalled',
      details: {
        reason: pending.reason,
        ...(pending.previousVersion ? { previousVersion: pending.previousVersion } : {}),
      },
    })
  }

  unregisterExtension(extensionId: string): void {
    const state = this.extensions.get(extensionId)
    if (!state) return
    for (const waiter of state.swWaiters) {
      waiter(false)
    }
    state.swWaiters.clear()
    state.swClients.clear()
    state.wsClients.clear()
    state.menuItems.clear()
    state.notificationIconCache.clear()
    this.resetExtensionAssetCache(state)
    state.scriptingActiveTabGrants.clear()
    state.scriptingWorldId = null
    if (state.offscreenWindow && !state.offscreenWindow.isDestroyed()) {
      state.offscreenWindow.destroy()
    }
    state.offscreenWindow = null
    this.scriptingGate.releaseInsertedCssForGameTab(state)
    state.insertedCssKeys.clear()
    this.extensions.delete(extensionId)

    for (const [winId, entry] of Array.from(this.popupWindows.entries())) {
      if (entry.extensionId === extensionId) {
        if (!entry.win.isDestroyed()) {
          entry.win.close()
        }
        this.popupWindows.delete(winId)
      }
    }

    const activeWc = this.adapter.getGameWebContents()
    if (activeWc) {
      void this.sharedCdp.detachExtension(activeWc, extensionId)
    }

    if (this.primaryExtensionId === extensionId) {
      let nextPrimary: string | null = null
      for (const [id, s] of this.extensions.entries()) {
        if (s.isPrimary) {
          nextPrimary = id
          break
        }
      }
      this.primaryExtensionId = nextPrimary
    }
    this.adapter.onContextMenuItemsChanged?.([], state.extName, extensionId)
    this.adapter.onBadgeChanged?.('', extensionId)
  }

  closeExtensionPopups(extensionId: string): void {
    for (const [winId, entry] of Array.from(this.popupWindows.entries())) {
      if (entry.extensionId === extensionId) {
        if (!entry.win.isDestroyed()) {
          entry.win.close()
        }
        this.popupWindows.delete(winId)
      }
    }
  }

  listRegisteredExtensions(): string[] {
    return Array.from(this.extensions.keys())
  }

  /**
   * A popup window may only be addressed by the extension that owns it. The primary/default
   * slot additionally keeps access to legacy `__default__` windows created before Tarou loaded,
   * but a custom extension can never reach another extension's windows.
   */
  private canAccessPopupEntry(entry: PopupWindowEntry, extState: BridgeExtensionState): boolean {
    if (entry.extensionId === extState.extensionId) return true
    const isPrimarySlot =
      extState.extensionId === '__default__' || extState.extensionId === this.primaryExtensionId
    if (!isPrimarySlot) return false
    return entry.extensionId === '__default__' || entry.extensionId === this.primaryExtensionId
  }

  /** Shrinks (or grows) a popup to the rendered content size, clamped to a sane range. */
  private async autoSizePopupWindow(win: BrowserWindow): Promise<void> {
    if (win.isDestroyed()) return
    try {
      const size = (await win.webContents.executeJavaScript(
        // `documentElement.scrollWidth` floors at the viewport width, so measure the body instead:
        // an explicitly sized popup body reports its own width, which is what we want to honour.
        '(() => { const b = document.body; if (!b) return null; const rect = b.getBoundingClientRect(); return { w: Math.ceil(Math.max(rect.width, b.scrollWidth)), h: Math.ceil(Math.max(rect.height, b.scrollHeight)) }; })()',
        false,
      )) as { w?: number; h?: number } | null
      if (!size || win.isDestroyed()) return
      const width = Math.min(
        MAX_POPUP_AUTOSIZE_WIDTH,
        Math.max(MIN_POPUP_AUTOSIZE_WIDTH, Math.round(Number(size.w) || 0)),
      )
      const height = Math.min(
        MAX_POPUP_AUTOSIZE_HEIGHT,
        Math.max(MIN_POPUP_AUTOSIZE_HEIGHT, Math.round(Number(size.h) || 0)),
      )
      win.setContentSize(width, height)
    } catch {
      // Measurement is best-effort: keep the default bounds when the page cannot be read.
    }
  }

  private describeWindowState(
    win: BaseWindow | null | undefined,
  ): 'normal' | 'minimized' | 'maximized' | 'fullscreen' {
    if (!win || win.isDestroyed()) return 'normal'
    if (typeof win.isMinimized === 'function' && win.isMinimized()) return 'minimized'
    if (typeof win.isMaximized === 'function' && win.isMaximized()) return 'maximized'
    if (typeof win.isFullScreen === 'function' && win.isFullScreen()) return 'fullscreen'
    return 'normal'
  }

  setPrimaryExtension(extensionId: string | null): void {
    if (!extensionId) {
      this.primaryExtensionId = null
      return
    }
    if (this.extensions.has(extensionId)) {
      this.primaryExtensionId = extensionId
    }
  }

  setCompatProfile(profile: ExtensionCompatProfile | null, extensionId?: string): void {
    const resolved = profile ?? GENERIC_EXTENSION_COMPAT_PROFILE
    if (extensionId) {
      const state = this.extensions.get(extensionId)
      if (state) state.compatProfile = resolved
      return
    }
    this.defaultState.compatProfile = resolved
    const active = this.getActiveState()
    if (active !== this.defaultState) {
      active.compatProfile = resolved
    }
  }

  getCompatProfile(extensionId?: string): ExtensionCompatProfile {
    return this.resolveExtensionState({ extensionId }).compatProfile
  }

  setGetLanguage(cb: (() => AppLanguage) | null): void {
    this.getLanguageFn = cb
  }

  private getLanguage(): AppLanguage {
    return this.getLanguageFn?.() ?? this.adapter.getLanguage?.() ?? 'zh'
  }

  private t(key: string): string {
    return translate(this.getLanguage(), key)
  }

  setDockManager(dockManager: WindowDockManager | null): void {
    this.dockManager = dockManager
  }

  setExtensionAudioEnabled(extensionId: string, enabled: boolean): void {
    const audioEnabled = Boolean(enabled)
    const state = this.extensions.get(extensionId)
    if (state) {
      state.audioEnabled = audioEnabled
    }
    if (!this.primaryExtensionId || this.primaryExtensionId === extensionId) {
      this.defaultState.audioEnabled = audioEnabled
    }
    for (const entry of this.popupWindows.values()) {
      if (
        (entry.extensionId === extensionId || entry.extensionId === '__default__') &&
        !entry.win.isDestroyed() &&
        !entry.win.webContents.isDestroyed()
      ) {
        entry.win.webContents.setAudioMuted(!audioEnabled)
      }
    }
  }

  isExtensionAudioEnabled(extensionId?: string): boolean {
    return this.resolveExtensionState({ extensionId }).audioEnabled
  }

  setPrimaryExtensionAudioEnabled(enabled: boolean): void {
    const audioEnabled = Boolean(enabled)
    this.defaultState.audioEnabled = audioEnabled
    const active = this.getActiveState()
    active.audioEnabled = audioEnabled
    for (const entry of this.popupWindows.values()) {
      if (
        (entry.extensionId === active.extensionId || entry.extensionId === '__default__') &&
        !entry.win.isDestroyed() &&
        !entry.win.webContents.isDestroyed()
      ) {
        entry.win.webContents.setAudioMuted(!audioEnabled)
      }
    }
  }

  /** Backward-compatible alias for callers wired to the Tarou preset. */
  setTarouSoundEnabled(enabled: boolean): void {
    this.setPrimaryExtensionAudioEnabled(enabled)
  }

  setWakeExtensionWorker(fn: (() => Promise<void>) | null, extensionId?: string): void {
    if (extensionId) {
      const state = this.extensions.get(extensionId)
      if (state) state.wakeWorkerFn = fn
      return
    }
    this.defaultState.wakeWorkerFn = fn
    const active = this.getActiveState()
    if (active !== this.defaultState) {
      active.wakeWorkerFn = fn
    }
  }

  private hasActiveSwInSet(clients: Set<Socket>): boolean {
    for (const sock of clients) {
      if (sock.destroyed) {
        clients.delete(sock)
        this.wsClients.delete(sock)
        this.swClients.delete(sock)
      } else {
        return true
      }
    }
    return false
  }

  hasBackgroundWorkerClient(extensionId?: string): boolean {
    if (extensionId) {
      const state = this.extensions.get(extensionId)
      return state ? this.hasActiveSwInSet(state.swClients) : false
    }
    return this.hasActiveSwInSet(this.swClients)
  }

  waitForBackgroundWorkerClient(timeoutMs = 1500, extensionId?: string): Promise<boolean> {
    if (this.hasBackgroundWorkerClient(extensionId)) {
      return Promise.resolve(true)
    }
    const targetState = extensionId ? this.extensions.get(extensionId) : null
    const waiterSet = targetState ? targetState.swWaiters : this.swWaiters
    return new Promise((resolve) => {
      let settled = false
      const waiter = (ok: boolean) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        waiterSet.delete(waiter)
        resolve(ok)
      }
      const timer = setTimeout(() => waiter(this.hasBackgroundWorkerClient(extensionId)), timeoutMs)
      waiterSet.add(waiter)
    })
  }

  /**
   * Wake hook for a slot. Only the legacy/default or primary slot may borrow the default
   * wake function; a scoped custom extension without its own worker must not wake Tarou.
   */
  private resolveWakeWorkerFn(state: BridgeExtensionState): (() => Promise<void>) | null {
    if (state.wakeWorkerFn) return state.wakeWorkerFn
    const isPrimarySlot =
      state.extensionId === '__default__' || state.extensionId === this.primaryExtensionId
    return isPrimarySlot ? this.defaultState.wakeWorkerFn : null
  }

  async ensureBackgroundWorkerClient(timeoutMs = 1500, extensionId?: string): Promise<boolean> {
    if (this.hasBackgroundWorkerClient(extensionId)) {
      return true
    }
    const state = this.resolveExtensionState({ extensionId })
    const wakeFn = this.resolveWakeWorkerFn(state)
    if (!wakeFn) {
      return false
    }
    try {
      await Promise.all([
        wakeFn(),
        this.waitForBackgroundWorkerClient(timeoutMs, extensionId),
      ])
    } catch {
      // Fall through to current connection check
    }
    return this.hasBackgroundWorkerClient(extensionId)
  }

  private resolveDockManager(): WindowDockManager | null {
    return this.dockManager ?? this.adapter.getDockManager?.() ?? null
  }

  getPort(): number {
    return this.port
  }

  /**
   * Token for a specific extension, or the active (primary/default) token when omitted.
   * Tokens are per-extension: presenting one only ever authenticates its own extension.
   */
  getToken(extensionId?: string): string {
    if (extensionId) {
      const state = this.extensions.get(extensionId)
      if (state) return state.bridgeToken
    }
    return this.getActiveState().bridgeToken || this.token
  }

  getExtensionToken(extensionId: string): string | null {
    return this.extensions.get(extensionId)?.bridgeToken ?? null
  }

  getBadgeText(extensionId?: string): string {
    return this.resolveExtensionState({ extensionId }).badgeText
  }

  /**
   * Live runtime info for a registered extension, or null when the id is unknown.
   * Unlike `getBadgeText()` / `getSidePanelPath()` this never falls back to the active slot,
   * so a caller cannot accidentally attribute Tarou's state to a custom extension.
   */
  getRegisteredExtensionRuntimeInfo(
    extensionId: string,
  ): { badgeText: string; sidePanelPath: string | null } | null {
    const state = this.extensions.get(extensionId)
    if (!state) return null
    return {
      badgeText: state.badgeText,
      sidePanelPath: state.dynamicSidePanelPath,
    }
  }

  getContextMenuItems(extensionId?: string): ExtensionContextMenuItem[] {
    return Array.from(this.resolveExtensionState({ extensionId }).menuItems.values())
  }

  setExtensionMeta(
    extUrl: string | null,
    options?: {
      extensionDir?: string | null
      extensionName?: string | null
      actionPopupPath?: string | null
      sidePanelPath?: string | null
    },
  ): void {
    if (!extUrl) {
      if (this.primaryExtensionId) {
        this.extensions.delete(this.primaryExtensionId)
        this.primaryExtensionId = null
      }
      this.defaultState.badgeIconDataUrl = undefined
      this.resetExtensionAssetCache(this.defaultState)
      this.defaultState.extBaseUrl = ''
      this.defaultState.extOrigin = ''
      this.defaultState.extDir = null
      this.defaultState.extName = 'Extension'
      this.defaultState.actionPopupPath = null
      this.defaultState.dynamicSidePanelPath = null
      return
    }

    const extId = extractExtensionIdFromUrl(extUrl) ?? '__default__'
    if (extId === '__default__') {
      const baseUrl = extUrl.endsWith('/') ? extUrl : `${extUrl}/`
      this.defaultState.badgeIconDataUrl = undefined
      this.resetExtensionAssetCache(this.defaultState)
      this.defaultState.extBaseUrl = baseUrl
      this.defaultState.extOrigin = getExtensionOrigin(baseUrl)
      this.defaultState.extDir = options?.extensionDir ? path.resolve(options.extensionDir) : null
      this.defaultState.extName = options?.extensionName?.trim() || 'Extension'
      this.defaultState.actionPopupPath = options?.actionPopupPath ?? null
      this.defaultState.dynamicSidePanelPath = options?.sidePanelPath ?? null
      if (this.defaultState.menuItems.size > 0) {
        this.emitContextMenuItemsChanged(this.defaultState)
      }
      return
    }

    const hadPrimary = Boolean(this.primaryExtensionId && this.extensions.has(this.primaryExtensionId))
    this.registerExtension(
      {
        extensionId: extId,
        extBaseUrl: extUrl,
        extensionDir: options?.extensionDir,
        extensionName: options?.extensionName,
        actionPopupPath: options?.actionPopupPath,
        sidePanelPath: options?.sidePanelPath,
        compatProfile: this.extensions.get(extId)?.compatProfile ?? this.defaultState.compatProfile,
        audioEnabled: this.extensions.get(extId)?.audioEnabled ?? this.defaultState.audioEnabled,
        wakeWorker: this.extensions.get(extId)?.wakeWorkerFn ?? this.defaultState.wakeWorkerFn,
      },
      { primary: true },
    )

    if (!hadPrimary && this.defaultState.menuItems.size > 0) {
      const target = this.extensions.get(extId)
      if (target && target.menuItems.size === 0) {
        for (const [k, v] of this.defaultState.menuItems.entries()) {
          target.menuItems.set(k, v)
        }
        this.defaultState.menuItems.clear()
        this.emitContextMenuItemsChanged(target)
      }
    }
  }

  private resolveExtensionDisplayName(
    state: BridgeExtensionState,
    targetUrl?: string,
  ): string {
    const url = targetUrl ?? state.extBaseUrl
    if (url) {
      const loaded = findLoadedExtensionForUrl(this.adapter.getGameSession(), url)
      const loadedName = loaded?.name?.trim()
      if (loadedName) return loadedName
    }
    return state.extName || 'Extension'
  }

  private emitContextMenuItemsChanged(state: BridgeExtensionState): void {
    this.adapter.onContextMenuItemsChanged?.(
      Array.from(state.menuItems.values()),
      this.resolveExtensionDisplayName(state),
      state.extensionId === '__default__' ? undefined : state.extensionId,
    )
  }

  private syncHeartbeatTimer(): void {
    if (this.server && this.wsClients.size > 0) {
      if (!this.heartbeatTimer) {
        this.heartbeatTimer = setInterval(() => {
          if (this.wsClients.size === 0) {
            this.syncHeartbeatTimer()
            return
          }
          this.broadcastEvent({ type: 'ping', ts: Date.now() })
        }, 20_000)
        this.heartbeatTimer.unref?.()
      }
      return
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  async start(): Promise<{ port: number; token: string }> {
    if (this.server) {
      return { port: this.port, token: this.getToken() }
    }

    const server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res)
    })

    server.on('upgrade', (req, socket) => {
      this.handleWsUpgrade(req, socket as Socket)
    })

    const port = await pickSafePort({
      listenOnce: () =>
        new Promise<number>((resolve, reject) => {
          const onError = (err: Error): void => reject(err)
          server.once('error', onError)
          server.listen(0, '127.0.0.1', () => {
            server.off('error', onError)
            const addr = server.address()
            if (!addr || typeof addr === 'string') {
              reject(new Error('ExtensionHostBridge failed to bind TCP port'))
              return
            }
            resolve(addr.port)
          })
        }),
      close: () =>
        new Promise<void>((resolve) => {
          server.close(() => resolve())
        }),
    })
    this.server = server
    this.port = port
    this.syncHeartbeatTimer()

    return { port: this.port, token: this.getToken() }
  }

  async stop(): Promise<void> {
    const srv = this.server
    this.server = null
    this.port = 0
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
    this.broadcastEvent({ type: 'bridge.shutdown' })
    for (const waiter of this.swWaiters) {
      waiter(false)
    }
    this.swWaiters.clear()
    this.swClients.clear()
    for (const sock of this.wsClients) {
      try {
        sock.destroy()
      } catch {
        // Ignore teardown error
      }
    }
    this.wsClients.clear()
    this.syncHeartbeatTimer()
    this.pendingTokenStates.clear()
    for (const state of [this.defaultState, ...this.extensions.values()]) {
      for (const waiter of state.swWaiters) {
        waiter(false)
      }
      state.swWaiters.clear()
      state.swClients.clear()
      state.wsClients.clear()
      state.notificationIconCache.clear()
      this.resetExtensionAssetCache(state)
      state.badgeIconDataUrl = undefined
    }
    this.closeAllPopups()

    if (srv) {
      await new Promise<void>((resolve) => {
        srv.closeAllConnections?.()
        srv.close(() => resolve())
      })
    }
  }

  closeAllPopups(): void {
    for (const entry of this.popupWindows.values()) {
      if (!entry.win.isDestroyed()) {
        entry.win.close()
      }
    }
    this.popupWindows.clear()
  }

  getPopupWindows(): BrowserWindow[] {
    const out: BrowserWindow[] = []
    for (const entry of this.popupWindows.values()) {
      if (!entry.win.isDestroyed()) {
        out.push(entry.win)
      }
    }
    return out
  }

  syncPopupsAlwaysOnTop(alwaysOnTop: boolean): void {
    for (const entry of this.popupWindows.values()) {
      if (!entry.win.isDestroyed()) {
        entry.win.setAlwaysOnTop(alwaysOnTop, 'floating')
      }
    }
  }

  syncPopupsOpacity(opacity: number): void {
    this.popupOpacity = opacity
    for (const entry of this.popupWindows.values()) {
      applyOpacityToWindow(entry.win, opacity)
    }
  }

  setKeepRunningInBackground(enabled: boolean): void {
    const allowThrottling = !enabled
    for (const entry of this.popupWindows.values()) {
      if (!entry.win.isDestroyed() && !entry.win.webContents.isDestroyed()) {
        entry.win.webContents.setBackgroundThrottling(allowThrottling)
      }
    }
  }

  hidePopupsForBossKey(muteOnHide = true): void {
    for (const entry of this.popupWindows.values()) {
      if (entry.win.isDestroyed()) continue
      const { wasVisible, wasMinimized } = captureWindowBossKeyVisibility(entry.win)
      entry.wasMinimizedBeforeBossKey = wasMinimized
      entry.wasVisibleBeforeBossKey = wasVisible
      const wc = entry.win.webContents
      entry.wasMutedBeforeBossKey = !wc.isDestroyed() ? wc.isAudioMuted() : false
      if (muteOnHide && !wc.isDestroyed()) {
        wc.setAudioMuted(true)
      }
      if (wasVisible) {
        entry.win.hide()
      }
    }
  }

  restorePopupsFromBossKey(): void {
    const mainWin = this.adapter.getMainWindow()
    const parentAlwaysOnTop = Boolean(mainWin && !mainWin.isDestroyed() && mainWin.isAlwaysOnTop())
    const dockManager = this.resolveDockManager()
    for (const entry of this.popupWindows.values()) {
      if (entry.win.isDestroyed()) continue
      const wc = entry.win.webContents
      if (!wc.isDestroyed()) {
        const audioEnabled = this.isExtensionAudioEnabled(entry.extensionId)
        wc.setAudioMuted(entry.wasMutedBeforeBossKey || !audioEnabled)
      }
      const wasVisible = entry.wasVisibleBeforeBossKey
      const wasMinimized = entry.wasMinimizedBeforeBossKey
      entry.wasVisibleBeforeBossKey = false
      entry.wasMinimizedBeforeBossKey = false
      restoreWindowBossKeyVisibility(entry.win, {
        wasVisible,
        wasMinimized,
        onBeforeShow: () => {
          dockManager?.prepareWindowForShow(entry.dockKey)
        },
        onAfterShow: () => {
          if (parentAlwaysOnTop) {
            entry.win.setAlwaysOnTop(true, 'floating')
          }
        },
      })
    }
    dockManager?.syncAllDockedWindows()
  }

  private isExclusivePopupEntry(entry: PopupWindowEntry): boolean {
    if (entry.win.isDestroyed()) return false
    const liveUrl = entry.win.webContents.getURL() || ''
    const state = this.resolveExtensionState({
      extensionId: entry.extensionId,
      senderHref: entry.metaUrl,
    })
    return Boolean(
      state.compatProfile.isExclusivePopup?.({ metaUrl: entry.metaUrl, liveUrl }) ??
        state.compatProfile.isWindowPanelPopup?.({ metaUrl: entry.metaUrl, liveUrl }),
    )
  }

  hasOpenExclusivePopup(extensionId?: string): boolean {
    for (const entry of this.popupWindows.values()) {
      if (extensionId && entry.extensionId !== extensionId && entry.extensionId !== '__default__') {
        continue
      }
      if (this.isExclusivePopupEntry(entry)) return true
    }
    return false
  }

  closeExclusivePopups(extensionId?: string): void {
    for (const [id, entry] of Array.from(this.popupWindows.entries())) {
      if (extensionId && entry.extensionId !== extensionId && entry.extensionId !== '__default__') {
        continue
      }
      if (this.isExclusivePopupEntry(entry)) {
        entry.win.close()
        this.popupWindows.delete(id)
      }
    }
  }

  hasOpenWindowPanelPopup(): boolean {
    return this.hasOpenExclusivePopup()
  }

  closeWindowPanelPopups(): void {
    this.closeExclusivePopups()
  }

  clearExtensionRegistrationState(extensionId?: string): void {
    const state = this.resolveExtensionState({ extensionId })
    state.menuItems.clear()
    state.badgeText = ''
    const wc = this.adapter.getGameWebContents()
    if (wc) {
      this.sharedCdp.clearTracking(wc, extensionId)
    }
    this.emitContextMenuItemsChanged(state)
    this.adapter.onBadgeChanged?.('', state.extensionId === '__default__' ? undefined : state.extensionId)
  }

  restoreContextMenuItems(items: ExtensionContextMenuItem[], extensionId?: string): void {
    const state = this.resolveExtensionState({ extensionId })
    state.menuItems.clear()
    for (const item of items) {
      if (item && typeof item.id === 'string' && typeof item.title === 'string') {
        state.menuItems.set(item.id, {
          id: item.id,
          title: item.title,
          contexts: Array.isArray(item.contexts) && item.contexts.length > 0 ? item.contexts : ['all'],
        })
      }
    }
    this.emitContextMenuItemsChanged(state)
  }

  /**
   * `chrome.webNavigation` has no Electron equivalent, so navigation events are derived from
   * webContents lifecycle events. Filters are applied in the shim, so every extension that
   * declared the permission receives the raw event and decides for itself.
   * Only the game tab is observed: extension popup windows are separate windows here, not tabs,
   * and sub-frame navigation is not tracked.
   */
  private emitWebNavigationEvent(type: string, url: string, extra?: Record<string, unknown>): void {
    const payload = {
      type,
      details: {
        tabId: this.adapter.getGameTabInfo().id,
        frameId: 0,
        parentFrameId: -1,
        frameType: 'outermost_frame',
        url,
        timeStamp: Date.now(),
        transitionType: 'link',
        transitionQualifiers: [],
        ...extra,
      },
    }
    for (const state of this.extensions.values()) {
      // Chrome only delivers these events to extensions that declared the permission.
      if (!state.permissions.includes('webNavigation')) continue
      this.sendToExtensionWorkerOrBroadcast(state, payload)
    }
    if (this.extensions.size === 0) {
      this.sendToBackgroundWorkerOrBroadcast(payload)
    }
  }

  attachToGameWebContents(wc: WebContents): void {
    if (wc.isDestroyed() || this.wiredGameWebContents.has(wc)) return
    this.wiredGameWebContents.add(wc)

    const dbg = wc.debugger
    dbg.on('message', (_event, method, params) => {
      const attached = this.sharedCdp.getAttachedExtensions(wc)
      if (!attached || attached.size === 0) return
      if (method === 'Network.webSocketFrameReceived') {
        if (this.wsClients.size === 0) return
        const gameTab = this.adapter.getGameTabInfo()
        const payload = {
          type: 'debugger.onEvent',
          source: { tabId: gameTab.id },
          method,
          params,
        }
        const frame = encodeWsTextFrame(JSON.stringify(payload))
        for (const extId of attached) {
          if (extId === '__default__') {
            this.broadcastEncodedFrame(frame)
            continue
          }
          const state = this.extensions.get(extId)
          if (state) {
            this.sendEncodedFrameToExtensionWorkerOrBroadcast(state, frame)
          }
        }
      }
    })

    dbg.on('detach', (_event, reason) => {
      const prevIds = this.sharedCdp.handleExternalDetach(wc)
      const activeWc = this.adapter.getGameWebContents()
      if (prevIds.length === 0 || this.wsClients.size === 0 || (activeWc && activeWc !== wc)) {
        return
      }
      const gameTab = this.adapter.getGameTabInfo()
      const payload = {
        type: 'debugger.onDetach',
        source: { tabId: gameTab.id },
        reason,
      }
      const frame = encodeWsTextFrame(JSON.stringify(payload))
      for (const extId of prevIds) {
        if (extId === '__default__') {
          this.broadcastEncodedFrame(frame)
          continue
        }
        const state = this.extensions.get(extId)
        if (state) {
          this.sendEncodedFrameToExtensionWorkerOrBroadcast(state, frame)
        }
      }
    })

    const emitTabUpdated = (url: string) => {
      const payload = () => {
        const gameTab = this.adapter.getGameTabInfo()
        return {
          type: 'tabs.onUpdated',
          tabId: gameTab.id,
          changeInfo: { status: 'complete', url },
          tab: gameTab,
        }
      }
      const activeState = this.getActiveState()
      if (!this.hasBackgroundWorkerClient() && (activeState.wakeWorkerFn ?? this.defaultState.wakeWorkerFn)) {
        void this.ensureBackgroundWorkerClient()
          .then(() => this.sendToBackgroundWorkerOrBroadcast(payload()))
          .catch(() => {})
        return
      }
      this.sendToBackgroundWorkerOrBroadcast(payload())
    }

    // Chrome revokes `activeTab` on cross-document navigation; mirror that so a grant obtained on
    // one page never silently carries over to the next document.
    wc.on('did-navigate', (_e, url) => {
      this.scriptingGate.revokeAllActiveTabGrants()
      this.lastMainFrameUrl.set(wc, url)
      this.emitWebNavigationEvent('webNavigation.onCommitted', url)
      emitTabUpdated(url)
    })
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      emitTabUpdated(url)
      if (isMainFrame === false) return
      const previous = this.lastMainFrameUrl.get(wc) ?? ''
      this.lastMainFrameUrl.set(wc, url)
      // Same document: only the fragment changed -> reference fragment, otherwise history state.
      const fragmentOnly = stripUrlFragment(previous) === stripUrlFragment(url)
      this.emitWebNavigationEvent(
        fragmentOnly
          ? 'webNavigation.onReferenceFragmentUpdated'
          : 'webNavigation.onHistoryStateUpdated',
        url,
      )
    })

    wc.on('did-start-navigation', (first: unknown, legacyUrl?: string, legacyInPlace?: boolean, legacyMainFrame?: boolean) => {
      const detail = normalizeStartNavigation(first, legacyUrl, legacyInPlace, legacyMainFrame)
      if (!detail.isMainFrame || detail.isSameDocument || !detail.url) return
      this.emitWebNavigationEvent('webNavigation.onBeforeNavigate', detail.url)
    })
    wc.on('dom-ready', () => {
      const url = wc.getURL()
      if (url) this.emitWebNavigationEvent('webNavigation.onDOMContentLoaded', url)
    })
    wc.on('did-finish-load', () => {
      const url = wc.getURL()
      if (url) this.emitWebNavigationEvent('webNavigation.onCompleted', url)
    })
    wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
      // -3 is ERR_ABORTED (a superseded navigation), which Chrome does not surface either.
      if (isMainFrame === false || errorCode === -3) return
      this.emitWebNavigationEvent(
        'webNavigation.onErrorOccurred',
        validatedURL || wc.getURL(),
        { error: errorDescription },
      )
    })
  }

  private getExtensionBadgeIconDataUrl(state: BridgeExtensionState): string | undefined {
    if (state.badgeIconDataUrl !== undefined) {
      return state.badgeIconDataUrl ?? undefined
    }
    let resolved: string | undefined
    const iconPath = resolveExtensionWindowIconPath({
      url: state.extBaseUrl,
      session: this.adapter.getGameSession(),
      fallbackExtensionDir: state.extDir,
      preferredSizes: DEFAULT_EXTENSION_BADGE_ICON_SIZES,
      extraAllowedRoots: [state.extSourceDir],
    })
    if (iconPath) {
      resolved = readImageFileAsDataUrl(iconPath)
    }
    if (!resolved) {
      try {
        const appIcon = resolveAppNotificationIconPath()
        if (appIcon) {
          resolved = readImageFileAsDataUrl(appIcon)
        }
      } catch {
        // Ignore app icon lookup errors in headless/mocked test environments
      }
    }
    state.badgeIconDataUrl = resolved ?? null
    return resolved
  }

  private resolveExtensionRelativeIconDataUrl(
    state: BridgeExtensionState,
    rawUrl: string,
  ): string | undefined {
    if (!state.extDir) return undefined
    let relPath = rawUrl.trim()
    if (!relPath) return undefined
    if (relPath.startsWith('chrome-extension://')) {
      try {
        relPath = new URL(relPath).pathname
      } catch {
        return undefined
      }
    }
    const targetPath = resolveExtensionAssetFilePath(state.extDir, relPath, [state.extSourceDir])
    return targetPath ? readImageFileAsDataUrl(targetPath) : undefined
  }

  private async resolveNotificationIconDataUrl(
    state: BridgeExtensionState,
    rawIconUrl?: string,
  ): Promise<string | undefined> {
    const trimmed = typeof rawIconUrl === 'string' ? rawIconUrl.trim() : ''
    if (trimmed.startsWith('data:image/') && trimmed.length <= MAX_NOTIFICATION_ICON_BYTES) {
      return trimmed
    }

    // Only remote https icons are fetched. Loopback/local endpoints are refused: an extension
    // must not be able to make the host read its own local services as a notification image.
    if (trimmed.startsWith('https://')) {
      const cached = state.notificationIconCache.get(trimmed)
      if (cached) {
        state.notificationIconCache.delete(trimmed)
        state.notificationIconCache.set(trimmed, cached)
        return cached
      }

      const session = this.adapter.getGameSession()
      const sessionFetch = createElectronSessionFetch(session)
      if (session && sessionFetch) {
        try {
          const resolveProxy =
            typeof session.resolveProxy === 'function'
              ? (url: string) => session.resolveProxy(url)
              : undefined
          const resp = await fetchWithSafeRedirects(
            (url, init) => sessionFetch(url, init),
            trimmed,
            { signal: AbortSignal.timeout(2500) },
            {
              allowHttp: false,
              ...(this.adapter.lookupHostname ? { lookup: this.adapter.lookupHostname } : {}),
              ...(resolveProxy ? { resolveProxy } : {}),
            },
          )
          if (resp.ok) {
            const contentTypeHeader =
              resp.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? ''
            // Non-image payloads (HTML error pages, JSON) are never rendered as an icon.
            if (contentTypeHeader.startsWith('image/')) {
              const bytes = await readResponseBytesLimited(resp, MAX_NOTIFICATION_ICON_BYTES)
              if (bytes.byteLength > 0) {
                const dataUrl = `data:${contentTypeHeader};base64,${bytes.toString('base64')}`
                if (state.notificationIconCache.size >= MAX_NOTIFICATION_ICON_CACHE) {
                  const oldestKey = state.notificationIconCache.keys().next().value
                  if (oldestKey !== undefined) {
                    state.notificationIconCache.delete(oldestKey)
                  }
                }
                state.notificationIconCache.set(trimmed, dataUrl)
                return dataUrl
              }
            }
          }
        } catch {
          // Fall back to extension icon when remote fetch fails, exceeds limits, or times out
        }
      }
      return this.getExtensionBadgeIconDataUrl(state)
    }

    if (trimmed) {
      const localExtIcon = this.resolveExtensionRelativeIconDataUrl(state, trimmed)
      if (localExtIcon) {
        return localExtIcon
      }
    }

    return this.getExtensionBadgeIconDataUrl(state)
  }

  private async emitNotificationAsync(
    params: {
      id?: string
      title: string
      message: string
      iconUrl?: string
      silent?: boolean
      bypassInGamePreference?: boolean
    },
    state: BridgeExtensionState = this.getActiveState(),
  ): Promise<void> {
    const sourceName = this.resolveExtensionDisplayName(state)
    const title = params.title || sourceName
    const silent = params.silent ?? true
    const prefs = this.adapter.getNotificationPreferences?.() ?? {
      inGameToastEnabled: true,
      desktopNotificationEnabled: true,
    }
    const showInGame = params.bypassInGamePreference ? true : prefs.inGameToastEnabled
    const showDesktop = prefs.desktopNotificationEnabled

    if (showInGame) {
      this.adapter.onNotification?.({ title, message: params.message })
    }

    if (!showDesktop) {
      return
    }

    if (this.adapter.showDesktopNotification) {
      const [iconDataUrl, badgeIconDataUrl] = await Promise.all([
        this.resolveNotificationIconDataUrl(state, params.iconUrl),
        Promise.resolve(this.getExtensionBadgeIconDataUrl(state)),
      ])
      if (this.adapter.getNotificationPreferences?.().desktopNotificationEnabled === false) {
        return
      }
      this.adapter.showDesktopNotification({
        id: params.id || `ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        sourceName,
        title,
        message: params.message,
        iconDataUrl,
        badgeIconDataUrl,
        silent,
        createdAt: Date.now(),
      })
      return
    }

    if (Notification.isSupported()) {
      const iconPath =
        resolveExtensionWindowIconPath({
          url: state.extBaseUrl,
          session: this.adapter.getGameSession(),
          fallbackExtensionDir: state.extDir,
          preferredSizes: DEFAULT_EXTENSION_BADGE_ICON_SIZES,
          extraAllowedRoots: [state.extSourceDir],
        }) ?? resolveAppNotificationIconPath()
      new Notification({
        title,
        body: params.message,
        silent,
        ...(iconPath ? { icon: iconPath } : {}),
      }).show()
      scheduleDevNotificationShortcutCleanup()
    }
  }

  private async dispatchWorkerContextMenuClick(
    state: BridgeExtensionState,
    menuItemId: string,
    extra: { srcUrl?: string; pageUrl?: string } | undefined,
    pageUrl: string,
    gameTab: { id: number; windowId: number; url: string; title: string },
  ): Promise<void> {
    const targetExtId = state.extensionId === '__default__' ? undefined : state.extensionId
    if (!this.hasBackgroundWorkerClient(targetExtId) && this.resolveWakeWorkerFn(state)) {
      await this.ensureBackgroundWorkerClient(2000, targetExtId)
    }
    this.sendToExtensionWorkerOrBroadcast(state, {
      type: 'contextMenus.onClicked',
      info: {
        menuItemId,
        srcUrl: extra?.srcUrl,
        pageUrl,
      },
      tab: { ...gameTab, url: pageUrl },
    })
  }

  private findStateOwningMenuItem(menuItemId: string): BridgeExtensionState | null {
    for (const state of this.extensions.values()) {
      if (state.menuItems.has(menuItemId)) {
        return state
      }
    }
    return null
  }

  dispatchContextMenuClick(
    menuItemId: string,
    extra?: { srcUrl?: string; pageUrl?: string },
    extensionId?: string,
  ): void {
    const state =
      (extensionId ? this.extensions.get(extensionId) : null) ??
      this.findStateOwningMenuItem(menuItemId) ??
      this.getActiveState()
    const targetExtId = state.extensionId === '__default__' ? undefined : state.extensionId
    const gameTab = this.adapter.getGameTabInfo()
    const pageUrl = extra?.pageUrl || gameTab.url
    const lang = this.getLanguageFn?.() ?? this.adapter.getLanguage?.() ?? 'zh'

    const notify = (title: string, message: string): void => {
      void this.emitNotificationAsync(
        { title, message, silent: true, bypassInGamePreference: true },
        state,
      )
    }

    if (
      state.compatProfile.dispatchContextMenuClick?.({
        menuItemId,
        extra,
        pageUrl,
        language: lang,
        gameTab,
        notify,
        notifyGamePageOnly: () => {
          const gameOnly =
            state.compatProfile.gamePageOnlyNotification?.(lang) ??
            GENERIC_EXTENSION_COMPAT_PROFILE.gamePageOnlyNotification?.(lang) ?? {
              title: translate(lang, 'extensionNotice.title'),
              message: translate(lang, 'extensionNotice.gamePageOnly'),
            }
          notify(gameOnly.title, gameOnly.message)
        },
        closeExclusivePopups: () => {
          if (state === this.getActiveState()) {
            this.closeWindowPanelPopups()
          } else {
            this.closeExclusivePopups(targetExtId)
          }
        },
        closeWindowPanelPopups: () => this.closeWindowPanelPopups(),
        openSidePanel: () => this.adapter.openSidePanel(),
        openPopup: (pathAndQuery) => {
          if (state === this.getActiveState()) {
            this.openExtensionPopup(pathAndQuery)
          } else {
            this.openExtensionPopup(pathAndQuery, targetExtId)
          }
        },
        ensureWorker: () => {
          void this.ensureBackgroundWorkerClient(1500, targetExtId).catch(() => {})
        },
      })
    ) {
      return
    }

    void this.dispatchWorkerContextMenuClick(state, menuItemId, extra, pageUrl, gameTab)
  }

  /**
   * Dispatches a toolbar action invocation.
   * `activeTab` is only granted for a real user gesture (host toolbar/menu click). The
   * `chrome.action.openPopup` RPC is extension-initiated and must pass `userGesture: false`,
   * otherwise an extension could mint its own `activeTab` grant.
   */
  dispatchActionClicked(extensionId?: string, options?: { userGesture?: boolean }): void {
    const state = this.resolveExtensionState({ extensionId })
    const targetExtId = state.extensionId === '__default__' ? undefined : state.extensionId
    if (options?.userGesture === true) {
      this.scriptingGate.grantActiveTabAccess(state, this.adapter.getGameTabInfo().id)
    }
    if (state.actionPopupPath) {
      if (extensionId === undefined) {
        this.openExtensionPopup(state.actionPopupPath)
      } else {
        this.openExtensionPopup(state.actionPopupPath, targetExtId)
      }
      return
    }
    if (!this.hasBackgroundWorkerClient(targetExtId) && this.resolveWakeWorkerFn(state)) {
      void this.ensureBackgroundWorkerClient(1500, targetExtId)
        .then(() => {
          this.sendToExtensionWorkerOrBroadcast(state, {
            type: 'action.onClicked',
            tab: this.adapter.getGameTabInfo(),
          })
        })
        .catch(() => {})
      return
    }
    const gameTab = this.adapter.getGameTabInfo()
    this.sendToExtensionWorkerOrBroadcast(state, {
      type: 'action.onClicked',
      tab: gameTab,
    })
  }

  /**
   * Opens an extension page in a popup window.
   * `userGesture` marks host-UI entry points (toolbar button, "open popup") so the extension gets
   * `activeTab` access to the game tab, exactly like clicking its toolbar icon in Chrome.
   */
  openExtensionPopup(
    pathAndQuery: string,
    extensionId?: string,
    options?: { userGesture?: boolean },
  ): { id: number; url: string } {
    const state = this.resolveExtensionState({ extensionId })
    if (options?.userGesture === true) {
      this.scriptingGate.grantActiveTabAccess(state, this.adapter.getGameTabInfo().id)
    }
    const created = this.createOrFocusPopupWindow({ url: pathAndQuery }, state)
    return { id: created.id, url: created.url }
  }

  openSidePanelWindow(extensionId?: string): { id: number; url: string } | null {
    const state = this.resolveExtensionState({ extensionId })
    const sidePath = state.dynamicSidePanelPath
    if (!sidePath) return null
    const created = this.createOrFocusPopupWindow(
      { url: sidePath, width: 400, height: 780 },
      state,
    )
    return { id: created.id, url: created.url }
  }

  openOptionsPage(extensionId?: string): { id: number; url: string } | null {
    const state = this.resolveExtensionState({ extensionId })
    if (!state.optionsPath) return null
    const created = this.createOrFocusPopupWindow({ url: state.optionsPath }, state)
    return { id: created.id, url: created.url }
  }

  private resetExtensionAssetCache(state: BridgeExtensionState): void {
    state.resolvedExtDir = undefined
    state.assetExistenceCache.clear()
  }

  private resolveAuthoritativeExtensionDir(state: BridgeExtensionState): string | null {
    if (state.resolvedExtDir !== undefined) return state.resolvedExtDir
    const resolved = isExistingDirectory(state.extDir)
      ? state.extDir
      : isExistingDirectory(state.extSourceDir)
        ? state.extSourceDir
        : null
    state.resolvedExtDir = resolved
    return resolved
  }

  private hasExtensionAssetFile(
    state: BridgeExtensionState,
    rootDir: string,
    rawRelPath: string,
  ): boolean {
    const normalized = normalizeExtensionRelPath(rawRelPath)
    if (!normalized) return false
    const cached = state.assetExistenceCache.get(normalized)
    if (cached !== undefined) return cached
    const extraRoots =
      state.extSourceDir && state.extSourceDir !== rootDir ? [state.extSourceDir] : undefined
    const exists = Boolean(resolveExtensionAssetFilePath(rootDir, normalized, extraRoots))
    if (state.assetExistenceCache.size >= MAX_ASSET_EXISTENCE_CACHE) {
      state.assetExistenceCache.clear()
    }
    state.assetExistenceCache.set(normalized, exists)
    return exists
  }

  resolveQuickViewPath(
    target: string,
    gameTabId = this.adapter.getGameTabInfo().id,
    extensionId?: string,
  ): string | null {
    const state = this.resolveExtensionState({ extensionId })
    const resolver = state.compatProfile.resolveQuickViewPath
    if (!resolver) return null
    const rootDir = this.resolveAuthoritativeExtensionDir(state)
    return (
      resolver.call(state.compatProfile, target, gameTabId, {
        optionsPath: state.optionsPath,
        ...(rootDir
          ? {
              hasExtensionFile: (relPath: string) =>
                this.hasExtensionAssetFile(state, rootDir, relPath),
            }
          : {}),
      }) ?? null
    )
  }

  getSidePanelPath(extensionId?: string): string | null {
    return this.resolveExtensionState({ extensionId }).dynamicSidePanelPath
  }

  private writeFrameToSockets(sockets: Set<Socket>, frame: Buffer): void {
    let removed = false
    for (const sock of sockets) {
      if (sock.destroyed) {
        sockets.delete(sock)
        if (this.wsClients.delete(sock)) removed = true
        this.swClients.delete(sock)
        continue
      }
      try {
        sock.write(frame)
      } catch {
        sockets.delete(sock)
        if (this.wsClients.delete(sock)) removed = true
        this.swClients.delete(sock)
      }
    }
    if (removed) {
      this.syncHeartbeatTimer()
    }
  }

  private sendEncodedFrameToExtensionWorkerOrBroadcast(
    state: BridgeExtensionState,
    frame: Buffer,
  ): void {
    if (this.hasActiveSwInSet(state.swClients)) {
      this.writeFrameToSockets(state.swClients, frame)
      return
    }
    if (state.wsClients.size > 0) {
      this.writeFrameToSockets(state.wsClients, frame)
      return
    }
    // Only the legacy/default slot may fall back to the shared broadcast. A scoped extension
    // event must never leak into another extension's worker (e.g. Tarou) when its own
    // service worker is asleep or reconnecting; dropping it is the safe outcome.
    if (state.extensionId === '__default__') {
      this.sendEncodedFrameToBackgroundWorkerOrBroadcast(frame)
    }
  }

  private sendEncodedFrameToBackgroundWorkerOrBroadcast(frame: Buffer): void {
    if (this.hasBackgroundWorkerClient()) {
      this.writeFrameToSockets(this.swClients, frame)
      return
    }
    this.broadcastEncodedFrame(frame)
  }

  private broadcastEncodedFrame(frame: Buffer): void {
    if (this.wsClients.size === 0) return
    this.writeFrameToSockets(this.wsClients, frame)
  }

  private sendToExtensionWorkerOrBroadcast(
    state: BridgeExtensionState,
    eventPayload: Record<string, unknown>,
  ): void {
    const frame = encodeWsTextFrame(JSON.stringify(eventPayload))
    this.sendEncodedFrameToExtensionWorkerOrBroadcast(state, frame)
  }

  private sendToBackgroundWorkerOrBroadcast(eventPayload: Record<string, unknown>): void {
    const frame = encodeWsTextFrame(JSON.stringify(eventPayload))
    this.sendEncodedFrameToBackgroundWorkerOrBroadcast(frame)
  }

  broadcastEvent(eventPayload: Record<string, unknown>): void {
    if (this.wsClients.size === 0) return
    const frame = encodeWsTextFrame(JSON.stringify(eventPayload))
    this.broadcastEncodedFrame(frame)
  }

  private async handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const origin =
      typeof req.headers.origin === 'string' && req.headers.origin ? req.headers.origin : ''
    // Never emit `Access-Control-Allow-Origin: *`: the bridge is a privileged local endpoint.
    // Only a registered extension origin is reflected, and only after it matches its own token.
    res.setHeader('Vary', 'Origin')

    if (req.method === 'OPTIONS') {
      // A booting service worker may preflight before `registerExtension()` has run; its own
      // extension origin is acceptable while a token is pending. The POST itself still needs
      // the secret token and an exact origin binding.
      const preflightAllowed =
        this.hasRegisteredExtensionOrigin(origin) ||
        (this.pendingTokenStates.size > 0 && this.isValidChromeExtensionOrigin(origin))
      if (origin && !preflightAllowed) {
        res.writeHead(403, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: 'Forbidden' }))
        return
      }
      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin)
      }
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Bridge-Token')
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
      res.writeHead(204)
      res.end()
      return
    }

    const extState = this.resolveExtensionStateByToken(req.headers['x-bridge-token'])
    if (!extState) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }))
      return
    }
    // A request that carries an Origin must come from the extension that owns the token.
    // A pending token pins the first valid extension origin it sees.
    if (this.validateRequestOrigin(extState, origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: 'Forbidden' }))
      return
    }
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin)
    }

    let url: URL
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1')
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: 'Bad Request' }))
      return
    }
    if (req.method !== 'POST' || url.pathname !== '/rpc') {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: 'Not found' }))
      return
    }

    try {
      const bodyStr = await this.readBody(req)
      const parsed = JSON.parse(bodyStr || '{}') as {
        method?: string
        args?: unknown[]
        senderHref?: string
        extensionId?: string
      }
      // The token decides the owner. A body-supplied id may only restate it, never override it.
      const claimedId = typeof parsed.extensionId === 'string' ? parsed.extensionId : ''
      if (claimedId) {
        if (extState.extensionId === '__pending__') {
          // Before registration the extension id is only known from the payload; when an
          // Origin is present it must agree with that origin's host.
          if (origin) {
            const originExtensionId = extractExtensionIdFromUrl(origin)
            if (!originExtensionId || claimedId !== originExtensionId) {
              res.writeHead(403, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ ok: false, error: 'Forbidden' }))
              return
            }
          }
        } else if (claimedId !== extState.extensionId) {
          res.writeHead(403, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: false, error: 'Forbidden' }))
          return
        }
      }
      const result = await this.dispatchRpc(
        parsed.method ?? '',
        Array.isArray(parsed.args) ? parsed.args : [],
        parsed.senderHref ?? '',
        extState,
      )
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true, result }))
    } catch (err) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      )
    }
  }

  private handleWsUpgrade(req: http.IncomingMessage, socket: Socket): void {
    let reqUrl: URL
    try {
      reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
    } catch {
      // A malformed request target must never throw out of the `upgrade` listener.
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n')
      socket.destroy()
      return
    }
    if (reqUrl.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n')
      socket.destroy()
      return
    }
    const key = req.headers['sec-websocket-key']
    const extState = this.resolveExtensionStateByToken(reqUrl.searchParams.get('token'))
    if (!extState || typeof key !== 'string') {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }
    // The WebSocket `Origin` must belong to the extension the token was issued for.
    const wsOrigin =
      typeof req.headers.origin === 'string' && req.headers.origin ? req.headers.origin : ''
    if (this.validateRequestOrigin(extState, wsOrigin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
      socket.destroy()
      return
    }

    socket.write(buildWsHandshakeResponse(key))

    const role = reqUrl.searchParams.get('role')
    this.socketExtensions.set(socket, extState.extensionId)
    this.wsClients.add(socket)
    extState.wsClients.add(socket)
    this.syncHeartbeatTimer()
    if (role === 'sw') {
      this.swClients.add(socket)
      extState.swClients.add(socket)
      for (const waiter of extState.swWaiters) {
        waiter(true)
      }
      extState.swWaiters.clear()
      for (const waiter of this.swWaiters) {
        waiter(true)
      }
      this.swWaiters.clear()
      this.flushPendingOnInstalled(extState)
    }
    let buf: Buffer = Buffer.alloc(0)

    socket.on('data', (chunk: Buffer) => {
      const parsed = consumeWsFrames(buf, chunk, {
        maxFrameBytes: MAX_WS_FRAME_BYTES,
        maxBufferBytes: MAX_WS_BUFFER_BYTES,
      })
      buf = parsed.nextBuffer
      if (parsed.overflow || parsed.closed) {
        buf = Buffer.alloc(0)
        socket.destroy()
        return
      }
      for (const pingPayload of parsed.pingPayloads) {
        socket.write(encodeWsFrame(0xA, pingPayload))
      }
    })

    const cleanup = () => {
      buf = Buffer.alloc(0)
      this.wsClients.delete(socket)
      this.swClients.delete(socket)
      extState.wsClients.delete(socket)
      extState.swClients.delete(socket)
      this.syncHeartbeatTimer()
    }
    socket.on('end', () => {
      cleanup()
      if (!socket.destroyed) {
        socket.destroy()
      }
    })
    socket.on('close', cleanup)
    socket.on('error', cleanup)
  }

  private readBody(req: http.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      let total = 0
      req.on('data', (chunk: Buffer) => {
        total += chunk.length
        if (total > 2 * 1024 * 1024) {
          reject(new Error('RPC body too large'))
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      req.on('error', reject)
    })
  }

  private assertDebuggerPermission(state: BridgeExtensionState): void {
    if (!state.permissions.includes('debugger')) {
      throw new Error('The "debugger" permission is required to use chrome.debugger')
    }
  }

  private async dispatchRpc(
    method: string,
    args: unknown[],
    senderHref: string,
    extState: BridgeExtensionState = this.getActiveState(),
  ): Promise<unknown> {
    const gameTab = this.adapter.getGameTabInfo()
    const targetExtId = extState.extensionId === '__default__' ? undefined : extState.extensionId

    switch (method) {
      case 'runtime.getContexts': {
        const contexts: Array<Record<string, unknown>> = []
        const side = this.adapter.getSidePanelInfo()
        const sideMatchesExt =
          !extState.extOrigin ||
          !side.url ||
          side.url.startsWith(extState.extOrigin)
        if (side.mounted && side.url && sideMatchesExt && !this.hasOpenExclusivePopup(targetExtId)) {
          const contextId =
            extState.extensionId === '__default__' || extState.extensionId === this.primaryExtensionId
              ? 'extension-side-panel'
              : `${extState.extensionId}-side-panel`
          contexts.push({
            contextType: 'SIDE_PANEL',
            contextId,
            documentUrl: side.url,
            documentOrigin: extState.extOrigin,
            tabId: -1,
          })
        }
        if (extState.offscreenWindow && !extState.offscreenWindow.isDestroyed()) {
          contexts.push({
            contextType: 'OFFSCREEN_DOCUMENT',
            contextId: `${extState.extensionId}-offscreen`,
            documentUrl: extState.offscreenWindow.webContents.getURL() || extState.extBaseUrl,
            documentOrigin: extState.extOrigin,
            tabId: -1,
          })
        }
        for (const entry of this.popupWindows.values()) {
          if (entry.win.isDestroyed()) continue
          if (targetExtId && entry.extensionId !== targetExtId && entry.extensionId !== '__default__') {
            continue
          }
          contexts.push({
            contextType: 'TAB',
            contextId: `popup-${entry.win.id}`,
            documentUrl: entry.win.webContents.getURL() || entry.metaUrl,
            documentOrigin: extState.extOrigin,
            tabId: entry.win.webContents.id,
            windowId: entry.win.id,
          })
        }
        return contexts
      }

      case 'runtime.openOptionsPage': {
        if (!extState.optionsPath) {
          throw new Error('Extension has no options page')
        }
        this.openExtensionPopup(extState.optionsPath, targetExtId)
        return undefined
      }

      case 'tabs.query': {
        const q = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as {
          url?: string | string[]
          active?: boolean
          currentWindow?: boolean
        }
        const candidates = [
          {
            id: gameTab.id,
            windowId: gameTab.windowId,
            index: 0,
            active: true,
            highlighted: true,
            pinned: false,
            incognito: false,
            status: 'complete',
            url: gameTab.url,
            title: gameTab.title,
          },
        ]
        const patterns = q.url ? (Array.isArray(q.url) ? q.url : [q.url]) : null
        const filtered = candidates.filter((tab) => {
          if (typeof q.active === 'boolean' && q.active !== tab.active) return false
          if (q.currentWindow === true && tab.windowId !== gameTab.windowId) return false
          if (patterns && !patterns.some((p) => matchesChromeUrlPattern(tab.url, p))) return false
          return true
        })
        // Chrome returns an empty array when nothing matches. Only legacy compat profiles
        // opt back into the historical "always hand back the game tab" behaviour.
        if (
          filtered.length === 0 &&
          extState.compatProfile.tabsQueryFallbackToGameTab === true
        ) {
          return candidates
        }
        return filtered
      }

      case 'tabs.get': {
        const tabId = Number(args[0] ?? 0)
        if (tabId === gameTab.id) {
          return {
            id: gameTab.id,
            windowId: gameTab.windowId,
            active: true,
            url: gameTab.url,
            title: gameTab.title,
          }
        }
        let matchedForeignPopup = false
        for (const entry of this.popupWindows.values()) {
          if (!entry.win.isDestroyed() && entry.win.webContents.id === tabId) {
            if (!this.canAccessPopupEntry(entry, extState)) {
              matchedForeignPopup = true
              break
            }
            return {
              id: tabId,
              windowId: entry.win.id,
              active: true,
              url: entry.win.webContents.getURL() || entry.metaUrl,
              title: entry.win.getTitle(),
            }
          }
        }
        if (
          !matchedForeignPopup &&
          extState.compatProfile.fallbackStaleTabIdToGameTab === true &&
          Number.isInteger(tabId) &&
          tabId > 0
        ) {
          return {
            id: gameTab.id,
            windowId: gameTab.windowId,
            active: true,
            url: gameTab.url,
            title: gameTab.title,
          }
        }
        throw new Error(`No tab with id: ${tabId}`)
      }

      case 'tabs.create': {
        const opts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { url?: string }
        const rawUrl = opts.url ?? ''
        if (rawUrl) {
          try {
            const resolved = new URL(rawUrl, extState.extBaseUrl || undefined)
            const interceptedUrl = this.openInterceptedUrlIfHandled(
              resolved.toString(),
              gameTab.url,
              extState,
            )
            if (interceptedUrl) {
              return { id: gameTab.id, windowId: gameTab.windowId, active: true, url: interceptedUrl }
            }
          } catch {
            // Fall through to popup creation
          }
          const created = this.openExtensionPopup(rawUrl, targetExtId)
          return { id: created.id, windowId: created.id, active: true, url: created.url }
        }
        return { id: gameTab.id, windowId: gameTab.windowId, active: true, url: gameTab.url }
      }

      case 'tabs.update': {
        const tabId = Number(args[0] ?? gameTab.id)
        const props = (args[1] && typeof args[1] === 'object' ? args[1] : {}) as { url?: string }
        let matchesAnyPopup = false
        for (const entry of this.popupWindows.values()) {
          if (!entry.win.isDestroyed() && entry.win.webContents.id === tabId) {
            matchesAnyPopup = true
            break
          }
        }
        const targetsGameTab =
          tabId === gameTab.id ||
          (extState.compatProfile.fallbackStaleTabIdToGameTab === true &&
            Number.isInteger(tabId) &&
            tabId > 0 &&
            !matchesAnyPopup)
        if (targetsGameTab && props.url) {
          this.adapter.navigateGame(props.url)
        }
        return { id: targetsGameTab ? gameTab.id : tabId, url: props.url || gameTab.url }
      }

      case 'tabs.reload': {
        const tabId = Number(args[0] ?? gameTab.id)
        if (!tabId || tabId === gameTab.id) {
          this.adapter.getGameWebContents()?.reload()
          return undefined
        }
        for (const entry of this.popupWindows.values()) {
          if (
            !entry.win.isDestroyed() &&
            entry.win.webContents.id === tabId &&
            this.canAccessPopupEntry(entry, extState)
          ) {
            entry.win.webContents.reload()
            break
          }
        }
        return undefined
      }

      case 'tabs.remove': {
        const rawIds = args[0]
        const ids = Array.isArray(rawIds) ? rawIds.map(Number) : [Number(rawIds ?? 0)]
        for (const id of ids) {
          if (!id || id === gameTab.id) continue
          for (const [winId, entry] of this.popupWindows.entries()) {
            if (
              !entry.win.isDestroyed() &&
              (entry.win.webContents.id === id || winId === id) &&
              this.canAccessPopupEntry(entry, extState)
            ) {
              entry.win.close()
            }
          }
        }
        return undefined
      }

      case 'debugger.getTargets': {
        this.assertDebuggerPermission(extState)
        const wc = this.adapter.getGameWebContents()
        const attached = wc ? this.sharedCdp.isExtensionAttached(wc, extState.extensionId) : false
        return [
          {
            id: String(gameTab.id),
            tabId: gameTab.id,
            type: 'page',
            attached: Boolean(wc && !wc.isDestroyed() && attached),
            title: gameTab.title,
            url: gameTab.url,
          },
        ]
      }

      case 'debugger.attach': {
        this.assertDebuggerPermission(extState)
        const wc = this.adapter.getGameWebContents()
        if (wc) {
          await this.sharedCdp.attachExtension(wc, extState.extensionId)
        }
        return undefined
      }

      case 'debugger.detach': {
        this.assertDebuggerPermission(extState)
        const wc = this.adapter.getGameWebContents()
        if (wc) {
          await this.sharedCdp.detachExtension(wc, extState.extensionId)
        }
        return undefined
      }

      case 'debugger.sendCommand': {
        this.assertDebuggerPermission(extState)
        const cmdMethod = String(args[1] ?? '')
        const cmdParams = (args[2] && typeof args[2] === 'object' ? args[2] : {}) as Record<string, unknown>
        const wc = this.adapter.getGameWebContents()
        if (!wc || wc.isDestroyed()) return {}
        if (cmdMethod === 'Network.enable') {
          await this.sharedCdp.attachExtension(wc, extState.extensionId)
          return {}
        }
        if (cmdMethod === 'Network.getResponseBody') {
          // Response bodies are only readable by extensions that actually attached CDP themselves.
          if (!this.sharedCdp.isExtensionAttached(wc, extState.extensionId) || !wc.debugger.isAttached()) {
            return {}
          }
          return await wc.debugger.sendCommand(cmdMethod, cmdParams)
        }
        return {}
      }

      case 'sidePanel.open': {
        const isPrimaryExtension =
          extState.extensionId === '__default__' || extState.extensionId === this.primaryExtensionId
        if (!isPrimaryExtension) {
          if (extState.dynamicSidePanelPath) {
            this.openSidePanelWindow(targetExtId)
          }
          return undefined
        }
        this.closeExclusivePopups(targetExtId)
        this.adapter.openSidePanel()
        return undefined
      }

      case 'sidePanel.setOptions': {
        const opts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { path?: string }
        if (typeof opts.path === 'string' && opts.path.trim()) {
          const rawPath = opts.path.trim()
          // A URI scheme would escape the extension package (or reach another extension).
          if (/^[a-z][a-z0-9+.-]*:/i.test(rawPath)) {
            throw new Error('sidePanel.setOptions path must stay inside the extension')
          }
          const nextPath = normalizeExtensionRelPath(rawPath)
          if (!nextPath) {
            throw new Error('Invalid side panel path')
          }
          if (nextPath !== extState.dynamicSidePanelPath) {
            extState.dynamicSidePanelPath = nextPath
            this.adapter.onSidePanelOptionsChanged?.(extState.extensionId)
          }
        }
        return undefined
      }

      case 'sidePanel.setPanelBehavior': {
        return undefined
      }

      case 'windows.create': {
        const opts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as {
          url?: string
          width?: number
          height?: number
          left?: number
          top?: number
          focused?: boolean
          state?: 'normal' | 'minimized' | 'maximized' | 'fullscreen'
        }
        // Chrome always creates a new window here. Only compat profiles that model a
        // singleton panel (Tarou) opt into focusing the existing window instead.
        const created = this.openExtensionPopupWithBounds(opts, extState, {
          reuseExisting: extState.compatProfile.reusePopupOnCreate === true,
        })
        return created
      }

      case 'windows.getCurrent': {
        const matched = this.findPopupBySenderHref(senderHref)
        if (matched) {
          const b = matched.win.getBounds()
          return {
            id: matched.win.id,
            left: b.x,
            top: b.y,
            width: b.width,
            height: b.height,
            focused: matched.win.isFocused(),
            state: this.describeWindowState(matched.win),
            type: 'popup',
          }
        }
        const main = this.adapter.getMainWindow()
        const b = main && !main.isDestroyed() ? main.getBounds() : { x: 0, y: 0, width: 1200, height: 800 }
        return {
          id: gameTab.windowId,
          left: b.x,
          top: b.y,
          width: b.width,
          height: b.height,
          focused: Boolean(main && !main.isDestroyed() && main.isFocused()),
          state: this.describeWindowState(main),
          type: 'normal',
        }
      }

      case 'windows.getLastFocused': {
        for (const entry of this.popupWindows.values()) {
          if (!entry.win.isDestroyed() && entry.win.isFocused()) {
            if (!this.canAccessPopupEntry(entry, extState)) continue
            const b = entry.win.getBounds()
            return {
              id: entry.win.id,
              left: b.x,
              top: b.y,
              width: b.width,
              height: b.height,
              focused: true,
              state: this.describeWindowState(entry.win),
              type: 'popup',
            }
          }
        }
        const main = this.adapter.getMainWindow()
        const b = main && !main.isDestroyed() ? main.getBounds() : { x: 0, y: 0, width: 1200, height: 800 }
        return {
          id: gameTab.windowId,
          left: b.x,
          top: b.y,
          width: b.width,
          height: b.height,
          focused: Boolean(main && !main.isDestroyed() && main.isFocused()),
          state: this.describeWindowState(main),
          type: 'normal',
        }
      }

      case 'windows.getAll': {
        const opts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as {
          populate?: boolean
        }
        const populate = Boolean(opts.populate)
        const main = this.adapter.getMainWindow()
        const mainBounds =
          main && !main.isDestroyed() ? main.getBounds() : { x: 0, y: 0, width: 1200, height: 800 }
        const list: Array<Record<string, unknown>> = [
          {
            id: gameTab.windowId,
            left: mainBounds.x,
            top: mainBounds.y,
            width: mainBounds.width,
            height: mainBounds.height,
            focused: Boolean(main && !main.isDestroyed() && main.isFocused()),
            state: this.describeWindowState(main),
            type: 'normal',
            ...(populate
              ? {
                  tabs: [
                    {
                      id: gameTab.id,
                      windowId: gameTab.windowId,
                      active: true,
                      url: gameTab.url,
                      title: gameTab.title,
                    },
                  ],
                }
              : {}),
          },
        ]
        for (const entry of this.popupWindows.values()) {
          if (entry.win.isDestroyed()) continue
          if (!this.canAccessPopupEntry(entry, extState)) continue
          const b = entry.win.getBounds()
          list.push({
            id: entry.win.id,
            left: b.x,
            top: b.y,
            width: b.width,
            height: b.height,
            focused: entry.win.isFocused(),
            state: this.describeWindowState(entry.win),
            type: 'popup',
            ...(populate
              ? {
                  tabs: [
                    {
                      id: entry.win.webContents.id,
                      windowId: entry.win.id,
                      active: true,
                      url: entry.win.webContents.getURL() || entry.metaUrl,
                      title: entry.win.getTitle(),
                    },
                  ],
                }
              : {}),
          })
        }
        return list
      }

      case 'windows.get': {
        const winId = Number(args[0] ?? 0)
        const entry = this.popupWindows.get(winId)
        if (entry && !entry.win.isDestroyed() && this.canAccessPopupEntry(entry, extState)) {
          const b = entry.win.getBounds()
          return {
            id: winId,
            left: b.x,
            top: b.y,
            width: b.width,
            height: b.height,
            focused: entry.win.isFocused(),
            state: this.describeWindowState(entry.win),
            type: 'popup',
          }
        }
        const main = this.adapter.getMainWindow()
        const b = main && !main.isDestroyed() ? main.getBounds() : { x: 0, y: 0, width: 1200, height: 800 }
        return {
          id: winId || gameTab.windowId,
          left: b.x,
          top: b.y,
          width: b.width,
          height: b.height,
          focused: false,
          state: this.describeWindowState(main),
          type: 'normal',
        }
      }

      case 'system.display.getInfo': {
        try {
          const primaryId = screen.getPrimaryDisplay().id
          return screen.getAllDisplays().map((display) => ({
            id: String(display.id),
            name: display.label || `Display ${display.id}`,
            bounds: {
              left: display.bounds.x,
              top: display.bounds.y,
              width: display.bounds.width,
              height: display.bounds.height,
            },
            workArea: {
              left: display.workArea.x,
              top: display.workArea.y,
              width: display.workArea.width,
              height: display.workArea.height,
            },
            scaleFactor: display.scaleFactor,
            isPrimary: display.id === primaryId,
            isInternal: false,
            rotation: 0,
          }))
        } catch {
          return []
        }
      }

      case 'windows.update': {
        const winId = Number(args[0] ?? 0)
        const info = (args[1] && typeof args[1] === 'object' ? args[1] : {}) as {
          left?: number
          top?: number
          width?: number
          height?: number
          focused?: boolean
        }
        const entry = this.popupWindows.get(winId)
        if (entry && !entry.win.isDestroyed() && this.canAccessPopupEntry(entry, extState)) {
          const hasWidth = typeof info.width === 'number' && Number.isFinite(info.width)
          const hasHeight = typeof info.height === 'number' && Number.isFinite(info.height)
          const hasGeometryUpdate =
            (typeof info.left === 'number' && Number.isFinite(info.left)) ||
            (typeof info.top === 'number' && Number.isFinite(info.top)) ||
            hasWidth ||
            hasHeight
          if (hasGeometryUpdate) {
            const cur = entry.win.getBounds()
            const dockManager = this.resolveDockManager()
            const desired = !hasWidth || !hasHeight ? dockManager?.getWindowDesiredSize(entry.dockKey) : null
            const nextWidth = hasWidth ? Math.max(260, Math.round(info.width!)) : (desired?.width ?? cur.width)
            const nextHeight = hasHeight ? Math.max(220, Math.round(info.height!)) : (desired?.height ?? cur.height)
            entry.win.setBounds({
              x: typeof info.left === 'number' && Number.isFinite(info.left) ? Math.round(info.left) : cur.x,
              y: typeof info.top === 'number' && Number.isFinite(info.top) ? Math.round(info.top) : cur.y,
              width: nextWidth,
              height: nextHeight,
            })
            if (hasWidth || hasHeight) {
              dockManager?.syncWindowSize(entry.dockKey, {
                ...(hasWidth ? { width: nextWidth } : {}),
                ...(hasHeight ? { height: nextHeight } : {}),
              })
            }
          }
          if (info.focused) entry.win.focus()
          const next = entry.win.getBounds()
          return { id: winId, left: next.x, top: next.y, width: next.width, height: next.height, type: 'popup' }
        }
        if (info.focused && winId === gameTab.windowId) {
          // Extensions hand focus back to the game window after opening an auxiliary popup.
          // Only focus is honoured here: resizing the shell would violate the layout invariants.
          const main = this.adapter.getMainWindow()
          if (main && !main.isDestroyed()) {
            main.focus()
            return { id: winId, focused: true, state: this.describeWindowState(main), type: 'normal' }
          }
        }
        return { id: winId }
      }

      case 'windows.remove': {
        const winId = Number(args[0] ?? 0)
        const entry = this.popupWindows.get(winId)
        if (entry && !entry.win.isDestroyed() && this.canAccessPopupEntry(entry, extState)) {
          entry.win.close()
        }
        return undefined
      }

      case 'contextMenus.create': {
        const opts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as {
          id?: string
          title?: string
          contexts?: string[]
        }
        if (opts.id && opts.title) {
          extState.menuItems.set(opts.id, {
            id: opts.id,
            title: opts.title,
            contexts: Array.isArray(opts.contexts) ? opts.contexts : ['all'],
          })
          this.emitContextMenuItemsChanged(extState)
        }
        return opts.id ?? 'menu'
      }

      case 'contextMenus.update': {
        const menuItemId = String(args[0] ?? '')
        const props = (args[1] && typeof args[1] === 'object' ? args[1] : {}) as {
          title?: string
          contexts?: string[]
        }
        const existing = extState.menuItems.get(menuItemId)
        if (existing) {
          if (typeof props.title === 'string' && props.title.trim()) {
            existing.title = props.title
          }
          if (Array.isArray(props.contexts) && props.contexts.length > 0) {
            existing.contexts = props.contexts
          }
          this.emitContextMenuItemsChanged(extState)
        }
        return undefined
      }

      case 'contextMenus.remove': {
        const menuItemId = String(args[0] ?? '')
        if (extState.menuItems.delete(menuItemId)) {
          this.emitContextMenuItemsChanged(extState)
        }
        return undefined
      }

      case 'contextMenus.removeAll': {
        extState.menuItems.clear()
        this.emitContextMenuItemsChanged(extState)
        return undefined
      }

      case 'notifications.create': {
        const opts = (typeof args[0] === 'string' ? args[1] : args[0]) as
          | { title?: string; message?: string; iconUrl?: string; silent?: boolean }
          | undefined
        const notifId =
          typeof args[0] === 'string' && args[0]
            ? args[0]
            : `ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        if (opts?.message) {
          const title = opts.title || this.resolveExtensionDisplayName(extState)
          void this.emitNotificationAsync(
            {
              id: notifId,
              title,
              message: opts.message,
              iconUrl: opts.iconUrl,
              silent: Boolean(opts.silent),
            },
            extState,
          )
        }
        return notifId
      }

      case 'notifications.update': {
        const notifId = String(args[0] ?? '')
        const opts = (args[1] && typeof args[1] === 'object' ? args[1] : {}) as {
          title?: string
          message?: string
          iconUrl?: string
          silent?: boolean
        }
        if (opts.message) {
          void this.emitNotificationAsync(
            {
              id: notifId || undefined,
              title: opts.title || this.resolveExtensionDisplayName(extState),
              message: opts.message,
              iconUrl: opts.iconUrl,
              silent: Boolean(opts.silent),
            },
            extState,
          )
        }
        return true
      }

      case 'notifications.clear': {
        return true
      }

      case 'action.setBadgeText': {
        const opts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { text?: string }
        extState.badgeText = String(opts.text ?? '')
        this.adapter.onBadgeChanged?.(extState.badgeText, targetExtId)
        return undefined
      }

      case 'action.getBadgeText': {
        return extState.badgeText
      }

      case 'action.setBadgeBackgroundColor': {
        return undefined
      }

      case 'action.setTitle': {
        const opts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { title?: string }
        if (typeof opts.title === 'string') {
          extState.actionTitle = opts.title
        }
        return undefined
      }

      case 'action.getTitle': {
        return extState.actionTitle || extState.extName
      }

      case 'action.setPopup': {
        const opts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { popup?: string }
        if (typeof opts.popup === 'string') {
          const rawPopup = opts.popup.trim()
          if (!rawPopup) {
            extState.actionPopupPath = null
          } else {
            if (/^[a-z][a-z0-9+.-]*:/i.test(rawPopup)) {
              throw new Error('action.setPopup path must stay inside the extension')
            }
            const normalizedPopup = normalizeExtensionRelPath(rawPopup)
            if (!normalizedPopup) {
              throw new Error('Invalid popup path')
            }
            extState.actionPopupPath = normalizedPopup
          }
        }
        return undefined
      }

      case 'action.getPopup': {
        return extState.actionPopupPath && extState.extBaseUrl
          ? `${extState.extBaseUrl}${extState.actionPopupPath}`
          : extState.actionPopupPath ?? ''
      }

      case 'action.openPopup': {
        // Extension-initiated: it must not self-grant `activeTab`.
        this.dispatchActionClicked(targetExtId, { userGesture: false })
        return undefined
      }

      case 'scripting.executeScript': {
        const injection = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as ScriptingInjectionPayload
        const handled = extState.compatProfile.handleScriptingExecuteScript?.(
          { args: injection.args },
          {
            soundEnabled: extState.audioEnabled,
            playAudio: (audioUrl, volume) => this.adapter.playAudioInExtension(audioUrl, volume),
          },
        )
        if (handled) return []
        if (extState.compatProfile.allowGenericScriptingApi !== true) return []
        return this.scriptingGate.executeScript(extState, injection)
      }

      case 'offscreen.createDocument': {
        const opts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { url?: string }
        const rawUrl = typeof opts.url === 'string' ? opts.url.trim() : ''
        // Offscreen documents must be extension-relative; a scheme would escape the package.
        if (!rawUrl || /^[a-z][a-z0-9+.-]*:/i.test(rawUrl)) {
          throw new Error('Invalid offscreen document url')
        }
        const rel = normalizeExtensionRelPath(rawUrl)
        if (!rel) throw new Error('Invalid offscreen document url')
        if (extState.offscreenWindow && !extState.offscreenWindow.isDestroyed()) {
          throw new Error('Only a single offscreen document may be created')
        }
        const offscreen = new BrowserWindow({
          show: false,
          width: 480,
          height: 320,
          webPreferences: {
            session: this.adapter.getGameSession(),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            backgroundThrottling: false,
          },
        })
        offscreen.on('closed', () => {
          if (extState.offscreenWindow === offscreen) {
            extState.offscreenWindow = null
          }
        })
        extState.offscreenWindow = offscreen
        void offscreen.loadURL(`${extState.extBaseUrl}${rel}`).catch(() => {})
        return undefined
      }

      case 'offscreen.closeDocument': {
        const win = extState.offscreenWindow
        extState.offscreenWindow = null
        if (win && !win.isDestroyed()) win.destroy()
        return undefined
      }

      case 'offscreen.hasDocument': {
        return Boolean(extState.offscreenWindow && !extState.offscreenWindow.isDestroyed())
      }

      case 'scripting.validateContentScripts': {
        if (extState.compatProfile.allowGenericScriptingApi !== true) {
          throw new Error('Generic scripting API is not enabled for this extension')
        }
        if (!extState.permissions.includes('scripting')) {
          throw new Error('The "scripting" permission is required')
        }
        const payload = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as {
          matches?: unknown[]
        }
        const matches = Array.isArray(payload.matches)
          ? payload.matches.filter((m): m is string => typeof m === 'string' && m.length > 0)
          : []
        const denied = matches.find(
          (pattern) => !this.scriptingGate.isMatchPatternDeclared(extState, pattern),
        )
        if (denied) {
          throw new Error(
            `Cannot register content script for ${denied}: the extension manifest must request access to this host`,
          )
        }
        return undefined
      }

      case 'webNavigation.getFrame': {
        const details = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as {
          tabId?: number
          frameId?: number
        }
        const { wc } = this.scriptingGate.resolveExtensionTab(extState, details.tabId)
        // Only the top frame is tracked. Reporting the main frame for an arbitrary frameId would
        // hand the extension wrong data; Chrome answers null for frames that do not exist.
        if (typeof details.frameId === 'number' && details.frameId !== 0) return null
        return buildFrameDetails(wc.getURL())
      }

      case 'webNavigation.getAllFrames': {
        const details = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { tabId?: number }
        const { wc } = this.scriptingGate.resolveExtensionTab(extState, details.tabId)
        // Sub-frames are not tracked: the shell renders a single game document per tab.
        return [buildFrameDetails(wc.getURL())]
      }

      case 'scripting.insertCSS': {
        if (extState.compatProfile.allowGenericScriptingApi !== true) return undefined
        const payload = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as ScriptingCssPayload
        await this.scriptingGate.insertCss(extState, payload)
        return undefined
      }

      case 'scripting.removeCSS': {
        if (extState.compatProfile.allowGenericScriptingApi !== true) return undefined
        const payload = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as ScriptingCssPayload
        await this.scriptingGate.removeCss(extState, payload)
        return undefined
      }

      default:
        return undefined
    }
  }

  private openInterceptedUrlIfHandled(
    rawUrl: string,
    currentGameUrl: string,
    state: BridgeExtensionState = this.getActiveState(),
    focusMainOnFallback = false,
  ): string | null {
    const targetUrl =
      state.compatProfile.resolveInterceptedTabUrl?.(
        rawUrl,
        currentGameUrl,
        this.adapter.getDefaultGameEntry?.(),
      ) ?? null
    if (!targetUrl) return null
    if (this.adapter.openCompanionWindow) {
      this.adapter.openCompanionWindow(targetUrl)
    } else {
      this.adapter.navigateGame(targetUrl)
      if (focusMainOnFallback) {
        this.adapter.getMainWindow()?.focus()
      }
    }
    return targetUrl
  }

  private openExtensionPopupWithBounds(
    opts: {
      url?: string
      width?: number
      height?: number
      left?: number
      top?: number
      focused?: boolean
      state?: 'normal' | 'minimized' | 'maximized' | 'fullscreen'
    },
    state: BridgeExtensionState = this.getActiveState(),
    behavior?: { reuseExisting?: boolean },
  ): Record<string, unknown> {
    const { url: _unusedUrl, ...winObj } = this.createOrFocusPopupWindow(opts, state, behavior)
    return winObj
  }

  private createOrFocusPopupWindow(
    opts: {
      url?: string
      width?: number
      height?: number
      left?: number
      top?: number
      focused?: boolean
      state?: 'normal' | 'minimized' | 'maximized' | 'fullscreen'
    },
    state: BridgeExtensionState = this.getActiveState(),
    behavior?: { reuseExisting?: boolean },
  ): {
    id: number
    url: string
    left: number
    top: number
    width: number
    height: number
    focused: boolean
    state: 'normal' | 'minimized' | 'maximized' | 'fullscreen'
    type: 'popup'
    tabs: Array<{ id: number; windowId: number; active: boolean; url: string }>
  } {
    const rawUrl =
      (typeof opts.url === 'string' && opts.url.trim()) ||
      state.compatProfile.defaultPopupPath ||
      'about:blank'
    const normalizedPath = rawUrl.startsWith('/') ? rawUrl.slice(1) : rawUrl
    const fullUrl =
      normalizedPath === 'about:blank' ||
      normalizedPath.startsWith('http://') ||
      normalizedPath.startsWith('https://') ||
      normalizedPath.startsWith('chrome-extension://')
        ? normalizedPath
        : `${state.extBaseUrl}${normalizedPath}`
    // A popup window must never become a handle on another extension's privileged pages.
    if (fullUrl.startsWith('chrome-extension://')) {
      const targetOrigin = getExtensionOrigin(fullUrl)
      if (!state.extOrigin || targetOrigin !== state.extOrigin) {
        throw new Error('Cannot open a page outside this extension')
      }
    }

    const key = this.extractPopupKey(fullUrl)
    const dockKey = this.getPopupDockKey(key, state)
    const isExclusive = Boolean(
      state.compatProfile.isExclusivePopup?.({ metaUrl: fullUrl, liveUrl: fullUrl }) ??
        state.compatProfile.isWindowPanelPopup?.({ metaUrl: fullUrl, liveUrl: fullUrl }),
    )
    const onExclusiveOpening = (): void => {
      this.adapter.onExclusivePopupOpening?.()
      this.adapter.onWindowPanelOpening?.()
    }
    state.compatProfile.onPopupOpening?.(key, {
      onExclusivePopupOpening: onExclusiveOpening,
      onWindowPanelOpening: onExclusiveOpening,
    })

    const mainWin = this.adapter.getMainWindow()
    const parentAlwaysOnTop = Boolean(mainWin && !mainWin.isDestroyed() && mainWin.isAlwaysOnTop())

    // Reuse existing popup if same key within this extension (or exclusive popup slot).
    // `chrome.windows.create` opts out for non-primary slots so it keeps Chrome semantics.
    if (behavior?.reuseExisting !== false) {
      for (const [id, entry] of this.popupWindows.entries()) {
        if (entry.win.isDestroyed()) continue
        if (entry.extensionId !== state.extensionId && entry.extensionId !== '__default__') {
          continue
        }
        const sameKey =
          this.extractPopupKey(entry.metaUrl) === key ||
          (isExclusive && this.isExclusivePopupEntry(entry))
        if (sameKey) {
          if (entry.win.isMinimized()) {
            entry.win.restore()
          }
          entry.win.setAlwaysOnTop(parentAlwaysOnTop, 'floating')
          if (opts.focused === false) {
            entry.win.showInactive()
          } else {
            entry.win.show()
            entry.win.focus()
          }
          const b = entry.win.getBounds()
          return {
            id,
            url: entry.metaUrl,
            left: b.x,
            top: b.y,
            width: b.width,
            height: b.height,
            focused: opts.focused !== false,
            state: this.describeWindowState(entry.win),
            type: 'popup',
            tabs: [
              {
                id: entry.win.webContents.id,
                windowId: id,
                active: true,
                url: entry.win.webContents.getURL() || entry.metaUrl,
              },
            ],
          }
        }
      }
    }

    const defaults = this.getPopupDefaultBounds(key, state)
    const reqWidth = opts.width ?? defaults.width
    const reqHeight = opts.height ?? defaults.height
    const dockManager = this.resolveDockManager()
    const resolved = dockManager?.resolveInitialBounds({
      windowKey: dockKey,
      kind: 'extensionPopup',
      defaultSize: { width: reqWidth, height: reqHeight },
    })

    const hasExplicitPos = typeof opts.left === 'number' && typeof opts.top === 'number'
    const hasSavedPlacement = Boolean(dockManager?.getPlacement(dockKey))
    const initialBounds =
      resolved && (hasSavedPlacement || resolved.dockSide !== 'none' || !hasExplicitPos)
        ? resolved.bounds
        : {
            x: opts.left,
            y: opts.top,
            width: reqWidth,
            height: reqHeight,
          }

    const keepRunningInBackground = this.adapter.getKeepRunningInBackground?.() ?? true
    const gameSession = this.adapter.getGameSession()
    const iconPath =
      resolveExtensionWindowIconPath({
        url: fullUrl,
        session: gameSession,
        fallbackExtensionDir: state.extDir,
        extraAllowedRoots: [state.extSourceDir],
      }) ?? resolveAppIconPath()
    const initialTitle = this.resolveExtensionDisplayName(state, fullUrl)
    const win = new BrowserWindow({
      width: initialBounds.width,
      height: initialBounds.height,
      x: initialBounds.x,
      y: initialBounds.y,
      ...(opts.focused === false ? { show: false } : {}),
      ...(iconPath ? { icon: iconPath } : {}),
      autoHideMenuBar: true,
      backgroundColor: '#0b0f17',
      title: initialTitle,
      webPreferences: {
        session: gameSession,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: !keepRunningInBackground,
      },
    })

    if (parentAlwaysOnTop) {
      win.setAlwaysOnTop(true, 'floating')
    }
    if (this.popupOpacity < 1) {
      applyOpacityToWindow(win, this.popupOpacity)
    }
    if (opts.focused === false) {
      // Chrome's `focused: false` keeps the window visible without stealing focus.
      win.showInactive()
    }
    if (opts.state === 'maximized' && typeof win.maximize === 'function') {
      win.maximize()
    } else if (opts.state === 'minimized' && typeof win.minimize === 'function') {
      win.minimize()
    } else if (opts.state === 'fullscreen' && typeof win.setFullScreen === 'function') {
      win.setFullScreen(true)
    }
    win.webContents.setBackgroundThrottling(!keepRunningInBackground)
    win.webContents.setAudioMuted(!state.audioEnabled)
    state.compatProfile.onPopupCreated?.(win.webContents)

    // Chrome sizes action popups to their own content; without this a 360px-wide popup sits in a
    // 820px window. Only for the first open, and only when the caller did not pick a size.
    const isDocked = Boolean(resolved && resolved.dockSide !== 'none')
    if (
      state.compatProfile.autoSizePopup === true &&
      opts.width === undefined &&
      opts.height === undefined &&
      opts.state === undefined &&
      !hasSavedPlacement &&
      !isDocked
    ) {
      win.webContents.once('did-finish-load', () => {
        void this.autoSizePopupWindow(win)
      })
    }

    const winId = win.id
    const popupWcId = win.webContents.id
    this.popupWindows.set(winId, {
      win,
      extensionId: state.extensionId,
      metaUrl: fullUrl,
      dockKey,
      wasVisibleBeforeBossKey: false,
      wasMinimizedBeforeBossKey: false,
      wasMutedBeforeBossKey: false,
    })

    dockManager?.registerWindow({
      windowKey: dockKey,
      kind: 'extensionPopup',
      win,
      initialSize: { width: initialBounds.width, height: initialBounds.height },
      defaultDockSide: resolved?.dockSide,
    })

    win.webContents.setWindowOpenHandler(({ url, disposition }) => {
      if (!isAllowedPopupUrl(url)) return { action: 'deny' }
      if (this.openInterceptedUrlIfHandled(url, this.adapter.getGameTabInfo().url, state, true)) {
        return { action: 'deny' }
      }
      if (this.adapter.openCompanionWindow && shouldOpenPopupUrlInCompanion(url, disposition)) {
        this.adapter.openCompanionWindow(url)
        return { action: 'deny' }
      }
      const childIconPath =
        resolveExtensionWindowIconPath({
          url,
          session: this.adapter.getGameSession(),
          fallbackExtensionDir: state.extDir,
          extraAllowedRoots: [state.extSourceDir],
        }) ?? resolveAppIconPath()
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          ...(childIconPath ? { icon: childIconPath } : {}),
          autoHideMenuBar: true,
          backgroundColor: '#0b0f17',
        },
      }
    })

    // Child windows opened from a popup are extension-controlled documents: they may not open
    // further windows, and the same rule is re-applied should Chromium ever create one.
    const denyChildWindows = (target: WebContents): void => {
      target.setWindowOpenHandler(() => ({ action: 'deny' }))
      target.on('did-create-window', (childWin) => {
        denyChildWindows(childWin.webContents)
      })
    }
    win.webContents.on('did-create-window', (childWin) => {
      denyChildWindows(childWin.webContents)
    })

    win.webContents.on('context-menu', (_e, params) => {
      if (win.isDestroyed()) return
      const activeDockManager = this.resolveDockManager()
      const currentSide: WindowDockSide =
        activeDockManager?.getPlacement(dockKey)?.dockSide ??
        activeDockManager?.getState().tarouPopupMode ??
        'none'

      const setDockSide = (side: WindowDockSide) => {
        activeDockManager?.setWindowDockSide(dockKey, side)
      }

      const popupMenuNs =
        state.compatProfile.popupMenuNamespace ?? GENERIC_EXTENSION_COMPAT_PROFILE.popupMenuNamespace ?? 'extensionPopupMenu'
      const extraItems =
        state.compatProfile.getContextMenuExtras?.({
          surface: 'popup',
          url: win.webContents.getURL() || fullUrl,
          language: this.getLanguage(),
        }) ?? []

      const template: MenuItemConstructorOptions[] = [
        {
          label: this.t(`menus.${popupMenuNs}.dock`),
          enabled: Boolean(activeDockManager),
          submenu: [
            {
              label: this.t(`menus.${popupMenuNs}.dockLeft`),
              type: 'radio',
              checked: currentSide === 'left',
              click: () => setDockSide('left'),
            },
            {
              label: this.t(`menus.${popupMenuNs}.dockRight`),
              type: 'radio',
              checked: currentSide === 'right',
              click: () => setDockSide('right'),
            },
            {
              label: this.t(`menus.${popupMenuNs}.dockFree`),
              type: 'radio',
              checked: currentSide === 'none',
              click: () => setDockSide('none'),
            },
          ],
        },
        { type: 'separator' },
        ...(extraItems.length > 0 ? [...extraItems, { type: 'separator' as const }] : []),
        { label: this.t(`menus.${popupMenuNs}.reload`), click: () => win.webContents.reload() },
        {
          label: this.t(`menus.${popupMenuNs}.openDevTools`),
          click: () => win.webContents.openDevTools({ mode: 'detach' }),
        },
        { type: 'separator' },
      ]

      if (params.isEditable) {
        template.push(
          { role: 'cut', label: this.t(`menus.${popupMenuNs}.cut`), enabled: params.editFlags.canCut },
          { role: 'copy', label: this.t(`menus.${popupMenuNs}.copy`), enabled: params.editFlags.canCopy },
          { role: 'paste', label: this.t(`menus.${popupMenuNs}.paste`), enabled: params.editFlags.canPaste },
        )
      } else if (params.selectionText) {
        template.push({
          role: 'copy',
          label: this.t(`menus.${popupMenuNs}.copy`),
          enabled: params.editFlags.canCopy,
        })
      }
      template.push({
        role: 'selectAll',
        label: this.t(`menus.${popupMenuNs}.selectAll`),
        enabled: params.editFlags.canSelectAll,
      })

      Menu.buildFromTemplate(template).popup({ window: win })
    })

    const emitBounds = () => {
      if (win.isDestroyed()) return
      const b = win.getBounds()
      this.broadcastEvent({
        type: 'windows.onBoundsChanged',
        window: {
          id: winId,
          left: b.x,
          top: b.y,
          width: b.width,
          height: b.height,
          focused: win.isFocused(),
          type: 'popup',
        },
      })
    }

    win.on('moved', emitBounds)
    win.on('resized', emitBounds)
    win.on('closed', () => {
      this.popupWindows.delete(winId)
      this.broadcastEvent({ type: 'tabs.onRemoved', tabId: popupWcId })
      this.broadcastEvent({ type: 'windows.onRemoved', windowId: winId })
    })

    // Swallow rejected loadURL promises (e.g. missing extension asset or immediate redirect ERR_ABORTED)
    // so the main process never emits an unhandledRejection.
    void Promise.resolve(win.loadURL(fullUrl)).catch(() => {})
    const b = win.getBounds()
    const createdWindow = {
      id: winId,
      url: fullUrl,
      left: b.x,
      top: b.y,
      width: b.width,
      height: b.height,
      focused: opts.focused !== false,
      state: this.describeWindowState(win),
      type: 'popup' as const,
      tabs: [{ id: popupWcId, windowId: winId, active: true, url: fullUrl }],
    }
    const createdTab = {
      id: popupWcId,
      windowId: winId,
      index: 0,
      active: true,
      highlighted: true,
      pinned: false,
      incognito: false,
      status: 'loading',
      url: fullUrl,
      title: '',
    }
    // Chrome tells extensions about new windows/tabs; Electron has no native equivalent.
    this.sendToExtensionWorkerOrBroadcast(state, { type: 'windows.onCreated', window: createdWindow })
    this.sendToExtensionWorkerOrBroadcast(state, { type: 'tabs.onCreated', tab: createdTab })
    this.sendToExtensionWorkerOrBroadcast(state, {
      type: 'tabs.onActivated',
      activeInfo: { tabId: popupWcId, windowId: winId },
    })
    return createdWindow
  }

  private getPopupDockKey(
    popupKey: string,
    state: BridgeExtensionState = this.getActiveState(),
  ): string {
    return (
      state.compatProfile.getPopupDockKey?.(popupKey, state.extensionId) ??
      (state.extensionId !== '__default__'
        ? `extPopup:${state.extensionId}:${popupKey}`
        : `extPopup:${popupKey}`)
    )
  }

  private findPopupBySenderHref(senderHref: string): PopupWindowEntry | null {
    if (!senderHref) return null
    for (const entry of this.popupWindows.values()) {
      if (entry.win.isDestroyed()) continue
      const current = entry.win.webContents.getURL() || entry.metaUrl
      if (current === senderHref || entry.metaUrl === senderHref) {
        return entry
      }
    }
    return null
  }

  private extractPopupKey(fullUrl: string): string {
    try {
      const u = new URL(fullUrl)
      if (u.search) return `${u.pathname}${u.search}`
      return u.pathname
    } catch {
      return fullUrl
    }
  }

  private getPopupDefaultBounds(
    key: string,
    state: BridgeExtensionState = this.getActiveState(),
  ): { width: number; height: number; left?: number; top?: number } {
    return state.compatProfile.getPopupDefaultBounds?.(key) ?? { width: 820, height: 760 }
  }
}
