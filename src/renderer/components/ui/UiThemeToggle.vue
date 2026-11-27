<script setup lang="ts">
import { Moon, Sun } from 'lucide-vue-next'
import type { AppTheme } from '@shared/types'

withDefaults(
  defineProps<{
    theme: AppTheme
    size?: 'sm' | 'md'
  }>(),
  {
    size: 'sm',
  },
)

const emit = defineEmits<{
  toggle: []
}>()
</script>

<template>
  <button
    type="button"
    class="rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary hover:bg-slate-500/10 active:scale-95 transition-all cursor-pointer group shrink-0"
    :class="size === 'md' ? 'w-8 h-8' : 'w-7 h-7'"
    :title="theme === 'dark' ? '切换为浅色模式' : '切换为深色模式'"
    :aria-label="theme === 'dark' ? '切换为浅色模式' : '切换为深色模式'"
    @click="emit('toggle')"
  >
    <Sun
      v-if="theme === 'dark'"
      class="w-3.5 h-3.5 text-amber-400 group-hover:rotate-45 transition-transform duration-300 ease-fluid"
      :stroke-width="2"
    />
    <Moon
      v-else
      class="w-3.5 h-3.5 text-label-secondary group-hover:-rotate-12 transition-transform duration-300 ease-fluid"
      :stroke-width="1.9"
    />
  </button>
</template>
