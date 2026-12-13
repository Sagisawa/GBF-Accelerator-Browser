import { EventEmitter } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { computeDownloadPercent, formatDownloadBytes } from '@shared/downloads'
import { DownloadManager, type DownloadItemLike, type DownloadSessionLike } from '@main/downloadManager'

class FakeDownloadItem extends EventEmitter implements DownloadItemLike {
  filename: string
  url: string
  savePath: string
  receivedBytes = 0
  totalBytes: number
  speed = 0
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted' = 'progressing'
  cancelled = false

  constructor(opts: { filename: string; url: string; savePath?: string; totalBytes?: number }) {
    super()
    this.filename = opts.filename
    this.url = opts.url
    this.savePath = opts.savePath ?? ''
    this.totalBytes = opts.totalBytes ?? 0
  }

  getFilename(): string {
    return this.filename
  }

  getURL(): string {
    return this.url
  }

  getSavePath(): string {
    return this.savePath
  }

  getReceivedBytes(): number {
    return this.receivedBytes
  }

  getTotalBytes(): number {
    return this.totalBytes
  }

  getCurrentBytesPerSecond(): number {
    return this.speed
  }

  getState() {
    return this.state
  }

  cancel(): void {
    this.cancelled = true
    this.state = 'cancelled'
    this.emit('done', {}, 'cancelled')
  }
}

class FakeSession extends EventEmitter implements DownloadSessionLike {}

