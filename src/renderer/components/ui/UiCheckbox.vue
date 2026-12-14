<script setup lang="ts">
import { computed } from 'vue'
import { Check } from 'lucide-vue-next'

export type CheckboxTone = 'sky' | 'amber' | 'rose'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    disabled?: boolean
    tone?: CheckboxTone
    title?: string
  }>(),
  {
    disabled: false,
    tone: 'sky',
    title: undefined,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const checkedBoxClass = computed(() => {
  switch (props.tone) {
    case 'amber':
      return 'bg-amber-500 border-amber-600/70 dark:bg-amber-500 dark:border-amber-400/70 text-white'
    case 'rose':
      return 'bg-rose-500 border-rose-600/70 dark:bg-rose-500 dark:border-rose-400/70 text-white'
    default:
      return 'bg-sky-600 border-sky-700/60 dark:bg-sky-500 dark:border-sky-400/70 text-white'
  }
})

const focusRingClass = computed(() => {
  switch (props.tone) {
    case 'amber':
      return 'peer-focus-visible:ring-amber-500/45'
    case 'rose':
      return 'peer-focus-visible:ring-rose-500/45'
    default:
      return 'peer-focus-visible:ring-sky-500/45'
  }
})

function onChange(event: Event): void {
  if (props.disabled) return
  emit('update:modelValue', (event.target as HTMLInputElement).checked)
}
</script>

<template>
  <label
    class="group inline-flex items-start gap-2 select-none"
    :class="disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'"
    :title="title"
  >
    <span class="relative mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
      <input
        type="checkbox"
        class="peer sr-only"
        :checked="modelValue"
        :disabled="disabled"
        @change="onChange"
      />
      <span
        aria-hidden="true"
        class="flex h-4 w-4 items-center justify-center rounded-[5px] border transition-[background-color,border-color,box-shadow,transform] duration-150 peer-focus-visible:ring-2 peer-focus-visible:ring-offset-1"
        :class="[
          focusRingClass,
          modelValue
            ? `${checkedBoxClass} shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]`
            : 'bg-[var(--input-bg)] border-[var(--control-border)] group-hover:border-sky-500/55',
        ]"
      >
        <Check
          v-if="modelValue"
          class="h-2.5 w-2.5"
          :stroke-width="3"
        />
      </span>
    </span>
    <span class="min-w-0 leading-snug"><slot /></span>
  </label>
</template>
