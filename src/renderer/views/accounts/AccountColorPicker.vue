<script setup lang="ts">
import { computed } from 'vue'
import { Check, Pipette } from 'lucide-vue-next'
import { PROFILE_PRESET_COLORS } from '@shared/types'
import { useI18n } from '../../i18n'
import {
  getSwatchCheckInk,
  isPresetProfileColor,
  normalizeProfileHex,
} from './profileColor'

const props = withDefaults(
  defineProps<{
    modelValue: string
    compact?: boolean
    disabled?: boolean
  }>(),
  {
    compact: false,
    disabled: false,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const { t } = useI18n()

const normalizedValue = computed(() => normalizeProfileHex(props.modelValue))
const isCustomActive = computed(() => !isPresetProfileColor(normalizedValue.value))

function selectColor(color: string): void {
  if (props.disabled) return
  const next = normalizeProfileHex(color)
  if (next === normalizedValue.value) return
  emit('update:modelValue', next)
}

function onCustomColorInput(event: Event): void {
  if (props.disabled) return
  const target = event.target as HTMLInputElement | null
  if (!target?.value) return
  const next = normalizeProfileHex(target.value)
  if (next === normalizedValue.value) return
  emit('update:modelValue', next)
}
</script>

<template>
  <div
    data-testid="account-color-picker"
    class="flex flex-wrap items-center"
    :class="compact ? 'gap-1.5' : 'gap-2'"
  >
    <button
      v-for="preset in PROFILE_PRESET_COLORS"
      :key="preset"
      type="button"
      data-testid="account-color-swatch"
      :data-color="preset"
      :disabled="disabled"
      :aria-label="t('accounts.presetColorTip', { color: preset })"
      :aria-pressed="normalizedValue === preset.toLowerCase()"
      :title="t('accounts.presetColorTip', { color: preset })"
      class="relative inline-flex items-center justify-center rounded-full border transition-[transform,box-shadow,border-color] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/80 focus-visible:ring-offset-1 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900 disabled:opacity-50 disabled:cursor-not-allowed"
      :class="[
        compact ? 'w-5 h-5' : 'w-6 h-6',
        normalizedValue === preset.toLowerCase()
          ? 'ring-2 ring-sky-500 ring-offset-1 ring-offset-white dark:ring-offset-slate-900 scale-105 border-white/90 dark:border-slate-900/90'
          : 'border-black/15 dark:border-white/20 hover:scale-105',
      ]"
      :style="{ backgroundColor: preset }"
      @click="selectColor(preset)"
    >
      <Check
        v-if="normalizedValue === preset.toLowerCase()"
        :class="compact ? 'w-3 h-3' : 'w-3.5 h-3.5'"
        :stroke-width="2.75"
        :style="{ color: getSwatchCheckInk(preset) }"
      />
    </button>

    <span
      class="w-px bg-hairline shrink-0"
      :class="compact ? 'h-3.5 mx-0.5' : 'h-4 mx-0.5'"
      aria-hidden="true"
    />

    <label
      data-testid="account-custom-color-trigger"
      :title="t('accounts.customColorTip')"
      class="relative inline-flex items-center rounded-full border select-none focus-within:ring-2 focus-within:ring-sky-500/80 focus-within:ring-offset-1 focus-within:ring-offset-white dark:focus-within:ring-offset-slate-900"
      :class="[
        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
        compact
          ? [
              'justify-center w-5 h-5 transition-[transform,box-shadow,border-color,background-color] duration-150',
              !disabled ? 'hover:scale-105' : '',
              isCustomActive
                ? 'ring-2 ring-sky-500 ring-offset-1 ring-offset-white dark:ring-offset-slate-900 scale-105 border-white/90 dark:border-slate-900/90'
                : 'bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] border-slate-900/15 dark:border-white/20',
            ]
          : [
              'h-6 text-fs-11 font-medium transition-[background-color,border-color,color,box-shadow] duration-150',
              isCustomActive
                ? 'px-2 gap-1.5 bg-sys-blueBg border-sky-500/45 text-sys-blue ring-1 ring-sky-500/25'
                : 'px-2.5 gap-1 bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] border-slate-900/15 dark:border-white/15 text-label-secondary hover:text-label-primary',
            ],
      ]"
      :style="compact && isCustomActive ? { backgroundColor: normalizedValue } : undefined"
    >
      <template v-if="compact">
        <Check
          v-if="isCustomActive"
          class="w-3 h-3"
          :stroke-width="2.75"
          :style="{ color: getSwatchCheckInk(normalizedValue) }"
        />
        <Pipette
          v-else
          class="w-3 h-3 text-label-secondary pointer-events-none"
        />
      </template>
      <template v-else>
        <span
          v-if="isCustomActive"
          class="w-3.5 h-3.5 rounded-full inline-flex items-center justify-center shrink-0 ring-1 ring-black/15"
          :style="{ backgroundColor: normalizedValue }"
        >
          <Check
            class="w-2.5 h-2.5"
            :stroke-width="3"
            :style="{ color: getSwatchCheckInk(normalizedValue) }"
          />
        </span>
        <Pipette
          v-else
          class="w-3 h-3 shrink-0 pointer-events-none"
        />
        <span class="leading-none whitespace-nowrap">{{ t('accounts.customColorBtn') }}</span>
      </template>

      <input
        data-testid="account-custom-color-input"
        type="color"
        :value="normalizedValue"
        :disabled="disabled"
        :aria-label="t('accounts.customColorTip')"
        class="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
        @input="onCustomColorInput"
        @change="onCustomColorInput"
      />
    </label>
  </div>
</template>
