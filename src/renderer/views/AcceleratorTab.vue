<script setup lang="ts">
import { ref, watch } from 'vue'
import { ExternalLink, FolderOpen, Puzzle, RefreshCw, Search, ShieldCheck, Zap } from 'lucide-vue-next'
import { useShellStore } from '../stores/shellStore'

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
    <!-- Tarou Extension Compatibility Host Card -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 font-semibold text-slate-100">
          <Puzzle class="w-4 h-4 text-sky-400" />
          <span>太郎插件兼容宿主 (MV3)</span>
        </div>
        <span
          class="px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0"
          :class="
            store.tarouStatus.loaded
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
              : 'bg-slate-800 text-slate-400 border border-slate-700'
          "
        >
          {{
            store.tarouStatus.loaded
              ? `已挂载 v${store.tarouStatus.version ?? '?'}`
              : store.tarouStatus.enabled
                ? '未加载'
                : '已禁用'
          }}
        </span>
      </div>

      <div v-if="store.tarouStatus.error" class="text-rose-300 bg-rose-950/50 border border-rose-800/60 rounded p-2">
        {{ store.tarouStatus.error }}
      </div>

      <div class="bg-slate-950/80 border border-slate-800 rounded px-2 py-1.5 font-mono text-[11px] text-slate-200 break-all">
        {{ store.tarouStatus.sourceDir || '未探测到 Tarou 解包目录' }}
      </div>

      <div class="flex items-center gap-2">
        <button
          type="button"
          class="flex-1 py-1.5 px-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          @click="store.selectTarouDir()"
        >
          <FolderOpen class="w-3.5 h-3.5" />
          <span>选择目录</span>
        </button>
        <button
          type="button"
          class="py-1.5 px-2.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center gap-1 transition-colors cursor-pointer"
          @click="store.reloadTarou()"
        >
          <RefreshCw class="w-3.5 h-3.5" />
          <span>重载</span>
        </button>
        <label class="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none px-1">
          <input
            type="checkbox"
            :checked="store.tarouStatus.enabled"
            class="accent-sky-500"
            @change="store.setTarouEnabled(($event.target as HTMLInputElement).checked)"
          />
          <span>启用</span>
        </label>
      </div>

      <div v-if="store.tarouStatus.loaded" class="grid grid-cols-3 gap-1.5 pt-0.5">
        <button
          type="button"
          class="py-1 px-1.5 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-200 flex items-center justify-center gap-1 text-[11px] cursor-pointer"
          @click="store.openTarouView('WindowPanel')"
        >
          <ExternalLink class="w-3 h-3" />
          <span>独立战斗窗</span>
        </button>
        <button
          type="button"
          class="py-1 px-1.5 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-200 flex items-center justify-center gap-1 text-[11px] cursor-pointer"
          @click="store.openTarouView('ArtifactBox')"
        >
          <ExternalLink class="w-3 h-3" />
          <span>神器箱</span>
        </button>
        <button
          type="button"
          class="py-1 px-1.5 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-200 flex items-center justify-center gap-1 text-[11px] cursor-pointer"
          @click="store.openTarouView('options')"
        >
          <ExternalLink class="w-3 h-3" />
          <span>插件设置</span>
        </button>
      </div>
    </section>

    <!-- Engine Connection Card -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-1.5 font-semibold text-slate-100">
          <Zap class="w-4 h-4 text-sky-400" />
          <span>Go 加速引擎状态</span>
        </div>
        <span
          class="px-2 py-0.5 rounded-full text-[11px] font-medium"
          :class="
            store.engineInfo.mode === 'unavailable'
              ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
              : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
          "
        >
          {{
            store.engineInfo.mode === 'attached'
              ? '已附着运行中实例'
              : store.engineInfo.mode === 'spawned'
                ? '托管 Sidecar'
                : '未连接'
          }}
        </span>
      </div>

      <div v-if="store.engineInfo.error" class="text-rose-300 bg-rose-950/50 border border-rose-800/60 rounded p-2">
        {{ store.engineInfo.error }}
      </div>

      <div class="grid grid-cols-2 gap-2 text-[11px] text-slate-300">
        <div class="bg-slate-950/60 rounded p-2 border border-slate-800/60">
          <div class="text-slate-500">代理 / 控制端口</div>
          <div class="font-mono mt-0.5 text-slate-100">
            {{ store.engineInfo.proxyPort }} / {{ store.engineInfo.controlPort }}
          </div>
        </div>
        <div class="bg-slate-950/60 rounded p-2 border border-slate-800/60">
          <div class="text-slate-500">会话 CA Pinning</div>
          <div class="flex items-center gap-1 mt-0.5 font-mono text-emerald-300">
            <ShieldCheck class="w-3.5 h-3.5 shrink-0" />
            <span class="truncate">
              {{
                store.engineInfo.caFingerprint256
                  ? store.engineInfo.caFingerprint256.slice(0, 14) + '…'
                  : '未校验'
              }}
            </span>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-3 gap-2 text-[11px]">
        <div class="bg-slate-950/60 rounded p-2 border border-slate-800/60">
          <div class="text-slate-500">静态命中率</div>
          <div class="text-sm font-semibold text-sky-300 mt-0.5">{{ store.hitRatePercent }}%</div>
        </div>
        <div class="bg-slate-950/60 rounded p-2 border border-slate-800/60">
          <div class="text-slate-500">RAM / 磁盘命中</div>
          <div class="font-mono text-slate-100 mt-0.5">
            {{ store.runtimeStatus?.requests?.ram_hits ?? 0 }} /
            {{ store.runtimeStatus?.requests?.disk_hits ?? 0 }}
          </div>
        </div>
        <div class="bg-slate-950/60 rounded p-2 border border-slate-800/60">
          <div class="text-slate-500">RAM 缓存占用</div>
          <div class="font-mono text-slate-100 mt-0.5">
            {{ store.runtimeStatus?.cache?.ram_mb ?? 0 }} MB
          </div>
        </div>
      </div>
    </section>

    <!-- Cache Directory Card -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2">
      <div class="flex items-center justify-between">
        <span class="font-semibold text-slate-100">静态资源缓存目录</span>
        <span class="text-[10px] text-slate-500 font-mono truncate max-w-[160px]" :title="store.engineInfo.cacheSource">
          {{ store.engineInfo.cacheSource || 'runtime' }}
        </span>
      </div>
      <div class="bg-slate-950/80 border border-slate-800 rounded px-2 py-1.5 font-mono text-[11px] text-slate-200 break-all">
        {{ store.runtimeStatus?.cache?.cache_dir || store.goConfig?.cache_dir || store.engineInfo.detectedCacheDir || '-' }}
      </div>
      <div class="flex gap-2">
        <button
          type="button"
          class="flex-1 py-1.5 px-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          @click="store.pickAndApplyCacheDir()"
        >
          <FolderOpen class="w-3.5 h-3.5" />
          <span>选择目录</span>
        </button>
        <button
          type="button"
          class="py-1.5 px-2.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center gap-1 transition-colors cursor-pointer"
          @click="store.detectAndApplyAcgPowerCache()"
        >
          <Search class="w-3.5 h-3.5" />
          <span>自动探测</span>
        </button>
      </div>
    </section>

    <!-- Network & Cache Settings -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2.5">
      <div class="flex items-center justify-between">
        <span class="font-semibold text-slate-100">上游代理与加速策略</span>
        <button
          type="button"
          class="text-slate-400 hover:text-slate-200 p-1 rounded cursor-pointer"
          title="刷新状态"
          @click="store.refreshEngineState()"
        >
          <RefreshCw class="w-3.5 h-3.5" />
        </button>
      </div>

      <label class="flex flex-col gap-1">
        <span class="text-[11px] text-slate-400">上游代理 (如 socks5://127.0.0.1:7897 或 auto)</span>
        <input
          v-model="upstreamInput"
          type="text"
          placeholder="socks5://127.0.0.1:7897"
          class="bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-slate-100 font-mono text-[11px] focus:outline-none focus:border-sky-500"
        />
      </label>

      <div class="flex flex-col gap-1.5 text-[11px] text-slate-300">
        <label class="flex items-center justify-between cursor-pointer">
          <span>直连模式 (Direct Mode)</span>
          <input v-model="directMode" type="checkbox" class="accent-sky-500" />
        </label>
        <label class="flex items-center justify-between cursor-pointer">
          <span>启用 RAM SLRU 热缓存</span>
          <input v-model="enableRamCache" type="checkbox" class="accent-sky-500" />
        </label>
        <label class="flex items-center justify-between cursor-pointer">
          <span>启用后台静态资源预取 (Prefetch)</span>
          <input v-model="enablePrefetch" type="checkbox" class="accent-sky-500" />
        </label>
      </div>

      <button
        type="button"
        :disabled="saving"
        class="w-full py-1.5 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-medium transition-colors cursor-pointer"
        @click="saveNetworkConfig"
      >
        {{ saving ? '应用中...' : '保存并应用配置' }}
      </button>

      <div v-if="store.statusMessage" class="text-[11px] text-sky-300 bg-sky-950/40 border border-sky-800/50 rounded px-2 py-1">
        {{ store.statusMessage }}
      </div>
    </section>

    <!-- Live Engine Logs -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-2.5 flex flex-col gap-1.5 min-h-[160px] flex-1">
      <div class="text-[11px] font-semibold text-slate-300">实时引擎日志 (SSE)</div>
      <div class="flex-1 overflow-y-auto bg-slate-950/90 border border-slate-800/80 rounded p-2 font-mono text-[10px] leading-relaxed space-y-1">
        <div v-if="store.logs.length === 0" class="text-slate-600">暂无日志...</div>
        <div
          v-for="(item, idx) in store.logs.slice(-50)"
          :key="idx"
          class="break-all"
          :class="
            item.level === 'ERROR'
              ? 'text-rose-300'
              : item.level === 'WARN'
                ? 'text-amber-300'
                : 'text-slate-300'
          "
        >
          <span v-if="item.time" class="text-slate-500">[{{ item.time }}] </span>
          <span>{{ item.msg || item.message || item.raw || JSON.stringify(item) }}</span>
        </div>
      </div>
    </section>
  </div>
</template>
