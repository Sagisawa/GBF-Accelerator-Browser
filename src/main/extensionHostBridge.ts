import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { Socket } from 'node:net'
import path from 'node:path'
import {
  BaseWindow,
  BrowserWindow,
  Menu,
  Notification,
  type MenuItemConstructorOptions,
  type Session,
  type WebContents,
} from 'electron'
import { translate } from '@shared/i18n'
import type { ExtensionNotificationItem } from '@shared/extensionNotification'
import type { AppLanguage, GameEntryId, WindowDockSide } from '@shared/types'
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
  createTarouCompatProfile,
  type ExtensionCompatProfile,
  type ExtensionContextMenuItem,
} from './extensionCompatProfile'
import { isAllowedPopupUrl } from './gbfDomains'
import type { WindowDockManager } from './windowDockManager'

export type TarouContextMenuItem = ExtensionContextMenuItem

export interface BridgeHostAdapter {
  getMainWindow(): BaseWindow | null
  getGameSession(): Session
  getGameWebContents(): WebContents | null
  getGameTabInfo(): { id: number; windowId: number; url: string; title: string }
  navigateGame(url: string): void
  openCompanionWindow?(url: string): void
  getDefaultGameEntry?(): GameEntryId
  getSidePanelInfo(): { mounted: boolean; url: string | null }
  openSidePanel(): void
  onWindowPanelOpening?(): void
  playAudioInExtension(audioUrl: string, volume?: number): void
  getDockManager?(): WindowDockManager | null
  getLanguage?(): AppLanguage
  getKeepRunningInBackground?(): boolean
  compatProfile?: ExtensionCompatProfile | null
  onBadgeChanged?(badgeText: string): void
  onContextMenuItemsChanged?(items: TarouContextMenuItem[], extensionName?: string): void
  onNotification?(payload: { title: string; message: string }): void
  showDesktopNotification?(payload: Omit<ExtensionNotificationItem, 'profileId'>): void
}

interface PopupWindowEntry {
  win: BrowserWindow
  metaUrl: string
  dockKey: string
  wasVisibleBeforeBossKey: boolean
  wasMutedBeforeBossKey: boolean
}

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const MAX_FRAME_LOG_BYTES = 16 * 1024 * 1024
const MAX_RESOURCE_BUFFER_BYTES = 4 * 1024 * 1024
const MAX_WS_FRAME_BYTES = 4 * 1024 * 1024
const MAX_WS_BUFFER_BYTES = MAX_WS_FRAME_BYTES + 64
const MAX_NOTIFICATION_ICON_BYTES = 2 * 1024 * 1024
const MAX_NOTIFICATION_ICON_CACHE = 64

function inferImageMimeFromPathOrUrl(raw: string): string {
  const clean = raw.split(/[?#]/)[0].toLowerCase()
  if (clean.endsWith('.png')) return 'image/png'
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg'
  if (clean.endsWith('.webp')) return 'image/webp'
  if (clean.endsWith('.gif')) return 'image/gif'
  if (clean.endsWith('.svg')) return 'image/svg+xml'
  if (clean.endsWith('.ico')) return 'image/x-icon'
  return 'image/png'
}

function readImageFileAsDataUrl(filePath: string): string | undefined {
  try {
    if (!fs.existsSync(filePath)) return undefined
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_NOTIFICATION_ICON_BYTES) {
      return undefined
    }
    const buf = fs.readFileSync(filePath)
    const mime = inferImageMimeFromPathOrUrl(filePath)
    return `data:${mime};base64,${buf.toString('base64')}`
  } catch {
    return undefined
  }
}

export function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length
  let header: Buffer
  if (len < 126) {
    header = Buffer.alloc(2)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = len
  } else if (len <= 0xffff) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([header, payload])
}

export function encodeWsTextFrame(text: string): Buffer {
  return encodeWsFrame(0x1, Buffer.from(text, 'utf8'))
}

function matchesChromeUrlPattern(targetUrl: string, pattern: string): boolean {
  if (!pattern || pattern === '<all_urls>') return true
  if (pattern === '*://*.granbluefantasy.jp/*' || pattern === '*://gbf.game.mbga.jp/*') {
    try {
      const u = new URL(targetUrl)
      if (pattern.includes('granbluefantasy.jp')) {
        return u.hostname === 'granbluefantasy.jp' || u.hostname.endsWith('.granbluefantasy.jp')
      }
      return u.hostname === 'gbf.game.mbga.jp'
    } catch {
      return false
    }
  }
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*:\\\/\\\//g, 'https?://')
    .replace(/\\\.\*/g, '\\.[^/]+')
    .replace(/\*/g, '.*')
  try {
    return new RegExp(`^${escaped}$`, 'i').test(targetUrl)
  } catch {
    return false
  }
}

export class ExtensionHostBridge {
  private readonly adapter: BridgeHostAdapter
  private readonly token: string
  private server: http.Server | null = null
  private port = 0
  private extBaseUrl = ''
  private extOrigin = ''
  private extDir: string | null = null
  private extName = 'Extension'
  private badgeIconDataUrl: string | null | undefined = undefined
  private notificationIconCache = new Map<string, string>()
  private badgeText = ''
  private menuItems = new Map<string, TarouContextMenuItem>()
  private popupWindows = new Map<number, PopupWindowEntry>()
  private wsClients = new Set<Socket>()
  private swClients = new Set<Socket>()
  private swWaiters = new Set<(ok: boolean) => void>()
  private wakeWorkerFn: (() => Promise<void>) | null = null
  private heartbeatTimer: NodeJS.Timeout | null = null
  private wiredGameWebContents = new WeakSet<WebContents>()
  private cdpNetworkEnabledWebContents = new WeakSet<WebContents>()
  private logicalDebuggerWebContents = new WeakSet<WebContents>()
  private dockManager: WindowDockManager | null = null
  private getLanguageFn: (() => AppLanguage) | null = null
  private tarouSoundEnabled = true
  private compatProfile: ExtensionCompatProfile
  private actionPopupPath: string | null = null
  private dynamicSidePanelPath: string | null = null

