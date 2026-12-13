import fs from 'node:fs'
import path from 'node:path'
import { shell, type DownloadItem, type Session } from 'electron'
import { redactUrlForDiagnostics } from '@shared/diagnostics'
import { computeDownloadPercent } from '@shared/downloads'
import type { DownloadItemInfo, DownloadItemState } from '@shared/types'

export interface DownloadItemLike {
  getFilename(): string
  getURL(): string
  getSavePath(): string
  getReceivedBytes(): number
  getTotalBytes(): number
  getCurrentBytesPerSecond?(): number
  getState(): DownloadItemState
  cancel(): void
  on(event: 'updated', listener: (event: unknown, state: 'progressing' | 'interrupted') => void): unknown
  once(event: 'done', listener: (event: unknown, state: 'completed' | 'cancelled' | 'interrupted') => void): unknown
}

export interface DownloadSessionLike {
  on(
    event: 'will-download',
    listener: (event: unknown, item: DownloadItemLike, webContents?: unknown) => void,
  ): unknown
  removeListener?(
    event: 'will-download',
    listener: (event: unknown, item: DownloadItemLike, webContents?: unknown) => void,
  ): unknown
  off?(
    event: 'will-download',
    listener: (event: unknown, item: DownloadItemLike, webContents?: unknown) => void,
  ): unknown
}

export interface DownloadLifecycleEvent {
  type: 'started' | 'completed' | 'interrupted'
  item: DownloadItemInfo
}

interface TrackedDownloadEntry {
  info: DownloadItemInfo
  item: DownloadItemLike | null
  sourceWebContents: unknown
  confirmed: boolean
  lastEmittedAt: number
}

const MAX_DOWNLOAD_HISTORY = 20
const UPDATE_THROTTLE_MS = 150

/**
 * Tracks `will-download` items across attached Electron Sessions and emits
 * bounded, throttled snapshots to host UIs without coupling to any specific page
 * or extension.
 */
export class DownloadManager {
  private readonly attachedListeners = new Map<
    Session | DownloadSessionLike,
    (event: unknown, item: DownloadItemLike, webContents?: unknown) => void
  >()
  private readonly entries = new Map<string, TrackedDownloadEntry>()
  private readonly onChanged?: (items: DownloadItemInfo[]) => void
  private readonly onLifecycleEvent?: (event: DownloadLifecycleEvent) => void
  private readonly onOriginResolved?: (sourceWebContents: unknown) => void
  private readonly openPathFn: (targetPath: string) => Promise<string>
  private readonly showItemInFolderFn: (targetPath: string) => void
  private readonly existsSyncFn: (targetPath: string) => boolean
  private readonly nowFn: () => number
  private seq = 0
  private disposed = false

  constructor(options?: {
    onChanged?: (items: DownloadItemInfo[]) => void
    onLifecycleEvent?: (event: DownloadLifecycleEvent) => void
    onOriginResolved?: (sourceWebContents: unknown) => void
    openPath?: (targetPath: string) => Promise<string>
    showItemInFolder?: (targetPath: string) => void
    existsSync?: (targetPath: string) => boolean
    now?: () => number
  }) {
    this.onChanged = options?.onChanged
    this.onLifecycleEvent = options?.onLifecycleEvent
    this.onOriginResolved = options?.onOriginResolved
    this.openPathFn = options?.openPath ?? ((targetPath) => shell.openPath(targetPath))
    this.showItemInFolderFn =
      options?.showItemInFolder ?? ((targetPath) => shell.showItemInFolder(targetPath))
    this.existsSyncFn = options?.existsSync ?? ((targetPath) => fs.existsSync(targetPath))
    this.nowFn = options?.now ?? (() => Date.now())
  }

  attachSession(ses: Session | DownloadSessionLike): void {
    if (this.disposed || this.attachedListeners.has(ses)) return
    const listener = (
      _event: unknown,
      item: DownloadItem | DownloadItemLike,
      webContents?: unknown,
    ) => {
      if (this.disposed) return
      this.trackDownloadItem(item, webContents)
    }
    this.attachedListeners.set(ses, listener)
    ses.on('will-download', listener)
  }

