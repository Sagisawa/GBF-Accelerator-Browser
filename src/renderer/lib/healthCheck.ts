import { isDarwinStandardAppCacheDir } from '@shared/platform'
import type {
  CacheDirAccessStatus,
  EngineInfo,
  GpuStatusSnapshot,
  ManagedProxyState,
  TarouHostStatus,
} from '@shared/types'
import type { CustomExtensionsHostStatus } from '@shared/customExtensions'
import type { UserscriptHostStatus } from '@shared/userscripts'
import { evaluateGpuHealth } from './gpuHealthCheck'

export {
  evaluateGpuHealth,
  formatGpuRendererLabel,
  isGpuSnapshotHealthyForCrashAck,
  recheckGpuStatusWithCrashAck,
  type EvaluateGpuHealthParams,
} from './gpuHealthCheck'

export interface HealthCheckRuntimeStatus {
  platform?: string
  proxy_running?: boolean
  cache?: {
    cache_dir?: string
    is_standard_dir?: boolean
  }
}

export interface HealthCheckGoConfig {
  upstream_proxy: string
  direct_mode: boolean
  cache_dir: string
  shimakaze_mode: boolean
  verify_upstream_tls: boolean
}

export interface HealthCheckLatencyResult {
  ok: boolean
  cold_ms?: number
  warm_mid_ms?: number
  error?: string
}

export type HealthCheckOverallStatus = 'pass' | 'warn' | 'fail'

export type HealthCheckStatus = HealthCheckOverallStatus | 'pending'

export type HealthCheckItemId = 'engine' | 'ca' | 'proxy' | 'cacheDir' | 'extensions' | 'gpu'

export type HealthCheckFixActionId =
  | 'refresh-engine'
  | 'refresh-system-proxy'
  | 'enable-compat-mode'
  | 'test-latency'
  | 'select-cache-dir'
  | 'migrate-cache-dir'
  | 'open-tarou'
  | 'open-extensions'
  | 'open-userscripts'
  | 'refresh-gpu'

export interface HealthCheckItem {
  id: HealthCheckItemId
  status: HealthCheckStatus
  titleKey: string
  detailKey: string
  detailParams?: Record<string, string | number>
  fixActionId?: HealthCheckFixActionId
  fixLabelKey?: string
}

export interface HealthCheckReport {
  items: HealthCheckItem[]
  passCount: number
  pendingCount: number
  warnCount: number
  failCount: number
  overall: HealthCheckOverallStatus
}

export interface EvaluateHealthCheckParams {
  platform?: NodeJS.Platform
  engineInfo: EngineInfo
  runtimeStatus: HealthCheckRuntimeStatus | null
  goConfig: HealthCheckGoConfig | null
  managedProxyState: ManagedProxyState
  cacheDirAccess: CacheDirAccessStatus | null
  latencyResult: HealthCheckLatencyResult | null
  tarouStatus: TarouHostStatus
  customExtensionsStatus: CustomExtensionsHostStatus
  userscriptStatus: UserscriptHostStatus
  gpuStatus?: GpuStatusSnapshot | null
  gpuStatusError?: boolean
}

function isLoopbackCompatProxy(rawUrl: string): boolean {
  const trimmed = rawUrl.trim()
  if (!trimmed) return false
  const lower = trimmed.toLowerCase()
  if (lower === 'auto' || lower === 'direct') return false
  try {
    const normalized = trimmed.includes('://') ? trimmed : `http://${trimmed}`
    const parsed = new URL(normalized)
    const host = parsed.hostname.toLowerCase()
    const isLoopback =
      host === 'localhost' || host === '::1' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host)
    return isLoopback && (parsed.port === '8099' || parsed.port === '8123')
  } catch {
    return false
  }
}

