<script setup lang="ts">
import UiToggleSwitch from './UiToggleSwitch.vue'

const props = withDefaults(
  defineProps<{
    label: string
    description?: string
    modelValue: boolean
    disabled?: boolean
    ariaLabel?: string
  }>(),
  {
    description: undefined,
    disabled: false,
    ariaLabel: undefined,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

function onRowClick(): void {
  if (props.disabled) return
  emit('update:modelValue', !props.modelValue)
}
</script>

<template>
  <div class="py-2.5 hairline-b last:border-b-0 space-y-2">
    <div class="flex items-center justify-between gap-3">
      <div
        class="space-y-0.5 min-w-0 pr-1"
        :class="disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer select-none'"
        @click="onRowClick"
      >
        <div class="text-[13px] font-medium text-label-primary leading-snug flex items-center gap-1.5 flex-wrap">
          <span>{{ label }}</span>
          <slot name="meta" />
        </div>
        <div v-if="description" class="text-[12px] text-label-tertiary leading-relaxed">
          {{ description }}
        </div>
      </div>
      <UiToggleSwitch
        :model-value="modelValue"
        :disabled="disabled"
        :aria-label="ariaLabel || label"
        @update:model-value="emit('update:modelValue', $event)"
      />
    </div>
    <slot />
  </div>
</template>