describe('download helpers and DownloadManager', () => {
  it('formats byte counts and computes download percentages safely', () => {
    expect(formatDownloadBytes(0)).toBe('0 B')
    expect(formatDownloadBytes(512)).toBe('512 B')
    expect(formatDownloadBytes(1536)).toBe('1.5 KB')
    expect(formatDownloadBytes(12 * 1024 * 1024)).toBe('12.0 MB')

    expect(computeDownloadPercent(50, 0)).toBeNull()
    expect(computeDownloadPercent(0, 1000)).toBe(0)
    expect(computeDownloadPercent(250, 1000)).toBe(25)
    expect(computeDownloadPercent(1500, 1000)).toBe(100)
  })

  it('waits until savePath is confirmed before surfacing progress and resolves origin', async () => {
    let nowMs = 1000
    const snapshots: Array<ReturnType<DownloadManager['getDownloads']>> = []
    const resolvedOrigins: unknown[] = []
    const openPath = vi.fn(async () => '')
    const showItemInFolder = vi.fn()
    const existsSync = vi.fn(() => true)

    const mgr = new DownloadManager({
      onChanged: (items) => snapshots.push(items),
      onOriginResolved: (wc) => resolvedOrigins.push(wc),
      openPath,
      showItemInFolder,
      existsSync,
      now: () => nowMs,
    })

    const ses = new FakeSession()
    mgr.attachSession(ses)
    mgr.attachSession(ses) // idempotent

    const fakeOriginWc = { id: 99 }
    const item = new FakeDownloadItem({
      filename: 'archive.zip',
      url: 'https://example.com/releases/archive.zip?token=secret',
      totalBytes: 1000,
    })
    ses.emit('will-download', {}, item, fakeOriginWc)

    // Before Save As dialog is confirmed (savePath === ''), nothing is shown yet
    expect(snapshots).toHaveLength(0)
    expect(mgr.getDownloads()).toEqual([])
    expect(resolvedOrigins).toEqual([])

    // Buffering while Save As dialog is still open -> still suppressed
    nowMs = 1200
    item.receivedBytes = 100
    item.emit('updated', {}, 'progressing')
    expect(snapshots).toHaveLength(0)

    // User clicks Save -> savePath populated -> immediately surfaces progress & resolves origin
    nowMs = 1250
    const renamedSavePath = path.join(os.tmpdir(), 'renamed.zip')
    item.savePath = renamedSavePath
    item.receivedBytes = 250
    item.speed = 5000
    item.emit('updated', {}, 'progressing')
    expect(snapshots).toHaveLength(1)
    expect(resolvedOrigins).toEqual([fakeOriginWc])
    expect(snapshots[0][0]).toMatchObject({
      filename: 'renamed.zip',
      url: 'https://example.com/releases/archive.zip',
      savePath: renamedSavePath,
      receivedBytes: 250,
      percent: 25,
      speedBytesPerSec: 5000,
      state: 'progressing',
    })

    // Within throttle window -> suppressed
    nowMs = 1300
    item.receivedBytes = 400
    item.emit('updated', {}, 'progressing')
    expect(snapshots).toHaveLength(1)

    // After throttle window -> emitted
    nowMs = 1450
    item.receivedBytes = 500
    item.speed = 4096
    item.emit('updated', {}, 'progressing')
    expect(snapshots).toHaveLength(2)

    const dlId = snapshots[1][0].id
    // Cannot open before completion
    expect(await mgr.openFile(dlId)).toBe(false)

    // Complete
    nowMs = 1700
    item.receivedBytes = 1000
    item.state = 'completed'
    item.emit('done', {}, 'completed')
    expect(snapshots).toHaveLength(3)
    expect(snapshots[2][0]).toMatchObject({
      state: 'completed',
      percent: 100,
      speedBytesPerSec: 0,
    })

    expect(await mgr.openFile(dlId)).toBe(true)
    expect(openPath).toHaveBeenCalledWith(renamedSavePath)

    expect(mgr.showInFolder(dlId)).toBe(true)
    expect(showItemInFolder).toHaveBeenCalledWith(renamedSavePath)

    expect(mgr.clearFinished()).toEqual([])
  })

  it('silently drops downloads cancelled in Save As dialog while still resolving origin', () => {
    const snapshots: Array<ReturnType<DownloadManager['getDownloads']>> = []
    const resolvedOrigins: unknown[] = []
    const mgr = new DownloadManager({
      onChanged: (items) => snapshots.push(items),
      onOriginResolved: (wc) => resolvedOrigins.push(wc),
    })
    const ses = new FakeSession()
    mgr.attachSession(ses)

    const fakeOriginWc = { id: 101 }
    const item = new FakeDownloadItem({
      filename: 'cancelled-in-dialog.zip',
      url: 'https://example.com/cancelled.zip',
      totalBytes: 500,
    })
    ses.emit('will-download', {}, item, fakeOriginWc)
    item.cancel()

    expect(snapshots).toHaveLength(0)
    expect(mgr.getDownloads()).toEqual([])
    expect(resolvedOrigins).toEqual([fakeOriginWc])
  })

  it('cancels active downloads, handles indeterminate totalBytes, and cancels on dispose', () => {
    let nowMs = 2000
    const mgr = new DownloadManager({ now: () => nowMs })
    const ses = new FakeSession()
    mgr.attachSession(ses)

    const item1 = new FakeDownloadItem({
      filename: 'unknown-size.bin',
      url: 'https://example.com/unknown-size.bin',
      savePath: path.join(os.tmpdir(), 'unknown-size.bin'),
      totalBytes: 0,
    })
    ses.emit('will-download', {}, item1)
    nowMs = 2200
    item1.receivedBytes = 2048
    item1.emit('updated', {}, 'progressing')

    const list1 = mgr.getDownloads()
    expect(list1[0].percent).toBeNull()
    expect(mgr.cancel(list1[0].id)).toBe(true)
    expect(item1.cancelled).toBe(true)
    expect(mgr.getDownloads()[0].state).toBe('cancelled')

    const item2 = new FakeDownloadItem({
      filename: 'active.zip',
      url: 'https://example.com/active.zip',
      savePath: path.join(os.tmpdir(), 'active.zip'),
      totalBytes: 500,
    })
    ses.emit('will-download', {}, item2)
    expect(mgr.clearFinished()).toHaveLength(1)

    mgr.dispose()
    expect(item2.cancelled).toBe(true)
    expect(mgr.getDownloads()).toEqual([])
    expect(ses.listenerCount('will-download')).toBe(0)
  })

  it('emits lifecycle events for started, completed, and interrupted downloads only after confirmation', () => {
    let nowMs = 3000
    const events: Array<{ type: string; filename: string }> = []
    const mgr = new DownloadManager({
      now: () => nowMs,
      onLifecycleEvent: (evt) => {
        events.push({ type: evt.type, filename: evt.item.filename })
      },
    })
    const ses = new FakeSession()
    mgr.attachSession(ses)

    // Unconfirmed cancel in Save As dialog should emit nothing
    const cancelledInDialog = new FakeDownloadItem({
      filename: 'skip.zip',
      url: 'https://example.com/skip.zip',
      totalBytes: 100,
    })
    ses.emit('will-download', {}, cancelledInDialog)
    cancelledInDialog.cancel()
    expect(events).toEqual([])

    // Confirmed via updated -> started, then completed
    const deferred = new FakeDownloadItem({
      filename: 'Tarou-Extension-4.0.9.zip',
      url: 'https://example.com/tarou.zip',
      totalBytes: 1000,
    })
    ses.emit('will-download', {}, deferred)
    expect(events).toEqual([])

    deferred.savePath = path.join(os.tmpdir(), 'Tarou-Extension-4.0.9.zip')
    deferred.receivedBytes = 100
    deferred.emit('updated', {}, 'progressing')
    expect(events).toEqual([{ type: 'started', filename: 'Tarou-Extension-4.0.9.zip' }])

    // Subsequent updates do not duplicate 'started'
    nowMs = 3500
    deferred.receivedBytes = 500
    deferred.emit('updated', {}, 'progressing')
    expect(events).toHaveLength(1)

    deferred.receivedBytes = 1000
    deferred.state = 'completed'
    deferred.emit('done', {}, 'completed')
    expect(events).toEqual([
      { type: 'started', filename: 'Tarou-Extension-4.0.9.zip' },
      { type: 'completed', filename: 'Tarou-Extension-4.0.9.zip' },
    ])

    // Pre-confirmed item emits started immediately, then interrupted
    const preConfirmed = new FakeDownloadItem({
      filename: 'broken.zip',
      url: 'https://example.com/broken.zip',
      savePath: path.join(os.tmpdir(), 'broken.zip'),
      totalBytes: 500,
    })
    ses.emit('will-download', {}, preConfirmed)
    preConfirmed.state = 'interrupted'
    preConfirmed.emit('done', {}, 'interrupted')
    expect(events.slice(2)).toEqual([
      { type: 'started', filename: 'broken.zip' },
      { type: 'interrupted', filename: 'broken.zip' },
    ])
  })
})

