import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { session, type Session } from 'electron'
import { loadAndVerifyLocalCa, verifyPinnedLocalCert, type LocalCaBundle } from './certVerifier'
import {
  buildCleanChromeUserAgent,
  isTrustedAuthOrigin,
  sanitizeMobageAuthSetCookieHeaders,
  shouldResetMobageChipsCookies,
} from './gbfDomains'

export const GAME_PARTITION = 'persist:gbf-game'

export class GameSessionController {
  private readonly partition: string
  private readonly gameSession: Session
  private pinnedCa: crypto.X509Certificate | null = null
  private pinnedSha256: string | null = null
  private handlersRegistered = false

  constructor(partition: string = GAME_PARTITION) {
    this.partition = partition.trim() || GAME_PARTITION
    this.gameSession = session.fromPartition(this.partition)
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

  async configure(
    proxyPort: number,
    controlPort: number,
    caLoader?: () => Promise<LocalCaBundle>,
  ): Promise<string | null> {
    const cleanUa = buildCleanChromeUserAgent(this.gameSession.getUserAgent())
    if (cleanUa) {
      this.gameSession.setUserAgent(cleanUa)
    }

    await this.gameSession.setProxy({
      mode: 'fixed_servers',
      proxyRules: `http=127.0.0.1:${proxyPort};https=127.0.0.1:${proxyPort}`,
      proxyBypassRules: '127.0.0.1;localhost;<local>',
    })

    await Promise.all([
      this.refreshPinnedCa(proxyPort, controlPort, caLoader),
      this.clearStaleChipsMobageCookies(),
    ])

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
      callback(code)
    })

    this.gameSession.setPermissionCheckHandler(
      (_webContents, permission, requestingOrigin, details) => {
        if (permission === 'storage-access' || permission === 'top-level-storage-access') {
          const originOk = isTrustedAuthOrigin(requestingOrigin)
          const embedOk = details.embeddingOrigin
            ? isTrustedAuthOrigin(details.embeddingOrigin)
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
          callback(isTrustedAuthOrigin(targetUrl))
          return
        }
        callback(false)
      },
    )

    this.gameSession.webRequest.onHeadersReceived(
      { urls: ['https://*.mobage.jp/*', 'https://mobage.jp/*'] },
      (details, callback) => {
        if (!details.responseHeaders) {
          callback({})
          return
        }
        const { changed, responseHeaders } = sanitizeMobageAuthSetCookieHeaders(
          details.responseHeaders,
        )
        callback(changed ? { responseHeaders } : {})
      },
    )
  }

  private async clearStaleChipsMobageCookies(): Promise<void> {
    const storagePath = this.gameSession.getStoragePath?.() ?? null
    const markerPath = storagePath ? path.join(storagePath, '.mobage-chips-checked-v1') : null
    if (markerPath && fs.existsSync(markerPath)) {
      return
    }
    try {
      const mobageCookies = await this.gameSession.cookies.get({ domain: 'mobage.jp' })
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
      if (markerPath) {
        fs.mkdirSync(path.dirname(markerPath), { recursive: true })
        fs.writeFileSync(markerPath, '1', 'utf8')
      }
      console.warn(
        `[MobageOAuth] Cleared ${mobageCookies.length} stale CHIPS/USE_CHIPS Mobage cookies so unpartitioned session cookies can be issued.`,
      )
    } catch (err) {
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
    return this.pinnedSha256
  }
}