  constructor(adapter: BridgeHostAdapter) {
    this.adapter = adapter
    this.token = crypto.randomBytes(24).toString('hex')
    this.compatProfile =
      adapter.compatProfile === undefined ? createTarouCompatProfile() : (adapter.compatProfile ?? createTarouCompatProfile())
  }

  setCompatProfile(profile: ExtensionCompatProfile | null): void {
    this.compatProfile = profile ?? createTarouCompatProfile()
  }

  getCompatProfile(): ExtensionCompatProfile {
    return this.compatProfile
  }

  setGetLanguage(cb: (() => AppLanguage) | null): void {
    this.getLanguageFn = cb
  }

  private t(key: string): string {
    const lang = this.getLanguageFn?.() ?? this.adapter.getLanguage?.() ?? 'zh'
    return translate(lang, key)
  }

  setDockManager(dockManager: WindowDockManager | null): void {
    this.dockManager = dockManager
  }

  setTarouSoundEnabled(enabled: boolean): void {
    this.tarouSoundEnabled = Boolean(enabled)
    for (const entry of this.popupWindows.values()) {
      if (!entry.win.isDestroyed() && !entry.win.webContents.isDestroyed()) {
        entry.win.webContents.setAudioMuted(!this.tarouSoundEnabled)
      }
    }
  }

  setWakeExtensionWorker(fn: (() => Promise<void>) | null): void {
    this.wakeWorkerFn = fn
  }

  hasBackgroundWorkerClient(): boolean {
    for (const sock of this.swClients) {
      if (sock.destroyed) {
        this.swClients.delete(sock)
        this.wsClients.delete(sock)
      } else {
        return true
      }
    }
    return false
  }

