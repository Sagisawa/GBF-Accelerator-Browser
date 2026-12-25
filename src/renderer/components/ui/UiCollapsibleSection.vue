<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import UiBadge, { type BadgeVariant } from './UiBadge.vue'

const props = withDefaults(
  defineProps<{
    modelValue?: boolean
    defaultOpen?: boolean
    title: string
    summary?: string
    summaryTone?: BadgeVariant
    tone?: 'neutral' | 'danger'
    disabled?: boolean
    keepMounted?: boolean
    triggerTestId?: string
  }>(),
  {
    modelValue: undefined,
    defaultOpen: false,
    summary: undefined,
    summaryTone: 'neutral',
    tone: 'neutral',
    disabled: false,
    keepMounted: true,
    triggerTestId: 'collapsible-trigger',
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const localOpen = ref(props.defaultOpen)
const panelId = useId()

const isOpen = computed(() =>
  props.modelValue !== undefined ? props.modelValue : localOpen.value,
)

function toggle(): void {
  if (props.disabled) return
  const next = !isOpen.value
  if (props.modelValue === undefined) {
    localOpen.value = next
  }
  emit('update:modelValue', next)
}

const wrapperClass = computed(() =>
  props.tone === 'danger'
    ? 'rounded-xl border border-rose-500/25 bg-rose-500/[0.03] dark:bg-rose-500/[0.06]'
    : 'rounded-xl border border-hairline bg-black/[0.02] dark:bg-white/[0.025]',
)
</script>

<template>
  <div :class="wrapperClass" class="transition-colors duration-150">
    <button
      type="button"
      :data-testid="triggerTestId"
      :aria-expanded="isOpen"
      :aria-controls="panelId"
      :disabled="disabled"
      class="w-full px-3 py-2 flex items-center justify-between gap-2 text-left rounded-xl cursor-pointer select-none transition-colors duration-150 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45 disabled:opacity-50 disabled:cursor-not-allowed"
      @click="toggle"
    >
      <span class="flex items-center gap-1.5 min-w-0">
        <slot name="icon" />
        <span
          class="text-fs-12 font-medium truncate"
          :class="tone === 'danger' ? 'text-sys-red' : 'text-label-primary'"
        >
          {{ title }}
        </span>
      </span>
      <span class="flex items-center gap-1.5 shrink-0 max-w-[60%]">
        <slot name="summary">
          <UiBadge
            v-if="summary"
            :variant="summaryTone"
            class="max-w-full truncate"
          >
            {{ summary }}
          </UiBadge>
        </slot>
        <ChevronDown
          class="w-3.5 h-3.5 text-label-tertiary shrink-0 transition-transform duration-150"
          :class="isOpen ? 'rotate-180' : ''"
        />
      </span>
    </button>

    <div
      v-if="keepMounted || isOpen"
      v-show="isOpen"
      :id="panelId"
      data-testid="collapsible-body"
      class="px-3 pb-3 pt-1 hairline-t flex flex-col gap-2.5"
    >
      <slot />
    </div>
  </div>
</template>