  getDownloads(): DownloadItemInfo[] {
    return Array.from(this.entries.values())
      .filter((entry) => entry.confirmed)
      .map((entry) => ({ ...entry.info }))
      .reverse()
  }

  cancel(id: string): boolean {
    const entry = this.entries.get(id)
    if (!entry?.item || entry.info.state !== 'progressing') return false
    try {
      entry.item.cancel()
      return true
    } catch {
      return false
    }
  }

  async openFile(id: string): Promise<boolean> {
    const entry = this.entries.get(id)
    if (!entry || entry.info.state !== 'completed' || !entry.info.savePath) return false
    if (!this.existsSyncFn(entry.info.savePath)) return false
    const err = await this.openPathFn(entry.info.savePath)
    return err === ''
  }

  showInFolder(id: string): boolean {
    const entry = this.entries.get(id)
    if (!entry || !entry.info.savePath) return false
    if (!this.existsSyncFn(entry.info.savePath)) return false
    this.showItemInFolderFn(entry.info.savePath)
    return true
  }

  clearFinished(): DownloadItemInfo[] {
    let removed = false
    for (const [id, entry] of this.entries.entries()) {
      if (entry.info.state !== 'progressing') {
        this.entries.delete(id)
        removed = true
      }
    }
    if (removed) {
      this.emitChanged()
    }
    return this.getDownloads()
  }

  dispose(): void {
    this.disposed = true
    for (const [ses, listener] of this.attachedListeners.entries()) {
      try {
        if (typeof ses.removeListener === 'function') {
          ses.removeListener('will-download', listener)
        } else if (typeof ses.off === 'function') {
          ses.off('will-download', listener)
        }
      } catch {
        // Ignore teardown error
      }
    }
    this.attachedListeners.clear()
    for (const entry of this.entries.values()) {
      if (entry.item && entry.info.state === 'progressing') {
        try {
          entry.item.cancel()
        } catch {
          // Ignore cancel error on teardown
        }
      }
      entry.item = null
      entry.sourceWebContents = null
    }
    this.entries.clear()
  }

