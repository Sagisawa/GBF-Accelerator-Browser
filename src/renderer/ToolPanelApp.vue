<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import { DEFAULT_PROFILE_NAME } from '@shared/types'
import { useI18n } from './i18n'
import { useShellStore } from './stores/shellStore'
import DownloadPill from './components/ui/DownloadPill.vue'
import ToolPanelWorkspace from './views/ToolPanelWorkspace.vue'

const store = useShellStore()
const { t } = useI18n()

const isMac = computed(() => store.appMeta.platform === 'darwin')

function openProfileMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  void window.gbfShell.popupToolbarProfileMenu(anchorX)
}

const displayProfileName = computed(() => {
  const raw = store.layout.profileName
  if (!raw || (store.layout.profileId === 'default' && raw === DEFAULT_PROFILE_NAME)) {
    return t('common.defaultAccount')
  }
  return raw
})

onMounted(() => {
  void store.init({ role: 'panel' })
})

onBeforeUnmount(() => {
  store.dispose()
})
</script>

<template>
  <div class="w-full h-full app-canvas text-label-primary flex flex-col overflow-hidden">
    <!-- 34px Draggable Panel Titlebar (height aligned 1:1 with main TopToolbar & TOOL_PANEL_TOP_BAR_HEIGHT) -->
    <div
      class="shrink-0 h-[34px] titlebar-drag flex items-center justify-between gap-2 select-none"
      :class="isMac ? 'pl-[76px] pr-3' : 'pl-3 pr-[138px]'"
    >
      <button
        type="button"
        class="titlebar-no-drag liquid-pill h-6 px-2.5 rounded-full text-label-primary hover:opacity-90 flex items-center justify-center gap-1.5 text-[11.5px] transition-all active:scale-[0.98] cursor-pointer min-w-0 max-w-[140px] shrink"
        :title="t('toolbar.profileTitle', { name: displayProfileName })"
        @click="openProfileMenu"
      >
        <span
          class="w-2 h-2 rounded-full shrink-0 ring-1 ring-white/40"
          :style="{ backgroundColor: store.layout.profileColor || '#38bdf8' }"
        />
        <span class="truncate font-medium">{{ displayProfileName }}</span>
        <ChevronDown class="w-3 h-3 text-label-tertiary shrink-0" />
      </button>

      <DownloadPill mode="panel" />
    </div>

    <ToolPanelWorkspace class="flex-1 min-h-0" />
  </div>
</template>
