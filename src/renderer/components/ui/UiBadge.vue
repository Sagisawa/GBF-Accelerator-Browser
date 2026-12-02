<script setup lang="ts">
import { computed } from 'vue'

export type BadgeVariant = 'green' | 'blue' | 'amber' | 'red' | 'neutral'

const props = withDefaults(
  defineProps<{
    variant?: BadgeVariant
    dot?: boolean
    pulse?: boolean
    mono?: boolean
  }>(),
  {
    variant: 'neutral',
    dot: false,
    pulse: false,
    mono: false,
  },
)

const styleMap = computed(() => {
  switch (props.variant) {
    case 'green':
      return {
        bg: 'bg-sys-greenBg text-sys-green border-emerald-500/20',
        dot: 'bg-emerald-500',
      }
    case 'blue':
      return {
        bg: 'bg-sys-blueBg text-sys-blue border-sky-500/20',
        dot: 'bg-sky-500',
      }
    case 'amber':
      return {
        bg: 'bg-sys-amberBg text-sys-amber border-amber-500/25',
        dot: 'bg-amber-500',
      }
    case 'red':
      return {
        bg: 'bg-sys-redBg text-sys-red border-rose-500/20',
        dot: 'bg-rose-500',
      }
    default:
      return {
        bg: 'bg-surface-active text-label-secondary border-hairline',
        dot: 'bg-slate-400',
      }
  }
})
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium border leading-tight select-none whitespace-nowrap"
    :class="[styleMap.bg, mono ? 'font-mono tnum' : '']"
  >
    <span
      v-if="dot"
      class="w-1.5 h-1.5 rounded-full shrink-0"
      :class="[styleMap.dot, pulse ? 'animate-pulse' : '']"
    />
    <slot />
  </span>
</template>
