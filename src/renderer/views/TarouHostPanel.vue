<script setup lang="ts">
import { ArrowLeft, ExternalLink, FolderOpen, Puzzle, RefreshCw } from 'lucide-vue-next'
import { useShellStore } from '../stores/shellStore'

const store = useShellStore()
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

      <p v-if="!store.tarouStatus.loaded && !store.tarouStatus.error" class="text-[11px] text-slate-400 leading-relaxed">
        选择已解包的 Tarou Chrome 扩展目录（包含 manifest.json）或在右侧重新启用。
      </p>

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
