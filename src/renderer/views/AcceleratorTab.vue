<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  ExternalLink,
  FolderOpen,
  Globe,
  HardDrive,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-vue-next'
import { useShellStore } from '../stores/shellStore'
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiCompoundField from '../components/ui/UiCompoundField.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiSettingRow from '../components/ui/UiSettingRow.vue'

const store = useShellStore()

const upstreamInput = ref('')
const directMode = ref(false)
const enableRamCache = ref(true)
const enablePrefetch = ref(true)
const saving = ref(false)

watch(
  () => store.goConfig,
  (cfg) => {
    if (!cfg) return
    upstreamInput.value = cfg.upstream_proxy ?? ''
    directMode.value = Boolean(cfg.direct_mode)
    enableRamCache.value = Boolean(cfg.enable_ram_cache)
    enablePrefetch.value = Boolean(cfg.enable_prefetch)
  },
  { immediate: true },
)

const isConnected = computed(() => store.engineInfo.mode !== 'unavailable')

const engineModeLabel = computed(() => {
  if (store.engineInfo.mode === 'attached') return '已附着运行中实例'
  if (store.engineInfo.mode === 'spawned') return '托管 Sidecar'
  return '未连接'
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

async function saveNetworkConfig(): Promise<void> {
  saving.value = true
  try {
    await store.applyConfigPatch({
      upstream_proxy: upstreamInput.value.trim(),
      direct_mode: directMode.value,
      enable_ram_cache: enableRamCache.value,
      enable_prefetch: enablePrefetch.value,
    })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="h-full flex flex-col gap-3 p-3 overflow-y-auto text-xs">
    <!-- Mini Cockpit Card (aligned with GBF-Accelerator HeaderCockpit & TelemetryPanel) -->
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
            size="xs"
            variant="desktop"
            :disabled="!isConnected"
            title="在默认浏览器中打开 GBF-Accelerator 完整控制台"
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
        <UiInsetPanel>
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

      <!-- 3-Segment Stacked Cache Ratio Bar (mirrors GBF-Accelerator TelemetryPanel) -->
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
    </UiCard>

    <!-- Cache Directory Card -->
    <UiCard>
      <UiCardHeader title="静态资源缓存目录">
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

      <div class="flex gap-2">
        <UiButton class="flex-1" variant="desktop" @click="store.pickAndApplyCacheDir()">
          <template #icon><FolderOpen class="w-3.5 h-3.5" /></template>
          选择目录
        </UiButton>
        <UiButton variant="desktop" @click="store.detectAndApplyAcgPowerCache()">
          <template #icon><Search class="w-3.5 h-3.5" /></template>
          自动探测
        </UiButton>
      </div>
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
        />
        <UiSettingRow
          v-model="enablePrefetch"
          label="启用后台静态资源预取 (Prefetch)"
          description="空闲时预加载常用脚本与贴图资源"
        />
      </div>

      <UiButton
        variant="primary"
        size="md"
        class="w-full"
        :loading="saving"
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
        <template #badge><UiBadge variant="blue" mono>SSE</UiBadge></template>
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
