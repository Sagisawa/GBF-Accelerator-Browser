<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  CheckCircle2,
  FolderOpen,
  Globe,
  HardDrive,
  Puzzle,
  Search,
  Sparkles,
  Zap,
} from 'lucide-vue-next'
import { useShellStore } from '../stores/shellStore'

const store = useShellStore()

type ProxyModeChoice = 'auto' | 'direct' | 'custom'

const proxyMode = ref<ProxyModeChoice>('auto')
const customProxy = ref('')
const finishing = ref(false)
const proxyFeedback = ref<string | null>(null)

watch(
  () => store.goConfig,
  (cfg) => {
    if (!cfg) return
    if (cfg.direct_mode) {
      proxyMode.value = 'direct'
    } else if (!cfg.upstream_proxy || cfg.upstream_proxy.trim().toLowerCase() === 'auto') {
      proxyMode.value = 'auto'
    } else {
      proxyMode.value = 'custom'
      customProxy.value = cfg.upstream_proxy
    }
  },
  { immediate: true },
)

const engineStatusLabel = computed(() => {
  switch (store.engineInfo.mode) {
    case 'attached':
      return '已连接运行中引擎'
    case 'spawned':
      return '托管引擎运行中'
    default:
      return '未连接'
  }
})

const cacheDisplayPath = computed(
  () =>
    store.runtimeStatus?.cache?.cache_dir ||
    store.goConfig?.cache_dir ||
    store.engineInfo.detectedCacheDir ||
    '暂未检测到本地缓存目录（将使用默认目录）',
)

const tarouSourceLabel = computed(() => {
  const src = store.tarouStatus.sourceSource
  if (!src || src === 'not-found') return '自动扫描未找到'
  if (src === 'saved-config') return '已保存目录'
  if (src === 'default-drive-d') return 'D:\\Chrome-Extension-Tarou'
  if (src === 'bundled-extensions') return '内置 extensions/tarou'
  if (src.startsWith('scan:')) return `${src.slice(5)}:\\Chrome-Extension-Tarou`
  return src
})

async function saveProxySettingsIfNeeded(): Promise<boolean> {
  if (store.engineInfo.mode === 'unavailable') return true
  const targetDirect = proxyMode.value === 'direct'
  const targetUpstream =
    proxyMode.value === 'auto'
      ? 'auto'
      : proxyMode.value === 'custom'
        ? customProxy.value.trim()
        : ''

  if (proxyMode.value === 'custom' && !targetUpstream) {
    proxyFeedback.value = '请输入自定义上游代理地址（如 socks5://127.0.0.1:7897）'
    return false
  }

  const currentCfg = store.goConfig
  if (
    currentCfg &&
    Boolean(currentCfg.direct_mode) === targetDirect &&
    (currentCfg.upstream_proxy ?? '') === targetUpstream
  ) {
    return true
  }

  proxyFeedback.value = null
  const ok = await store.applyConfigPatch({
    direct_mode: targetDirect,
    upstream_proxy: targetUpstream,
  })
  if (!ok) {
    proxyFeedback.value = store.statusMessage || '代理设置保存失败'
  }
  return ok
}

async function finishOnboarding(): Promise<void> {
  if (finishing.value) return
  finishing.value = true
  proxyFeedback.value = null
  try {
    const ok = await saveProxySettingsIfNeeded()
    if (!ok) return
    await store.completeOnboarding(true)
  } finally {
    finishing.value = false
  }
}

async function skipTarouAndEnter(): Promise<void> {
  if (finishing.value) return
  finishing.value = true
  try {
    if (store.tarouStatus.enabled && !store.tarouStatus.loaded) {
      await store.setTarouEnabled(false)
    }
    await store.completeOnboarding(true)
  } finally {
    finishing.value = false
  }
}

