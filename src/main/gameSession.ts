import crypto from 'node:crypto'
import { redactUrlForDiagnostics } from '@shared/diagnostics'
import {
  DEFAULT_GAME_ENTRY,
  isMobileGameEntry,
  sanitizeGameEntry,
  type GameEntryId,
} from '@shared/types'
import fs from 'node:fs'
import path from 'node:path'
import { app, session, type Session } from 'electron'
import { loadAndVerifyLocalCa, verifyPinnedLocalCert, type LocalCaBundle } from './certVerifier'
import { retryAsync } from './asyncRetry'
import {
  buildCleanChromeUserAgent,
  buildMobileChromeUserAgent,
  getGameMitmPreconnectOrigins,
  isTrustedAuthOrigin,
  sanitizeMobageAuthSetCookieHeaders,
  shouldResetMobageChipsCookies,
} from './gbfDomains'
import type { DiagnosticsSink } from './diagnostics'

export { getGameMitmPreconnectOrigins }

export const GAME_PARTITION = 'persist:gbf-game'

const GREE_MOBILE_AUTH_HEADER_URLS = [
  'https://*.gree.net/*',
  'https://gree.net/*',
  'https://*.gree.jp/*',
  'https://gree.jp/*',
]

const GREE_PRECONNECT_ORIGINS: ReadonlyArray<{ url: string; numSockets: number }> = [
  { url: 'https://link.gree.net', numSockets: 2 },
  { url: 'https://api.gree.net', numSockets: 1 },
  { url: 'https://id.gree.net', numSockets: 2 },
  { url: 'https://gree.jp', numSockets: 1 },
]

const sessionDesktopUaCache = new WeakMap<Session, string>()

const USERSCRIPT_CLIPBOARD_PERMISSIONS = new Set([
  'clipboard-read',
  'clipboard-sanitized-write',
])

export type UserscriptClipboardPermissionChecker = (
  targetUrl: string,
  details?: { embeddingOrigin?: string; isMainFrame?: boolean },
) => boolean

export interface GameSessionOptions {
  onDiagnostics?: DiagnosticsSink
  canAllowUserscriptClipboard?: UserscriptClipboardPermissionChecker
  initialMobileUaMode?: boolean
  initialGameEntry?: GameEntryId
}

function isExtensionOrigin(rawUrl: string): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    return parsed.protocol === 'chrome-extension:' && Boolean(parsed.hostname)
  } catch {
    return false
  }
}

export class GameSessionController {
  private readonly partition: string
  private readonly gameSession: Session
  private pinnedCa: crypto.X509Certificate | null = null
  private pinnedSha256: string | null = null
  private handlersRegistered = false
  private baselineHeadersRegistered = false
  private chipsCookiesChecked = false
  private chipsMarkerPresent = false
  private readonly onDiagnostics?: DiagnosticsSink
  private readonly canAllowUserscriptClipboard?: UserscriptClipboardPermissionChecker
  private readonly desktopUa: string
  private gameEntry: GameEntryId
  private mobileUaMode: boolean

  constructor(
    partition: string = GAME_PARTITION,
    onDiagnosticsOrOptions?: DiagnosticsSink | GameSessionOptions,
  ) {
    this.partition = partition.trim() || GAME_PARTITION
    this.gameSession = session.fromPartition(this.partition)
    if (typeof onDiagnosticsOrOptions === 'function') {
      this.onDiagnostics = onDiagnosticsOrOptions
      this.gameEntry = DEFAULT_GAME_ENTRY
      this.mobileUaMode = false
    } else if (onDiagnosticsOrOptions) {
      this.onDiagnostics = onDiagnosticsOrOptions.onDiagnostics
      this.canAllowUserscriptClipboard = onDiagnosticsOrOptions.canAllowUserscriptClipboard
      this.gameEntry = sanitizeGameEntry(
        onDiagnosticsOrOptions.initialGameEntry ??
          (onDiagnosticsOrOptions.initialMobileUaMode ? 'gree' : DEFAULT_GAME_ENTRY),
      )
      this.mobileUaMode =
        onDiagnosticsOrOptions.initialMobileUaMode !== undefined
          ? Boolean(onDiagnosticsOrOptions.initialMobileUaMode)
          : isMobileGameEntry(this.gameEntry)
    } else {
      this.gameEntry = DEFAULT_GAME_ENTRY
      this.mobileUaMode = false
    }
    let resolvedDesktopUa = sessionDesktopUaCache.get(this.gameSession) ?? ''
    if (!resolvedDesktopUa) {
      const rawUa =
        typeof this.gameSession.getUserAgent === 'function' ? this.gameSession.getUserAgent() : ''
      const cleaned = buildCleanChromeUserAgent(rawUa || '')
      if (cleaned && !/\bMobile\b/i.test(cleaned)) {
        resolvedDesktopUa = cleaned
      } else {
        const fallbackUa = typeof app?.userAgentFallback === 'string' ? app.userAgentFallback : ''
        const cleanedFallback = buildCleanChromeUserAgent(fallbackUa)
        resolvedDesktopUa =
          cleanedFallback && !/\bMobile\b/i.test(cleanedFallback) ? cleanedFallback : cleaned
      }
      if (resolvedDesktopUa && !/\bMobile\b/i.test(resolvedDesktopUa)) {
        sessionDesktopUaCache.set(this.gameSession, resolvedDesktopUa)
      }
    }
    this.desktopUa = resolvedDesktopUa
    // Apply effective UA synchronously before any WebContentsView is constructed on this partition.
    this.applyEffectiveUserAgent()
    this.syncGreeMobileAuthUaHeader()
  }