  waitForBackgroundWorkerClient(timeoutMs = 1500): Promise<boolean> {
    if (this.hasBackgroundWorkerClient()) {
      return Promise.resolve(true)
    }
    return new Promise((resolve) => {
      let settled = false
      const waiter = (ok: boolean) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.swWaiters.delete(waiter)
        resolve(ok)
      }
      const timer = setTimeout(() => waiter(this.hasBackgroundWorkerClient()), timeoutMs)
      this.swWaiters.add(waiter)
    })
  }

  async ensureBackgroundWorkerClient(timeoutMs = 1500): Promise<boolean> {
    if (this.hasBackgroundWorkerClient()) {
      return true
    }
    if (!this.wakeWorkerFn) {
      return false
    }
    try {
      await Promise.all([
        this.wakeWorkerFn(),
        this.waitForBackgroundWorkerClient(timeoutMs),
      ])
    } catch {
      // Fall through to current connection check
    }
    return this.hasBackgroundWorkerClient()
  }

  private resolveDockManager(): WindowDockManager | null {
    return this.dockManager ?? this.adapter.getDockManager?.() ?? null
  }

  getPort(): number {
    return this.port
  }

  getToken(): string {
    return this.token
  }

  getBadgeText(): string {
    return this.badgeText
  }

  getContextMenuItems(): TarouContextMenuItem[] {
    return Array.from(this.menuItems.values())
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
    this.badgeIconDataUrl = undefined
    if (!extUrl) {
      this.extBaseUrl = ''
      this.extOrigin = ''
      this.extDir = null
      this.extName = 'Extension'
      this.actionPopupPath = null
      this.dynamicSidePanelPath = null
      return
    }
    this.extBaseUrl = extUrl.endsWith('/') ? extUrl : `${extUrl}/`
    this.extOrigin = new URL(this.extBaseUrl).origin
    this.extDir = options?.extensionDir ? path.resolve(options.extensionDir) : null
    this.extName = options?.extensionName?.trim() || 'Extension'
    this.actionPopupPath = options?.actionPopupPath ?? null
    this.dynamicSidePanelPath = options?.sidePanelPath ?? null
    if (this.menuItems.size > 0) {
      this.emitContextMenuItemsChanged()
    }
  }

  private resolveExtensionDisplayName(targetUrl?: string): string {
    const url = targetUrl ?? this.extBaseUrl
    if (url) {
      const loaded = findLoadedExtensionForUrl(this.adapter.getGameSession(), url)
      const loadedName = loaded?.name?.trim()
      if (loadedName) return loadedName
    }
    return this.extName || 'Extension'
  }

  private emitContextMenuItemsChanged(): void {
    this.adapter.onContextMenuItemsChanged?.(
      this.getContextMenuItems(),
      this.resolveExtensionDisplayName(),
    )
  }

  async start(): Promise<{ port: number; token: string }> {
    if (this.server) {
      return { port: this.port, token: this.token }
    }

    const server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res)
    })

    server.on('upgrade', (req, socket) => {
      this.handleWsUpgrade(req, socket as Socket)
    })

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })

    const addr = server.address()
    if (!addr || typeof addr === 'string') {
      throw new Error('ExtensionHostBridge failed to bind TCP port')
    }
    this.server = server
    this.port = addr.port

    this.heartbeatTimer = setInterval(() => {
      this.broadcastEvent({ type: 'ping', ts: Date.now() })
    }, 20_000)

    return { port: this.port, token: this.token }
  }

  async stop(): Promise<void> {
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
    this.notificationIconCache.clear()
    this.badgeIconDataUrl = undefined
    this.closeAllPopups()

    if (this.server) {
      const srv = this.server
      this.server = null
      this.port = 0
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
      entry.wasVisibleBeforeBossKey = entry.win.isVisible()
      const wc = entry.win.webContents
      entry.wasMutedBeforeBossKey = !wc.isDestroyed() ? wc.isAudioMuted() : false
      if (muteOnHide && !wc.isDestroyed()) {
        wc.setAudioMuted(true)
      }
      if (entry.wasVisibleBeforeBossKey) {
        entry.win.hide()
      }
    }
  }

  restorePopupsFromBossKey(): void {
    const mainWin = this.adapter.getMainWindow()
    const parentAlwaysOnTop = Boolean(mainWin && !mainWin.isDestroyed() && mainWin.isAlwaysOnTop())
    for (const entry of this.popupWindows.values()) {
      if (entry.win.isDestroyed()) continue
      const wc = entry.win.webContents
      if (!wc.isDestroyed()) {
        wc.setAudioMuted(entry.wasMutedBeforeBossKey || !this.tarouSoundEnabled)
      }
      if (entry.wasVisibleBeforeBossKey) {
        entry.win.showInactive()
        if (parentAlwaysOnTop) {
          entry.win.setAlwaysOnTop(true, 'floating')
        }
      }
      entry.wasVisibleBeforeBossKey = false
    }
    this.resolveDockManager()?.syncAllDockedWindows()
  }

  private isWindowPanelPopup(entry: PopupWindowEntry): boolean {
    if (entry.win.isDestroyed()) return false
    const liveUrl = entry.win.webContents.getURL() || ''
    return Boolean(
      this.compatProfile.isWindowPanelPopup?.({
        metaUrl: entry.metaUrl,
        liveUrl,
      }),
    )
  }

  hasOpenWindowPanelPopup(): boolean {
    for (const entry of this.popupWindows.values()) {
      if (this.isWindowPanelPopup(entry)) return true
    }
    return false
  }

  closeWindowPanelPopups(): void {
    for (const [id, entry] of Array.from(this.popupWindows.entries())) {
      if (this.isWindowPanelPopup(entry)) {
        entry.win.close()
        this.popupWindows.delete(id)
      }
    }
  }

  clearExtensionRegistrationState(): void {
    this.menuItems.clear()
    this.badgeText = ''
    this.logicalDebuggerWebContents = new WeakSet<WebContents>()
    this.emitContextMenuItemsChanged()
    this.adapter.onBadgeChanged?.('')
  }

  restoreContextMenuItems(items: TarouContextMenuItem[]): void {
    this.menuItems.clear()
    for (const item of items) {
      if (item && typeof item.id === 'string' && typeof item.title === 'string') {
        this.menuItems.set(item.id, {
          id: item.id,
          title: item.title,
          contexts: Array.isArray(item.contexts) && item.contexts.length > 0 ? item.contexts : ['all'],
        })
      }
    }
    this.emitContextMenuItemsChanged()
  }

  attachToGameWebContents(wc: WebContents): void {
    if (wc.isDestroyed() || this.wiredGameWebContents.has(wc)) return
    this.wiredGameWebContents.add(wc)

    const dbg = wc.debugger
    dbg.on('message', (_event, method, params) => {
      if (!this.logicalDebuggerWebContents.has(wc)) return
      if (method === 'Network.webSocketFrameReceived') {
        const gameTab = this.adapter.getGameTabInfo()
        this.broadcastEvent({
          type: 'debugger.onEvent',
          source: { tabId: gameTab.id },
          method,
          params,
        })
      }
    })

    dbg.on('detach', (_event, reason) => {
      const wasAttached = this.logicalDebuggerWebContents.delete(wc)
      this.cdpNetworkEnabledWebContents.delete(wc)
      const activeWc = this.adapter.getGameWebContents()
      if (!wasAttached || (activeWc && activeWc !== wc)) {
        return
      }
      const gameTab = this.adapter.getGameTabInfo()
      this.broadcastEvent({
        type: 'debugger.onDetach',
        source: { tabId: gameTab.id },
        reason,
      })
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
      if (!this.hasBackgroundWorkerClient() && this.wakeWorkerFn) {
        void this.ensureBackgroundWorkerClient()
          .then(() => this.sendToBackgroundWorkerOrBroadcast(payload()))
          .catch(() => {})
        return
      }
      this.sendToBackgroundWorkerOrBroadcast(payload())
    }

    wc.on('did-navigate', (_e, url) => emitTabUpdated(url))
    wc.on('did-navigate-in-page', (_e, url) => emitTabUpdated(url))
  }

  private getExtensionBadgeIconDataUrl(): string | undefined {
    if (this.badgeIconDataUrl !== undefined) {
      return this.badgeIconDataUrl ?? undefined
    }
    let resolved: string | undefined
    const iconPath = resolveExtensionWindowIconPath({
      url: this.extBaseUrl,
      session: this.adapter.getGameSession(),
      fallbackExtensionDir: this.extDir,
      preferredSizes: DEFAULT_EXTENSION_BADGE_ICON_SIZES,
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
    this.badgeIconDataUrl = resolved ?? null
    return resolved
  }

  private resolveExtensionRelativeIconDataUrl(rawUrl: string): string | undefined {
    if (!this.extDir) return undefined
    let relPath = rawUrl.trim()
    if (!relPath) return undefined
    if (relPath.startsWith('chrome-extension://')) {
      try {
        relPath = new URL(relPath).pathname
      } catch {
        return undefined
      }
    }
    const targetPath = resolveExtensionAssetFilePath(this.extDir, relPath)
    return targetPath ? readImageFileAsDataUrl(targetPath) : undefined
  }

  private async resolveNotificationIconDataUrl(rawIconUrl?: string): Promise<string | undefined> {
    const trimmed = typeof rawIconUrl === 'string' ? rawIconUrl.trim() : ''
    if (trimmed.startsWith('data:image/') && trimmed.length <= MAX_NOTIFICATION_ICON_BYTES) {
      return trimmed
    }

    if (trimmed.startsWith('https://') || trimmed.startsWith('http://127.0.0.1')) {
      const cached = this.notificationIconCache.get(trimmed)
      if (cached) {
        this.notificationIconCache.delete(trimmed)
        this.notificationIconCache.set(trimmed, cached)
        return cached
      }

      const session = this.adapter.getGameSession()
      if (session && typeof session.fetch === 'function') {
        try {
          const resp = await session.fetch(trimmed, {
            signal: AbortSignal.timeout(2500),
          })
          if (resp.ok) {
            const contentTypeHeader = resp.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? ''
            const arrBuf = await resp.arrayBuffer()
            if (arrBuf.byteLength > 0 && arrBuf.byteLength <= MAX_NOTIFICATION_ICON_BYTES) {
              const mime = contentTypeHeader.startsWith('image/')
                ? contentTypeHeader
                : inferImageMimeFromPathOrUrl(trimmed)
              const dataUrl = `data:${mime};base64,${Buffer.from(arrBuf).toString('base64')}`
              if (this.notificationIconCache.size >= MAX_NOTIFICATION_ICON_CACHE) {
                const oldestKey = this.notificationIconCache.keys().next().value
                if (oldestKey !== undefined) {
                  this.notificationIconCache.delete(oldestKey)
                }
              }
              this.notificationIconCache.set(trimmed, dataUrl)
              return dataUrl
            }
          }
        } catch {
          // Fall back to extension icon when remote fetch fails or times out
        }
      }
      return this.getExtensionBadgeIconDataUrl()
    }

    if (trimmed) {
      const localExtIcon = this.resolveExtensionRelativeIconDataUrl(trimmed)
      if (localExtIcon) {
        return localExtIcon
      }
    }

    return this.getExtensionBadgeIconDataUrl()
  }

  private async emitNotificationAsync(params: {
    id?: string
    title: string
    message: string
    iconUrl?: string
    silent?: boolean
  }): Promise<void> {
    const sourceName = this.resolveExtensionDisplayName()
    const title = params.title || sourceName
    const silent = params.silent ?? true
    this.adapter.onNotification?.({ title, message: params.message })

    if (this.adapter.showDesktopNotification) {
      const [iconDataUrl, badgeIconDataUrl] = await Promise.all([
        this.resolveNotificationIconDataUrl(params.iconUrl),
        Promise.resolve(this.getExtensionBadgeIconDataUrl()),
      ])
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
          url: this.extBaseUrl,
          session: this.adapter.getGameSession(),
          fallbackExtensionDir: this.extDir,
          preferredSizes: DEFAULT_EXTENSION_BADGE_ICON_SIZES,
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
    menuItemId: string,
    extra: { srcUrl?: string; pageUrl?: string } | undefined,
    pageUrl: string,
    gameTab: { id: number; windowId: number; url: string; title: string },
  ): Promise<void> {
    if (!this.hasBackgroundWorkerClient() && this.wakeWorkerFn) {
      await this.ensureBackgroundWorkerClient(2000)
    }
    this.sendToBackgroundWorkerOrBroadcast({
      type: 'contextMenus.onClicked',
      info: {
        menuItemId,
        srcUrl: extra?.srcUrl,
        pageUrl,
      },
      tab: { ...gameTab, url: pageUrl },
    })
  }

  dispatchContextMenuClick(menuItemId: string, extra?: { srcUrl?: string; pageUrl?: string }): void {
    const gameTab = this.adapter.getGameTabInfo()
    const pageUrl = extra?.pageUrl || gameTab.url

    if (
      this.compatProfile.dispatchContextMenuClick?.({
        menuItemId,
        extra,
        pageUrl,
        gameTab,
        notifyGamePageOnly: () => {
          void this.emitNotificationAsync({
            title: this.t('tarou.notifyTitle'),
            message: this.t('tarou.gamePageOnlyMessage'),
            silent: true,
          })
        },
        closeWindowPanelPopups: () => this.closeWindowPanelPopups(),
        openSidePanel: () => this.adapter.openSidePanel(),
        openPopup: (pathAndQuery) => {
          this.openExtensionPopup(pathAndQuery)
        },
        ensureWorker: () => {
          void this.ensureBackgroundWorkerClient().catch(() => {})
        },
      })
    ) {
      return
    }

    void this.dispatchWorkerContextMenuClick(menuItemId, extra, pageUrl, gameTab)
  }

  dispatchActionClicked(): void {
    if (this.actionPopupPath) {
      this.openExtensionPopup(this.actionPopupPath)
      return
    }
    if (!this.hasBackgroundWorkerClient() && this.wakeWorkerFn) {
      void this.ensureBackgroundWorkerClient()
        .then(() => {
          this.sendToBackgroundWorkerOrBroadcast({
            type: 'action.onClicked',
            tab: this.adapter.getGameTabInfo(),
          })
        })
        .catch(() => {})
      return
    }
    const gameTab = this.adapter.getGameTabInfo()
    this.sendToBackgroundWorkerOrBroadcast({
      type: 'action.onClicked',
      tab: gameTab,
    })
  }

  openExtensionPopup(pathAndQuery: string): { id: number; url: string } {
    const created = this.createOrFocusPopupWindow({ url: pathAndQuery })
    return { id: created.id, url: created.url }
  }

  private writeFrameToSockets(sockets: Set<Socket>, frame: Buffer): void {
    for (const sock of sockets) {
      if (sock.destroyed) {
        sockets.delete(sock)
        this.wsClients.delete(sock)
        continue
      }
      try {
        sock.write(frame)
      } catch {
        sockets.delete(sock)
        this.wsClients.delete(sock)
      }
    }
  }

  private sendToBackgroundWorkerOrBroadcast(eventPayload: Record<string, unknown>): void {
    if (this.hasBackgroundWorkerClient()) {
      const frame = encodeWsTextFrame(JSON.stringify(eventPayload))
      this.writeFrameToSockets(this.swClients, frame)
      return
    }
    this.broadcastEvent(eventPayload)
  }

  broadcastEvent(eventPayload: Record<string, unknown>): void {
    if (this.wsClients.size === 0) return
    const frame = encodeWsTextFrame(JSON.stringify(eventPayload))
    for (const sock of this.wsClients) {
      if (sock.destroyed) {
        this.wsClients.delete(sock)
        this.swClients.delete(sock)
        continue
      }
      try {
        sock.write(frame)
      } catch {
        this.wsClients.delete(sock)
        this.swClients.delete(sock)
      }
    }
  }

  private verifyToken(candidate: string | string[] | undefined | null): boolean {
    const raw = Array.isArray(candidate) ? candidate[0] : candidate
    if (typeof raw !== 'string' || !raw) return false
    const a = Buffer.from(raw, 'utf8')
    const b = Buffer.from(this.token, 'utf8')
    return a.length === b.length && crypto.timingSafeEqual(a, b)
  }

  private async handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Bridge-Token')
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    if (!this.verifyToken(req.headers['x-bridge-token'])) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }))
      return
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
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
      }
      const result = await this.dispatchRpc(
        parsed.method ?? '',
        Array.isArray(parsed.args) ? parsed.args : [],
        parsed.senderHref ?? '',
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
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
    const key = req.headers['sec-websocket-key']
    if (!this.verifyToken(reqUrl.searchParams.get('token')) || typeof key !== 'string') {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }

    const accept = crypto.createHash('sha1').update(`${key}${WS_GUID}`).digest('base64')
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n'),
    )

    const role = reqUrl.searchParams.get('role')
    this.wsClients.add(socket)
    if (role === 'sw') {
      this.swClients.add(socket)
      for (const waiter of this.swWaiters) {
        waiter(true)
      }
      this.swWaiters.clear()
    }
    let buf: Buffer = Buffer.alloc(0)

    socket.on('data', (chunk: Buffer) => {
      if (buf.length + chunk.length > MAX_WS_BUFFER_BYTES) {
        buf = Buffer.alloc(0)
        socket.destroy()
        return
      }
      buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk])
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f
        const masked = (buf[1] & 0x80) !== 0
        let payloadLen = buf[1] & 0x7f
        let offset = 2
        if (payloadLen === 126) {
          if (buf.length < 4) return
          payloadLen = buf.readUInt16BE(2)
          offset = 4
        } else if (payloadLen === 127) {
          if (buf.length < 10) return
          const bigLen = buf.readBigUInt64BE(2)
          if (bigLen > BigInt(MAX_WS_FRAME_BYTES) || bigLen > BigInt(Number.MAX_SAFE_INTEGER)) {
            buf = Buffer.alloc(0)
            socket.destroy()
            return
          }
          payloadLen = Number(bigLen)
          offset = 10
        }
        if (payloadLen > MAX_WS_FRAME_BYTES) {
          buf = Buffer.alloc(0)
          socket.destroy()
          return
        }
        const maskLen = masked ? 4 : 0
        if (buf.length < offset + maskLen + payloadLen) return
        const payload = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + payloadLen))
        if (masked) {
          const mask = buf.subarray(offset, offset + 4)
          for (let i = 0; i < payload.length; i++) {
            payload[i] ^= mask[i % 4]
          }
        }
        buf = buf.subarray(offset + maskLen + payloadLen)

        if (opcode === 0x8) {
          buf = Buffer.alloc(0)
          socket.destroy()
          return
        }
        if (opcode === 0x9) {
          socket.write(encodeWsFrame(0xA, payload))
        }
      }
    })

    const cleanup = () => {
      buf = Buffer.alloc(0)
      this.wsClients.delete(socket)
      this.swClients.delete(socket)
    }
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

  private async ensureCdpAttached(wc: WebContents): Promise<void> {
    if (wc.isDestroyed()) throw new Error('Game webContents destroyed')
    const dbg = wc.debugger
    if (!dbg.isAttached()) {
      this.cdpNetworkEnabledWebContents.delete(wc)
      dbg.attach('1.3')
    }
    if (this.cdpNetworkEnabledWebContents.has(wc)) {
      return
    }
    await dbg.sendCommand('Network.enable', {
      maxTotalBufferSize: MAX_FRAME_LOG_BYTES,
      maxResourceBufferSize: MAX_RESOURCE_BUFFER_BYTES,
      maxPostDataSize: 65536,
    })
    this.cdpNetworkEnabledWebContents.add(wc)
  }

  private async dispatchRpc(
    method: string,
    args: unknown[],
    senderHref: string,
  ): Promise<unknown> {
    const gameTab = this.adapter.getGameTabInfo()

    switch (method) {
      case 'runtime.getContexts': {
        const contexts: Array<Record<string, unknown>> = []
        const side = this.adapter.getSidePanelInfo()
        if (side.mounted && side.url && !this.hasOpenWindowPanelPopup()) {
          contexts.push({
            contextType: 'SIDE_PANEL',
            contextId: 'tarou-side-panel',
            documentUrl: side.url,
            documentOrigin: this.extOrigin,
            tabId: -1,
          })
        }
        for (const entry of this.popupWindows.values()) {
          if (entry.win.isDestroyed()) continue
          contexts.push({
            contextType: 'TAB',
            contextId: `popup-${entry.win.id}`,
            documentUrl: entry.win.webContents.getURL() || entry.metaUrl,
            documentOrigin: this.extOrigin,
            tabId: entry.win.webContents.id,
            windowId: entry.win.id,
          })
        }
        return contexts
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
            active: true,
            currentWindow: true,
            url: gameTab.url,
            title: gameTab.title,
          },
        ]
        if (!q.url) return candidates
        const patterns = Array.isArray(q.url) ? q.url : [q.url]
        const filtered = candidates.filter((t) => patterns.some((p) => matchesChromeUrlPattern(t.url, p)))
        return filtered.length > 0 ? filtered : candidates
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
        for (const entry of this.popupWindows.values()) {
          if (!entry.win.isDestroyed() && entry.win.webContents.id === tabId) {
            return {
              id: tabId,
              windowId: entry.win.id,
              active: true,
              url: entry.win.webContents.getURL() || entry.metaUrl,
              title: entry.win.getTitle(),
            }
          }
        }
        throw new Error(`No tab with id: ${tabId}`)
      }

      case 'tabs.create': {
        const opts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { url?: string }
        const rawUrl = opts.url ?? ''
        if (rawUrl) {
          try {
            const resolved = new URL(rawUrl, this.extBaseUrl || undefined)
            const interceptedUrl = this.openInterceptedUrlIfHandled(
              resolved.toString(),
              gameTab.url,
            )
            if (interceptedUrl) {
              return { id: gameTab.id, windowId: gameTab.windowId, active: true, url: interceptedUrl }
            }
          } catch {
            // Fall through to popup creation
          }
          const created = this.openExtensionPopup(rawUrl)
          return { id: created.id, windowId: created.id, active: true, url: created.url }
        }
        return { id: gameTab.id, windowId: gameTab.windowId, active: true, url: gameTab.url }
      }

      case 'tabs.update': {
        const tabId = Number(args[0] ?? gameTab.id)
        const props = (args[1] && typeof args[1] === 'object' ? args[1] : {}) as { url?: string }
        if (tabId === gameTab.id && props.url) {
          this.adapter.navigateGame(props.url)
        }
        return { id: tabId, url: props.url || gameTab.url }
      }

      case 'tabs.remove': {
        const rawIds = args[0]
        const ids = Array.isArray(rawIds) ? rawIds.map(Number) : [Number(rawIds ?? 0)]
        for (const id of ids) {
          if (!id || id === gameTab.id) continue
          for (const [winId, entry] of this.popupWindows.entries()) {
            if (!entry.win.isDestroyed() && (entry.win.webContents.id === id || winId === id)) {
              entry.win.close()
            }
          }
        }
        return undefined
      }

      case 'debugger.getTargets': {
        const wc = this.adapter.getGameWebContents()
        return [
          {
            id: String(gameTab.id),
            tabId: gameTab.id,
            type: 'page',
            attached: Boolean(wc && !wc.isDestroyed() && this.logicalDebuggerWebContents.has(wc)),
            title: gameTab.title,
            url: gameTab.url,
          },
        ]
      }

      case 'debugger.attach': {
        const wc = this.adapter.getGameWebContents()
        if (wc) {
          await this.ensureCdpAttached(wc)
          this.logicalDebuggerWebContents.add(wc)
        }
        return undefined
      }

      case 'debugger.detach': {
        const wc = this.adapter.getGameWebContents()
        if (wc) {
          this.logicalDebuggerWebContents.delete(wc)
          this.cdpNetworkEnabledWebContents.delete(wc)
          if (!wc.isDestroyed() && wc.debugger.isAttached()) {
            try {
              wc.debugger.detach()
            } catch {
              // Ignore detach error during teardown
            }
          }
        }
        return undefined
      }

      case 'debugger.sendCommand': {
        const cmdMethod = String(args[1] ?? '')
        const cmdParams = (args[2] && typeof args[2] === 'object' ? args[2] : {}) as Record<string, unknown>
        const wc = this.adapter.getGameWebContents()
        if (!wc || wc.isDestroyed()) return {}
        if (cmdMethod === 'Network.enable') {
          await this.ensureCdpAttached(wc)
          this.logicalDebuggerWebContents.add(wc)
          return {}
        }
        if (cmdMethod === 'Network.getResponseBody' && wc.debugger.isAttached()) {
          return await wc.debugger.sendCommand(cmdMethod, cmdParams)
        }
        return {}
      }

      case 'sidePanel.open': {
        this.closeWindowPanelPopups()
        this.adapter.openSidePanel()
        return undefined
      }

      case 'sidePanel.setOptions': {
        const opts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { path?: string }
        if (typeof opts.path === 'string' && opts.path.trim()) {
          this.dynamicSidePanelPath = opts.path.trim().replace(/^(?:\.\/|\/)+/, '')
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
        }
        const created = this.openExtensionPopupWithBounds(opts)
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
          type: 'normal',
        }
      }

      case 'windows.get': {
        const winId = Number(args[0] ?? 0)
        const entry = this.popupWindows.get(winId)
        if (entry && !entry.win.isDestroyed()) {
          const b = entry.win.getBounds()
          return {
            id: winId,
            left: b.x,
            top: b.y,
            width: b.width,
            height: b.height,
            focused: entry.win.isFocused(),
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
          type: 'normal',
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
        if (entry && !entry.win.isDestroyed()) {
          const cur = entry.win.getBounds()
          entry.win.setBounds({
            x: typeof info.left === 'number' ? Math.round(info.left) : cur.x,
            y: typeof info.top === 'number' ? Math.round(info.top) : cur.y,
            width: typeof info.width === 'number' ? Math.max(260, Math.round(info.width)) : cur.width,
            height: typeof info.height === 'number' ? Math.max(220, Math.round(info.height)) : cur.height,
          })
          if (info.focused) entry.win.focus()
          const next = entry.win.getBounds()
          return { id: winId, left: next.x, top: next.y, width: next.width, height: next.height, type: 'popup' }
        }
        return { id: winId }
      }

      case 'contextMenus.create': {
        const opts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as {
          id?: string
          title?: string
          contexts?: string[]
        }
        if (opts.id && opts.title) {
          this.menuItems.set(opts.id, {
            id: opts.id,
            title: opts.title,
            contexts: Array.isArray(opts.contexts) ? opts.contexts : ['all'],
          })
          this.emitContextMenuItemsChanged()
        }
        return opts.id ?? 'menu'
      }

      case 'contextMenus.removeAll': {
        this.menuItems.clear()
        this.emitContextMenuItemsChanged()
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
          const title = opts.title || this.resolveExtensionDisplayName()
          void this.emitNotificationAsync({
            id: notifId,
            title,
            message: opts.message,
            iconUrl: opts.iconUrl,
            silent: Boolean(opts.silent),
          })
        }
        return notifId
      }

      case 'action.setBadgeText': {
        const opts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { text?: string }
        this.badgeText = String(opts.text ?? '')
        this.adapter.onBadgeChanged?.(this.badgeText)
        return undefined
      }

      case 'action.setBadgeBackgroundColor': {
        return undefined
      }

      case 'action.setPopup': {
        const opts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { popup?: string }
        if (typeof opts.popup === 'string') {
          const trimmed = opts.popup.trim().replace(/^(?:\.\/|\/)+/, '')
          this.actionPopupPath = trimmed || null
        }
        return undefined
      }

      case 'scripting.executeScript': {
        const details = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { args?: unknown[] }
        this.compatProfile.handleScriptingExecuteScript?.(details, {
          soundEnabled: this.tarouSoundEnabled,
          playAudio: (audioUrl, volume) => this.adapter.playAudioInExtension(audioUrl, volume),
        })
        return []
      }

      default:
        return undefined
    }
  }

  private openInterceptedUrlIfHandled(
    rawUrl: string,
    currentGameUrl: string,
    focusMainOnFallback = false,
  ): string | null {
    const targetUrl =
      this.compatProfile.resolveInterceptedTabUrl?.(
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

  private openExtensionPopupWithBounds(opts: {
    url?: string
    width?: number
    height?: number
    left?: number
    top?: number
  }): Record<string, unknown> {
    const { url: _unusedUrl, ...winObj } = this.createOrFocusPopupWindow(opts)
    return winObj
  }

  private createOrFocusPopupWindow(opts: {
    url?: string
    width?: number
    height?: number
    left?: number
    top?: number
  }): {
    id: number
    url: string
    left: number
    top: number
    width: number
    height: number
    focused: boolean
    type: 'popup'
    tabs: Array<{ id: number; windowId: number; active: boolean; url: string }>
  } {
    const rawUrl = opts.url || this.actionPopupPath || this.dynamicSidePanelPath || 'src/views/popup/main.html'
    const normalizedPath = rawUrl.startsWith('/') ? rawUrl.slice(1) : rawUrl
    const fullUrl =
      normalizedPath.startsWith('http://') ||
      normalizedPath.startsWith('https://') ||
      normalizedPath.startsWith('chrome-extension://')
        ? normalizedPath
        : `${this.extBaseUrl}${normalizedPath}`

    const key = this.extractPopupKey(fullUrl)
    const dockKey = this.getPopupDockKey(key)
    const isWindowPanel = Boolean(
      this.compatProfile.isWindowPanelPopup?.({ metaUrl: fullUrl, liveUrl: fullUrl }),
    )
    this.compatProfile.onPopupOpening?.(key, {
      onWindowPanelOpening: () => this.adapter.onWindowPanelOpening?.(),
    })

    const mainWin = this.adapter.getMainWindow()
    const parentAlwaysOnTop = Boolean(mainWin && !mainWin.isDestroyed() && mainWin.isAlwaysOnTop())

    // Reuse existing popup if same key within this bridge/profile (e.g. WindowPanel or ArtifactBox)
    for (const [id, entry] of this.popupWindows.entries()) {
      if (entry.win.isDestroyed()) continue
      const sameKey =
        this.extractPopupKey(entry.metaUrl) === key ||
        (isWindowPanel && this.isWindowPanelPopup(entry))
      if (sameKey) {
        if (entry.win.isMinimized()) {
          entry.win.restore()
        }
        entry.win.setAlwaysOnTop(parentAlwaysOnTop, 'floating')
        entry.win.show()
        entry.win.focus()
        const b = entry.win.getBounds()
        return {
          id,
          url: entry.metaUrl,
          left: b.x,
          top: b.y,
          width: b.width,
          height: b.height,
          focused: true,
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

    const defaults = this.getPopupDefaultBounds(key)
    const reqWidth = opts.width ?? defaults.width
    const reqHeight = opts.height ?? defaults.height
    const dockManager = this.resolveDockManager()
    const resolved = dockManager?.resolveInitialBounds({
      windowKey: dockKey,
      kind: 'tarouPopup',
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
        fallbackExtensionDir: this.extDir,
      }) ?? resolveAppIconPath()
    const initialTitle = this.resolveExtensionDisplayName(fullUrl)
    const win = new BrowserWindow({
      width: initialBounds.width,
      height: initialBounds.height,
      x: initialBounds.x,
      y: initialBounds.y,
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
    win.webContents.setBackgroundThrottling(!keepRunningInBackground)
    win.webContents.setAudioMuted(!this.tarouSoundEnabled)
    this.compatProfile.onPopupCreated?.(win.webContents)

    const winId = win.id
    const popupWcId = win.webContents.id
    this.popupWindows.set(winId, {
      win,
      metaUrl: fullUrl,
      dockKey,
      wasVisibleBeforeBossKey: false,
      wasMutedBeforeBossKey: false,
    })

    dockManager?.registerWindow({
      windowKey: dockKey,
      kind: 'tarouPopup',
      win,
      defaultDockSide: resolved?.dockSide,
    })

    win.webContents.setWindowOpenHandler(({ url }) => {
      if (!isAllowedPopupUrl(url)) return { action: 'deny' }
      if (this.openInterceptedUrlIfHandled(url, this.adapter.getGameTabInfo().url, true)) {
        return { action: 'deny' }
      }
      const childIconPath =
        resolveExtensionWindowIconPath({
          url,
          session: this.adapter.getGameSession(),
          fallbackExtensionDir: this.extDir,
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

      const template: MenuItemConstructorOptions[] = [
        {
          label: this.t('menus.tarouPopupMenu.dock'),
          enabled: Boolean(activeDockManager),
          submenu: [
            {
              label: this.t('menus.tarouPopupMenu.dockLeft'),
              type: 'radio',
              checked: currentSide === 'left',
              click: () => setDockSide('left'),
            },
            {
              label: this.t('menus.tarouPopupMenu.dockRight'),
              type: 'radio',
              checked: currentSide === 'right',
              click: () => setDockSide('right'),
            },
            {
              label: this.t('menus.tarouPopupMenu.dockFree'),
              type: 'radio',
              checked: currentSide === 'none',
              click: () => setDockSide('none'),
            },
          ],
        },
        { type: 'separator' },
        { label: this.t('menus.tarouPopupMenu.reload'), click: () => win.webContents.reload() },
        {
          label: this.t('menus.tarouPopupMenu.openDevTools'),
          click: () => win.webContents.openDevTools({ mode: 'detach' }),
        },
        { type: 'separator' },
      ]

      if (params.isEditable) {
        template.push(
          { role: 'cut', label: this.t('menus.tarouPopupMenu.cut'), enabled: params.editFlags.canCut },
          { role: 'copy', label: this.t('menus.tarouPopupMenu.copy'), enabled: params.editFlags.canCopy },
          { role: 'paste', label: this.t('menus.tarouPopupMenu.paste'), enabled: params.editFlags.canPaste },
        )
      } else if (params.selectionText) {
        template.push({
          role: 'copy',
          label: this.t('menus.tarouPopupMenu.copy'),
          enabled: params.editFlags.canCopy,
        })
      }
      template.push({
        role: 'selectAll',
        label: this.t('menus.tarouPopupMenu.selectAll'),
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
    })

    void win.loadURL(fullUrl)
    const b = win.getBounds()
    return {
      id: winId,
      url: fullUrl,
      left: b.x,
      top: b.y,
      width: b.width,
      height: b.height,
      focused: true,
      type: 'popup',
      tabs: [{ id: popupWcId, windowId: winId, active: true, url: fullUrl }],
    }
  }

  private getPopupDockKey(popupKey: string): string {
    return this.compatProfile.getPopupDockKey?.(popupKey) ?? `extPopup:${popupKey}`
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

  private getPopupDefaultBounds(key: string): { width: number; height: number; left?: number; top?: number } {
    return this.compatProfile.getPopupDefaultBounds?.(key) ?? { width: 820, height: 760 }
  }
}
