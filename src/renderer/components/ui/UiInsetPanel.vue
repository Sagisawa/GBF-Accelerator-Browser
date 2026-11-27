<script setup lang="ts">
import { computed } from 'vue'

export type InsetTone = 'neutral' | 'sky' | 'amber' | 'rose' | 'emerald'

const props = withDefaults(
  defineProps<{
    tone?: InsetTone
  }>(),
  {
    tone: 'neutral',
  },
)

const toneClass = computed(() => {
  switch (props.tone) {
    case 'sky':
      return 'bg-sys-blueBg border border-sky-500/25 text-sys-blue'
    case 'amber':
      return 'bg-sys-amberBg border border-amber-500/30 text-sys-amber'
    case 'rose':
      return 'bg-sys-redBg border border-rose-500/30 text-sys-red'
    case 'emerald':
      return 'bg-sys-greenBg border border-emerald-500/25 text-sys-green'
    default:
      return 'inset-panel'
  }
})
</script>

<template>
  <div class="rounded-xl p-2.5" :class="toneClass">
    <slot />
  </div>
</template>