  getEffectiveUserAgent(): string {
    if (this.mobileUaMode) {
      return buildMobileChromeUserAgent(this.desktopUa)
    }
    return this.desktopUa
  }

  private applyEffectiveUserAgent(): string {
    const targetUa = this.getEffectiveUserAgent()
    if (targetUa && typeof this.gameSession.setUserAgent === 'function') {
      this.gameSession.setUserAgent(targetUa)
    }
    return targetUa
  }

  setGameEntry(entry: GameEntryId): void {
    const next = sanitizeGameEntry(entry)
    if (this.gameEntry === next) return
    const prevWasSteam = this.gameEntry === 'steam'
    this.gameEntry = next
    if (this.proxyConfigured && prevWasSteam !== (next === 'steam')) {
      this.preconnectGameOrigins(next)
    }
  }

  setMobileUaMode(enabled: boolean): string {
    const next = Boolean(enabled)
    const changed = this.mobileUaMode !== next
    this.mobileUaMode = next
    const applied = this.applyEffectiveUserAgent()
    if (changed) {
      this.syncGreeMobileAuthUaHeader()
      this.onDiagnostics?.({
        category: 'session',
        event: 'user-agent-mode-applied',
        data: { partition: this.partition, mobileUaMode: this.mobileUaMode },
      })
      if (this.mobileUaMode) {
        this.preconnectGreeAuthOrigins()
      }
    }
    return applied
  }

  /**
   * Pre-warms 1 local MITM TLS 1.3 + HTTP/2 socket per active GBF entry origin and
   * its Akamai asset shards against the local Go proxy (`127.0.0.1:<proxyPort>`).
   * Go terminates CONNECT + TLS locally for MITM hosts without dialing upstream,
   * so this sends zero bytes to Cygames/Akamai while overlapping handshake & cert
   * verification with MV3 extension startup.
   *
   * Strictly no-op when the session is not routed through the local proxy.
   */
  preconnectGameOrigins(entry: GameEntryId = this.gameEntry): void {
    if (!this.proxyConfigured || typeof this.gameSession.preconnect !== 'function') {
      return
    }
    const normalized = sanitizeGameEntry(entry)
    const origins = getGameMitmPreconnectOrigins(normalized)
    for (const url of origins) {
      try {
        this.gameSession.preconnect({ url, numSockets: 1 })
      } catch {
        // Ignore transient session teardown / preconnect errors
      }
    }
    this.onDiagnostics?.({
      category: 'session',
      event: 'game-mitm-preconnected',
      data: {
        partition: this.partition,
        gameEntry: normalized,
        originCount: origins.length,
      },
    })
  }

  /**
   * Pre-warms TCP/TLS sockets for GREE OAuth/SSO origins on opt-in `gree` partitions
   * to reduce cold tunnel setup latency on first login. Complete no-op for `web`/`steam`.
   */
  preconnectGreeAuthOrigins(): void {
    if (!this.mobileUaMode || typeof this.gameSession.preconnect !== 'function') {
      return
    }
    for (const target of GREE_PRECONNECT_ORIGINS) {
      try {
        this.gameSession.preconnect({ url: target.url, numSockets: target.numSockets })
      } catch {
        // Ignore transient session teardown / preconnect errors
      }
    }
    this.onDiagnostics?.({
      category: 'session',
      event: 'gree-auth-preconnected',
      data: { partition: this.partition, originCount: GREE_PRECONNECT_ORIGINS.length },
    })
  }

  getPartition(): string {
    return this.partition
  }