  private trackDownloadItem(item: DownloadItemLike, sourceWebContents?: unknown): void {
    this.seq += 1
    const id = `dl-${this.nowFn()}-${this.seq}`
    const now = this.nowFn()
    const savePath = this.safeGetSavePath(item)
    const filename = this.resolveDisplayFilename(savePath, item.getFilename())
    const receivedBytes = Math.max(0, item.getReceivedBytes())
    const totalBytes = Math.max(0, item.getTotalBytes())
    const initiallyConfirmed = Boolean(savePath)

    const entry: TrackedDownloadEntry = {
      info: {
        id,
        filename,
        url: redactUrlForDiagnostics(item.getURL() || ''),
        savePath,
        receivedBytes,
        totalBytes,
        percent: computeDownloadPercent(receivedBytes, totalBytes),
        speedBytesPerSec: 0,
        state: 'progressing',
        startedAt: now,
        updatedAt: now,
      },
      item,
      sourceWebContents,
      confirmed: initiallyConfirmed,
      lastEmittedAt: now,
    }

    this.entries.set(id, entry)
    this.pruneHistory()
    if (initiallyConfirmed) {
      this.onOriginResolved?.(sourceWebContents)
      entry.sourceWebContents = null
      this.emitChanged()
      this.onLifecycleEvent?.({ type: 'started', item: { ...entry.info } })
    }

    item.on('updated', (_event, updatedState) => {
      if (this.disposed) return
      const current = this.entries.get(id)
      if (!current) return

      const tickNow = this.nowFn()
      const nextSavePath = this.safeGetSavePath(item)
      const justConfirmed = !current.confirmed && Boolean(nextSavePath)
      if (justConfirmed) {
        current.confirmed = true
        this.onOriginResolved?.(current.sourceWebContents)
        current.sourceWebContents = null
      }

      const nextReceived = Math.max(0, item.getReceivedBytes())
      const nextTotal = Math.max(0, item.getTotalBytes())
      const nextPercent = computeDownloadPercent(nextReceived, nextTotal)
      const nextSpeed =
        updatedState === 'progressing'
          ? Math.max(0, Math.round(item.getCurrentBytesPerSecond?.() ?? 0))
          : 0

      current.info = {
        ...current.info,
        savePath: nextSavePath || current.info.savePath,
        filename: this.resolveDisplayFilename(nextSavePath, item.getFilename()) || current.info.filename,
        receivedBytes: nextReceived,
        totalBytes: nextTotal,
        percent: nextPercent,
        speedBytesPerSec: nextSpeed,
        state: updatedState === 'interrupted' ? 'interrupted' : 'progressing',
        updatedAt: tickNow,
      }

      if (!current.confirmed) return

      const shouldEmitNow =
        justConfirmed ||
        updatedState === 'interrupted' ||
        tickNow - current.lastEmittedAt >= UPDATE_THROTTLE_MS ||
        (nextPercent === 100 && current.info.totalBytes > 0)
      if (shouldEmitNow) {
        current.lastEmittedAt = tickNow
        this.emitChanged()
      }
      if (justConfirmed && current.info.state === 'progressing') {
        this.onLifecycleEvent?.({ type: 'started', item: { ...current.info } })
      }
    })

    item.once('done', (_event, doneState) => {
      if (this.disposed) return
      const current = this.entries.get(id)
      if (!current) return

      const doneNow = this.nowFn()
      const finalSavePath = this.safeGetSavePath(item) || current.info.savePath
      const wasConfirmed = current.confirmed
      if (!wasConfirmed) {
        this.onOriginResolved?.(current.sourceWebContents)
        current.sourceWebContents = null
        if (!finalSavePath && doneState === 'cancelled') {
          current.item = null
          this.entries.delete(id)
          return
        }
        current.confirmed = true
      }

      const finalReceived = Math.max(0, item.getReceivedBytes())
      const finalTotal = Math.max(0, item.getTotalBytes())
      const finalPercent =
        doneState === 'completed'
          ? 100
          : computeDownloadPercent(finalReceived, finalTotal)

      current.item = null
      current.sourceWebContents = null
      current.lastEmittedAt = doneNow
      current.info = {
        ...current.info,
        savePath: finalSavePath,
        filename: this.resolveDisplayFilename(finalSavePath, item.getFilename()) || current.info.filename,
        receivedBytes: finalReceived,
        totalBytes: finalTotal,
        percent: finalPercent,
        speedBytesPerSec: 0,
        state: doneState,
        updatedAt: doneNow,
      }
      this.pruneHistory()
      this.emitChanged()
      if (doneState === 'completed' || doneState === 'interrupted') {
        this.onLifecycleEvent?.({ type: doneState, item: { ...current.info } })
      }
    })
  }

  private safeGetSavePath(item: DownloadItemLike): string {
    try {
      return item.getSavePath() || ''
    } catch {
      return ''
    }
  }

  private resolveDisplayFilename(savePath: string, fallbackName: string): string {
    // Display only: never let a separator or control character leak into a menu label.
    const isUnsafe = (ch: string): boolean => {
      const code = ch.codePointAt(0) ?? 0
      if (code < 0x20 || code === 0x7f) return true
      return '<>:"/\\|?*'.includes(ch)
    }
    const clean = (value: string): string => {
      let out = ''
      for (const ch of value) {
        if (!isUnsafe(ch)) out += ch
      }
      return out.trim()
    }
    if (savePath) {
      const base = clean(path.basename(savePath))
      if (base) return base
    }
    return clean(fallbackName ?? '') || 'download'
  }

  private pruneHistory(): void {
    if (this.entries.size <= MAX_DOWNLOAD_HISTORY) return
    for (const [id, entry] of this.entries.entries()) {
      if (this.entries.size <= MAX_DOWNLOAD_HISTORY) break
      if (entry.info.state !== 'progressing') {
        this.entries.delete(id)
      }
    }
  }

  private emitChanged(): void {
    this.onChanged?.(this.getDownloads())
  }
}