describe('DownloadManager Wave 2 hygiene', () => {
  it('prunes history as soon as downloads finish beyond the cap', () => {
    const ses = new FakeSession()
    const mgr = new DownloadManager()
    mgr.attachSession(ses)
    for (let i = 0; i < 25; i += 1) {
      const item = new FakeDownloadItem({
        filename: `file-${i}.bin`,
        url: `https://example.com/file-${i}.bin`,
        savePath: path.join(os.tmpdir(), `file-${i}.bin`),
        totalBytes: 10,
      })
      ses.emit('will-download', {}, item)
      item.receivedBytes = 10
      item.state = 'completed'
      item.emit('done', {}, 'completed')
    }
    expect(mgr.getDownloads().length).toBeLessThanOrEqual(20)
    mgr.dispose()
  })

  it('strips path separators and control characters from display names', () => {
    const ses = new FakeSession()
    const snapshots: Array<Array<{ filename: string }>> = []
    const mgr = new DownloadManager({ onChanged: (items) => snapshots.push(items) })
    mgr.attachSession(ses)
    const item = new FakeDownloadItem({
      filename: '..\\evil\u0007/name?.zip',
      url: 'https://example.com/x.zip',
      savePath: '',
      totalBytes: 10,
    })
    ses.emit('will-download', {}, item)
    item.savePath = path.join(os.tmpdir(), 'safe.zip')
    item.emit('updated', {}, 'progressing')
    const filename = snapshots.at(-1)?.[0]?.filename ?? ''
    const hasUnsafe = Array.from(filename).some((ch) => {
      const code = ch.codePointAt(0) ?? 0
      return code < 0x20 || code === 0x7f || '<>:"/\\|?*'.includes(ch)
    })
    expect(hasUnsafe).toBe(false)
    mgr.dispose()
  })
})
