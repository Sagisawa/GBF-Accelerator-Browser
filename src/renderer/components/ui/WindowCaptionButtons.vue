<script setup lang="ts">
withDefaults(
  defineProps<{
    isMaximized?: boolean
    showMaximize?: boolean
    nativeMaxHovered?: boolean
    nativeMaxActive?: boolean
    minimizeTitle: string
    maximizeTitle?: string
    restoreTitle?: string
    closeTitle: string
  }>(),
  {
    isMaximized: false,
    showMaximize: true,
    nativeMaxHovered: false,
    nativeMaxActive: false,
    maximizeTitle: '',
    restoreTitle: '',
  },
)

defineEmits<{
  minimize: []
  toggleMaximize: []
  close: []
}>()
</script>

<template>
  <div class="titlebar-no-drag flex items-center h-full shrink-0" data-testid="window-controls">
    <button
      type="button"
      class="w-7 h-7 mx-px rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-black/[0.06] dark:hover:bg-white/[0.10] hover:shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:hover:shadow-[0_1px_3px_rgba(0,0,0,0.28)] active:bg-black/[0.11] dark:active:bg-white/[0.15] active:shadow-none transition-all duration-150 cursor-pointer"
      :title="minimizeTitle"
      :aria-label="minimizeTitle"
      @click="$emit('minimize')"
    >
      <svg class="w-3 h-3" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <line x1="1.5" y1="6" x2="10.5" y2="6" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" />
      </svg>
    </button>

    <button
      v-if="showMaximize"
      type="button"
      class="w-7 h-7 mx-px rounded-lg flex items-center justify-center hover:text-label-primary hover:bg-black/[0.06] dark:hover:bg-white/[0.10] hover:shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:hover:shadow-[0_1px_3px_rgba(0,0,0,0.28)] active:bg-black/[0.11] dark:active:bg-white/[0.15] active:shadow-none transition-all duration-150 cursor-pointer"
      :class="
        nativeMaxActive
          ? 'text-label-primary bg-black/[0.11] dark:bg-white/[0.15]'
          : nativeMaxHovered
            ? 'text-label-primary bg-black/[0.06] dark:bg-white/[0.10] shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:shadow-[0_1px_3px_rgba(0,0,0,0.28)]'
            : 'text-label-secondary'
      "
      :title="isMaximized ? restoreTitle : maximizeTitle"
      :aria-label="isMaximized ? restoreTitle : maximizeTitle"
      @click="$emit('toggleMaximize')"
    >
      <svg
        v-if="isMaximized"
        class="w-3 h-3"
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M3.5 3V2.25A.75.75 0 0 1 4.25 1.5H9.75A.75.75 0 0 1 10.5 2.25V7.75A.75.75 0 0 1 9.75 8.5H9"
          stroke="currentColor"
          stroke-width="1.1"
        />
        <rect x="1.5" y="3.5" width="7" height="7" rx="1.25" stroke="currentColor" stroke-width="1.1" />
      </svg>
      <svg v-else class="w-3 h-3" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <rect x="1.5" y="1.5" width="9" height="9" rx="1.5" stroke="currentColor" stroke-width="1.1" />
      </svg>
    </button>

    <button
      type="button"
      class="w-7 h-7 mx-px rounded-lg flex items-center justify-center text-label-secondary hover:bg-[#e81123] hover:text-white hover:shadow-[0_1px_3px_rgba(232,17,35,0.32)] active:bg-[#c50f1f] active:text-white active:shadow-none transition-all duration-150 cursor-pointer"
      :title="closeTitle"
      :aria-label="closeTitle"
      @click="$emit('close')"
    >
      <svg class="w-3 h-3" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <line x1="2" y1="2" x2="10" y2="10" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" />
        <line x1="10" y1="2" x2="2" y2="10" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" />
      </svg>
    </button>
  </div>
</template>
