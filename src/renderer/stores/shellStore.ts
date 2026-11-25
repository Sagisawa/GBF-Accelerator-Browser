import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type {
  AspectMode,
  CapturedPacketEvent,
  EngineInfo,
  LayoutState,
  LogEntry,
  RecorderStatus,
} from '@shared/types'

export interface GoRuntimeStatus {
  version?: string
  proxy_running?: boolean
  listen_port?: number
  control_port?: number
  upstream_proxy?: string
  direct_mode?: boolean
  uptime_seconds?: number
  requests?: {
    total_apis?: number
    total_assets?: number
    total_hits?: number
    ram_hits?: number
    disk_hits?: number
    cache_misses?: number
    prefetch_requests?: number
    prefetch_reused?: number
    api_retries?: number
  }
  cache?: {
    ram_items?: number
    ram_mb?: number
    cache_dir?: string
  }
  last_error?: string
}

export interface GoConfig {
  upstream_proxy: string
  direct_mode: boolean
  cache_dir: string
  enable_ram_cache: boolean
  ram_cache_max_mb: number
  enable_prefetch: boolean
  shimakaze_mode: boolean
  verify_upstream_tls: boolean
}

export const useShellStore = defineStore('shell', () => {
  const engineInfo = ref<EngineInfo>({
    mode: 'unavailable',
    proxyPort: 8124,
    controlPort: 8125,
    binaryPath: null,
    baseDir: '',
    detectedCacheDir: '',
    cacheSource: '',
    caFingerprint256: null,
    error: null,
  })
  const runtimeStatus = ref<GoRuntimeStatus | null>(null)
  const goConfig = ref<GoConfig | null>(null)
  const logs = ref<LogEntry[]>([])

  const layout = ref<LayoutState>({
    rightWidth: 380,
    aspectMode: 'fill',
    isMuted: false,
    isDevToolsOpen: false,
    currentUrl: 'https://game.granbluefantasy.jp/',
  })

  const recorder = ref<RecorderStatus>({
    recording: false,
    sessionDir: null,
    httpCount: 0,
    wsCount: 0,
    recentEvents: [],
    snifferAttached: false,
    snifferError: null,
  })

  const activeTab = ref<'accelerator' | 'recorder' | 'battle'>('accelerator')
  const isDraggingSplitter = ref(false)
  const statusMessage = ref<string | null>(null)

  const hitRatePercent = computed(() => {
    const req = runtimeStatus.value?.requests
    if (!req) return '0.0'
    const hits = req.total_hits ?? 0
    const misses = req.cache_misses ?? 0
    const total = hits + misses
    if (total <= 0) return '0.0'
    return ((hits / total) * 100).toFixed(1)
  })

  let initialized = false
  let pollTimer: number | null = null
  const unsubs: Array<() => void> = []

  async function init(): Promise<void> {
    if (initialized) return
    initialized = true

    const api = window.gbfShell
    const [info, layoutState, recStatus] = await Promise.all([
      api.getEngineInfo(),
      api.getLayoutState(),
      api.getRecorderStatus(),
    ])
    engineInfo.value = info
    layout.value = layoutState
    recorder.value = recStatus

    await refreshEngineState()

    unsubs.push(
      api.onSseStatus((payload) => {
        runtimeStatus.value = payload as GoRuntimeStatus
      }),
      api.onSseLog((entry) => {
        logs.value.push(entry)
        if (logs.value.length > 150) {
          logs.value.splice(0, logs.value.length - 150)
        }
      }),
      api.onGameStateChanged((nextLayout) => {
        layout.value = nextLayout
      }),
      api.onRecorderEvent((evt: CapturedPacketEvent) => {
        recorder.value.recentEvents.unshift(evt)
        if (recorder.value.recentEvents.length > 120) {
          recorder.value.recentEvents.length = 120
        }
        if (recorder.value.recording) {
          if (evt.kind === 'http') recorder.value.httpCount += 1
          else recorder.value.wsCount += 1
        }
      }),
    )

    pollTimer = window.setInterval(() => {
      void refreshStatusOnly()
    }, 3000)
  }

  function dispose(): void {
    for (const u of unsubs) u()
    unsubs.length = 0
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    initialized = false
  }

  async function refreshStatusOnly(): Promise<void> {
    const api = window.gbfShell
    const [statusResp, recResp] = await Promise.all([
      api.controlRequest<GoRuntimeStatus>({ method: 'GET', path: '/api/status' }),
      api.getRecorderStatus(),
    ])
    if (statusResp.ok && statusResp.data) {
      runtimeStatus.value = statusResp.data
    }
    recorder.value.snifferAttached = recResp.snifferAttached
    recorder.value.snifferError = recResp.snifferError
  }

  async function refreshEngineState(): Promise<void> {
    const api = window.gbfShell
    engineInfo.value = await api.getEngineInfo()
    if (engineInfo.value.mode === 'unavailable') return

    const [statusResp, cfgResp, logsResp] = await Promise.all([
      api.controlRequest<GoRuntimeStatus>({ method: 'GET', path: '/api/status' }),
      api.controlRequest<{ ok?: boolean; config?: GoConfig }>({ method: 'GET', path: '/api/config' }),
      api.controlRequest<{ ok?: boolean; logs?: LogEntry[] }>({ method: 'GET', path: '/api/logs' }),
    ])
    if (statusResp.ok && statusResp.data) {
      runtimeStatus.value = statusResp.data
    }
    if (cfgResp.ok && cfgResp.data?.config) {
      goConfig.value = cfgResp.data.config
    }
    if (logsResp.ok && Array.isArray(logsResp.data?.logs)) {
      logs.value = logsResp.data.logs.slice(-150)
    }
  }

  async function applyConfigPatch(patch: Partial<GoConfig>): Promise<boolean> {
    statusMessage.value = null
    const resp = await window.gbfShell.controlRequest<{ ok?: boolean; error?: string; message?: string }>({
      method: 'POST',
      path: '/api/config/apply',
      body: patch,
    })
    if (!resp.ok) {
      statusMessage.value = resp.data?.message ?? resp.data?.error ?? resp.error ?? '配置应用失败'
      return false
    }
    statusMessage.value = '配置已保存并生效'
    await refreshEngineState()
    return true
  }

  async function pickAndApplyCacheDir(): Promise<void> {
    const sel = await window.gbfShell.selectCacheDir()
    if (sel.canceled || !sel.path) return
    await applyConfigPatch({ cache_dir: sel.path })
  }

  async function detectAndApplyAcgPowerCache(): Promise<void> {
    statusMessage.value = null
    const resp = await window.gbfShell.controlRequest<{ found?: boolean; path?: string }>({
      method: 'POST',
      path: '/api/cache/detect-acgpower',
    })
    if (resp.ok && resp.data?.found && resp.data.path) {
      await applyConfigPatch({ cache_dir: resp.data.path })
    } else {
      statusMessage.value = '未在标准位置检测到 ACGPower 缓存目录'
    }
  }

  async function setRightWidthAsync(width: number): Promise<void> {
    layout.value = await window.gbfShell.setRightWidth(width)
  }

  async function setAspectMode(mode: AspectMode): Promise<void> {
    layout.value = await window.gbfShell.setAspectMode(mode)
  }

  async function openRecorderDir(): Promise<void> {
    await window.gbfShell.openRecorderDir()
  }

  async function toggleMute(): Promise<void> {
    layout.value = await window.gbfShell.toggleMute()
  }

  async function toggleDevTools(): Promise<void> {
    layout.value = await window.gbfShell.toggleDevTools()
  }

  async function toggleRecording(): Promise<void> {
    if (recorder.value.recording) {
      recorder.value = await window.gbfShell.stopRecording()
    } else {
      recorder.value = await window.gbfShell.startRecording()
    }
  }

  async function clearRecorder(): Promise<void> {
    recorder.value = await window.gbfShell.clearRecorder()
  }

  return {
    engineInfo,
    runtimeStatus,
    goConfig,
    logs,
    layout,
    recorder,
    activeTab,
    isDraggingSplitter,
    statusMessage,
    hitRatePercent,
    init,
    dispose,
    refreshEngineState,
    applyConfigPatch,
    pickAndApplyCacheDir,
    detectAndApplyAcgPowerCache,
    setRightWidthAsync,
    setAspectMode,
    openRecorderDir,
    toggleMute,
    toggleDevTools,
    toggleRecording,
    clearRecorder,
  }
})
