import type { Ref, ShallowRef } from 'vue'
import { resolveCacheDirErrorKey, translate } from '@shared/i18n'
import type {
  AppSettings,
  CacheDirAccessStatus,
  CacheDirMigrationMode,
  CacheDirMigrationPreview,
  CacheDirMigrationProgress,
  CacheDirMigrationResult,
  EngineInfo,
  EngineReconnectResult,
  GpuStatusQueryOptions,
  GpuStatusSnapshot,
  LogEntry,
  ManagedProxyState,
} from '@shared/types'
import {
  formatByteSize,
  type CacheFeedback,
  type GoCacheTaskStatus,
  type GoConfig,
  type GoRuntimeStatus,
  type LatencyTestResult,
  type MigrateStandardMode,
  type MigrateStandardResult,
  type ShellLogEntry,
  type UpstreamCandidate,
  type UpstreamDetectResult,
} from './types'

export interface EngineActionsContext<
  TEpochs = Readonly<Record<'engineInfo' | 'managedProxyState', number>>,
> {
  engineInfo: Ref<EngineInfo>
  runtimeStatus: Ref<GoRuntimeStatus | null>
  cacheTaskStatus: Ref<GoCacheTaskStatus | null>
  goConfig: Ref<GoConfig | null>
  managedProxyState: Ref<ManagedProxyState>
  logs: ShallowRef<ShellLogEntry[]>
  appSettings: Ref<AppSettings>
  statusMessage: Ref<string | null>
  repinning: Ref<boolean>
  repinError: Ref<string | null>
  cacheFeedback: Ref<CacheFeedback | null>
  pendingCacheMigration?: Ref<CacheDirMigrationPreview | null>
  cacheMigrationProgress?: Ref<CacheDirMigrationProgress | null>
  maxLogs: number
  stampLogEntries: (entries: LogEntry[]) => ShellLogEntry[]
  clearPendingSseLogs: () => void
  capturePushEpochs: () => TEpochs
  applyIfUnchanged: <T>(
    key: 'engineInfo' | 'managedProxyState',
    startEpochs: TEpochs,
    value: T,
    apply: (v: T) => void,
  ) => void
}

/**
 * Go acceleration engine control, cache maintenance, and upstream proxy actions.
 */
