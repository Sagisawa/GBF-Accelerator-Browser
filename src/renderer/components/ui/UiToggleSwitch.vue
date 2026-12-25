<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    modelValue: boolean
    disabled?: boolean
    ariaLabel?: string
  }>(),
  {
    disabled: false,
    ariaLabel: undefined,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

function onToggle(): void {
  if (props.disabled) return
  emit('update:modelValue', !props.modelValue)
}
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="modelValue"
    :aria-label="ariaLabel"
    :disabled="disabled"
    class="relative inline-flex items-center shrink-0 w-9 h-5 p-0.5 rounded-full transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45 focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-canvas)] shadow-[inset_0_1px_2px_rgba(15,23,42,0.16)]"
    :class="[
      modelValue
        ? 'bg-emerald-500 hover:bg-emerald-600'
        : 'bg-slate-300 dark:bg-slate-600 hover:bg-slate-400 dark:hover:bg-slate-500',
      disabled ? 'opacity-50 cursor-not-allowed' : '',
    ]"
    @click="onToggle"
  >
    <span
      class="w-4 h-4 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.24)] transition-transform duration-[200ms] ease-[cubic-bezier(.32,.72,0,1)]"
      :class="modelValue ? 'translate-x-4' : 'translate-x-0'"
    />
  </button>
</template>
