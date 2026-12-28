import { afterEach, describe, expect, it, vi } from 'vitest'

const { ipcHandlers, ipcOnListeners } = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  ipcOnListeners: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
}))

const sessionFromPartitionMock = vi.hoisted(() => vi.fn())

vi.mock('electron', () => ({
  app: {
    getAppPath: () => process.cwd(),
    getVersion: () => '1.9.0',
  },
  BrowserWindow: class {},
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
  },
  session: {
    fromPartition: sessionFromPartitionMock,
  },
  clipboard: {
    readText: vi.fn(async () => ''),
    writeText: vi.fn(async () => {}),
    read: vi.fn(async () => []),
  },
  dialog: {
    showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
    showSaveDialog: vi.fn(async () => ({ canceled: true })),
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, handler)
    }),
    on: vi.fn((channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => {
      ipcOnListeners.set(channel, listener)
    }),
    removeHandler: vi.fn((channel: string) => {
      ipcHandlers.delete(channel)
    }),
    removeAllListeners: vi.fn((channel: string) => {
      ipcOnListeners.delete(channel)
    }),
  },
  shell: {
    openExternal: vi.fn(async () => {}),
  },
}))

import {
  AuditHttpCacheSyncTracker,
  clearGamePartitionsHttpCache,
} from '@main/browserHttpCache'
import { IpcBridge } from '@main/ipc'
import { IPC_CHANNELS } from '@shared/ipcChannels'

