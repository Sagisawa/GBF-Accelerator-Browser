import type { EngineInfo } from '@shared/types'
import type { LocalCaBundle } from './certVerifier'

export interface SessionBootstrapper {
  configureBaseline(options?: { deferPreconnect?: boolean }): Promise<void>
  configure(
    proxyPort: number,
    controlPort: number,
    caLoader: () => Promise<LocalCaBundle>,
  ): Promise<string | null>
  resetToSystemProxy(reason: string): Promise<void>
  preconnectGreeAuthOrigins?: () => void
}

export interface EngineInfoSource {
  getInfo(): EngineInfo
  getOrLoadPinnedCa(options: {
    proxyPort: number
    controlPort: number
  }): Promise<LocalCaBundle>
  setCaFingerprint(sha256: string | null): void
}

/**
 * Applies the game session configuration before the first navigation.
 *
 * Invariant: configureBaseline() always runs, even when the engine is
 * unavailable. It registers the Mobage cookie sanitizer, and skipping it is
 * what caused sessions to be logged out after login.
 */
export async function configureGameSession(options: {
  sessionCtrl: SessionBootstrapper
  engineManager: EngineInfoSource
  onError?: (error: unknown) => void
  onDiagnostics?: (event: string, data?: Record<string, unknown>) => void
  /**
   * Invoked after the baseline (and proxy config when available) settle.
   * Kept inside this function so "navigate last" is testable.
   */
  navigate?: () => void
}): Promise<{ configured: boolean }> {
  const { sessionCtrl, engineManager } = options
  let configured = false
  try {
    const engineInfo = engineManager.getInfo()
    const willConfigureProxy = engineInfo.mode !== 'unavailable'
    await sessionCtrl.configureBaseline(willConfigureProxy ? { deferPreconnect: true } : undefined)
    if (!willConfigureProxy) {
      return { configured: false }
    }
    const sha256 = await sessionCtrl.configure(
      engineInfo.proxyPort,
      engineInfo.controlPort,
      () =>
        engineManager.getOrLoadPinnedCa({
          proxyPort: engineInfo.proxyPort,
          controlPort: engineInfo.controlPort,
        }),
    )
    if (sha256) {
      engineManager.setCaFingerprint(sha256)
    }
    configured = true
    return { configured }
  } catch (error) {
    // Never leave the session pointed at a proxy whose CA is not pinned.
    await sessionCtrl.resetToSystemProxy('session-configure-failed')
    sessionCtrl.preconnectGreeAuthOrigins?.()
    options.onDiagnostics?.('session-configure-failed', {
      engineMode: engineManager.getInfo().mode,
    })
    options.onError?.(error)
    return { configured: false }
  } finally {
    // Navigation is always attempted last, even when configuration failed.
    options.navigate?.()
  }
}
