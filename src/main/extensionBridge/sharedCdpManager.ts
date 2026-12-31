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

interface AttachToken {
  readonly extensionId: string
  cancelled: boolean
}

interface InFlightNetworkEnable {
  readonly id: number
  readonly epoch: number
  readonly promise: Promise<void>
}

interface WebContentsCdpState {
  epoch: number
  networkEnabled: boolean
  readonly attachedExtensions: Set<string>
  readonly inFlightTokens: Set<AttachToken>
  inFlightEnable: InFlightNetworkEnable | null
}

/**
 * Coordinates the shared CDP 1.3 debugger session attached to a game `WebContents`.
 *
 * Multiple extensions (e.g. Tarou + custom extensions) and host GREE emulation controllers
 * share one Electron `wc.debugger` instance. This manager owns:
 * - bounded `Network.enable` (`16MB / 4MB / 64KB`) deduplication (including in-flight calls);
 * - per-WebContents extension attachment & in-flight attach tracking;
 * - session-epoch fencing so stale `Network.enable`/`Network.disable` continuations cannot
 *   corrupt or detach a newer debugger session;
 * - safe `Network.disable` + conditional `detach()` respecting `canDetachDebugger()`.
 */
export class SharedCdpSessionManager {
  private readonly states = new WeakMap<WebContents, WebContentsCdpState>()
  private readonly canDetachDebuggerFn?: () => boolean
  private enableSeq = 0

  constructor(options: SharedCdpManagerOptions = {}) {
    this.canDetachDebuggerFn = options.canDetachDebugger
  }

  getAttachedExtensions(wc: WebContents): ReadonlySet<string> | undefined {
    const attached = this.states.get(wc)?.attachedExtensions
    return attached && attached.size > 0 ? attached : undefined
  }

  isExtensionAttached(wc: WebContents, extensionId: string): boolean {
    return Boolean(this.states.get(wc)?.attachedExtensions.has(extensionId))
  }

  async attachExtension(wc: WebContents, extensionId: string): Promise<void> {
    if (wc.isDestroyed()) throw new Error('Game webContents destroyed')
    const state = this.getOrCreateState(wc)
    const dbg = wc.debugger
    if (!dbg.isAttached()) {
      this.resetNetworkTracking(state, { bumpEpoch: true })
      dbg.attach('1.3')
    }

    // Fast path: debugger is already attached and Network is enabled for this session.
    if (state.networkEnabled) {
      state.attachedExtensions.add(extensionId)
      return
    }

    const epoch = state.epoch
    const token: AttachToken = { extensionId, cancelled: false }
    state.inFlightTokens.add(token)

    let attachedSucceeded = false
    try {
      await this.ensureNetworkEnabled(wc, state, epoch)
      if (state.epoch !== epoch) {
        throw new Error('Game debugger session detached during attach')
      }
      if (token.cancelled) return
      if (wc.isDestroyed() || !wc.debugger.isAttached()) {
        throw new Error('Game debugger session detached during attach')
      }
      state.attachedExtensions.add(extensionId)
      attachedSucceeded = true
    } finally {
      state.inFlightTokens.delete(token)
      // If this attach failed (not explicitly cancelled by detachExtension/clearTracking)
      // and no active or pending extension remains for this session epoch, release CDP
      // so a previously deferred detach (or failed first attach) never leaks the session.
      if (
        !attachedSucceeded &&
        !token.cancelled &&
        state.epoch === epoch &&
        !this.hasActiveOrPendingExtensions(state) &&
        !wc.isDestroyed() &&
        wc.debugger.isAttached()
      ) {
        this.clearNetworkState(state)
        await this.releaseSharedCdpSession(wc, state, epoch)
      }
    }
  }

  async detachExtension(wc: WebContents, extensionId: string): Promise<void> {
    const state = this.states.get(wc)
    if (!state) return
    const removedPending = this.cancelPendingTokens(state, extensionId)
    const removedAttached = state.attachedExtensions.delete(extensionId)
    if (!removedAttached && !removedPending) return
    // Keep Network enabled and the session attached while another extension is active
    // or still attaching (prevents FIFO `Network.disable` from killing it or desyncing).
    if (this.hasActiveOrPendingExtensions(state)) return
    const epoch = state.epoch
    this.clearNetworkState(state)
    await this.releaseSharedCdpSession(wc, state, epoch)
  }

