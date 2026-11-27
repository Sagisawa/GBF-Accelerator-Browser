<script setup lang="ts">
import { computed } from 'vue'
import { Loader2 } from 'lucide-vue-next'

export type ButtonVariant = 'desktop' | 'primary' | 'success' | 'danger' | 'ghost'
export type ButtonSize = 'xs' | 'sm' | 'md'

const props = withDefaults(
  defineProps<{
    variant?: ButtonVariant
    size?: ButtonSize
    loading?: boolean
    disabled?: boolean
    type?: 'button' | 'submit' | 'reset'
  }>(),
  {
    variant: 'desktop',
    size: 'sm',
    loading: false,
    disabled: false,
    type: 'button',
  },
)

const variantClass = computed(() => {
  switch (props.variant) {
    case 'primary':
      return 'bg-sky-600 hover:bg-sky-700 dark:bg-sky-500/90 dark:hover:bg-sky-500 active:bg-sky-800 text-white border border-sky-700/20 dark:border-sky-400/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_2px_6px_-2px_rgba(14,165,233,0.35)]'
    case 'success':
      return 'bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-semibold border border-emerald-700/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]'
    case 'danger':
      return 'bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white font-semibold border border-rose-700/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]'
    case 'ghost':
      return 'bg-transparent hover:bg-slate-500/10 active:bg-slate-500/15 text-label-secondary hover:text-label-primary border border-transparent'
    default:
      return 'ui-control'
  }
})

const sizeClass = computed(() => {
  switch (props.size) {
    case 'xs':
      return 'text-[11.5px] px-2.5 py-1 gap-1'
    case 'md':
      return 'text-[13px] px-3.5 py-2 gap-1.5 font-semibold'
    default:
      return 'text-[12px] px-2.5 py-1.5 gap-1.5'
  }
})
</script>

<template>
  <button
    :type="type"
    :disabled="disabled || loading"
    class="inline-flex items-center justify-center font-medium rounded-lg select-none cursor-pointer transition-[background-color,border-color,color,transform] duration-150 ease-out focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 disabled:opacity-50 disabled:pointer-events-none active:scale-[0.98]"
    :class="[variantClass, sizeClass]"
  >
    <Loader2 v-if="loading" class="w-3.5 h-3.5 animate-spin shrink-0" />
    <slot v-else name="icon" />
    <slot />
  </button>
</template>
