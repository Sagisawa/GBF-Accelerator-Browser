// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref, shallowRef } from 'vue'
import { DEFAULT_APP_SETTINGS, type CacheDirMigrationPreview, type EngineInfo, type ManagedProxyState } from '@shared/types'
import { createPushEpochTracker } from '@renderer/lib/shellSnapshotSync'
import { createEngineActions } from '@renderer/stores/shell/engineActions'
import type { CacheFeedback, GoCacheTaskStatus, GoConfig, GoRuntimeStatus, ShellLogEntry } from '@renderer/stores/shell/types'

function makeEngineInfo(overrides: Partial<EngineInfo> = {}): EngineInfo {
  return {
    mode: 'spawned',
    proxyPort: 8124,
    controlPort: 8125,
    binaryPath: 'C:/engine/GBF_Accelerator.exe',
    baseDir: 'C:/engine',
    detectedCacheDir: 'D:/gbf-cache',
    cacheSource: 'config',
    caFingerprint256: 'aa:bb:cc',
    error: null,
    ...overrides,
  }
}

function makeManagedProxy(overrides: Partial<ManagedProxyState> = {}): ManagedProxyState {
  return {
    supported: true,
    followSystemProxy: true,
    resolvedProxyUrl: 'http://127.0.0.1:7890',
    appliedMode: 'auto',
    appliedUpstreamProxy: 'http://127.0.0.1:7890',
    appliedDirectMode: false,
    lastCheckedAt: 1000,
    noteCode: null,
    noteDetail: null,
    ...overrides,
  }
}

function makeHarness(mockShellOverrides: Record<string, unknown> = {}) {
  const engineInfo = ref<EngineInfo>(makeEngineInfo())
  const runtimeStatus = ref<GoRuntimeStatus | null>(null)
  const cacheTaskStatus = ref<GoCacheTaskStatus | null>(null)
  const goConfig = ref<GoConfig | null>(null)
  const managedProxyState = ref<ManagedProxyState>(makeManagedProxy())
  const logs = shallowRef<ShellLogEntry[]>([])
  const appSettings = ref({ ...DEFAULT_APP_SETTINGS, language: 'en' as const })
  const statusMessage = ref<string | null>(null)
  const repinning = ref(false)
  const repinError = ref<string | null>(null)
  const cacheFeedback = ref<CacheFeedback | null>(null)
  const pendingCacheMigration = ref<CacheDirMigrationPreview | null>(null)
  const cacheMigrationProgress = ref(null)
  const clearPendingSseLogs = vi.fn()
  const tracker = createPushEpochTracker(['engineInfo', 'managedProxyState'] as const)

  const controlRequest = vi.fn(
    async (req: {
      method: string
      path: string
      body?: unknown
    }): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null; error?: string }> => {
      if (req.path === '/api/status') {
        return { ok: true, status: 200, data: { proxy_running: true, cache: { cache_dir: 'D:/gbf-cache' } } }
      }
      if (req.path === '/api/config') {
        return { ok: true, status: 200, data: { ok: true, config: { cache_dir: 'D:/gbf-cache' } } }
      }
      if (req.path === '/api/cache/task-status') {
        return { ok: true, status: 200, data: { is_auditing: false, is_slimming: false } }
      }
      if (req.path === '/api/logs') {
        return { ok: true, status: 200, data: { ok: true, logs: [{ time: '10:00', level: 'INFO', message: 'ready' }] } }
      }
      return { ok: true, status: 200, data: { ok: true } }
    },
  )

  const mockShell: Record<string, unknown> = {
    getEngineInfo: vi.fn(async () => makeEngineInfo()),
    getManagedProxyState: vi.fn(async () => makeManagedProxy()),
    controlRequest,
    reconnectEngineAndRepin: vi.fn(async () => ({
      ok: true,
      info: makeEngineInfo({ caFingerprint256: 'ff:ee:dd' }),
      error: null,
    })),
    setFollowSystemProxy: vi.fn(async (enabled: boolean) => makeManagedProxy({ followSystemProxy: enabled })),
    refreshSystemProxy: vi.fn(async () => makeManagedProxy({ lastCheckedAt: 2000 })),
    selectCacheDir: vi.fn(async () => ({ canceled: false, path: 'E:/gbf-cache-new' })),
    previewCacheMigration: vi.fn(async (targetDir: string): Promise<CacheDirMigrationPreview> => ({
      ok: true,
      canMigrate: true,
      sourceDir: 'D:/gbf-cache',
      targetDir,
      entries: [],
      totalFiles: 12,
      totalBytes: 2048,
      sameVolume: false,
      targetHasExistingCache: false,
    })),
    migrateCacheDir: vi.fn(
      async ({ targetDir, mode }: { targetDir: string; mode: 'migrate' | 'switch_only' | 'overwrite' }) => ({
        ok: true,
        mode,
        newDir: targetDir,
      }),
    ),
    cancelCacheMigration: vi.fn(async () => ({ ok: true })),
    checkCacheDirAccess: vi.fn(async (dirPath?: string) => ({
      path: dirPath || 'D:/gbf-cache',
      exists: true,
      readable: true,
      writable: true,
    })),
    ...mockShellOverrides,
  }

  Object.defineProperty(window, 'gbfShell', {
    value: mockShell,
    configurable: true,
    writable: true,
  })

  const actions = createEngineActions({
    engineInfo,
    runtimeStatus,
    cacheTaskStatus,
    goConfig,
    managedProxyState,
    logs,
    appSettings,
    statusMessage,
    repinning,
    repinError,
    cacheFeedback,
    pendingCacheMigration,
    cacheMigrationProgress,
    maxLogs: 50,
    stampLogEntries: (entries) => entries.map((e, i) => ({ ...e, _seq: i + 1 })),
    clearPendingSseLogs,
    capturePushEpochs: tracker.capture,
    applyIfUnchanged: tracker.applyIfUnchanged,
  })

  return {
    actions,
    mockShell,
    controlRequest,
    tracker,
    state: {
      engineInfo,
      runtimeStatus,
      cacheTaskStatus,
      goConfig,
      managedProxyState,
      logs,
      appSettings,
      statusMessage,
      repinning,
      repinError,
      cacheFeedback,
      pendingCacheMigration,
      cacheMigrationProgress,
      clearPendingSseLogs,
    },
  }
}

