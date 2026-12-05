<script setup lang="ts">
import { Moon, Sun } from 'lucide-vue-next'
import type { AppTheme } from '@shared/types'
import { useI18n } from '../../i18n'

const { t } = useI18n()

withDefaults(
  defineProps<{
    theme: AppTheme
    size?: 'sm' | 'md'
    /**
     * 放在玻璃底上时，hover 只靠图标和文字颜色反馈。
     * hover:bg 在 utilities 层，会直接覆盖掉 .glass-orb 的 background-color，
     * 表现为鼠标移上去玻璃底突然消失；这里让玻璃场景跳过填色。
     */
    onGlass?: boolean
  }>(),
  {
    size: 'sm',
    onGlass: false,
  },
)

const emit = defineEmits<{
  toggle: [event: MouseEvent]
}>()
</script>

<template>
  <button
    type="button"
    class="rounded-full flex items-center justify-center text-label-secondary hover:text-label-primary active:scale-95 transition-all cursor-pointer group shrink-0"
    :class="[size === 'md' ? 'w-8 h-8' : 'w-7 h-7', onGlass ? '' : 'hover:bg-slate-500/10']"
    :title="theme === 'dark' ? t('toolbar.themeToLight') : t('toolbar.themeToDark')"
    :aria-label="theme === 'dark' ? t('toolbar.themeToLight') : t('toolbar.themeToDark')"
    @click="emit('toggle', $event)"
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
