<script setup lang="ts">
import { computed } from 'vue'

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
  'update:modelValue': [value: string, event: MouseEvent]
}>()

const activeIndex = computed(() => props.options.findIndex((opt) => opt.value === props.modelValue))
</script>

<template>
  <div class="relative inset-panel rounded-full p-0.5 grid grid-flow-col auto-cols-fr items-center select-none max-w-full overflow-hidden">
    <div
      v-if="options.length > 0 && activeIndex >= 0"
      class="liquid-pill absolute top-0.5 bottom-0.5 left-0.5 rounded-full transition-transform duration-[240ms] ease-fluid pointer-events-none z-0"
      :style="{
        width: `calc((100% - 4px) / ${options.length})`,
        transform: `translate3d(${activeIndex * 100}%, 0, 0)`,
      }"
      aria-hidden="true"
    />
    <button
      v-for="opt in options"
      :key="opt.value"
      type="button"
      :disabled="disabled"
      :title="opt.label"
      :data-label="opt.label"
      class="ui-segmented-btn relative z-10 min-w-0 rounded-full transition-colors duration-150 cursor-pointer whitespace-nowrap overflow-hidden text-ellipsis text-center disabled:opacity-50"
      :class="[
        size === 'xs' ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-[12px]',
        props.modelValue === opt.value
          ? 'text-sys-blue font-bold'
          : 'text-label-secondary hover:text-label-primary font-medium',
      ]"
      @click="emit('update:modelValue', opt.value, $event)"
    >
      {{ opt.label }}
    </button>
  </div>
</template>