describe('createEngineActions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('refreshes engine state, respects push epochs, and skips control fetches when unavailable', async () => {
    const h = makeHarness()
    h.state.repinError.value = 'stale-error'

    await h.actions.refreshEngineState({ includeLogs: true })
    expect(h.state.repinError.value).toBeNull()
    expect(h.state.runtimeStatus.value?.proxy_running).toBe(true)
    expect(h.state.goConfig.value?.cache_dir).toBe('D:/gbf-cache')
    expect(h.state.logs.value).toHaveLength(1)
    expect(h.state.clearPendingSseLogs).toHaveBeenCalledTimes(1)

    // When a push arrives mid-refresh, stale IPC snapshot must not clobber newer state.
    let resolveInfo!: (v: EngineInfo) => void
    ;(h.mockShell.getEngineInfo as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Promise<EngineInfo>((r) => { resolveInfo = r }),
    )
    const pending = h.actions.refreshEngineState({ includeLogs: false })
    h.tracker.markPush('engineInfo')
    h.state.engineInfo.value = makeEngineInfo({ mode: 'unavailable', caFingerprint256: null })
    resolveInfo(makeEngineInfo({ mode: 'attached' }))
    await pending
    expect(h.state.engineInfo.value.mode).toBe('unavailable')
  })

  it('handles reconnectEngineAndRepin concurrency guard, success, error, and legacy fallback', async () => {
    const h = makeHarness()

    // In-flight guard returns immediately without invoking IPC again
    h.state.repinning.value = true
    const shortCircuit = await h.actions.reconnectEngineAndRepin()
    expect(shortCircuit.ok).toBe(true)
    expect(h.mockShell.reconnectEngineAndRepin).not.toHaveBeenCalled()
    h.state.repinning.value = false

    // Failure path populates repinError
    ;(h.mockShell.reconnectEngineAndRepin as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      info: makeEngineInfo({ caFingerprint256: null, error: 'cert timeout' }),
      error: 'cert timeout',
    })
    const failed = await h.actions.reconnectEngineAndRepin()
    expect(failed.ok).toBe(false)
    expect(h.state.repinError.value).toBe('cert timeout')
    expect(h.state.repinning.value).toBe(false)

    // Thrown error path catches and resets repinning
    ;(h.mockShell.reconnectEngineAndRepin as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('ipc crashed'))
    const thrown = await h.actions.reconnectEngineAndRepin()
    expect(thrown.ok).toBe(false)
    expect(h.state.repinError.value).toBe('ipc crashed')
    expect(h.state.repinning.value).toBe(false)

    // Legacy fallback when reconnectEngineAndRepin is absent
    const hLegacy = makeHarness({ reconnectEngineAndRepin: undefined })
    const legacyRes = await hLegacy.actions.reconnectEngineAndRepin()
    expect(legacyRes.ok).toBe(true)
  })

  it('applies proxy toggles, config patches, and surfaces cache dir validation errors', async () => {
    const h = makeHarness()

    const toggled = await h.actions.setFollowSystemProxy(false)
    expect(toggled.followSystemProxy).toBe(false)
    const refreshed = await h.actions.refreshSystemProxy()
    expect(refreshed.lastCheckedAt).toBe(2000)

    h.controlRequest.mockResolvedValueOnce({
      ok: false,
      status: 400,
      data: {
        ok: false,
        validation_code: 'CACHE_DIR_INSIDE_INSTALL_DIR',
        install_dir: 'C:/Program Files/GBF',
        recommended_dir: 'D:/GBF-Cache',
      },
    })
    const applied = await h.actions.applyCacheDirChange('C:/Program Files/GBF/cache')
    expect(applied).toBe(false)
    expect(h.state.cacheFeedback.value?.tone).toBe('rose')
    expect(h.state.statusMessage.value).toBeNull()

    await h.actions.pickAndApplyCacheDir()
    expect(h.state.cacheFeedback.value?.tone).toBe('emerald')
  })

  it('covers cache migration preview, switch_only, conflict, cancellation, cleanup warning, and errors', async () => {
    const h = makeHarness()

    // Preview error (insufficient space)
    ;(h.mockShell.previewCacheMigration as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      canMigrate: false,
      reasonCode: 'INSUFFICIENT_DISK_SPACE',
      sourceDir: 'D:/gbf-cache',
      targetDir: 'E:/small',
      entries: [],
      totalFiles: 10,
      totalBytes: 5 * 1024 * 1024,
      targetFreeBytes: 1024 * 1024,
      sameVolume: false,
      targetHasExistingCache: false,
    })
    await h.actions.startCacheDirSwitchOrMigrate('E:/small')
    expect(h.state.cacheFeedback.value?.tone).toBe('rose')
    expect(h.state.pendingCacheMigration.value).toBeNull()

    // Attached mode (cannot migrate -> switch + amber notice)
    ;(h.mockShell.previewCacheMigration as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      canMigrate: false,
      reasonCode: 'ENGINE_NOT_SPAWNED',
      sourceDir: 'D:/gbf-cache',
      targetDir: 'E:/attached-target',
      entries: [],
      totalFiles: 0,
      totalBytes: 0,
      sameVolume: false,
      targetHasExistingCache: false,
    })
    await h.actions.startCacheDirSwitchOrMigrate('E:/attached-target')
    expect(h.state.cacheFeedback.value?.tone).toBe('amber')

    // Normal migratable preview populates pendingCacheMigration
    await h.actions.pickAndPrepareCacheMigration()
    expect(h.state.pendingCacheMigration.value?.targetDir).toBe('E:/gbf-cache-new')

    // Conflict flips targetHasExistingCache on pending preview
    ;(h.mockShell.migrateCacheDir as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      mode: 'migrate',
      conflict: true,
    })
    const conflictRes = await h.actions.executeCacheMigration('E:/gbf-cache-new', 'migrate')
    expect(conflictRes.conflict).toBe(true)
    expect(h.state.pendingCacheMigration.value?.targetHasExistingCache).toBe(true)

    // Cancelled migration
    ;(h.mockShell.migrateCacheDir as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      mode: 'migrate',
      cancelled: true,
    })
    const cancelRes = await h.actions.executeCacheMigration('E:/gbf-cache-new', 'migrate')
    expect(cancelRes.cancelled).toBe(true)
    expect(h.state.cacheFeedback.value?.tone).toBe('amber')

    // Failed migration with reason code
    ;(h.mockShell.migrateCacheDir as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      mode: 'migrate',
      code: 'SAME_DIRECTORY',
    })
    const sameDirRes = await h.actions.executeCacheMigration('D:/gbf-cache', 'migrate')
    expect(sameDirRes.ok).toBe(false)
    expect(h.state.cacheFeedback.value?.tone).toBe('rose')

    // Thrown migration exception
    ;(h.mockShell.migrateCacheDir as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('disk offline'))
    const thrownRes = await h.actions.executeCacheMigration('E:/gbf-cache-new', 'migrate')
    expect(thrownRes.ok).toBe(false)
    expect(h.state.cacheFeedback.value?.tone).toBe('rose')

    // Success with cleanup warning
    ;(h.mockShell.migrateCacheDir as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      mode: 'migrate',
      newDir: 'E:/gbf-cache-new',
      cleanupWarning: 'old.tmp',
    })
    const warnRes = await h.actions.executeCacheMigration('E:/gbf-cache-new', 'migrate')
    expect(warnRes.ok).toBe(true)
    expect(h.state.cacheFeedback.value?.tone).toBe('amber')
    expect(h.state.pendingCacheMigration.value).toBeNull()

    // switch_only mode & cancelCacheMigration
    const switchRes = await h.actions.executeCacheMigration('E:/only-switch', 'switch_only')
    expect(switchRes.ok).toBe(true)
    expect(await h.actions.cancelCacheMigration()).toBe(true)
    h.actions.clearPendingCacheMigration()
  })

  it('tracks audit and slim cache tasks through completion, cancellation, and failures', async () => {
    const h = makeHarness()

    // Audit start -> running -> completed
    h.controlRequest.mockImplementation(async (req) => {
      if (req.path === '/api/cache/audit') {
        return { ok: true, status: 200, data: { ok: true, task_id: 'audit-1' } }
      }
      if (req.path === '/api/cache/task-status') {
        return {
          ok: true,
          status: 200,
          data: { is_auditing: true, is_slimming: false, active_task_id: 'audit-1' },
        }
      }
      return { ok: true, status: 200, data: { ok: true } }
    })
    expect(await h.actions.auditEngineCache()).toBe(true)

    h.controlRequest.mockImplementation(async (req) => {
      if (req.path === '/api/cache/task-status') {
        return {
          ok: true,
          status: 200,
          data: {
            is_auditing: false,
            is_slimming: false,
            last_audit_result: { scanned: 100, healthy: 98, corrupted: 2 },
          },
        }
      }
      return { ok: true, status: 200, data: { ok: true } }
    })
    await h.actions.refreshCacheTaskStatus()
    expect(h.state.cacheFeedback.value?.tone).toBe('emerald')

    // Slim start -> cancelled / partial_failed / failed / completed
    h.controlRequest.mockImplementation(async (req) => {
      if (req.path.startsWith('/api/cache/slim')) {
        return { ok: true, status: 200, data: { ok: true, task_id: 'slim-1' } }
      }
      if (req.path === '/api/cache/task-status') {
        return { ok: true, status: 200, data: { is_auditing: false, is_slimming: true, active_task_id: 'slim-1' } }
      }
      return { ok: true, status: 200, data: { ok: true } }
    })
    expect(await h.actions.slimEngineCache(6)).toBe(true)
    expect(await h.actions.cancelEngineCacheTask()).toBe(true)

    h.controlRequest.mockImplementation(async (req) => {
      if (req.path === '/api/cache/task-status') {
        return {
          ok: true,
          status: 200,
          data: {
            is_auditing: false,
            is_slimming: false,
            last_slim_result: { deleted_dirs: 3, freed_bytes: 10240, status: 'partial_failed' },
          },
        }
      }
      return { ok: true, status: 200, data: { ok: true } }
    })
    await h.actions.refreshCacheTaskStatus()
    expect(h.state.cacheFeedback.value?.tone).toBe('amber')

    h.actions.clearCacheFeedback()
    expect(h.state.cacheFeedback.value).toBeNull()
    h.actions.resetTaskTracking()
  })

  it('handles clear cache, ACGPower detection, open folder, standard migration, upstream detect, latency, and access dedup', async () => {
    const h = makeHarness()

    // Clear RAM vs clear all with count
    expect(await h.actions.clearEngineCache(true)).toBe(true)
    expect(h.state.cacheFeedback.value?.tone).toBe('emerald')

    h.controlRequest.mockResolvedValueOnce({ ok: true, status: 200, data: { ok: true, disk_files_deleted: 42 } })
    expect(await h.actions.clearEngineCache(false)).toBe(true)

    // ACGPower detect not found & open folder failure
    h.controlRequest.mockResolvedValueOnce({ ok: true, status: 200, data: { found: false } })
    await h.actions.detectAndApplyAcgPowerCache()
    expect(h.state.cacheFeedback.value?.tone).toBe('amber')

    h.controlRequest.mockResolvedValueOnce({ ok: false, status: 500, data: { error: 'no folder' } })
    await h.actions.openCacheFolder()
    expect(h.state.cacheFeedback.value?.tone).toBe('rose')

    // Standard migration conflict vs success
    h.controlRequest.mockResolvedValueOnce({
      ok: false,
      status: 409,
      data: { ok: false, code: 'CACHE_MIGRATION_TARGET_NOT_EMPTY', target_dir: '/std', backup_dir: '/bak' },
    })
    const stdConflict = await h.actions.migrateCacheToStandardDir('migrate')
    expect(stdConflict.conflict).toBe(true)
    expect(stdConflict.targetDir).toBe('/std')

    h.controlRequest.mockResolvedValueOnce({ ok: true, status: 200, data: { ok: true, new_dir: '/std' } })
    const stdOk = await h.actions.migrateCacheToStandardDir('overwrite')
    expect(stdOk.ok).toBe(true)

    // Upstream proxy detect & latency test
    h.controlRequest.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: {
        ok: true,
        found: true,
        candidates: [{ URL: 'http://127.0.0.1:7890', Name: 'Clash' }, { url: '  ', name: 'empty' }],
      },
    })
    const detected = await h.actions.detectUpstreamProxies()
    expect(detected.ok).toBe(true)
    expect(detected.candidates).toEqual([{ url: 'http://127.0.0.1:7890', name: 'Clash' }])
    expect(detected.primary).toBe('http://127.0.0.1:7890')

    h.controlRequest.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: { ok: true, target: 'game.granbluefantasy.jp', cold_ms: 90, warm_mid_ms: 25, warm_samples: [22, 25, 28] },
    })
    const latency = await h.actions.testUpstreamLatency('http://127.0.0.1:7890')
    expect(latency.ok).toBe(true)
    expect(latency.warm_mid_ms).toBe(25)

    // checkCacheDirAccess deduplicates concurrent in-flight requests for the same path
    let resolveAccess!: (v: { path: string; exists: boolean; readable: boolean; writable: boolean }) => void
    ;(h.mockShell.checkCacheDirAccess as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Promise((r) => { resolveAccess = r }),
    )
    const p1 = h.actions.checkCacheDirAccess('D:/dedup')
    const p2 = h.actions.checkCacheDirAccess('D:/dedup')
    expect(h.mockShell.checkCacheDirAccess).toHaveBeenCalledTimes(1)
    resolveAccess({ path: 'D:/dedup', exists: true, readable: true, writable: true })
    expect(await Promise.all([p1, p2])).toHaveLength(2)

    h.state.logs.value = [{ _seq: 1, time: '10:00', level: 'INFO', message: 'a' }]
    h.actions.clearLogView()
    expect(h.state.logs.value).toEqual([])

    // getGpuStatus returns null when preload omits bridge or IPC rejects, and forwards options on success
    expect(await h.actions.getGpuStatus()).toBeNull()
    const getGpuStatusMock = vi.fn(async () => ({
      infoLevel: 'complete' as const,
      featureStatusReady: true,
      featureStatus: { gpu_compositing: 'enabled' },
      glRenderer: 'ANGLE (NVIDIA, RTX 4060 Ti Direct3D11, D3D11)',
      glImplementationParts: '(gl=egl-angle,angle=d3d11)',
      devices: null,
      gpuInfoUnavailable: false,
      gpuProcessCrashCount: 0,
      acknowledgedCrashCount: 0,
      sampledAt: 123,
    }))
    h.mockShell.getGpuStatus = getGpuStatusMock
    const gpuSnap = await h.actions.getGpuStatus({ force: true, maxAgeMs: 5000 })
    expect(getGpuStatusMock).toHaveBeenCalledWith({ force: true, maxAgeMs: 5000 })
    expect(gpuSnap?.sampledAt).toBe(123)

    getGpuStatusMock.mockRejectedValueOnce(new Error('IPC error'))
    expect(await h.actions.getGpuStatus()).toBeNull()

    expect((await h.actions.getGpuStatus())?.sampledAt).toBe(123)
  })
})
