<script setup lang="ts">
import { computed } from 'vue'
import {
  AlertTriangle,
  ArrowLeft,
  ExternalLink,
  FileCode2,
  FolderOpen,
  PanelLeft,
  Puzzle,
  RefreshCw,
} from 'lucide-vue-next'
import type { WindowDockSide } from '@shared/types'
import { useShellStore } from '../stores/shellStore'

const store = useShellStore()

const DOCK_MODE_OPTIONS: Array<{ value: WindowDockSide; label: string }> = [
  { value: 'none', label: '自由记忆' },
  { value: 'left', label: '吸附左侧' },
  { value: 'right', label: '吸附右侧' },
]

const scanSourceLabel = computed(() => {
  const src = store.tarouStatus.sourceSource
  if (!src || src === 'not-found') return '全盘默认路径未找到'
  if (src === 'saved-config') return '已保存目录'
  if (src === 'env:TAROU_EXTENSION_DIR') return '环境变量 TAROU_EXTENSION_DIR'
  if (src === 'default-drive-d') return '默认路径 D:\\Chrome-Extension-Tarou'
  if (src === 'bundled-extensions') return '内置目录 extensions/tarou'
  if (src.startsWith('scan:')) return `${src.slice(5)}:\\Chrome-Extension-Tarou`
  return src
})
</script>

<template>
  <div class="h-full flex flex-col gap-3 p-3 overflow-y-auto text-xs">
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2.5">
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
              : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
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

      <!-- Rich Missing-Tarou Guidance Card -->
      <div
        v-if="!store.tarouStatus.loaded"
        class="rounded-md bg-slate-950/85 border border-amber-500/30 p-2.5 flex flex-col gap-2"
      >
        <div class="flex items-start gap-2">
          <AlertTriangle class="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div class="flex flex-col gap-1 min-w-0">
            <div class="font-medium text-amber-200">
              {{ store.tarouStatus.enabled ? '未检测到已解包的 Tarou 扩展目录' : '当前已禁用 Tarou 扩展加载' }}
            </div>
            <div class="text-[11px] text-slate-400">
              探测来源：<span class="font-mono text-slate-300">{{ scanSourceLabel }}</span>
            </div>
          </div>
        </div>

        <div class="rounded bg-slate-900/90 border border-slate-800/90 p-2 flex flex-col gap-1 text-[11px] text-slate-300">
          <div class="flex items-center gap-1.5 font-medium text-slate-200">
            <FileCode2 class="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span>目录结构要求（只读挂载，不修改原文件）</span>
          </div>
          <ul class="list-disc list-inside text-slate-400 space-y-0.5 pl-0.5">
            <li>
              目录下须直接包含 <code class="font-mono text-slate-200">manifest.json</code> (MV3) 与
              <code class="font-mono text-slate-200">background.js</code>
            </li>
            <li>请先解压 <code class="font-mono text-slate-300">.zip</code>，不要选择外层套娃目录</li>
            <li>默认自动探测 <code class="font-mono text-slate-300">D:\Chrome-Extension-Tarou</code></li>
          </ul>
        </div>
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
          class="flex-1 py-1.5 px-2 rounded flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          :class="
            store.tarouStatus.loaded
              ? 'bg-slate-800 hover:bg-slate-700 text-slate-100'
              : 'bg-sky-600 hover:bg-sky-500 text-white font-medium'
          "
          @click="store.selectTarouDir()"
        >
          <FolderOpen class="w-3.5 h-3.5" />
          <span>{{ store.tarouStatus.loaded ? '切换目录' : '选择 Tarou 解包目录' }}</span>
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

      <!-- WindowPanel Dock Mode Selector when loaded -->
      <div
        v-if="store.tarouStatus.loaded"
        class="border-t border-slate-800/80 pt-2.5 flex flex-col gap-1.5"
      >
        <div class="flex items-center justify-between text-[11px] text-slate-300">
          <span class="flex items-center gap-1.5 font-medium">
            <PanelLeft class="w-3.5 h-3.5 text-sky-400" />
            <span>独立战斗窗 (WindowPanel) 吸附方式</span>
          </span>
        </div>
        <div class="grid grid-cols-3 gap-1.5 text-[11px]">
          <button
            v-for="opt in DOCK_MODE_OPTIONS"
            :key="opt.value"
            type="button"
            class="py-1 px-2 rounded border transition-colors cursor-pointer"
            :class="
              store.dockState.tarouPopupMode === opt.value
                ? 'bg-sky-600/20 border-sky-500/50 text-sky-200 font-medium'
                : 'bg-slate-950/75 border-slate-800 text-slate-400 hover:text-slate-200'
            "
            @click="store.setTarouPopupDockMode(opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>

      <button
        v-if="store.tarouStatus.loaded && store.layout.tarouManageOpen"
        type="button"
        class="mt-1 py-1.5 px-3 rounded bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/30 text-sky-200 flex items-center justify-center gap-1.5 font-medium transition-colors cursor-pointer"
        @click="store.setTarouManageOpen(false)"
      >
        <ArrowLeft class="w-3.5 h-3.5" />
        <span>返回太郎助手面板</span>
      </button>
    </section>
  </div>
</template>