async function skipOnboardingOnly(): Promise<void> {
  if (finishing.value) return
  finishing.value = true
  try {
    await store.completeOnboarding(true)
  } finally {
    finishing.value = false
  }
}
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-[#060910]/92 backdrop-blur-sm p-4"
  >
    <div
      class="w-full max-w-[600px] max-h-[calc(100vh-32px)] overflow-y-auto rounded-xl bg-[#0f1623] border border-slate-700/80 shadow-2xl p-5 flex flex-col gap-4 text-xs"
    >
      <!-- Header -->
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-2.5">
          <div
            class="w-9 h-9 rounded-lg bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400 shrink-0"
          >
            <Sparkles class="w-5 h-5" />
          </div>
          <div>
            <h1 class="text-sm font-semibold text-slate-100">欢迎使用 GBF Dedicated Browser</h1>
            <p class="text-[11px] text-slate-400 mt-0.5">
              首次启动快速确认：加速缓存、上游网络与太郎扩展（零页面注入，随时可在设置中重开）
            </p>
          </div>
        </div>
        <button
          type="button"
          :disabled="finishing"
          class="text-[11px] text-slate-400 hover:text-slate-200 px-2 py-1 rounded hover:bg-slate-800/80 transition-colors cursor-pointer shrink-0"
          @click="skipOnboardingOnly"
        >
          跳过
        </button>
      </div>

      <!-- 1. Go Engine, Cache & Upstream Proxy -->
      <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3.5 flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 font-semibold text-slate-100">
            <Zap class="w-4 h-4 text-sky-400" />
            <span>1. Go 加速引擎与静态资源缓存</span>
          </div>
          <span
            class="px-2 py-0.5 rounded-full text-[11px] font-medium"
            :class="
              store.engineInfo.mode === 'unavailable'
                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
            "
          >
            {{ engineStatusLabel }}
          </span>
        </div>

        <div
          v-if="store.engineInfo.error"
          class="text-[11px] text-rose-300 bg-rose-950/50 border border-rose-800/60 rounded px-2.5 py-1.5"
        >
          {{ store.engineInfo.error }}
        </div>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between text-[11px] text-slate-400">
            <span class="flex items-center gap-1">
              <HardDrive class="w-3.5 h-3.5 text-slate-400" />
              <span>静态资源缓存目录</span>
            </span>
            <span v-if="store.engineInfo.cacheSource" class="font-mono text-[10px] text-slate-500">
              来源: {{ store.engineInfo.cacheSource }}
            </span>
          </div>
          <div
            class="bg-slate-950/85 border border-slate-800 rounded px-2.5 py-1.5 font-mono text-[11px] text-slate-200 break-all"
          >
            {{ cacheDisplayPath }}
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="py-1.5 px-2.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 flex items-center gap-1.5 text-[11px] transition-colors cursor-pointer"
              @click="store.pickAndApplyCacheDir()"
            >
              <FolderOpen class="w-3.5 h-3.5" />
              <span>选择缓存目录</span>
            </button>
            <button
              type="button"
              class="py-1.5 px-2.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1.5 text-[11px] transition-colors cursor-pointer"
              @click="store.detectAndApplyAcgPowerCache()"
            >
              <Search class="w-3.5 h-3.5" />
              <span>探测 ACGPower 缓存</span>
            </button>
          </div>
        </div>

        <div class="border-t border-slate-800/80 pt-2.5 flex flex-col gap-2">
          <div class="flex items-center gap-1.5 text-[11px] text-slate-300 font-medium">
            <Globe class="w-3.5 h-3.5 text-sky-400" />
            <span>上游代理模式</span>
          </div>
          <div class="grid grid-cols-3 gap-1.5 text-[11px]">
            <button
              type="button"
              class="py-1.5 px-2 rounded border transition-colors cursor-pointer"
              :class="
                proxyMode === 'auto'
                  ? 'bg-sky-600/20 border-sky-500/50 text-sky-200 font-medium'
                  : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200'
              "
              @click="proxyMode = 'auto'"
            >
              自动 (auto)
            </button>
            <button
              type="button"
              class="py-1.5 px-2 rounded border transition-colors cursor-pointer"
              :class="
                proxyMode === 'direct'
                  ? 'bg-sky-600/20 border-sky-500/50 text-sky-200 font-medium'
                  : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200'
              "
              @click="proxyMode = 'direct'"
            >
              直连模式
            </button>
            <button
              type="button"
              class="py-1.5 px-2 rounded border transition-colors cursor-pointer"
              :class="
                proxyMode === 'custom'
                  ? 'bg-sky-600/20 border-sky-500/50 text-sky-200 font-medium'
                  : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200'
              "
              @click="proxyMode = 'custom'"
            >
              自定义代理
            </button>
          </div>
          <input
            v-if="proxyMode === 'custom'"
            v-model="customProxy"
            type="text"
            placeholder="socks5://127.0.0.1:7897 或 http://127.0.0.1:7890"
            class="bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-slate-100 font-mono text-[11px] focus:outline-none focus:border-sky-500"
          />
          <div
            v-if="proxyFeedback"
            class="text-[11px] text-rose-300 bg-rose-950/50 border border-rose-800/60 rounded px-2.5 py-1.5"
          >
            {{ proxyFeedback }}
          </div>
        </div>
      </section>

      <!-- 2. Tarou Extension Host Status -->
      <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3.5 flex flex-col gap-2.5">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 font-semibold text-slate-100">
            <Puzzle class="w-4 h-4 text-sky-400" />
            <span>2. 太郎助手扩展 (MV3 原生兼容宿主)</span>
          </div>
          <span
            class="px-2 py-0.5 rounded-full text-[11px] font-medium"
            :class="
              store.tarouStatus.loaded
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
            "
          >
            {{
              store.tarouStatus.loaded
                ? `已挂载 v${store.tarouStatus.version ?? '?'}`
                : '未检测到 Tarou 解包目录'
            }}
          </span>
        </div>

        <template v-if="store.tarouStatus.loaded">
          <div
            class="flex items-center gap-2 text-[11px] text-emerald-200 bg-emerald-950/30 border border-emerald-800/40 rounded px-2.5 py-2"
          >
            <CheckCircle2 class="w-4 h-4 text-emerald-400 shrink-0" />
            <div class="min-w-0">
              <div class="font-medium">
                已自动加载 {{ store.tarouStatus.name || 'Tarou' }} ({{ tarouSourceLabel }})
              </div>
              <div class="font-mono text-[10px] text-emerald-300/80 truncate">
                {{ store.tarouStatus.sourceDir }}
              </div>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="text-[11px] text-slate-300 leading-relaxed bg-slate-950/70 border border-slate-800 rounded p-2.5 space-y-1">
            <div class="font-medium text-amber-200">未检测到 Tarou 解包目录（探测来源：{{ tarouSourceLabel }}）</div>
            <p class="text-slate-400">
              请先将 Tarou Chrome 扩展解压到本地文件夹，所选目录根下须直接包含
              <code class="font-mono text-slate-200">manifest.json</code> 与
              <code class="font-mono text-slate-200">background.js</code>（不会修改原目录内容）。
            </p>
            <p v-if="store.tarouStatus.error" class="text-rose-300">
              探测信息：{{ store.tarouStatus.error }}
            </p>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="py-1.5 px-3 rounded bg-sky-600/25 hover:bg-sky-600/35 border border-sky-500/40 text-sky-200 flex items-center gap-1.5 text-[11px] font-medium transition-colors cursor-pointer"
              @click="store.selectTarouDir()"
            >
              <FolderOpen class="w-3.5 h-3.5" />
              <span>选择 Tarou 目录</span>
            </button>
            <button
              type="button"
              :disabled="finishing"
              class="py-1.5 px-3 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] transition-colors cursor-pointer"
              @click="skipTarouAndEnter"
            >
              暂不使用，直接进入游戏
            </button>
          </div>
        </template>
      </section>

      <!-- Footer CTA -->
      <div class="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          :disabled="finishing"
          class="w-full py-2 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-medium text-xs transition-colors cursor-pointer"
          @click="finishOnboarding"
        >
          {{ finishing ? '正在保存并进入...' : '完成设置并开始' }}
        </button>
      </div>
    </div>
  </div>
</template>
