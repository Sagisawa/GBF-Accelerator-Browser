<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  ChevronDown,
  ChevronUp,
  Eraser,
  ExternalLink,
  FolderOpen,
  FolderUp,
  Gauge,
  Globe,
  HardDrive,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-vue-next'
import {
  useShellStore,
  type LatencyTestResult,
  type UpstreamCandidate,
} from '../stores/shellStore'
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiCompoundField from '../components/ui/UiCompoundField.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../components/ui/UiSettingRow.vue'

const store = useShellStore()

const upstreamInput = ref('')
const directMode = ref(false)
const enableRamCache = ref(true)
const ramCacheMaxMb = ref(256)
const enablePrefetch = ref(true)
const enableRamWarmup = ref(false)
const shimakazeMode = ref(false)
const verifyUpstreamTls = ref(true)
const showAdvanced = ref(false)
const saving = ref(false)

const cacheActionBusy = ref(false)
const confirmClearAll = ref(false)

const detectingUpstream = ref(false)
const detectedProxies = ref<UpstreamCandidate[]>([])
const detectProxyNote = ref<string | null>(null)

const testingLatency = ref(false)
const latencyResult = ref<LatencyTestResult | null>(null)

const RAM_LIMIT_OPTIONS = [
  { value: '128', label: '128M' },
  { value: '256', label: '256M' },
  { value: '512', label: '512M' },
  { value: '1024', label: '1024M' },
] as const

watch(
  () => store.goConfig,
  (cfg) => {
    if (!cfg) return
    upstreamInput.value = cfg.upstream_proxy ?? ''
    directMode.value = Boolean(cfg.direct_mode)
    enableRamCache.value = Boolean(cfg.enable_ram_cache)
    if (typeof cfg.ram_cache_max_mb === 'number' && Number.isFinite(cfg.ram_cache_max_mb) && cfg.ram_cache_max_mb > 0) {
      ramCacheMaxMb.value = cfg.ram_cache_max_mb
    }
    enablePrefetch.value = Boolean(cfg.enable_prefetch)
    enableRamWarmup.value = Boolean(cfg.enable_ram_warmup)
    shimakazeMode.value = Boolean(cfg.shimakaze_mode)
    verifyUpstreamTls.value = cfg.verify_upstream_tls !== false
  },
  { immediate: true },
)

const isConnected = computed(() => store.engineInfo.mode !== 'unavailable')
const isAttached = computed(() => store.engineInfo.mode === 'attached')

const engineModeLabel = computed(() => {
  if (store.engineInfo.mode === 'attached') return '已附着运行中实例'
  if (store.engineInfo.mode === 'spawned') return '托管 Sidecar'
  return '未连接'
})

const caTileTooltip = computed(() => {
  if (store.engineInfo.mode === 'spawned') {
    return '应用内证书钉扎已生效，无需向 Windows 系统安装根证书'
  }
  if (store.engineInfo.caFingerprint256) {
    return `SHA-256: ${store.engineInfo.caFingerprint256}`
  }
  return '尚未获取本地 CA 指纹'
})

const ramHits = computed(() => store.runtimeStatus?.requests?.ram_hits ?? 0)
const diskHits = computed(() => store.runtimeStatus?.requests?.disk_hits ?? 0)
const cacheMisses = computed(() => store.runtimeStatus?.requests?.cache_misses ?? 0)

const totalStaticReq = computed(() => ramHits.value + diskHits.value + cacheMisses.value)

const ramPct = computed(() =>
  totalStaticReq.value > 0 ? Math.round((ramHits.value / totalStaticReq.value) * 100) : 0,
)
const diskPct = computed(() =>
  totalStaticReq.value > 0 ? Math.round((diskHits.value / totalStaticReq.value) * 100) : 0,
)
const missPct = computed(() =>
  totalStaticReq.value > 0 ? Math.max(0, 100 - ramPct.value - diskPct.value) : 0,
)

const apiP50Text = computed(() => {
  const samples = store.runtimeStatus?.telemetry?.percentiles?.samples ?? 0
  const p50 = store.runtimeStatus?.telemetry?.percentiles?.p50_ms
  if (samples > 0 && typeof p50 === 'number' && Number.isFinite(p50)) {
    return `${Math.round(p50)} ms`
  }
  return '--'
})

