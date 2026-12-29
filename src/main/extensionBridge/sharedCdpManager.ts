import type { WebContents } from 'electron'
import { MAX_FRAME_LOG_BYTES, MAX_RESOURCE_BUFFER_BYTES } from './types'

export interface SharedCdpManagerOptions {
  /**
   * Optional probe for whether the host may release the shared CDP debugger session.
   * Other host consumers (e.g. GREE touch/focus emulation) share the same debugger;
   * detaching underneath them would silently drop their overrides.
   */
  canDetachDebugger?: () => boolean
}

/**
 * Coordinates the shared CDP 1.3 debugger session attached to a game `WebContents`.
 *
 * Multiple extensions (e.g. Tarou + custom extensions) and host GREE emulation controllers
 * share one Electron `wc.debugger` instance. This manager owns:
 * - bounded `Network.enable` (`16MB / 4MB / 64KB`) deduplication;
 * - per-WebContents extension attachment tracking;
 * - safe `Network.disable` + conditional `detach()` respecting `canDetachDebugger()`.
 */
export class SharedCdpSessionManager {
  private readonly cdpNetworkEnabledWebContents = new WeakSet<WebContents>()
  private readonly debuggerAttachedExtensions = new WeakMap<WebContents, Set<string>>()
  private readonly canDetachDebuggerFn?: () => boolean

  constructor(options: SharedCdpManagerOptions = {}) {
    this.canDetachDebuggerFn = options.canDetachDebugger
  }

  getAttachedExtensions(wc: WebContents): ReadonlySet<string> | undefined {
    return this.debuggerAttachedExtensions.get(wc)
  }

  isExtensionAttached(wc: WebContents, extensionId: string): boolean {
    return Boolean(this.debuggerAttachedExtensions.get(wc)?.has(extensionId))
  }

  async attachExtension(wc: WebContents, extensionId: string): Promise<void> {
    await this.ensureCdpAttached(wc)
    let attached = this.debuggerAttachedExtensions.get(wc)
    if (!attached) {
      attached = new Set<string>()
      this.debuggerAttachedExtensions.set(wc, attached)
    }
    attached.add(extensionId)
  }

  async detachExtension(wc: WebContents, extensionId: string): Promise<void> {
    const attached = this.debuggerAttachedExtensions.get(wc)
    if (!attached) return
    if (!attached.delete(extensionId) || attached.size > 0) return
    this.debuggerAttachedExtensions.delete(wc)
    this.cdpNetworkEnabledWebContents.delete(wc)
    await this.releaseSharedCdpSession(wc)
  }

  clearTracking(wc: WebContents, extensionId?: string): void {
    if (!extensionId) {
      this.debuggerAttachedExtensions.delete(wc)
      this.cdpNetworkEnabledWebContents.delete(wc)
      return
    }
    const attached = this.debuggerAttachedExtensions.get(wc)
    if (attached && attached.delete(extensionId) && attached.size === 0) {
      this.debuggerAttachedExtensions.delete(wc)
      this.cdpNetworkEnabledWebContents.delete(wc)
    }
  }

  /**
   * Handles an external `debugger.on('detach')` event (e.g. DevTools opening/closing),
   * resetting local tracking and returning the previously attached extension IDs.
   */
  handleExternalDetach(wc: WebContents): string[] {
    const attached = this.debuggerAttachedExtensions.get(wc)
    const prevIds = attached ? Array.from(attached) : []
    this.debuggerAttachedExtensions.delete(wc)
    this.cdpNetworkEnabledWebContents.delete(wc)
    return prevIds
  }

  private canReleaseSharedDebugger(): boolean {
    try {
      return this.canDetachDebuggerFn?.() !== false
    } catch {
      return false
    }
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

  private async releaseSharedCdpSession(wc: WebContents): Promise<void> {
    if (wc.isDestroyed()) return
    try {
      if (wc.debugger.isAttached()) {
        await wc.debugger.sendCommand('Network.disable')
      }
    } catch {
      // Network may already be disabled or the target may be gone.
    }
    if (!this.canReleaseSharedDebugger()) return
    // Another extension may have concurrently re-attached while `Network.disable` was in flight.
    if ((this.debuggerAttachedExtensions.get(wc)?.size ?? 0) > 0) return
    if (wc.isDestroyed() || !wc.debugger.isAttached()) return
    try {
      wc.debugger.detach()
    } catch {
      // Ignore detach errors during teardown.
    }
  }
}