afterEach(() => {
  ipcHandlers.clear()
  ipcOnListeners.clear()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('clearGamePartitionsHttpCache', () => {
  it('clears ONLY Chromium HTTP cache across running and hibernated profiles without touching storage/cookies', async () => {
    const mainClearCache = vi.fn(async () => {})
    const mainClearStorageData = vi.fn(async () => {})
    const altClearCache = vi.fn(async () => {})
    const altClearStorageData = vi.fn(async () => {})
    const diagEvents: unknown[] = []
    const diagnosticsSink = Object.assign(
      (entry: unknown) => {
        diagEvents.push(entry)
      },
      { isEnabled: () => true },
    )

    const result = await clearGamePartitionsHttpCache({
      runtimes: [
        {
          getPartition: () => 'persist:gbf-game',
          getSession: () =>
            ({
              clearCache: mainClearCache,
              clearStorageData: mainClearStorageData,
            }) as never,
        },
      ],
      profiles: [
        { partition: 'persist:gbf-game' }, // duplicate of running runtime; must not clear twice
        { partition: 'persist:gbf-profile-alt1' }, // hibernated profile
      ],
      getSessionByPartition: (partition) =>
        partition === 'persist:gbf-profile-alt1'
          ? ({
              clearCache: altClearCache,
              clearStorageData: altClearStorageData,
            } as never)
          : null,
      diagnosticsSink: diagnosticsSink as never,
      reason: 'cache-clear-ram',
    })

    expect(result).toEqual({ partitionCount: 2, clearedCount: 2, failedCount: 0 })
    expect(mainClearCache).toHaveBeenCalledTimes(1)
    expect(altClearCache).toHaveBeenCalledTimes(1)
    expect(mainClearStorageData).not.toHaveBeenCalled()
    expect(altClearStorageData).not.toHaveBeenCalled()
    expect(diagEvents).toEqual([
      {
        category: 'session',
        event: 'browser-http-cache-cleared',
        data: {
          reason: 'cache-clear-ram',
          partitionCount: 2,
          clearedCount: 2,
          failedCount: 0,
        },
      },
    ])
  })

  it('tolerates a single partition clearCache failure without aborting remaining partitions', async () => {
    const failingClear = vi.fn(async () => {
      throw new Error('disk busy')
    })
    const okClear = vi.fn(async () => {})

    const result = await clearGamePartitionsHttpCache({
      runtimes: [
        { getPartition: () => 'persist:p1', getSession: () => ({ clearCache: failingClear }) },
        { getPartition: () => 'persist:p2', getSession: () => ({ clearCache: okClear }) },
      ],
      reason: 'cache-clear-all',
    })

    expect(result).toEqual({ partitionCount: 2, clearedCount: 1, failedCount: 1 })
    expect(okClear).toHaveBeenCalledTimes(1)
  })
})

describe('AuditHttpCacheSyncTracker', () => {
  it('ignores initial baseline task-status and deduplicates repeated polls after manual audit', () => {
    const tracker = new AuditHttpCacheSyncTracker()

    // Initial panel-open baseline from an older session should not spuriously clear.
    expect(
      tracker.onTaskStatus({
        is_auditing: false,
        last_audit_result: { scanned: 100, healthy: 99, corrupted: 1 },
      }),
    ).toEqual({ shouldClear: false, reason: '' })

    // User initiates manual audit -> still running.
    tracker.markAuditStarted()
    expect(tracker.onTaskStatus({ is_auditing: true })).toEqual({
      shouldClear: false,
      reason: '',
    })

    // Audit completes with corrupted=0: still clears once for explicit user audit.
    const completedPayload = {
      is_auditing: false,
      last_audit_result: { scanned: 100, healthy: 100, corrupted: 0 },
    }
    expect(tracker.onTaskStatus(completedPayload)).toEqual({
      shouldClear: true,
      reason: 'cache-audit-completed',
    })

    // Subsequent poll with same payload must not double-clear.
    expect(tracker.onTaskStatus(completedPayload)).toEqual({
      shouldClear: false,
      reason: '',
    })
  })

  it('clears on Web Console audit with corrupted > 0 and handles SSE completion without double-clearing', () => {
    const tracker = new AuditHttpCacheSyncTracker()
    tracker.onTaskStatus({
      is_auditing: false,
      last_audit_result: { scanned: 10, healthy: 10, corrupted: 0 },
    })

    // Web Console audit completes without shell polling seeing is_auditing=true.
    expect(
      tracker.onTaskStatus({
        is_auditing: false,
        last_audit_result: { scanned: 12, healthy: 11, corrupted: 1 },
      }),
    ).toEqual({ shouldClear: true, reason: 'cache-audit-repaired' })

    // Panel closes mid-audit -> SSE catches true -> false transition.
    tracker.markAuditStarted()
    expect(tracker.onSseStatus({ is_auditing_cache: true })).toEqual({
      shouldClear: false,
      reason: '',
    })
    expect(tracker.onSseStatus({ is_auditing_cache: false })).toEqual({
      shouldClear: true,
      reason: 'cache-audit-sse-completed',
    })

    // Later task-status poll must not double-clear the same audit.
    expect(
      tracker.onTaskStatus({
        is_auditing: false,
        last_audit_result: { scanned: 15, healthy: 15, corrupted: 0 },
      }),
    ).toEqual({ shouldClear: false, reason: '' })
  })

  it('tracks /api/cache/clear-category polling and SSE completion independently of audit', () => {
    const tracker = new AuditHttpCacheSyncTracker()
    tracker.onTaskStatus({
      is_auditing: false,
      is_clearing_category: false,
      last_cleanup_result: { task_id: 'old', deleted_files: 3, deleted_bytes: 1024 },
    })

    // Manual category clear via polling
    tracker.markClearCategoryStarted()
    expect(tracker.onTaskStatus({ is_clearing_category: true })).toEqual({
      shouldClear: false,
      reason: '',
    })
    expect(
      tracker.onTaskStatus({
        is_clearing_category: false,
        last_cleanup_result: { task_id: 't1', deleted_files: 5, deleted_bytes: 4096 },
      }),
    ).toEqual({ shouldClear: true, reason: 'cache-clear-category-completed' })
    // Deduplicated on repeat poll
    expect(
      tracker.onTaskStatus({
        is_clearing_category: false,
        last_cleanup_result: { task_id: 't1', deleted_files: 5, deleted_bytes: 4096 },
      }),
    ).toEqual({ shouldClear: false, reason: '' })

    // SSE clear-category transition when panel is closed
    expect(tracker.onSseStatus({ is_clearing_category_cache: true })).toEqual({
      shouldClear: false,
      reason: '',
    })
    expect(tracker.onSseStatus({ is_clearing_category_cache: false })).toEqual({
      shouldClear: true,
      reason: 'cache-clear-category-sse-completed',
    })
    // Subsequent task-status poll must not double-clear
    expect(
      tracker.onTaskStatus({
        is_clearing_category: false,
        last_cleanup_result: { task_id: 't2', deleted_files: 2, deleted_bytes: 512 },
      }),
    ).toEqual({ shouldClear: false, reason: '' })
  })
})

describe('IpcBridge engine cache maintenance -> Chromium HTTP cache sync', () => {
  function setupBridge() {
    const shellWc = { id: 1, isDestroyed: () => false }
    const clearCacheMain = vi.fn(async () => {})
    const clearCacheHibernated = vi.fn(async () => {})
    sessionFromPartitionMock.mockImplementation((partition: string) =>
      partition === 'persist:gbf-profile-alt'
        ? { clearCache: clearCacheHibernated }
        : { clearCache: clearCacheMain },
    )

    const runtime = {
      profileId: 'default',
      profile: { id: 'default', partition: 'persist:gbf-game' },
      sessionCtrl: {
        getPartition: () => 'persist:gbf-game',
        getSession: () => ({ clearCache: clearCacheMain }),
      },
      getMainWindow: () => null,
      sendToMainWindow: vi.fn(),
      windowManager: {
        getShellWebContents: () => shellWc,
        getInlineToolPanelWebContents: () => null,
      },
    }

    const bridge = new IpcBridge({
      engineManager: {
        getInfo: () => ({
          mode: 'spawned',
          proxyPort: 8124,
          controlPort: 8125,
          binaryPath: null,
          detectedCacheDir: 'D:\\GBF-Cache',
        }),
        getOrLoadPinnedCa: vi.fn(),
        updateDetectedCacheDir: vi.fn(),
      } as never,
      managedProxyManager: {
        getState: () => ({ followSystemProxy: false }),
        setFollowSystemProxy: vi.fn(),
        syncIfNeeded: vi.fn(),
        invalidateAppliedCache: vi.fn(),
      } as never,
      appSettingsManager: {
        getSettings: () => ({ language: 'zh' }),
      } as never,
      profileManager: {
        setGetLanguage: vi.fn(),
        listProfiles: () => [
          { id: 'default', partition: 'persist:gbf-game' },
          { id: 'alt', partition: 'persist:gbf-profile-alt' },
        ],
      } as never,
      bookmarkManager: {} as never,
      gestureManager: {} as never,
      coordinator: {
        getPrimaryRuntime: () => runtime as never,
        getRuntime: () => runtime as never,
        listRuntimes: () => [runtime as never],
        resolveRuntimeBySender: (s: unknown) => (s === shellWc ? (runtime as never) : null),
        openProfile: vi.fn(),
        switchProfile: vi.fn(),
        setProfileDockMode: vi.fn(),
        getEffectiveDockState: vi.fn(),
      },
      assessCacheDirRisk: () => null,
      validateCacheDirReadWrite: () => ({ ok: true }),
      cacheDirMigrationService: {
        isRunning: () => false,
        preview: vi.fn(),
        migrate: vi.fn(async (input: { mode?: string }) => ({
          ok: true,
          mode: input.mode ?? 'migrate',
        })),
        cancel: vi.fn(() => false),
      } as never,
    })
    bridge.registerHandlers()

    return { bridge, shellWc, clearCacheMain, clearCacheHibernated }
  }

  it('clears Chromium HTTP cache on /api/cache/clear (RAM and full), audit completion, cache_dir switch, and SSE audit finish', async () => {
    const { bridge, shellWc, clearCacheMain, clearCacheHibernated } = setupBridge()
    const handler = ipcHandlers.get(IPC_CHANNELS.ENGINE_CONTROL_REQUEST)
    expect(handler).toBeTypeOf('function')

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/cache/task-status')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              is_auditing: false,
              last_audit_result: { scanned: 50, healthy: 49, corrupted: 1 },
            }),
        }
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true }),
      }
    })
    vi.stubGlobal('fetch', fetchMock)

    // 1. RAM clear -> clears both active and hibernated HTTP caches
    await handler!({ sender: shellWc }, { method: 'POST', path: '/api/cache/clear?ram_only=true' })
    expect(clearCacheMain).toHaveBeenCalledTimes(1)
    expect(clearCacheHibernated).toHaveBeenCalledTimes(1)

    // 2. Full clear -> clears again
    await handler!({ sender: shellWc }, { method: 'POST', path: '/api/cache/clear?ram_only=false' })
    expect(clearCacheMain).toHaveBeenCalledTimes(2)
    expect(clearCacheHibernated).toHaveBeenCalledTimes(2)

    // 3. Audit start + completion poll -> clears once, repeat poll does not double-clear
    await handler!({ sender: shellWc }, { method: 'POST', path: '/api/cache/audit' })
    expect(clearCacheMain).toHaveBeenCalledTimes(2)
    await handler!({ sender: shellWc }, { method: 'GET', path: '/api/cache/task-status' })
    expect(clearCacheMain).toHaveBeenCalledTimes(3)
    await handler!({ sender: shellWc }, { method: 'GET', path: '/api/cache/task-status' })
    expect(clearCacheMain).toHaveBeenCalledTimes(3)

    // 4. Switching cache_dir via /api/config/apply -> clears HTTP cache
    await handler!(
      { sender: shellWc },
      { method: 'POST', path: '/api/config/apply', body: { cache_dir: 'D:\\Fresh-GBF-Cache' } },
    )
    expect(clearCacheMain).toHaveBeenCalledTimes(4)

    // 5. SSE audit completion fallback when panel is closed
    bridge.dispatchSseFrame('event: status\ndata: {"is_auditing_cache":true}')
    bridge.dispatchSseFrame('event: status\ndata: {"is_auditing_cache":false}')
    await Promise.resolve()
    expect(clearCacheMain).toHaveBeenCalledTimes(5)

    // 6. /api/cache/clear-category start + SSE completion clears HTTP cache
    await handler!(
      { sender: shellWc },
      { method: 'POST', path: '/api/cache/clear-category', body: { categories: ['js'] } },
    )
    bridge.dispatchSseFrame('event: status\ndata: {"is_clearing_category_cache":true}')
    bridge.dispatchSseFrame('event: status\ndata: {"is_clearing_category_cache":false}')
    await Promise.resolve()
    expect(clearCacheMain).toHaveBeenCalledTimes(6)

    // 7. ENGINE_MIGRATE_CACHE_DIR (including mode='migrate') clears HTTP cache on success
    const migrateHandler = ipcHandlers.get(IPC_CHANNELS.ENGINE_MIGRATE_CACHE_DIR)
    expect(migrateHandler).toBeTypeOf('function')
    await migrateHandler!(
      { sender: shellWc },
      { targetDir: 'D:\\Migrated-GBF-Cache', mode: 'migrate' },
    )
    expect(clearCacheMain).toHaveBeenCalledTimes(7)

    bridge.dispose()
  })
})