export function createEngineActions<TEpochs>(ctx: EngineActionsContext<TEpochs>) {
  const {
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
    maxLogs,
    stampLogEntries,
    clearPendingSseLogs,
    capturePushEpochs,
    applyIfUnchanged,
  } = ctx

  let observedCacheTaskKind: 'audit' | 'slim' | null = null
  let lastStartedCacheTaskId: string | null = null
  const inFlightCacheAccessChecks = new Map<string, Promise<CacheDirAccessStatus>>()

  function resetTaskTracking(): void {
    observedCacheTaskKind = null
    lastStartedCacheTaskId = null
    inFlightCacheAccessChecks.clear()
  }

  function tr(key: string, params?: Record<string, string | number>): string {
    return translate(appSettings.value.language, key, params)
  }

  function finalizeObservedCacheTask(data: GoCacheTaskStatus): void {
    if (data.is_auditing) {
      observedCacheTaskKind = 'audit'
      return
    }
    if (data.is_slimming) {
      observedCacheTaskKind = 'slim'
      return
    }
    if (!observedCacheTaskKind) return

    const finishedKind = observedCacheTaskKind
    observedCacheTaskKind = null
    lastStartedCacheTaskId = null

    if (finishedKind === 'audit' && data.last_audit_result) {
      const res = data.last_audit_result
      cacheFeedback.value = {
        tone: 'emerald',
        text: tr('accelerator.auditCompleted', {
          scanned: res.scanned ?? 0,
          healthy: res.healthy ?? 0,
          corrupted: res.corrupted ?? 0,
        }),
      }
      void refreshEngineState()
      return
    }

    if (finishedKind === 'slim' && data.last_slim_result) {
      const res = data.last_slim_result
      const dirs = res.deleted_dirs ?? 0
      const size = formatByteSize(res.freed_bytes ?? 0)
      if (res.cancelled) {
        cacheFeedback.value = {
          tone: 'amber',
          text: tr('accelerator.slimCancelled', { dirs, size }),
        }
      } else if (res.status === 'failed') {
        cacheFeedback.value = {
          tone: 'rose',
          text: tr('accelerator.slimTaskFailed'),
        }
      } else if (res.status === 'partial_failed') {
        cacheFeedback.value = {
          tone: 'amber',
          text: tr('accelerator.slimPartialFailed', { dirs, size }),
        }
      } else {
        cacheFeedback.value = {
          tone: 'emerald',
          text: tr('accelerator.slimCompleted', { dirs, size }),
        }
      }
      void refreshEngineState()
    }
  }

  async function refreshCacheTaskStatus(): Promise<GoCacheTaskStatus | null> {
    const resp = await window.gbfShell.controlRequest<GoCacheTaskStatus>({
      method: 'GET',
      path: '/api/cache/task-status',
    })
    if (resp.ok && resp.data) {
      cacheTaskStatus.value = resp.data
      finalizeObservedCacheTask(resp.data)
      return resp.data
    }
    return null
  }

  async function refreshStatusOnly(): Promise<void> {
    const api = window.gbfShell
    const statusResp = await api.controlRequest<GoRuntimeStatus>({
      method: 'GET',
      path: '/api/status',
    })
    if (statusResp.ok && statusResp.data) {
      runtimeStatus.value = statusResp.data
    }
  }

  async function refreshEngineState(options?: { includeLogs?: boolean }): Promise<void> {
    const api = window.gbfShell
    const includeLogs = options?.includeLogs !== false
    const startEpochs = capturePushEpochs()
    const [nextInfo, nextManaged] = await Promise.all([
      api.getEngineInfo(),
      api.getManagedProxyState(),
    ])
    applyIfUnchanged('engineInfo', startEpochs, nextInfo, (v) => {
      engineInfo.value = v
    })
    if (engineInfo.value.caFingerprint256) {
      repinError.value = null
    }
    applyIfUnchanged('managedProxyState', startEpochs, nextManaged, (v) => {
      managedProxyState.value = v
    })
    if (engineInfo.value.mode === 'unavailable') return

    const [statusResp, cfgResp, taskResp, logsResp] = await Promise.all([
      api.controlRequest<GoRuntimeStatus>({ method: 'GET', path: '/api/status' }),
      api.controlRequest<{ ok?: boolean; config?: GoConfig }>({ method: 'GET', path: '/api/config' }),
      api.controlRequest<GoCacheTaskStatus>({ method: 'GET', path: '/api/cache/task-status' }),
      includeLogs
        ? api.controlRequest<{ ok?: boolean; logs?: LogEntry[] }>({ method: 'GET', path: '/api/logs' })
        : Promise.resolve(null),
    ])
    if (statusResp.ok && statusResp.data) {
      runtimeStatus.value = statusResp.data
    }
    if (cfgResp.ok && cfgResp.data?.config) {
      goConfig.value = cfgResp.data.config
    }
    if (logsResp && logsResp.ok && Array.isArray(logsResp.data?.logs)) {
      clearPendingSseLogs()
      logs.value = stampLogEntries(logsResp.data.logs.slice(-maxLogs))
    }
    if (taskResp.ok && taskResp.data) {
      cacheTaskStatus.value = taskResp.data
      finalizeObservedCacheTask(taskResp.data)
    }
  }

  async function reconnectEngineAndRepin(): Promise<EngineReconnectResult> {
    if (repinning.value) {
      return {
        ok: Boolean(engineInfo.value.caFingerprint256),
        info: engineInfo.value,
        error: repinError.value,
      }
    }
    repinning.value = true
    repinError.value = null
    try {
      const api = window.gbfShell
      if (typeof api?.reconnectEngineAndRepin !== 'function') {
        await refreshEngineState({ includeLogs: false })
        return {
          ok: engineInfo.value.mode !== 'unavailable' && Boolean(engineInfo.value.caFingerprint256),
          info: engineInfo.value,
          error: engineInfo.value.error,
        }
      }
      const startEpochs = capturePushEpochs()
      const res = await api.reconnectEngineAndRepin()
      if (res?.info) {
        applyIfUnchanged('engineInfo', startEpochs, res.info, (v) => {
          engineInfo.value = v
        })
      }
      if (res?.ok) {
        repinError.value = null
        await refreshEngineState({ includeLogs: false })
      } else {
        repinError.value = res?.error ?? engineInfo.value.error ?? null
      }
      return res
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      repinError.value = message
      return { ok: false, info: engineInfo.value, error: message }
    } finally {
      repinning.value = false
    }
  }

  async function setFollowSystemProxy(enabled: boolean): Promise<ManagedProxyState> {
    const next = await window.gbfShell.setFollowSystemProxy(Boolean(enabled))
    managedProxyState.value = next
    await refreshEngineState()
    return next
  }

  async function refreshSystemProxy(): Promise<ManagedProxyState> {
    const next = await window.gbfShell.refreshSystemProxy()
    managedProxyState.value = next
    await refreshEngineState()
    return next
  }

  async function applyConfigPatch(patch: Partial<GoConfig>): Promise<boolean> {
    statusMessage.value = null
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      code?: string
      validation_code?: string
      install_dir?: string
      recommended_dir?: string
      error?: string
      message?: string
    }>({
      method: 'POST',
      path: '/api/config/apply',
      body: patch,
    })
    if (!resp.ok) {
      const errorKey = resolveCacheDirErrorKey(
        resp.data ?? (resp.error ? { error: resp.error } : null),
      )
      const errorParams: Record<string, string | number> = {}
      if (typeof resp.data?.install_dir === 'string' && resp.data.install_dir) {
        errorParams.installDir = resp.data.install_dir
      }
      if (typeof resp.data?.recommended_dir === 'string' && resp.data.recommended_dir) {
        errorParams.recommendedDir = resp.data.recommended_dir
      }
      statusMessage.value =
        (errorKey ? tr(errorKey, errorParams) : null) ??
        resp.data?.message ??
        resp.data?.error ??
        resp.error ??
        tr('accelerator.configApplyFailed')
      return false
    }
    await refreshEngineState()
    return true
  }

  async function applyCacheDirChange(cacheDir: string): Promise<boolean> {
    cacheFeedback.value = null
    const ok = await applyConfigPatch({ cache_dir: cacheDir })
    if (ok) {
      if (pendingCacheMigration) {
        pendingCacheMigration.value = null
      }
      cacheFeedback.value = { tone: 'emerald', text: tr('accelerator.cacheDirUpdated') }
      return true
    }
    cacheFeedback.value = {
      tone: 'rose',
      text: statusMessage.value ?? tr('accelerator.configApplyFailed'),
    }
    statusMessage.value = null
    return false
  }

  async function selectCacheDirPath(): Promise<string | null> {
    const sel = await window.gbfShell.selectCacheDir()
    if (sel.canceled || !sel.path) return null
    return sel.path
  }

  async function pickAndApplyCacheDir(): Promise<void> {
    const selected = await selectCacheDirPath()
    if (!selected) return
    await applyCacheDirChange(selected)
  }

  function formatMigrationReasonMessage(options: {
    reasonCode?: string
    requiredBytes?: number
    availableBytes?: number | null
  }): string | null {
    switch (options.reasonCode) {
      case 'SAME_DIRECTORY':
        return tr('accelerator.cacheMigrateErrSameDir')
      case 'TARGET_INSIDE_SOURCE':
      case 'SOURCE_INSIDE_TARGET':
        return tr('accelerator.cacheMigrateErrNestedDir')
      case 'INSUFFICIENT_DISK_SPACE':
        if (typeof options.requiredBytes === 'number' && options.availableBytes != null) {
          return tr('accelerator.cacheMigrateErrInsufficientSpace', {
            required: formatByteSize(options.requiredBytes),
            available: formatByteSize(options.availableBytes),
          })
        }
        return null
      case 'MIGRATION_IN_PROGRESS':
        return tr('accelerator.cacheMigrateErrInProgress')
      default:
        return null
    }
  }

  function formatMigrationPreviewError(preview: CacheDirMigrationPreview): string {
    if (preview.validationCode) {
      const errorKey = resolveCacheDirErrorKey({ validation_code: preview.validationCode })
      if (errorKey) {
        const params: Record<string, string | number> = {}
        if (preview.installDir) params.installDir = preview.installDir
        if (preview.recommendedDir) params.recommendedDir = preview.recommendedDir
        return tr(errorKey, params)
      }
    }
    return (
      formatMigrationReasonMessage({
        reasonCode: preview.reasonCode,
        requiredBytes: preview.totalBytes,
        availableBytes: preview.targetFreeBytes,
      }) ??
      preview.error ??
      tr('accelerator.configApplyFailed')
    )
  }

  async function previewCacheMigration(targetDir: string): Promise<CacheDirMigrationPreview> {
    if (typeof window.gbfShell?.previewCacheMigration !== 'function') {
      return {
        ok: true,
        canMigrate: false,
        reasonCode: 'ENGINE_NOT_SPAWNED',
        sourceDir: '',
        targetDir,
        entries: [],
        totalFiles: 0,
        totalBytes: 0,
        sameVolume: false,
        targetHasExistingCache: false,
      }
    }
    return window.gbfShell.previewCacheMigration(targetDir)
  }

  async function startCacheDirSwitchOrMigrate(targetDir: string): Promise<void> {
    cacheFeedback.value = null
    if (pendingCacheMigration) {
      pendingCacheMigration.value = null
    }
    const preview = await previewCacheMigration(targetDir)
    if (!preview.ok) {
      cacheFeedback.value = {
        tone: 'rose',
        text: formatMigrationPreviewError(preview),
      }
      return
    }
    if (!preview.canMigrate) {
      const switched = await applyCacheDirChange(preview.targetDir || targetDir)
      if (switched && preview.reasonCode === 'ENGINE_NOT_SPAWNED') {
        cacheFeedback.value = {
          tone: 'amber',
          text: tr('accelerator.cacheMigrateAttachedNotice'),
        }
      }
      return
    }
    if (pendingCacheMigration) {
      pendingCacheMigration.value = preview
    }
  }

  async function pickAndPrepareCacheMigration(): Promise<void> {
    const selected = await selectCacheDirPath()
    if (!selected) return
    await startCacheDirSwitchOrMigrate(selected)
  }

  function clearPendingCacheMigration(): void {
    if (pendingCacheMigration) {
      pendingCacheMigration.value = null
    }
  }

  async function executeCacheMigration(
    targetDir: string,
    mode: CacheDirMigrationMode,
  ): Promise<CacheDirMigrationResult> {
    cacheFeedback.value = null
    if (mode === 'switch_only') {
      const ok = await applyCacheDirChange(targetDir)
      if (ok && pendingCacheMigration) {
        pendingCacheMigration.value = null
      }
      return { ok, mode, ...(ok ? { newDir: targetDir } : {}) }
    }
    if (typeof window.gbfShell?.migrateCacheDir !== 'function') {
      const ok = await applyCacheDirChange(targetDir)
      return { ok, mode, ...(ok ? { newDir: targetDir } : {}) }
    }

    let res: CacheDirMigrationResult
    try {
      res = await window.gbfShell.migrateCacheDir({ targetDir, mode })
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err)
      cacheFeedback.value = {
        tone: 'rose',
        text: tr('accelerator.cacheMigrateFailed', { error: errMsg }),
      }
      await refreshEngineState()
      return { ok: false, mode, error: errMsg }
    } finally {
      if (cacheMigrationProgress) {
        cacheMigrationProgress.value = null
      }
    }
    if (res.conflict) {
      if (pendingCacheMigration?.value) {
        pendingCacheMigration.value = {
          ...pendingCacheMigration.value,
          targetHasExistingCache: true,
        }
      }
      return res
    }
    if (res.cancelled) {
      cacheFeedback.value = { tone: 'amber', text: tr('accelerator.cacheMigrateCancelled') }
      await refreshEngineState()
      return res
    }
    if (!res.ok) {
      const errorKey = resolveCacheDirErrorKey({
        code: res.code,
        validation_code: res.validationCode,
        error: res.error,
      })
      const params: Record<string, string | number> = {}
      if (res.installDir) params.installDir = res.installDir
      if (res.recommendedDir) params.recommendedDir = res.recommendedDir
      const knownReasonMsg =
        !errorKey && res.code
          ? formatMigrationReasonMessage({
              reasonCode: res.code,
              requiredBytes: res.requiredBytes ?? pendingCacheMigration?.value?.totalBytes,
              availableBytes: res.availableBytes ?? pendingCacheMigration?.value?.targetFreeBytes,
            })
          : null
      const errMsg =
        (errorKey ? tr(errorKey, params) : null) ??
        knownReasonMsg ??
        res.error ??
        tr('common.unknownError')
      cacheFeedback.value = {
        tone: 'rose',
        text: errorKey || knownReasonMsg ? errMsg : tr('accelerator.cacheMigrateFailed', { error: errMsg }),
      }
      await refreshEngineState()
      return res
    }

    if (pendingCacheMigration) {
      pendingCacheMigration.value = null
    }
    await refreshEngineState()
    const dest = res.newDir ?? targetDir
    if (res.cleanupWarning) {
      cacheFeedback.value = {
        tone: 'amber',
        text: tr('accelerator.cacheMigrateSuccessWithCleanupWarn', {
          path: dest,
          items: res.cleanupWarning,
        }),
      }
    } else {
      cacheFeedback.value = {
        tone: 'emerald',
        text: tr('accelerator.cacheMigrateSuccess', { path: dest }),
      }
    }
    return res
  }

  async function cancelCacheMigration(): Promise<boolean> {
    if (typeof window.gbfShell?.cancelCacheMigration !== 'function') return false
    const res = await window.gbfShell.cancelCacheMigration()
    return Boolean(res?.ok)
  }

  async function detectAndApplyAcgPowerCache(): Promise<void> {
    cacheFeedback.value = null
    const resp = await window.gbfShell.controlRequest<{ found?: boolean; path?: string }>({
      method: 'POST',
      path: '/api/cache/detect-acgpower',
    })
    if (resp.ok && resp.data?.found && resp.data.path) {
      await applyCacheDirChange(resp.data.path)
    } else {
      cacheFeedback.value = { tone: 'amber', text: tr('accelerator.acgpNotFound') }
    }
  }

  async function openCacheFolder(): Promise<void> {
    cacheFeedback.value = null
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      code?: string
      validation_code?: string
      error?: string
      message?: string
    }>({
      method: 'POST',
      path: '/api/cache/open-folder',
    })
    if (!resp.ok) {
      const errorKey = resolveCacheDirErrorKey(
        resp.data ?? (resp.error ? { error: resp.error } : null),
      )
      cacheFeedback.value = {
        tone: 'rose',
        text:
          (errorKey ? tr(errorKey) : null) ??
          resp.data?.message ??
          resp.data?.error ??
          resp.error ??
          tr('accelerator.openFolderFailed'),
      }
    }
  }

  async function clearEngineCache(ramOnly: boolean): Promise<boolean> {
    cacheFeedback.value = null
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      disk_files_deleted?: number
      error?: string
      message?: string
    }>({
      method: 'POST',
      path: `/api/cache/clear?ram_only=${ramOnly ? 'true' : 'false'}`,
    })
    if (!resp.ok) {
      cacheFeedback.value = {
        tone: 'rose',
        text:
          resp.data?.error ??
          resp.data?.message ??
          resp.error ??
          tr('accelerator.clearCacheFailed'),
      }
      return false
    }
    if (ramOnly) {
      cacheFeedback.value = { tone: 'emerald', text: tr('accelerator.clearedRam') }
    } else if (typeof resp.data?.disk_files_deleted === 'number') {
      cacheFeedback.value = {
        tone: 'emerald',
        text: tr('accelerator.clearedAllWithCount', { count: resp.data.disk_files_deleted }),
      }
    } else {
      cacheFeedback.value = { tone: 'emerald', text: tr('accelerator.clearedAll') }
    }
    await refreshEngineState()
    return true
  }

  async function auditEngineCache(): Promise<boolean> {
    cacheFeedback.value = null
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      task_id?: string | number
      error?: string
      message?: string
    }>({
      method: 'POST',
      path: '/api/cache/audit',
    })
    if (!resp.ok) {
      cacheFeedback.value = {
        tone: 'rose',
        text: resp.data?.error ?? resp.data?.message ?? resp.error ?? tr('accelerator.auditFailed'),
      }
      return false
    }
    observedCacheTaskKind = 'audit'
    lastStartedCacheTaskId = resp.data?.task_id !== undefined ? String(resp.data.task_id) : null
    const [taskData] = await Promise.all([refreshCacheTaskStatus(), refreshStatusOnly()])
    if (!taskData || (!taskData.is_auditing && !taskData.last_audit_result)) {
      observedCacheTaskKind = null
      cacheFeedback.value = { tone: 'sky', text: tr('accelerator.auditStarted') }
    }
    return true
  }

  async function slimEngineCache(keep = 8): Promise<boolean> {
    cacheFeedback.value = null
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      task_id?: string | number
      error?: string
      message?: string
    }>({
      method: 'POST',
      path: `/api/cache/slim?keep=${keep}`,
    })
    if (!resp.ok) {
      cacheFeedback.value = {
        tone: 'rose',
        text: resp.data?.error ?? resp.data?.message ?? resp.error ?? tr('accelerator.slimFailed'),
      }
      return false
    }
    observedCacheTaskKind = 'slim'
    lastStartedCacheTaskId = resp.data?.task_id !== undefined ? String(resp.data.task_id) : null
    const [taskData] = await Promise.all([refreshCacheTaskStatus(), refreshStatusOnly()])
    if (!taskData || (!taskData.is_slimming && !taskData.last_slim_result)) {
      observedCacheTaskKind = null
      cacheFeedback.value = { tone: 'sky', text: tr('accelerator.slimStarted', { keep }) }
    }
    return true
  }

  async function cancelEngineCacheTask(): Promise<boolean> {
    const taskId =
      cacheTaskStatus.value?.active_task_id ??
      runtimeStatus.value?.active_task_id ??
      lastStartedCacheTaskId
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      error?: string
      message?: string
    }>({
      method: 'POST',
      path: '/api/cache/cancel-task',
      body: taskId !== null && taskId !== undefined ? { task_id: String(taskId) } : undefined,
    })
    if (!resp.ok) {
      cacheFeedback.value = {
        tone: 'rose',
        text:
          resp.data?.error ??
          resp.data?.message ??
          resp.error ??
          tr('accelerator.cancelTaskFailed'),
      }
      return false
    }
    cacheFeedback.value = { tone: 'amber', text: tr('accelerator.cancelTaskSent') }
    await Promise.all([refreshCacheTaskStatus(), refreshStatusOnly()])
    return true
  }

  function clearCacheFeedback(): void {
    cacheFeedback.value = null
  }

  async function migrateCacheToStandardDir(
    mode: MigrateStandardMode = 'migrate',
  ): Promise<MigrateStandardResult> {
    cacheFeedback.value = null
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      new_dir?: string
      code?: string
      target_dir?: string
      backup_dir?: string
      error?: string
      message?: string
    }>({
      method: 'POST',
      path: '/api/cache/migrate-standard',
      body: { mode },
    })
    if (!resp.ok || resp.data?.ok === false) {
      const errMsg =
        resp.data?.message ?? resp.data?.error ?? resp.error ?? tr('common.unknownError')
      if (resp.data?.code === 'CACHE_MIGRATION_TARGET_NOT_EMPTY') {
        return {
          ok: false,
          conflict: true,
          targetDir: resp.data.target_dir,
          backupDir: resp.data.backup_dir,
          error: errMsg,
        }
      }
      cacheFeedback.value = {
        tone: 'rose',
        text: tr('accelerator.migrateFailed', { error: errMsg }),
      }
      return { ok: false, error: errMsg }
    }

    const newDir = resp.data?.new_dir
    await refreshEngineState()
    cacheFeedback.value = {
      tone: 'emerald',
      text: newDir
        ? tr('accelerator.migrateSuccess', { path: newDir })
        : tr('accelerator.cacheDirUpdated'),
    }
    return { ok: true, newDir }
  }

  async function detectUpstreamProxies(): Promise<UpstreamDetectResult> {
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      found?: boolean
      primary?: string
      candidates?: Array<{ url?: string; name?: string; URL?: string; Name?: string }>
      error?: string
    }>({
      method: 'GET',
      path: '/api/upstream/detect',
    })
    if (!resp.ok || !resp.data) {
      return {
        ok: false,
        found: false,
        primary: '',
        candidates: [],
        error: resp.data?.error ?? resp.error ?? tr('accelerator.detectFailed'),
      }
    }
    const candidates: UpstreamCandidate[] = Array.isArray(resp.data.candidates)
      ? resp.data.candidates
          .map((item) => ({
            url: String(item.url ?? item.URL ?? '').trim(),
            name: String(item.name ?? item.Name ?? '').trim(),
          }))
          .filter((item) => item.url.length > 0)
      : []
    const primary = String(resp.data.primary ?? candidates[0]?.url ?? '').trim()
    return {
      ok: true,
      found: Boolean(resp.data.found) && candidates.length > 0,
      primary,
      candidates,
    }
  }

  async function testUpstreamLatency(proxy?: string): Promise<LatencyTestResult> {
    const params = new URLSearchParams()
    const trimmed = proxy?.trim()
    if (trimmed) {
      params.set('proxy', trimmed)
    }
    const query = params.toString()
    const resp = await window.gbfShell.controlRequest<LatencyTestResult>({
      method: 'GET',
      path: query ? `/api/latency-test?${query}` : '/api/latency-test',
    })
    if (!resp.ok || !resp.data) {
      return {
        ok: false,
        error: resp.data?.error ?? resp.error ?? tr('accelerator.latencyReqFailed'),
      }
    }
    return {
      ok: Boolean(resp.data.ok),
      target: resp.data.target,
      route_desc: resp.data.route_desc,
      cold_ms: resp.data.cold_ms,
      warm_min_ms: resp.data.warm_min_ms,
      warm_mid_ms: resp.data.warm_mid_ms,
      warm_max_ms: resp.data.warm_max_ms,
      warm_samples: Array.isArray(resp.data.warm_samples) ? resp.data.warm_samples : undefined,
      error: resp.data.error,
    }
  }

  async function checkCacheDirAccess(dirPath?: string): Promise<CacheDirAccessStatus> {
    if (typeof window.gbfShell?.checkCacheDirAccess !== 'function') {
      const fallbackPath = (
        dirPath ||
        runtimeStatus.value?.cache?.cache_dir ||
        goConfig.value?.cache_dir ||
        engineInfo.value.detectedCacheDir ||
        ''
      ).trim()
      return {
        path: fallbackPath,
        exists: Boolean(fallbackPath),
        readable: Boolean(fallbackPath),
        writable: Boolean(fallbackPath),
      }
    }
    const key = (dirPath ?? '').trim()
    const existing = inFlightCacheAccessChecks.get(key)
    if (existing) {
      return existing
    }
    const pending = window.gbfShell.checkCacheDirAccess(dirPath).finally(() => {
      if (inFlightCacheAccessChecks.get(key) === pending) {
        inFlightCacheAccessChecks.delete(key)
      }
    })
    inFlightCacheAccessChecks.set(key, pending)
    return pending
  }

  async function getGpuStatus(options?: GpuStatusQueryOptions): Promise<GpuStatusSnapshot | null> {
    if (typeof window.gbfShell?.getGpuStatus !== 'function') {
      return null
    }
    try {
      return await window.gbfShell.getGpuStatus(options)
    } catch {
      return null
    }
  }

  function clearLogView(): void {
    clearPendingSseLogs()
    logs.value = []
  }

  return {
    resetTaskTracking,
    refreshCacheTaskStatus,
    refreshStatusOnly,
    refreshEngineState,
    reconnectEngineAndRepin,
    setFollowSystemProxy,
    refreshSystemProxy,
    applyConfigPatch,
    applyCacheDirChange,
    selectCacheDirPath,
    pickAndApplyCacheDir,
    previewCacheMigration,
    startCacheDirSwitchOrMigrate,
    pickAndPrepareCacheMigration,
    clearPendingCacheMigration,
    executeCacheMigration,
    cancelCacheMigration,
    checkCacheDirAccess,
    getGpuStatus,
    detectAndApplyAcgPowerCache,
    openCacheFolder,
    clearEngineCache,
    auditEngineCache,
    slimEngineCache,
    cancelEngineCacheTask,
    clearCacheFeedback,
    migrateCacheToStandardDir,
    detectUpstreamProxies,
    testUpstreamLatency,
    clearLogView,
  }
}
