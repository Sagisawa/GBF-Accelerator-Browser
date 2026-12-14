<script setup lang="ts">
import { computed, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    modelValue: number
    min?: number | string
    max?: number | string
    step?: number | string
    disabled?: boolean
  }>(),
  {
    min: 0,
    max: 100,
    step: 1,
    disabled: false,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: number]
}>()

const localValue = ref(props.modelValue)

watch(
  () => props.modelValue,
  (next) => {
    localValue.value = next
  },
)

const progressRatio = computed(() => {
  const minVal = Number(props.min)
  const maxVal = Number(props.max)
  const val = Number(localValue.value)
  const span = maxVal - minVal
  if (!Number.isFinite(span) || span <= 0 || !Number.isFinite(val)) {
    return '0'
  }
  const clamped = Math.max(0, Math.min(1, (val - minVal) / span))
  return String(Math.round(clamped * 10000) / 10000)
})

function onInput(event: Event): void {
  const next = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(next)) return
  localValue.value = next
  emit('update:modelValue', next)
}
</script>

<template>
  <input
    type="range"
    class="ui-range"
    :min="min"
    :max="max"
    :step="step"
    :disabled="disabled"
    :value="localValue"
    :style="{ '--range-ratio': progressRatio }"
    @input="onInput"
  />
</template>
