<script setup lang="ts">
import { ref } from 'vue'
import { FolderOpen, Radio, Square, Trash2 } from 'lucide-vue-next'
import type { CapturedPacketEvent } from '@shared/types'
import { useShellStore } from '../stores/shellStore'

const store = useShellStore()
const expandedId = ref<string | null>(null)

function toggleExpand(id: string): void {
  expandedId.value = expandedId.value === id ? null : id
}

function formatEndpoint(evt: CapturedPacketEvent): string {
  if (evt.kind === 'ws') {
    return `WS ${evt.eventName}`
  }
  try {
    const u = new URL(evt.url)
    return `${evt.method} ${u.pathname}`
  } catch {
    return evt.url
  }
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false })
}
</script>

<template>
  <div class="h-full flex flex-col gap-3 p-3 overflow-hidden text-xs">
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2 shrink-0">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-1.5 font-semibold text-slate-100">
          <Radio class="w-4 h-4" :class="store.recorder.snifferAttached ? 'text-emerald-400' : 'text-amber-400'" />
          <span>CDP 只读采集 & 脱敏录制</span>
        </div>
        <span
          class="px-2 py-0.5 rounded-full text-[11px]"
          :class="
            store.recorder.snifferAttached
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
              : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
          "
        >
          {{ store.recorder.snifferAttached ? 'CDP 已挂载' : '未挂载' }}
        </span>
      </div>

      <div v-if="store.recorder.snifferError" class="text-[11px] text-amber-300 bg-amber-950/40 rounded p-1.5">
        {{ store.recorder.snifferError }}
      </div>

      <div class="grid grid-cols-2 gap-2 text-[11px]">
        <div class="bg-slate-950/60 border border-slate-800/70 rounded p-2">
          <div class="text-slate-500">已录制 HTTP</div>
          <div class="font-mono text-sm text-sky-300">{{ store.recorder.httpCount }}</div>
        </div>
        <div class="bg-slate-950/60 border border-slate-800/70 rounded p-2">
          <div class="text-slate-500">已录制 WS (42 帧)</div>
          <div class="font-mono text-sm text-violet-300">{{ store.recorder.wsCount }}</div>
        </div>
      </div>

      <div class="flex gap-2">
        <button
          type="button"
          class="flex-1 py-1.5 px-2.5 rounded font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          :class="
            store.recorder.recording
              ? 'bg-rose-600 hover:bg-rose-500 text-white'
              : 'bg-emerald-600 hover:bg-emerald-500 text-white'
          "
          @click="store.toggleRecording()"
        >
          <Square v-if="store.recorder.recording" class="w-3.5 h-3.5" />
          <Radio v-else class="w-3.5 h-3.5" />
          <span>{{ store.recorder.recording ? '停止录制' : '开始脱敏录制' }}</span>
        </button>

        <button
          type="button"
          class="py-1.5 px-2.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 cursor-pointer"
          title="打开录制输出目录"
          @click="store.openRecorderDir()"
        >
          <FolderOpen class="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          class="py-1.5 px-2.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center gap-1 cursor-pointer"
          title="清空预览列表"
          @click="store.clearRecorder()"
        >
          <Trash2 class="w-3.5 h-3.5" />
        </button>
      </div>

      <div v-if="store.recorder.sessionDir" class="text-[10px] font-mono text-slate-400 break-all">
        输出目录: {{ store.recorder.sessionDir }}
      </div>
    </section>

    <!-- Live Sanitized Packet Stream -->
    <section class="flex-1 min-h-0 rounded-lg bg-slate-900/90 border border-slate-800 p-2.5 flex flex-col gap-1.5">
      <div class="flex items-center justify-between text-[11px] font-semibold text-slate-300 shrink-0">
        <span>实时脱敏报文流 (仅显示动态接口与 WS 42 帧)</span>
        <span class="text-slate-500">{{ store.recorder.recentEvents.length }} 条</span>
      </div>

      <div class="flex-1 overflow-y-auto space-y-1.5 pr-1">
        <div v-if="store.recorder.recentEvents.length === 0" class="text-slate-500 text-center py-8">
          进入游戏界面或战斗后，接口与 WebSocket 帧将自动显示于此
        </div>

        <div
          v-for="evt in store.recorder.recentEvents"
          :key="evt.id"
          class="rounded border border-slate-800/80 bg-slate-950/70 overflow-hidden"
        >
          <button
            type="button"
            class="w-full px-2 py-1.5 flex items-center justify-between text-left hover:bg-slate-800/50 transition-colors cursor-pointer"
            @click="toggleExpand(evt.id)"
          >
            <div class="flex items-center gap-1.5 min-w-0">
              <span
                class="px-1.5 py-0.5 rounded text-[10px] font-mono shrink-0"
                :class="
                  evt.kind === 'ws'
                    ? 'bg-violet-500/20 text-violet-300'
                    : 'bg-sky-500/20 text-sky-300'
                "
              >
                {{ evt.kind.toUpperCase() }}
              </span>
              <span class="font-mono text-[11px] text-slate-200 truncate">
                {{ formatEndpoint(evt) }}
              </span>
            </div>
            <span class="text-[10px] font-mono text-slate-500 shrink-0 ml-2">
              {{ formatTime(evt.timestamp) }}
            </span>
          </button>

          <pre
            v-if="expandedId === evt.id"
            class="p-2 border-t border-slate-800/80 bg-[#070a10] text-[10px] font-mono text-slate-300 overflow-x-auto max-h-60"
          >{{ JSON.stringify(evt, null, 2) }}</pre>
        </div>
      </div>
    </section>
  </div>
</template>