const connReuseText = computed(() => {
  const total = store.runtimeStatus?.telemetry?.total_requests ?? 0
  const rate = store.runtimeStatus?.telemetry?.reuse_rate_percent
  if (total > 0 && typeof rate === 'number' && Number.isFinite(rate)) {
    return `${Math.round(rate)}%`
  }
  return '--'
})

const totalApisText = computed(() => {
  return (store.runtimeStatus?.requests?.total_apis ?? 0).toLocaleString()
})

const isAuditingCache = computed(() => Boolean(store.runtimeStatus?.is_auditing_cache))
const isSlimmingCache = computed(() => Boolean(store.runtimeStatus?.is_slimming_cache))
const isMaintenanceBusy = computed(() => isAuditingCache.value || isSlimmingCache.value)

const activeMaintenanceLabel = computed(() => {
  if (isAuditingCache.value) return '正在体检修复缓存...'
  if (isSlimmingCache.value) return '正在瘦身旧版缓存...'
  return '正在执行缓存维护...'
})

const ramLimitPresetValue = computed(() => {
  const current = String(ramCacheMaxMb.value)
  return RAM_LIMIT_OPTIONS.some((opt) => opt.value === current) ? current : ''
})

function onSelectRamPreset(value: string): void {
  const parsed = Number(value)
  if (Number.isFinite(parsed) && parsed > 0) {
    ramCacheMaxMb.value = parsed
  }
}

const latencyBadgeToneClass = computed(() => {
  const res = latencyResult.value
  if (!res || !res.ok || res.error) return 'text-sys-red'
  const warm = res.warm_mid_ms ?? res.cold_ms ?? 0
  if (warm <= 250) return 'text-sys-green'
  if (warm <= 600) return 'text-sys-amber'
  return 'text-sys-red'
})

async function runCacheAction(action: () => Promise<unknown>): Promise<void> {
  if (!isConnected.value || cacheActionBusy.value) return
  cacheActionBusy.value = true
  try {
    await action()
  } finally {
    cacheActionBusy.value = false
  }
}

async function confirmAndClearAll(): Promise<void> {
  confirmClearAll.value = false
  await runCacheAction(() => store.clearEngineCache(false))
}

async function handleDetectUpstream(): Promise<void> {
  if (!isConnected.value || detectingUpstream.value) return
  detectingUpstream.value = true
  detectProxyNote.value = null
  try {
    const res = await store.detectUpstreamProxies()
    detectedProxies.value = res.candidates
    if (!res.ok) {
      detectProxyNote.value = res.error ?? '探测本地代理失败'
      return
    }
    if (res.found && res.primary) {
      if (!directMode.value && !upstreamInput.value.trim()) {
        upstreamInput.value = res.primary
      }
    } else {
      detectProxyNote.value = '未检测到本地代理端口，可手动填写或使用 auto'
    }
  } finally {
    detectingUpstream.value = false
  }
}

async function handleTestLatency(): Promise<void> {
  if (!isConnected.value || testingLatency.value) return
  testingLatency.value = true
  try {
    const targetProxy = directMode.value ? 'direct' : upstreamInput.value.trim()
    latencyResult.value = await store.testUpstreamLatency(targetProxy || undefined)
  } finally {
    testingLatency.value = false
  }
}

