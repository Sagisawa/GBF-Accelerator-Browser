<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  CheckCircle2,
  FolderOpen,
  Globe,
  HardDrive,
  Puzzle,
  Search,
  Zap,
} from 'lucide-vue-next'
import { useShellStore } from '../stores/shellStore'
import UiBadge from './ui/UiBadge.vue'
import UiButton from './ui/UiButton.vue'
import UiInsetPanel from './ui/UiInsetPanel.vue'
import UiSegmentedControl from './ui/UiSegmentedControl.vue'

const store = useShellStore()

type ProxyModeChoice = 'auto' | 'direct' | 'custom'

const PROXY_MODE_OPTIONS = [
  { value: 'auto', label: '自动 (auto)' },
  { value: 'direct', label: '直连模式' },
  { value: 'custom', label: '自定义代理' },
] as const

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

const isEngineConnected = computed(() => store.engineInfo.mode !== 'unavailable')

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
    class="fixed inset-x-0 bottom-0 top-[34px] z-50 flex items-center justify-center bg-slate-950/60 dark:bg-[#050810]/75 backdrop-blur-md p-4"
  >
    <div
      class="w-full max-w-[600px] max-h-[calc(100vh-32px)] overflow-y-auto liquid-glass rounded-[20px] p-5 flex flex-col gap-4 text-xs text-label-primary animate-modal-in"
    >
      <!-- Brand Header -->
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-3">
          <div
            class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-emerald-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_14px_-4px_rgba(16,185,129,0.55)]"
          >
            <Zap class="w-5 h-5 fill-current" />
          </div>
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h1 class="text-base font-bold text-label-primary tracking-tight">
                欢迎使用 GBF Dedicated Browser
              </h1>
              <UiBadge variant="blue" mono>Powered by GBF-Accelerator</UiBadge>
            </div>
            <p class="text-[11px] text-label-secondary mt-1">
              首次启动快速确认：加速缓存、上游网络与太郎扩展（零页面注入，随时可在设置中重开）
            </p>
          </div>
        </div>
        <UiButton
          variant="ghost"
          size="xs"
          :disabled="finishing"
          @click="skipOnboardingOnly"
        >
          跳过
        </UiButton>
      </div>

      <!-- 1. Go Engine, Cache & Upstream Proxy -->
      <section class="frosted-card rounded-2xl p-4 flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2 pb-2.5 hairline-b">
          <div class="flex items-center gap-2 font-bold text-[13px] text-label-primary">
            <Zap class="w-4 h-4 text-sys-blue" />
            <span>1. Go 加速引擎与静态资源缓存</span>
          </div>
          <UiBadge :variant="isEngineConnected ? 'green' : 'red'" dot :pulse="isEngineConnected">
            {{ engineStatusLabel }}
          </UiBadge>
        </div>

        <UiInsetPanel v-if="store.engineInfo.error" tone="rose" class="text-[11px]">
          {{ store.engineInfo.error }}
        </UiInsetPanel>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between text-[11px] text-label-secondary">
            <span class="flex items-center gap-1.5 font-medium">
              <HardDrive class="w-3.5 h-3.5 text-label-tertiary" />
              <span>静态资源缓存目录</span>
            </span>
            <span v-if="store.engineInfo.cacheSource" class="font-mono text-[10px] text-label-tertiary">
              来源: {{ store.engineInfo.cacheSource }}
            </span>
          </div>
          <UiInsetPanel class="font-mono text-[11px] text-label-primary break-all">
            {{ cacheDisplayPath }}
          </UiInsetPanel>
          <div class="flex items-center gap-2 pt-0.5">
            <UiButton variant="desktop" @click="store.pickAndApplyCacheDir()">
              <template #icon><FolderOpen class="w-3.5 h-3.5" /></template>
              选择缓存目录
            </UiButton>
            <UiButton variant="desktop" @click="store.detectAndApplyAcgPowerCache()">
              <template #icon><Search class="w-3.5 h-3.5" /></template>
              探测 ACGPower 缓存
            </UiButton>
          </div>
        </div>

        <div class="hairline-t pt-3 flex flex-col gap-2">
          <div class="flex items-center gap-1.5 text-[11px] text-label-primary font-semibold">
            <Globe class="w-3.5 h-3.5 text-sys-blue" />
            <span>上游代理模式</span>
          </div>
          <UiSegmentedControl
            :model-value="proxyMode"
            :options="PROXY_MODE_OPTIONS"
            @update:model-value="proxyMode = $event as ProxyModeChoice"
          />
          <input
            v-if="proxyMode === 'custom'"
            v-model="customProxy"
            type="text"
            placeholder="socks5://127.0.0.1:7897 或 http://127.0.0.1:7890"
            class="ui-input rounded-xl px-3 py-2 font-mono text-[11px]"
          />
          <UiInsetPanel v-if="proxyFeedback" tone="rose" class="text-[11px]">
            {{ proxyFeedback }}
          </UiInsetPanel>
        </div>
      </section>

      <!-- 2. Tarou Extension Host Status -->
      <section class="frosted-card rounded-2xl p-4 flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2 pb-2.5 hairline-b">
          <div class="flex items-center gap-2 font-bold text-[13px] text-label-primary">
            <Puzzle class="w-4 h-4 text-sys-blue" />
            <span>2. 太郎助手扩展 (MV3 原生兼容宿主)</span>
          </div>
          <UiBadge :variant="store.tarouStatus.loaded ? 'green' : 'amber'" dot>
            {{
              store.tarouStatus.loaded
                ? `已挂载 v${store.tarouStatus.version ?? '?'}`
                : '未检测到 Tarou 解包目录'
            }}
          </UiBadge>
        </div>

        <template v-if="store.tarouStatus.loaded">
          <UiInsetPanel tone="emerald" class="flex items-center gap-2.5 text-[11px]">
            <CheckCircle2 class="w-4 h-4 shrink-0" />
            <div class="min-w-0">
              <div class="font-semibold">
                已自动加载 {{ store.tarouStatus.name || 'Tarou' }} ({{ tarouSourceLabel }})
              </div>
              <div class="font-mono text-[10px] opacity-85 truncate">
                {{ store.tarouStatus.sourceDir }}
              </div>
            </div>
          </UiInsetPanel>
        </template>

        <template v-else>
          <UiInsetPanel class="text-[11px] text-label-secondary leading-relaxed space-y-1">
            <div class="font-semibold text-sys-amber">
              未检测到 Tarou 解包目录（探测来源：{{ tarouSourceLabel }}）
            </div>
            <p>
              请先将 Tarou Chrome 扩展解压到本地文件夹，所选目录根下须直接包含
              <code class="font-mono text-label-primary">manifest.json</code> 与
              <code class="font-mono text-label-primary">background.js</code>（不会修改原目录内容）。
            </p>
            <p v-if="store.tarouStatus.error" class="text-sys-red">
              探测信息：{{ store.tarouStatus.error }}
            </p>
          </UiInsetPanel>
          <div class="flex items-center gap-2">
            <UiButton variant="primary" @click="store.selectTarouDir()">
              <template #icon><FolderOpen class="w-3.5 h-3.5" /></template>
              选择 Tarou 目录
            </UiButton>
            <UiButton variant="desktop" :disabled="finishing" @click="skipTarouAndEnter">
              暂不使用，直接进入游戏
            </UiButton>
          </div>
        </template>
      </section>

      <!-- Footer CTA -->
      <div class="pt-0.5">
        <UiButton
          variant="primary"
          size="md"
          class="w-full py-2.5"
          :loading="finishing"
          @click="finishOnboarding"
        >
          {{ finishing ? '正在保存并进入...' : '完成设置并开始' }}
        </UiButton>
      </div>
    </div>
  </div>
</template>
