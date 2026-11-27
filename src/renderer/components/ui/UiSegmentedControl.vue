<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    modelValue: string
    options: ReadonlyArray<{ value: string; label: string }>
    size?: 'xs' | 'sm'
    disabled?: boolean
  }>(),
  {
    size: 'sm',
    disabled: false,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()
</script>

<template>
  <div class="inset-panel rounded-xl p-0.5 flex items-center gap-0.5">
    <button
      v-for="opt in options"
      :key="opt.value"
      type="button"
      :disabled="disabled"
      class="flex-1 rounded-[10px] transition-all duration-150 cursor-pointer select-none whitespace-nowrap disabled:opacity-50"
      :class="[
        size === 'xs' ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-[11px]',
        props.modelValue === opt.value
          ? 'liquid-pill text-sys-blue font-semibold'
          : 'text-label-secondary hover:text-label-primary font-medium',
      ]"
      @click="emit('update:modelValue', opt.value)"
    >
      {{ opt.label }}
    </button>
  </div>
</template>
