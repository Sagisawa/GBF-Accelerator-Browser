import crypto from 'node:crypto'
import { redactUrlForDiagnostics } from '@shared/diagnostics'
import fs from 'node:fs'
import path from 'node:path'
import { session, type Session } from 'electron'
import { loadAndVerifyLocalCa, verifyPinnedLocalCert, type LocalCaBundle } from './certVerifier'
import { retryAsync } from './asyncRetry'
import {
  buildCleanChromeUserAgent,
  isTrustedAuthOrigin,
  sanitizeMobageAuthSetCookieHeaders,
  shouldResetMobageChipsCookies,
} from './gbfDomains'
import type { DiagnosticsSink } from './diagnostics'

export const GAME_PARTITION = 'persist:gbf-game'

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
  private readonly onDiagnostics?: DiagnosticsSink

  constructor(partition: string = GAME_PARTITION, onDiagnostics?: DiagnosticsSink) {
    this.partition = partition.trim() || GAME_PARTITION
    this.gameSession = session.fromPartition(this.partition)
    this.onDiagnostics = onDiagnostics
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

  async configureBaseline(): Promise<void> {
    this.registerMobageHeaderSanitizer()
    await this.clearStaleChipsMobageCookies()
    this.onDiagnostics?.({
      category: 'session',
      event: 'mobage-baseline-configured',
      data: { partition: this.partition },
    })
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
    const cleanUa = buildCleanChromeUserAgent(this.gameSession.getUserAgent())
    if (cleanUa) {
      this.gameSession.setUserAgent(cleanUa)
    }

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
      this.clearStaleChipsMobageCookies(),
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

    return this.pinnedSha256
  }

  private registerSecurityAndPermissionHandlers(): void {
    this.gameSession.setCertificateVerifyProc((request, callback) => {
      const code = verifyPinnedLocalCert(
        {
          hostname: request.hostname,
          certificateData: request.certificate.data,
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
        if (permission === 'clipboard-sanitized-write') {
          const targetUrl = requestingOrigin || webContents?.getURL() || ''
          const originOk = isExtensionOrigin(targetUrl)
          const embedOk = details.embeddingOrigin
            ? isExtensionOrigin(details.embeddingOrigin)
            : true
          return originOk && embedOk
        }
        return false
      },
    )

    this.gameSession.setPermissionRequestHandler(
      (webContents, permission, callback, details) => {
        if (permission === 'storage-access' || permission === 'top-level-storage-access') {
          const targetUrl = details.requestingUrl || webContents.getURL()
          const allowed = isTrustedAuthOrigin(targetUrl)
          if (!allowed) {
            this.onDiagnostics?.({
              category: 'session',
              event: 'storage-access-request-denied',
              data: {
                permission,
                targetUrl: redactUrlForDiagnostics(targetUrl),
              },
            })
          }
          callback(allowed)
          return
        }
        if (permission === 'clipboard-sanitized-write') {
          const targetUrl = details.requestingUrl || webContents.getURL()
          const allowed = isExtensionOrigin(targetUrl)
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

  private async clearStaleChipsMobageCookies(): Promise<void> {
    const storagePath = this.gameSession.getStoragePath?.() ?? null
    const markerPath = storagePath ? path.join(storagePath, '.mobage-chips-checked-v1') : null
    if (markerPath && fs.existsSync(markerPath)) {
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
        }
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
      }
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