  getSession(): Session {
    return this.gameSession
  }

  getPinnedSha256(): string | null {
    return this.pinnedSha256
  }

  async configureBaseline(options?: { deferPreconnect?: boolean }): Promise<void> {
    this.applyEffectiveUserAgent()
    this.registerMobageHeaderSanitizer()
    // Security and permission handlers must exist even when the engine is unavailable or
    // proxy setup fails: without them the session would run with Chromium's defaults.
    if (!this.handlersRegistered) {
      this.handlersRegistered = true
      this.registerSecurityAndPermissionHandlers()
    }
    await this.clearStaleChipsMobageCookies()
    this.onDiagnostics?.({
      category: 'session',
      event: 'mobage-baseline-configured',
      data: { partition: this.partition, mobileUaMode: this.mobileUaMode },
    })
    if (this.mobileUaMode && !options?.deferPreconnect) {
      this.preconnectGreeAuthOrigins()
    }
  }

  /** True while the game session is pointed at the local engine proxy. */
  private proxyConfigured = false

  isProxyConfigured(): boolean {
    return this.proxyConfigured
  }

  /** Falls back to the system network so the app stays usable without the engine. */
  async resetToSystemProxy(reason: string): Promise<void> {
    if (!this.proxyConfigured) return
    try {
      await this.gameSession.setProxy({ mode: 'system' })
      this.proxyConfigured = false
      this.onDiagnostics?.({
        category: 'session',
        event: 'session-proxy-reset',
        data: { partition: this.partition, reason },
      })
    } catch (error) {
      this.onDiagnostics?.({
        category: 'error',
        event: 'session-proxy-reset-failed',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  async configure(
    proxyPort: number,
    controlPort: number,
    caLoader?: () => Promise<LocalCaBundle>,
  ): Promise<string | null> {
    this.registerMobageHeaderSanitizer()
    this.applyEffectiveUserAgent()

    // Fetch and pin the CA before pointing the session at the local proxy.
    // If this fails the browser keeps using the system network instead of a
    // proxy whose MITM certificate cannot be verified.
    await Promise.all([
      retryAsync(() => this.refreshPinnedCa(proxyPort, controlPort, caLoader), {
        attempts: 3,
        onError: (error, attempt) => {
          this.onDiagnostics?.({
            category: 'session',
            event: 'local-ca-retry',
            message: error instanceof Error ? error.message : String(error),
            data: { attempt, proxyPort, controlPort },
          })
        },
      }),
      this.chipsCookiesChecked ? Promise.resolve() : this.clearStaleChipsMobageCookies(),
    ])

    await this.gameSession.setProxy({
      mode: 'fixed_servers',
      proxyRules: `http=127.0.0.1:${proxyPort};https=127.0.0.1:${proxyPort}`,
      proxyBypassRules: '127.0.0.1;localhost;<local>',
    })
    this.proxyConfigured = true
    this.onDiagnostics?.({
      category: 'session',
      event: 'session-configure',
      data: {
        partition: this.partition,
        proxyPort,
        controlPort,
        proxyRules: `http=127.0.0.1:${proxyPort};https=127.0.0.1:${proxyPort}`,
      },
    })

    if (!this.handlersRegistered) {
      this.handlersRegistered = true
      this.registerSecurityAndPermissionHandlers()
    }
    this.preconnectGameOrigins()
    if (this.mobileUaMode) {
      this.preconnectGreeAuthOrigins()
    }

    return this.pinnedSha256
  }

  private isClipboardPermissionAllowed(
    permission: string,
    targetUrl: string,
    details: { embeddingOrigin?: string; isMainFrame?: boolean },
  ): boolean {
    if (!USERSCRIPT_CLIPBOARD_PERMISSIONS.has(permission)) {
      return false
    }
    if (permission === 'clipboard-sanitized-write' && isExtensionOrigin(targetUrl)) {
      return details.embeddingOrigin ? isExtensionOrigin(details.embeddingOrigin) : true
    }
    return Boolean(this.canAllowUserscriptClipboard?.(targetUrl, details))
  }

  private registerSecurityAndPermissionHandlers(): void {
    this.gameSession.setCertificateVerifyProc((request, callback) => {
      const code = verifyPinnedLocalCert(
        {
          hostname: request.hostname,
          certificateData: request.certificate.data,
          certificateFingerprint: request.certificate.fingerprint,
          errorCode: request.errorCode,
          verificationResult: request.verificationResult,
        },
        this.pinnedCa,
      )
      if (code === -2) {
        this.onDiagnostics?.({
          category: 'error',
          event: 'certificate-rejected',
          data: {
            hostname: request.hostname,
            errorCode: request.errorCode,
            verificationResult: request.verificationResult,
          },
        })
      }
      callback(code)
    })

    this.gameSession.setPermissionCheckHandler(
      (webContents, permission, requestingOrigin, details) => {
        if (permission === 'storage-access' || permission === 'top-level-storage-access') {
          const originOk = isTrustedAuthOrigin(requestingOrigin)
          const embedOk = details.embeddingOrigin
            ? isTrustedAuthOrigin(details.embeddingOrigin)
            : true
          if (!originOk || !embedOk) {
            this.onDiagnostics?.({
              category: 'session',
              event: 'storage-access-check-denied',
              data: {
                permission,
                requestingOrigin: redactUrlForDiagnostics(requestingOrigin ?? ''),
                embeddingOrigin: redactUrlForDiagnostics(details.embeddingOrigin ?? ''),
              },
            })
          }
          return originOk && embedOk
        }
        if (USERSCRIPT_CLIPBOARD_PERMISSIONS.has(permission)) {
          const targetUrl = requestingOrigin || details.requestingUrl || webContents?.getURL() || ''
          return this.isClipboardPermissionAllowed(permission, targetUrl, {
            embeddingOrigin: details.embeddingOrigin,
            isMainFrame: details.isMainFrame,
          })
        }
        return false
      },
    )

    this.gameSession.setPermissionRequestHandler(
      (webContents, permission, callback, details) => {
        if (permission === 'storage-access' || permission === 'top-level-storage-access') {
          const targetUrl = details.requestingUrl || webContents.getURL()
          // Both the request target and the document that owns the request must be trusted
          // auth origins; a trusted frame embedded in an untrusted page must not get access.
          const documentUrl = webContents.getURL()
          const allowed =
            isTrustedAuthOrigin(targetUrl) &&
            (!documentUrl || isTrustedAuthOrigin(documentUrl))
          if (!allowed) {
            this.onDiagnostics?.({
              category: 'session',
              event: 'storage-access-request-denied',
              data: {
                permission,
                targetUrl: redactUrlForDiagnostics(targetUrl),
                documentUrl: redactUrlForDiagnostics(documentUrl),
              },
            })
          }
          callback(allowed)
          return
        }
        if (USERSCRIPT_CLIPBOARD_PERMISSIONS.has(permission)) {
          const targetUrl = details.requestingUrl || webContents.getURL()
          const allowed = this.isClipboardPermissionAllowed(permission, targetUrl, {
            isMainFrame: details.isMainFrame,
          })
          if (!allowed) {
            this.onDiagnostics?.({
              category: 'session',
              event: 'permission-request-denied',
              data: { permission, targetUrl: redactUrlForDiagnostics(targetUrl) },
            })
          }
          callback(allowed)
          return
        }
        this.onDiagnostics?.({
          category: 'session',
          event: 'permission-request-denied',
          data: { permission, targetUrl: redactUrlForDiagnostics(webContents.getURL()) },
        })
        callback(false)
      },
    )
  }

  private registerMobageHeaderSanitizer(): void {
    if (this.baselineHeadersRegistered) return
    this.baselineHeadersRegistered = true
    this.gameSession.webRequest.onHeadersReceived(
      { urls: ['https://*.mobage.jp/*', 'https://mobage.jp/*'] },
      (details, callback) => {
        if (!details.responseHeaders) {
          callback({})
          return
        }
        const beforeCount = details.responseHeaders['set-cookie']?.length ?? 0
        const { changed, responseHeaders } = sanitizeMobageAuthSetCookieHeaders(
          details.responseHeaders,
        )
        if (changed) {
          const afterCount = responseHeaders['set-cookie']?.length ?? 0
          this.onDiagnostics?.({
            category: 'session',
            event: 'mobage-set-cookie-sanitized',
            data: {
              url: redactUrlForDiagnostics(details.url),
              beforeCount,
              afterCount,
              removedCount: beforeCount - afterCount,
            },
          })
        }
        callback(changed ? { responseHeaders } : {})
      },
    )
  }

  private syncGreeMobileAuthUaHeader(): void {
    if (typeof this.gameSession.webRequest?.onBeforeSendHeaders !== 'function') {
      return
    }
    if (!this.mobileUaMode) {
      // Unregister any prior GREE listener on this Session singleton so web/steam
      // sessions carry zero onBeforeSendHeaders rules in Chromium's WebRequestAPI.
      this.gameSession.webRequest.onBeforeSendHeaders(null)
      return
    }
    this.gameSession.webRequest.onBeforeSendHeaders(
      { urls: GREE_MOBILE_AUTH_HEADER_URLS },
      (details, callback) => {
        if (!this.mobileUaMode) {
          callback({})
          return
        }
        const targetUa = this.getEffectiveUserAgent()
        if (!targetUa || !details.requestHeaders) {
          callback({})
          return
        }
        const requestHeaders: Record<string, string> = {}
        for (const [key, value] of Object.entries(details.requestHeaders)) {
          if (key.toLowerCase() !== 'user-agent') {
            requestHeaders[key] = value
          }
        }
        requestHeaders['User-Agent'] = targetUa
        callback({ requestHeaders })
      },
    )
  }

  private async clearStaleChipsMobageCookies(): Promise<void> {
    if (this.chipsCookiesChecked) {
      this.onDiagnostics?.({
        category: 'session',
        event: 'mobage-chips-check-skipped',
        data: { markerPresent: this.chipsMarkerPresent, partition: this.partition },
      })
      return
    }
    const storagePath = this.gameSession.getStoragePath?.() ?? null
    const markerPath = storagePath ? path.join(storagePath, '.mobage-chips-checked-v1') : null
    if (markerPath && fs.existsSync(markerPath)) {
      this.chipsCookiesChecked = true
      this.chipsMarkerPresent = true
      this.onDiagnostics?.({
        category: 'session',
        event: 'mobage-chips-check-skipped',
        data: { markerPresent: true, partition: this.partition },
      })
      return
    }
    try {
      const mobageCookies = await this.gameSession.cookies.get({ domain: 'mobage.jp' })
      this.onDiagnostics?.({
        category: 'session',
        event: 'mobage-chips-check',
        data: {
          partition: this.partition,
          cookieCount: mobageCookies.length,
          cookieNames: mobageCookies.map((cookie) => cookie.name),
          resetNeeded: shouldResetMobageChipsCookies(mobageCookies),
        },
      })
      if (!shouldResetMobageChipsCookies(mobageCookies)) {
        if (markerPath) {
          fs.mkdirSync(path.dirname(markerPath), { recursive: true })
          fs.writeFileSync(markerPath, '1', 'utf8')
          this.chipsMarkerPresent = true
        }
        this.chipsCookiesChecked = true
        return
      }
      for (const cookie of mobageCookies) {
        const host = (cookie.domain || 'connect.mobage.jp').replace(/^\./, '')
        const cookieUrl = `${cookie.secure ? 'https' : 'http'}://${host}${cookie.path || '/'}`
        await this.gameSession.cookies.remove(cookieUrl, cookie.name).catch(() => {})
      }
      await this.gameSession.clearStorageData({
        origin: 'https://connect.mobage.jp',
        storages: ['cookies'],
      })
      await this.gameSession.clearStorageData({
        origin: 'https://mobage.jp',
        storages: ['cookies'],
      })
      await this.gameSession.cookies.flushStore()
      this.onDiagnostics?.({
        category: 'session',
        event: 'mobage-chips-cookies-cleared',
        data: { partition: this.partition, clearedCount: mobageCookies.length },
      })
      if (markerPath) {
        fs.mkdirSync(path.dirname(markerPath), { recursive: true })
        fs.writeFileSync(markerPath, '1', 'utf8')
        this.chipsMarkerPresent = true
      }
      this.chipsCookiesChecked = true
      console.warn(
        `[MobageOAuth] Cleared ${mobageCookies.length} stale CHIPS/USE_CHIPS Mobage cookies so unpartitioned session cookies can be issued.`,
      )
    } catch (err) {
      this.onDiagnostics?.({
        category: 'error',
        event: 'mobage-chips-check-failed',
        message: err instanceof Error ? err.message : String(err),
      })
      console.warn('[MobageOAuth] Failed to clear stale CHIPS cookies:', err)
    }
  }

  async refreshPinnedCa(
    proxyPort: number,
    controlPort: number,
    bundleOrLoader?: LocalCaBundle | (() => Promise<LocalCaBundle>),
  ): Promise<string | null> {
    const bundle =
      typeof bundleOrLoader === 'function'
        ? await bundleOrLoader()
        : bundleOrLoader ?? (await loadAndVerifyLocalCa(proxyPort, controlPort))
    this.pinnedCa = bundle.caCert
    this.pinnedSha256 = bundle.sha256
    this.onDiagnostics?.({
      category: 'session',
      event: 'local-ca-pinned',
      data: { sha256: this.pinnedSha256, proxyPort, controlPort },
    })
    return this.pinnedSha256
  }
}