  clearTracking(wc: WebContents, extensionId?: string): void {
    const state = this.states.get(wc)
    if (!state) return
    if (!extensionId) {
      state.attachedExtensions.clear()
      this.resetNetworkTracking(state, { bumpEpoch: true })
      return
    }
    this.cancelPendingTokens(state, extensionId)
    state.attachedExtensions.delete(extensionId)
    if (!this.hasActiveOrPendingExtensions(state)) {
      this.clearNetworkState(state)
    }
  }

  /**
   * Handles an external `debugger.on('detach')` event (e.g. DevTools opening/closing),
   * resetting local tracking and returning the previously attached extension IDs.
   */
  handleExternalDetach(wc: WebContents): string[] {
    const state = this.states.get(wc)
    if (!state) return []
    const prevIds = Array.from(state.attachedExtensions)
    state.attachedExtensions.clear()
    this.resetNetworkTracking(state, { bumpEpoch: true })
    return prevIds
  }

  private getOrCreateState(wc: WebContents): WebContentsCdpState {
    let state = this.states.get(wc)
    if (!state) {
      state = {
        epoch: 0,
        networkEnabled: false,
        attachedExtensions: new Set<string>(),
        inFlightTokens: new Set<AttachToken>(),
        inFlightEnable: null,
      }
      this.states.set(wc, state)
    }
    return state
  }

  private hasActiveOrPendingExtensions(state: WebContentsCdpState): boolean {
    return state.attachedExtensions.size > 0 || state.inFlightTokens.size > 0
  }

  private clearNetworkState(state: WebContentsCdpState): void {
    state.networkEnabled = false
    state.inFlightEnable = null
  }

  private cancelPendingTokens(state: WebContentsCdpState, extensionId: string): boolean {
    let removed = false
    for (const token of Array.from(state.inFlightTokens)) {
      if (token.extensionId === extensionId) {
        token.cancelled = true
        state.inFlightTokens.delete(token)
        removed = true
      }
    }
    return removed
  }

  private resetNetworkTracking(
    state: WebContentsCdpState,
    options?: { bumpEpoch?: boolean },
  ): void {
    if (options?.bumpEpoch) {
      state.epoch += 1
    }
    this.clearNetworkState(state)
    for (const token of state.inFlightTokens) {
      token.cancelled = true
    }
    state.inFlightTokens.clear()
  }

  private canReleaseSharedDebugger(): boolean {
    try {
      return this.canDetachDebuggerFn?.() !== false
    } catch {
      return false
    }
  }

  private async ensureNetworkEnabled(
    wc: WebContents,
    state: WebContentsCdpState,
    epoch: number,
  ): Promise<void> {
    if (wc.isDestroyed()) throw new Error('Game webContents destroyed')
    if (state.networkEnabled) return
    if (state.inFlightEnable && state.inFlightEnable.epoch === epoch) {
      await state.inFlightEnable.promise
      return
    }

    const dbg = wc.debugger
    const enableId = ++this.enableSeq
    const promise = (async () => {
      try {
        await dbg.sendCommand('Network.enable', {
          maxTotalBufferSize: MAX_FRAME_LOG_BYTES,
          maxResourceBufferSize: MAX_RESOURCE_BUFFER_BYTES,
          maxPostDataSize: 65536,
        })
        if (
          state.inFlightEnable?.id === enableId &&
          state.epoch === epoch &&
          !wc.isDestroyed() &&
          wc.debugger.isAttached()
        ) {
          state.networkEnabled = true
        }
      } finally {
        if (state.inFlightEnable?.id === enableId) {
          state.inFlightEnable = null
        }
      }
    })()
    state.inFlightEnable = { id: enableId, epoch, promise }
    await promise
  }

  private async releaseSharedCdpSession(
    wc: WebContents,
    state: WebContentsCdpState,
    epoch: number,
  ): Promise<void> {
    if (wc.isDestroyed()) return
    try {
      if (wc.debugger.isAttached()) {
        await wc.debugger.sendCommand('Network.disable')
      }
    } catch {
      // Network may already be disabled or the target may be gone.
    }
    if (state.epoch !== epoch) return
    if (!this.canReleaseSharedDebugger()) return
    // Another extension may have concurrently attached (or begun attaching) while
    // `Network.disable` was in flight.
    if (this.hasActiveOrPendingExtensions(state)) return
    if (wc.isDestroyed() || !wc.debugger.isAttached()) return
    try {
      wc.debugger.detach()
    } catch {
      // Ignore detach errors during teardown.
    }
  }
}