async function saveNetworkConfig(): Promise<void> {
  saving.value = true
  try {
    await store.applyConfigPatch({
      upstream_proxy: upstreamInput.value.trim(),
      direct_mode: directMode.value,
      enable_ram_cache: enableRamCache.value,
      ram_cache_max_mb: ramCacheMaxMb.value,
      enable_prefetch: enablePrefetch.value,
      enable_ram_warmup: enableRamWarmup.value,
      shimakaze_mode: shimakazeMode.value,
      verify_upstream_tls: verifyUpstreamTls.value,
    })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="h-full flex flex-col gap-3 p-3 overflow-y-auto text-xs">
    <!-- Mini Cockpit Card -->
    <UiCard>
      <div class="flex items-center justify-between gap-2 pb-2.5 hairline-b">
        <div class="flex items-center gap-2.5 min-w-0">
          <div
            class="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-all duration-200"
            :class="
              isConnected
                ? 'bg-emerald-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_14px_-4px_rgba(16,185,129,0.55)]'
                : 'bg-slate-600 text-slate-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
            "
          >
            <Zap class="w-4 h-4 fill-current" />
          </div>
          <div class="min-w-0 flex flex-col gap-0.5">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-[13px] font-bold text-label-primary tracking-tight leading-none">
                Go 加速引擎
              </span>
              <UiBadge
                v-if="store.runtimeStatus?.version"
                variant="neutral"
                mono
              >
                v{{ store.runtimeStatus.version }}
              </UiBadge>
            </div>
            <div class="flex items-center gap-1.5">
              <UiBadge
                :variant="isConnected ? 'green' : 'red'"
                dot
                :pulse="isConnected"
              >
                {{ engineModeLabel }}
              </UiBadge>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-1 shrink-0">
          <UiButton
            v-if="isAttached"
            size="xs"
            variant="desktop"
            title="在默认浏览器中打开独立 GBF-Accelerator 控制台"
            @click="store.openEngineConsole()"
          >
            <template #icon><ExternalLink class="w-3 h-3 text-sys-blue" /></template>
            完整控制台
          </UiButton>
          <button
            type="button"
            class="w-7 h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer"
            title="刷新引擎状态"
            @click="store.refreshEngineState()"
          >
            <RefreshCw class="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <UiInsetPanel v-if="store.engineInfo.error" tone="rose" class="text-[11px] leading-relaxed">
        {{ store.engineInfo.error }}
      </UiInsetPanel>

      <div class="grid grid-cols-2 gap-2 text-[11px]">
        <UiInsetPanel>
          <div class="text-label-tertiary text-[10px]">代理 / 控制端口</div>
          <div class="font-mono tnum font-semibold mt-0.5 text-label-primary">
            :{{ store.engineInfo.proxyPort }} / :{{ store.engineInfo.controlPort }}
          </div>
        </UiInsetPanel>
        <UiInsetPanel :title="caTileTooltip">
          <div class="text-label-tertiary text-[10px]">会话 CA Pinning</div>
          <div
            class="flex items-center gap-1 mt-0.5 font-mono tnum font-semibold"
            :class="store.engineInfo.caFingerprint256 ? 'text-sys-green' : 'text-label-tertiary'"
          >
            <ShieldCheck class="w-3.5 h-3.5 shrink-0" />
            <span class="truncate">
              {{
                store.engineInfo.caFingerprint256
                  ? store.engineInfo.caFingerprint256.slice(0, 14) + '…'
                  : '未校验'
              }}
            </span>
          </div>
        </UiInsetPanel>
      </div>

      <!-- 3-Segment Stacked Cache Ratio Bar -->
      <UiInsetPanel class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-semibold text-label-secondary">静态资源命中率</span>
          <div class="flex items-baseline gap-2">
            <span class="text-xs font-mono tnum text-label-tertiary">
              RAM {{ store.runtimeStatus?.cache?.ram_mb ?? 0 }} MB
            </span>
            <span class="text-sm font-bold font-mono tnum text-sys-green">
              {{ store.hitRatePercent }}%
            </span>
          </div>
        </div>

        <div class="w-full h-2.5 bg-slate-500/15 rounded-full overflow-hidden flex shadow-inner">
          <div
            class="h-full bg-emerald-500 transition-all duration-300"
            :style="{ width: `${ramPct}%` }"
            :title="`RAM 命中: ${ramHits}`"
          />
          <div
            class="h-full bg-sky-500 transition-all duration-300"
            :style="{ width: `${diskPct}%` }"
            :title="`磁盘命中: ${diskHits}`"
          />
          <div
            class="h-full bg-amber-400/90 transition-all duration-300"
            :style="{ width: `${missPct}%` }"
            :title="`回源下载: ${cacheMisses}`"
          />
        </div>

        <div class="flex items-center justify-between text-[10px] text-label-tertiary font-mono tnum pt-0.5">
          <span class="flex items-center gap-1">
            <span class="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
            RAM {{ ramHits.toLocaleString() }}
          </span>
          <span class="flex items-center gap-1">
            <span class="w-2 h-2 rounded-full bg-sky-500 shrink-0" />
            磁盘 {{ diskHits.toLocaleString() }}
          </span>
          <span class="flex items-center gap-1">
            <span class="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
            下载 {{ cacheMisses.toLocaleString() }}
          </span>
        </div>
      </UiInsetPanel>

      <!-- Mini Telemetry Strip -->
      <div class="grid grid-cols-3 gap-1.5 text-[11px]">
        <UiInsetPanel class="px-2 py-1.5">
          <div class="text-label-tertiary text-[10px]">API P50</div>
          <div class="font-mono tnum font-semibold mt-0.5 text-label-primary truncate">
            {{ apiP50Text }}
          </div>
        </UiInsetPanel>
        <UiInsetPanel class="px-2 py-1.5">
          <div class="text-label-tertiary text-[10px]">连接复用</div>
          <div class="font-mono tnum font-semibold mt-0.5 text-label-primary truncate">
            {{ connReuseText }}
          </div>
        </UiInsetPanel>
        <UiInsetPanel class="px-2 py-1.5">
          <div class="text-label-tertiary text-[10px]">API 请求</div>
          <div class="font-mono tnum font-semibold mt-0.5 text-label-primary truncate">
            {{ totalApisText }}
          </div>
        </UiInsetPanel>
      </div>
    </UiCard>

    <!-- Cache Directory & Maintenance Card -->
    <UiCard>
      <UiCardHeader title="静态资源缓存与维护">
        <template #icon><HardDrive class="w-4 h-4 text-sys-blue" /></template>
        <template #badge>
          <UiBadge variant="neutral" mono>
            {{ store.engineInfo.cacheSource || 'runtime' }}
          </UiBadge>
        </template>
      </UiCardHeader>

      <UiInsetPanel class="font-mono text-[11px] text-label-primary break-all leading-relaxed">
        {{ store.runtimeStatus?.cache?.cache_dir || store.goConfig?.cache_dir || store.engineInfo.detectedCacheDir || '-' }}
      </UiInsetPanel>

      <div class="grid grid-cols-3 gap-1.5">
        <UiButton variant="desktop" :disabled="!isConnected" @click="store.pickAndApplyCacheDir()">
          <template #icon><FolderOpen class="w-3.5 h-3.5" /></template>
          选择目录
        </UiButton>
        <UiButton variant="desktop" :disabled="!isConnected" @click="store.detectAndApplyAcgPowerCache()">
          <template #icon><Search class="w-3.5 h-3.5" /></template>
          自动探测
        </UiButton>
        <UiButton variant="desktop" :disabled="!isConnected" @click="store.openCacheFolder()">
          <template #icon><FolderUp class="w-3.5 h-3.5" /></template>
          打开目录
        </UiButton>
      </div>

      <UiInsetPanel
        v-if="isMaintenanceBusy"
        tone="sky"
        class="flex items-center justify-between gap-2 text-[11px]"
      >
        <span class="truncate font-medium">{{ activeMaintenanceLabel }}</span>
        <UiButton size="xs" variant="desktop" @click="store.cancelEngineCacheTask()">
          取消
        </UiButton>
      </UiInsetPanel>

      <div class="grid grid-cols-2 gap-1.5">
        <UiButton
          variant="desktop"
          :disabled="!isConnected || isMaintenanceBusy || cacheActionBusy"
          @click="runCacheAction(() => store.clearEngineCache(true))"
        >
          <template #icon><Eraser class="w-3.5 h-3.5" /></template>
          清空内存
        </UiButton>
        <UiButton
          variant="desktop"
          :disabled="!isConnected || isMaintenanceBusy || cacheActionBusy"
          @click="runCacheAction(() => store.auditEngineCache())"
        >
          <template #icon><ShieldCheck class="w-3.5 h-3.5" /></template>
          体检修复
        </UiButton>
        <UiButton
          variant="desktop"
          :disabled="!isConnected || isMaintenanceBusy || cacheActionBusy"
          @click="runCacheAction(() => store.slimEngineCache(8))"
        >
          <template #icon><RefreshCw class="w-3.5 h-3.5" /></template>
          瘦身旧版
        </UiButton>
        <UiButton
          variant="desktop"
          :disabled="!isConnected || isMaintenanceBusy || cacheActionBusy"
          @click="confirmClearAll = true"
        >
          <template #icon><Trash2 class="w-3.5 h-3.5 text-sys-red" /></template>
          清空全部
        </UiButton>
      </div>

      <UiInsetPanel v-if="confirmClearAll" tone="rose" class="space-y-2 text-[11px]">
        <div class="leading-relaxed">
          将同时清空 RAM 热缓存与磁盘上的全部静态资源缓存，后续需要重新从游戏服务器下载。确认继续？
        </div>
        <div class="flex justify-end gap-1.5">
          <UiButton size="xs" variant="desktop" @click="confirmClearAll = false">
            取消
          </UiButton>
          <UiButton
            size="xs"
            variant="danger"
            :loading="cacheActionBusy"
            @click="confirmAndClearAll"
          >
            确认清空
          </UiButton>
        </div>
      </UiInsetPanel>
    </UiCard>

    <!-- Network & Acceleration Strategy Card -->
    <UiCard>
      <UiCardHeader title="上游代理与加速策略">
        <template #icon><Globe class="w-4 h-4 text-sys-blue" /></template>
      </UiCardHeader>

      <div class="flex flex-col gap-1.5">
        <span class="text-[11px] font-medium text-label-secondary">
          上游代理（如 socks5://127.0.0.1:7897 或 auto）
        </span>
        <UiCompoundField>
          <input
            v-model="upstreamInput"
            type="text"
            :disabled="directMode"
            placeholder="socks5://127.0.0.1:7897"
            class="flex-1 px-2 py-1 font-mono text-[11px]"
          />
        </UiCompoundField>

        <div class="grid grid-cols-2 gap-1.5">
          <UiButton
            size="xs"
            variant="desktop"
            :disabled="!isConnected"
            :loading="detectingUpstream"
            @click="handleDetectUpstream"
          >
            <template #icon><Search class="w-3 h-3" /></template>
            探测本地代理
          </UiButton>
          <UiButton
            size="xs"
            variant="desktop"
            :disabled="!isConnected"
            :loading="testingLatency"
            @click="handleTestLatency"
          >
            <template #icon><Gauge class="w-3 h-3" /></template>
            延迟测速
          </UiButton>
        </div>

        <div v-if="detectedProxies.length > 0" class="flex flex-wrap gap-1 pt-0.5">
          <button
            v-for="cand in detectedProxies"
            :key="cand.url"
            type="button"
            :disabled="directMode"
            class="px-2 py-0.5 rounded-full text-[10px] font-mono border border-hairline bg-slate-500/10 hover:bg-sky-500/15 hover:text-sys-blue text-label-secondary transition-colors cursor-pointer disabled:opacity-50"
            :title="cand.url"
            @click="upstreamInput = cand.url"
          >
            {{ cand.name ? `${cand.name}: ${cand.url}` : cand.url }}
          </button>
        </div>

        <div v-else-if="detectProxyNote" class="text-[10px] text-label-tertiary leading-relaxed">
          {{ detectProxyNote }}
        </div>

        <UiInsetPanel
          v-if="latencyResult"
          :tone="latencyResult.ok && !latencyResult.error ? 'neutral' : 'rose'"
          class="text-[11px] space-y-0.5"
        >
          <div class="text-label-tertiary text-[10px] truncate">
            {{ latencyResult.route_desc || '测速链路' }}
          </div>
          <div
            v-if="latencyResult.ok && !latencyResult.error"
            class="font-mono tnum font-semibold"
            :class="latencyBadgeToneClass"
          >
            冷 {{ Math.round(latencyResult.cold_ms ?? 0) }} ms · 热
            {{ Math.round(latencyResult.warm_mid_ms ?? latencyResult.warm_min_ms ?? 0) }} ms
          </div>
          <div v-else class="text-sys-red break-all">
            {{ latencyResult.error || '延迟测速失败' }}
          </div>
        </UiInsetPanel>
      </div>

      <div class="flex flex-col">
        <UiSettingRow
          v-model="directMode"
          label="直连模式 (Direct Mode)"
          description="绕过上游代理直接访问游戏服务器"
        />
        <UiSettingRow
          v-model="enableRamCache"
          label="启用 RAM SLRU 热缓存"
          description="高频静态资源驻留内存，零磁盘 I/O"
        >
          <div v-if="enableRamCache" class="pt-1 space-y-1.5">
            <div class="flex items-center justify-between text-[11px]">
              <span class="text-label-secondary">RAM 缓存上限</span>
              <span class="font-mono tnum font-semibold text-label-primary">
                {{ ramCacheMaxMb }} MB
              </span>
            </div>
            <UiSegmentedControl
              :model-value="ramLimitPresetValue"
              :options="RAM_LIMIT_OPTIONS"
              size="xs"
              @update:model-value="onSelectRamPreset"
            />
          </div>
        </UiSettingRow>
        <UiSettingRow
          v-model="enablePrefetch"
          label="启用后台静态资源预取 (Prefetch)"
          description="空闲时预加载常用脚本与贴图资源"
        />
      </div>

      <button
        type="button"
        class="flex items-center justify-between w-full px-2 py-1.5 rounded-lg text-[11px] font-medium text-label-secondary hover:text-label-primary hover:bg-slate-500/10 transition-colors cursor-pointer"
        @click="showAdvanced = !showAdvanced"
      >
        <span>高级策略</span>
        <ChevronUp v-if="showAdvanced" class="w-3.5 h-3.5" />
        <ChevronDown v-else class="w-3.5 h-3.5" />
      </button>

      <div v-if="showAdvanced" class="flex flex-col pl-1">
        <UiSettingRow
          v-model="enableRamWarmup"
          label="启动时热缓存预热"
          description="启动引擎后自动预加载近期高频资源进内存"
        />
        <UiSettingRow
          v-model="shimakazeMode"
          label="岛风 Go 兼容模式"
          description="仅当上游走岛风 Go 且需兼容其特定证书校验行为时开启"
        />
        <UiSettingRow
          v-model="verifyUpstreamTls"
          label="校验上游 TLS 证书"
          description="默认开启，保护回源链路真实性"
        />
      </div>

      <UiButton
        variant="primary"
        size="md"
        class="w-full"
        :loading="saving"
        :disabled="!isConnected"
        @click="saveNetworkConfig"
      >
        {{ saving ? '应用中...' : '保存并应用配置' }}
      </UiButton>

      <UiInsetPanel v-if="store.statusMessage" tone="sky" class="text-[11px]">
        {{ store.statusMessage }}
      </UiInsetPanel>
    </UiCard>

    <!-- Live Engine Logs -->
    <UiCard class="min-h-[170px] flex-1">
      <UiCardHeader title="实时引擎日志">
        <template #icon><Terminal class="w-4 h-4 text-label-secondary" /></template>
        <template #badge>
          <div class="flex items-center gap-1">
            <UiButton
              size="xs"
              variant="ghost"
              :disabled="store.logs.length === 0"
              @click="store.clearLogView()"
            >
              清屏
            </UiButton>
            <UiBadge variant="blue" mono>SSE</UiBadge>
          </div>
        </template>
      </UiCardHeader>

      <UiInsetPanel class="flex-1 min-h-[110px] overflow-y-auto font-mono text-[10px] leading-relaxed space-y-1">
        <div v-if="store.logs.length === 0" class="text-label-tertiary py-3 text-center">
          暂无实时日志...
        </div>
        <div
          v-for="(item, idx) in store.logs.slice(-50)"
          :key="idx"
          class="break-all flex items-start gap-1.5"
        >
          <span v-if="item.time" class="text-label-tertiary tnum shrink-0">[{{ item.time }}]</span>
          <span
            v-if="item.level"
            class="px-1 rounded text-[9px] font-semibold shrink-0"
            :class="
              item.level === 'ERROR'
                ? 'bg-sys-redBg text-sys-red'
                : item.level === 'WARN'
                  ? 'bg-sys-amberBg text-sys-amber'
                  : 'bg-sys-blueBg text-sys-blue'
            "
          >
            {{ item.level }}
          </span>
          <span
            :class="
              item.level === 'ERROR'
                ? 'text-sys-red'
                : item.level === 'WARN'
                  ? 'text-sys-amber'
                  : 'text-label-secondary'
            "
          >
            {{ item.msg || item.message || item.raw || JSON.stringify(item) }}
          </span>
        </div>
      </UiInsetPanel>
    </UiCard>
  </div>
</template>