export function evaluateNetworkHealth(params: EvaluateHealthCheckParams): HealthCheckReport {
  const {
    platform,
    engineInfo,
    runtimeStatus,
    goConfig,
    managedProxyState,
    cacheDirAccess,
    latencyResult,
    tarouStatus,
    customExtensionsStatus,
    userscriptStatus,
    gpuStatus,
    gpuStatusError = false,
  } = params

  const isConnected = engineInfo.mode !== 'unavailable'

  // 1. Engine connectivity
  let engineItem: HealthCheckItem
  if (!isConnected) {
    engineItem = {
      id: 'engine',
      status: 'fail',
      titleKey: 'accelerator.healthCheck.engineTitle',
      detailKey: 'accelerator.healthCheck.engineOffline',
      fixActionId: 'refresh-engine',
      fixLabelKey: 'accelerator.healthCheck.fixReconnect',
    }
  } else if (runtimeStatus?.proxy_running === false) {
    engineItem = {
      id: 'engine',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.engineTitle',
      detailKey: 'accelerator.healthCheck.engineProxyStopped',
      fixActionId: 'refresh-engine',
      fixLabelKey: 'accelerator.healthCheck.fixReconnect',
    }
  } else {
    engineItem = {
      id: 'engine',
      status: 'pass',
      titleKey: 'accelerator.healthCheck.engineTitle',
      detailKey: 'accelerator.healthCheck.engineReady',
      detailParams: {
        proxyPort: engineInfo.proxyPort,
        controlPort: engineInfo.controlPort,
      },
    }
  }

  // 2. Local CA pinning
  let caItem: HealthCheckItem
  if (!isConnected || !engineInfo.caFingerprint256) {
    caItem = {
      id: 'ca',
      status: isConnected ? 'warn' : 'fail',
      titleKey: 'accelerator.healthCheck.caTitle',
      detailKey: 'accelerator.healthCheck.caMissing',
      fixActionId: 'refresh-engine',
      fixLabelKey: 'accelerator.healthCheck.fixRefresh',
    }
  } else {
    caItem = {
      id: 'ca',
      status: 'pass',
      titleKey: 'accelerator.healthCheck.caTitle',
      detailKey: 'accelerator.healthCheck.caPinned',
      detailParams: {
        fingerprint: `${engineInfo.caFingerprint256.slice(0, 12)}…`,
      },
    }
  }

  // 3. Upstream proxy, self-loop & compat check
  const followSystem = managedProxyState.supported && managedProxyState.followSystemProxy
  const effectiveUpstream = followSystem
    ? managedProxyState.appliedMode === 'direct' || managedProxyState.appliedDirectMode
      ? ''
      : managedProxyState.appliedUpstreamProxy.trim()
    : goConfig?.direct_mode
      ? ''
      : (goConfig?.upstream_proxy ?? '').trim()

  const needsCompatMode =
    isConnected &&
    goConfig?.verify_upstream_tls !== false &&
    !goConfig?.shimakaze_mode &&
    isLoopbackCompatProxy(effectiveUpstream)

  let proxyItem: HealthCheckItem
  if (!isConnected) {
    proxyItem = {
      id: 'proxy',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.proxyTitle',
      detailKey: 'accelerator.healthCheck.proxyEngineOffline',
    }
  } else if (followSystem && managedProxyState.noteCode === 'syncFailed') {
    proxyItem = {
      id: 'proxy',
      status: 'fail',
      titleKey: 'accelerator.healthCheck.proxyTitle',
      detailKey: 'accelerator.healthCheck.proxySyncFailed',
      fixActionId: 'refresh-system-proxy',
      fixLabelKey: 'accelerator.healthCheck.fixRefreshProxy',
    }
  } else if (
    followSystem &&
    (managedProxyState.noteCode === 'selfLoopSkipped' ||
      managedProxyState.noteCode === 'unsupportedSocks4')
  ) {
    proxyItem = {
      id: 'proxy',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.proxyTitle',
      detailKey:
        managedProxyState.noteCode === 'selfLoopSkipped'
          ? 'accelerator.healthCheck.proxySelfLoop'
          : 'accelerator.healthCheck.proxySocks4',
      fixActionId: 'refresh-system-proxy',
      fixLabelKey: 'accelerator.healthCheck.fixRefreshProxy',
    }
  } else if (needsCompatMode) {
    proxyItem = {
      id: 'proxy',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.proxyTitle',
      detailKey: 'accelerator.healthCheck.proxyCompatNeeded',
      fixActionId: 'enable-compat-mode',
      fixLabelKey: 'accelerator.healthCheck.fixEnableCompat',
    }
  } else if (latencyResult && (!latencyResult.ok || Boolean(latencyResult.error))) {
    proxyItem = {
      id: 'proxy',
      status: 'fail',
      titleKey: 'accelerator.healthCheck.proxyTitle',
      detailKey: 'accelerator.healthCheck.proxyLatencyFailed',
      fixActionId: 'test-latency',
      fixLabelKey: 'accelerator.healthCheck.fixRetestLatency',
    }
  } else if (latencyResult && latencyResult.ok) {
    const warmMs = Math.round(latencyResult.warm_mid_ms ?? latencyResult.cold_ms ?? 0)
    proxyItem = {
      id: 'proxy',
      status: warmMs > 600 ? 'warn' : 'pass',
      titleKey: 'accelerator.healthCheck.proxyTitle',
      detailKey:
        warmMs > 600
          ? 'accelerator.healthCheck.proxyLatencyHigh'
          : 'accelerator.healthCheck.proxyLatencyOk',
      detailParams: { ms: warmMs },
      fixActionId: warmMs > 600 ? 'test-latency' : undefined,
      fixLabelKey: warmMs > 600 ? 'accelerator.healthCheck.fixRetestLatency' : undefined,
    }
  } else {
    proxyItem = {
      id: 'proxy',
      status: 'pass',
      titleKey: 'accelerator.healthCheck.proxyTitle',
      detailKey: effectiveUpstream
        ? 'accelerator.healthCheck.proxyConfigured'
        : 'accelerator.healthCheck.proxyDirectReady',
      detailParams: effectiveUpstream ? { proxy: effectiveUpstream } : undefined,
      fixActionId: 'test-latency',
      fixLabelKey: 'accelerator.healthCheck.fixTestLatency',
    }
  }

  // 4. Cache dir read/write & standard directory check
  const activeCacheDir = (
    runtimeStatus?.cache?.cache_dir ||
    goConfig?.cache_dir ||
    engineInfo.detectedCacheDir ||
    ''
  ).trim()
  const isDarwinNonStandard =
    isConnected &&
    (platform === 'darwin' || runtimeStatus?.platform === 'darwin') &&
    runtimeStatus?.cache?.is_standard_dir === false &&
    !isDarwinStandardAppCacheDir(activeCacheDir, { engineBaseDir: engineInfo.baseDir })

  let cacheDirItem: HealthCheckItem
  if (cacheDirAccess && (!cacheDirAccess.exists || !cacheDirAccess.readable || !cacheDirAccess.writable)) {
    cacheDirItem = {
      id: 'cacheDir',
      status: 'fail',
      titleKey: 'accelerator.healthCheck.cacheDirTitle',
      detailKey: !cacheDirAccess.exists
        ? 'accelerator.healthCheck.cacheDirMissing'
        : 'accelerator.healthCheck.cacheDirNotWritable',
      fixActionId: 'select-cache-dir',
      fixLabelKey: 'accelerator.healthCheck.fixSelectDir',
    }
  } else if (cacheDirAccess?.risk?.kind === 'inside-nsis-install-dir') {
    cacheDirItem = {
      id: 'cacheDir',
      status: 'fail',
      titleKey: 'accelerator.healthCheck.cacheDirTitle',
      detailKey: 'accelerator.healthCheck.cacheDirInInstallDir',
      detailParams: { installDir: cacheDirAccess.risk.installDir },
      fixActionId: 'select-cache-dir',
      fixLabelKey: 'accelerator.healthCheck.fixSelectDir',
    }
  } else if (cacheDirAccess?.risk?.kind === 'inside-portable-managed-dir') {
    cacheDirItem = {
      id: 'cacheDir',
      status: 'fail',
      titleKey: 'accelerator.healthCheck.cacheDirTitle',
      detailKey: 'accelerator.healthCheck.cacheDirInPortableManagedDir',
      fixActionId: 'select-cache-dir',
      fixLabelKey: 'accelerator.healthCheck.fixSelectDir',
    }
  } else if (cacheDirAccess?.risk?.kind === 'portable-install-root') {
    cacheDirItem = {
      id: 'cacheDir',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.cacheDirTitle',
      detailKey: 'accelerator.healthCheck.cacheDirPortableRoot',
      fixActionId: 'select-cache-dir',
      fixLabelKey: 'accelerator.healthCheck.fixSelectDir',
    }
  } else if (isDarwinNonStandard) {
    cacheDirItem = {
      id: 'cacheDir',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.cacheDirTitle',
      detailKey: 'accelerator.healthCheck.cacheDirMacNonStandard',
      fixActionId: 'migrate-cache-dir',
      fixLabelKey: 'accelerator.healthCheck.fixMigrateStandard',
    }
  } else if (!activeCacheDir) {
    cacheDirItem = {
      id: 'cacheDir',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.cacheDirTitle',
      detailKey: 'accelerator.healthCheck.cacheDirUnresolved',
      fixActionId: isConnected ? 'select-cache-dir' : undefined,
      fixLabelKey: isConnected ? 'accelerator.healthCheck.fixSelectDir' : undefined,
    }
  } else {
    cacheDirItem = {
      id: 'cacheDir',
      status: 'pass',
      titleKey: 'accelerator.healthCheck.cacheDirTitle',
      detailKey: cacheDirAccess
        ? 'accelerator.healthCheck.cacheDirWritable'
        : 'accelerator.healthCheck.cacheDirConfigured',
    }
  }

  // 5. Extension host health (Tarou / Custom extensions / Userscripts)
  const failedCustomExtCount = customExtensionsStatus.masterEnabled
    ? customExtensionsStatus.extensions.filter(
        (ext) => ext.enabled && (!ext.loaded || Boolean(ext.error)),
      ).length
    : 0
  const enabledUserscriptCount = userscriptStatus.masterEnabled
    ? userscriptStatus.scripts.filter((script) => script.enabled).length
    : 0
  const failedUserscriptCount =
    enabledUserscriptCount > 0 && (Boolean(userscriptStatus.error) || !userscriptStatus.loaded)
      ? enabledUserscriptCount
      : 0

  let extensionsItem: HealthCheckItem
  if (tarouStatus.enabled && !tarouStatus.loaded) {
    extensionsItem = {
      id: 'extensions',
      status: tarouStatus.loadFailure || tarouStatus.error ? 'fail' : 'warn',
      titleKey: 'accelerator.healthCheck.extensionsTitle',
      detailKey: tarouStatus.sourceDir
        ? 'accelerator.healthCheck.extensionsTarouFailed'
        : 'accelerator.healthCheck.extensionsTarouMissing',
      fixActionId: 'open-tarou',
      fixLabelKey: 'accelerator.healthCheck.fixCheckTarou',
    }
  } else if (failedCustomExtCount > 0) {
    extensionsItem = {
      id: 'extensions',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.extensionsTitle',
      detailKey: 'accelerator.healthCheck.extensionsCustomFailed',
      detailParams: { count: failedCustomExtCount },
      fixActionId: 'open-extensions',
      fixLabelKey: 'accelerator.healthCheck.fixCheckExtensions',
    }
  } else if (failedUserscriptCount > 0) {
    extensionsItem = {
      id: 'extensions',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.extensionsTitle',
      detailKey: 'accelerator.healthCheck.extensionsUserscriptFailed',
      detailParams: { count: failedUserscriptCount },
      fixActionId: 'open-userscripts',
      fixLabelKey: 'accelerator.healthCheck.fixCheckUserscripts',
    }
  } else if (tarouStatus.loaded && tarouStatus.capabilityGaps.length > 0) {
    extensionsItem = {
      id: 'extensions',
      status: 'warn',
      titleKey: 'accelerator.healthCheck.extensionsTitle',
      detailKey: 'accelerator.healthCheck.extensionsCapabilityGap',
      detailParams: { count: tarouStatus.capabilityGaps.length },
      fixActionId: 'open-tarou',
      fixLabelKey: 'accelerator.healthCheck.fixCheckTarou',
    }
  } else {
    extensionsItem = {
      id: 'extensions',
      status: 'pass',
      titleKey: 'accelerator.healthCheck.extensionsTitle',
      detailKey: tarouStatus.loaded
        ? 'accelerator.healthCheck.extensionsHealthy'
        : 'accelerator.healthCheck.extensionsOptionalIdle',
    }
  }

  // 6. GPU hardware rendering status
  const gpuItem = evaluateGpuHealth({ gpuStatus, gpuStatusError })

  const items: HealthCheckItem[] = [
    engineItem,
    caItem,
    proxyItem,
    cacheDirItem,
    extensionsItem,
    gpuItem,
  ]
  let passCount = 0
  let pendingCount = 0
  let warnCount = 0
  let failCount = 0
  for (const item of items) {
    if (item.status === 'pass') passCount += 1
    else if (item.status === 'pending') pendingCount += 1
    else if (item.status === 'warn') warnCount += 1
    else failCount += 1
  }
  const overall: HealthCheckOverallStatus =
    failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass'

  return {
    items,
    passCount,
    pendingCount,
    warnCount,
    failCount,
    overall,
  }
}
