<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Minus, Plus } from 'lucide-vue-next'
import {
  clampImmersiveDragAreaHeightPx,
  clampImmersiveHandleOpacity,
  clampImmersiveHoverDelayMs,
  clampImmersiveToolbarHideDelayMs,
  DEFAULT_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
  DEFAULT_IMMERSIVE_HANDLE_OPACITY,
  DEFAULT_IMMERSIVE_HOVER_DELAY_MS,
  DEFAULT_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS,
  IMMERSIVE_DRAG_AREA_HEIGHT_STEP_PX,
  IMMERSIVE_HANDLE_OPACITY_STEP,
  IMMERSIVE_HOVER_DELAY_STEP_MS,
  IMMERSIVE_TOOLBAR_HIDE_DELAY_STEP_MS,
  MAX_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
  MAX_IMMERSIVE_HANDLE_OPACITY,
  MAX_IMMERSIVE_HOVER_DELAY_MS,
  MAX_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS,
  MIN_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
  MIN_IMMERSIVE_HANDLE_OPACITY,
  MIN_IMMERSIVE_HOVER_DELAY_MS,
  MIN_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS,
  type ImmersiveHoverArea,
  type ImmersiveHoverCenterAnchor,
  type ImmersiveToolbarTriggerMode,
} from '@shared/types'
import { getImmersiveModeShortcutLabel } from '@shared/platform'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiRange from '../../components/ui/UiRange.vue'
import UiSegmentedControl from '../../components/ui/UiSegmentedControl.vue'

const store = useShellStore()
const { t } = useI18n()

const immersiveModeShortcut = computed(() => getImmersiveModeShortcutLabel(store.appMeta.platform))
const immersiveTriggerOptions = computed<
  ReadonlyArray<{ value: ImmersiveToolbarTriggerMode; label: string }>
>(() => [
  { value: 'handle', label: t('settings.window.immersiveTriggerHandle') },
  { value: 'hover', label: t('settings.window.immersiveTriggerHover') },
  { value: 'shortcut', label: t('settings.window.immersiveTriggerShortcut') },
])
const immersiveHoverAreaOptions = computed<
  ReadonlyArray<{ value: ImmersiveHoverArea; label: string }>
>(() => [
  { value: 'center', label: t('settings.window.immersiveHoverAreaCenter') },
  { value: 'full', label: t('settings.window.immersiveHoverAreaFull') },
])
const immersiveHoverCenterAnchorOptions = computed<
  ReadonlyArray<{ value: ImmersiveHoverCenterAnchor; label: string }>
>(() => [
  { value: 'main', label: t('settings.window.immersiveHoverCenterAnchorMain') },
  { value: 'window', label: t('settings.window.immersiveHoverCenterAnchorWindow') },
])
const showImmersiveHoverCenterAnchor = computed(
  () =>
    store.appSettings.immersiveHoverArea === 'center' &&
    store.appSettings.toolPanelAttachment === 'inline',
)
function formatDelaySeconds(ms: number): string {
  return (ms / 1000).toFixed(1)
}
const immersiveHoverDelayMs = computed(() =>
  clampImmersiveHoverDelayMs(store.appSettings.immersiveHoverDelayMs),
)
const immersiveHoverDelaySecondsText = computed(() =>
  formatDelaySeconds(immersiveHoverDelayMs.value),
)
const immersiveHoverDelayDisplay = computed(() =>
  immersiveHoverDelayMs.value === 0
    ? `0s (${t('settings.window.immersiveHoverDelayInstant')})`
    : `${immersiveHoverDelaySecondsText.value}s`,
)
const draftToolbarHideDelayMs = ref<number | null>(null)
watch(
  () => store.appSettings.immersiveToolbarHideDelayMs,
  () => {
    draftToolbarHideDelayMs.value = null
  },
)
const immersiveToolbarHideDelayMs = computed(() =>
  clampImmersiveToolbarHideDelayMs(
    draftToolbarHideDelayMs.value ?? store.appSettings.immersiveToolbarHideDelayMs,
  ),
)
const immersiveToolbarHideDelaySecondsText = computed(() =>
  formatDelaySeconds(immersiveToolbarHideDelayMs.value),
)
const immersiveToolbarHideDelayDisplay = computed(() =>
  immersiveToolbarHideDelayMs.value === 0 ? '0s' : `${immersiveToolbarHideDelaySecondsText.value}s`,
)
function onToolbarHideDelayInput(value: number): void {
  draftToolbarHideDelayMs.value = clampImmersiveToolbarHideDelayMs(value)
}
function commitToolbarHideDelay(event: Event): void {
  const target = event.target as HTMLInputElement | null
  const raw = target ? Number(target.value) : draftToolbarHideDelayMs.value
  const next = clampImmersiveToolbarHideDelayMs(
    raw ?? store.appSettings.immersiveToolbarHideDelayMs,
  )
  if (next === clampImmersiveToolbarHideDelayMs(store.appSettings.immersiveToolbarHideDelayMs)) {
    draftToolbarHideDelayMs.value = null
    return
  }
  draftToolbarHideDelayMs.value = next
  void Promise.resolve(
    store.patchImmersiveSettings({ immersiveToolbarHideDelayMs: next }),
  ).finally(() => {
    if (draftToolbarHideDelayMs.value === next) {
      draftToolbarHideDelayMs.value = null
    }
  })
}
function resetToolbarHideDelay(): void {
  draftToolbarHideDelayMs.value = null
  void store.patchImmersiveSettings({
    immersiveToolbarHideDelayMs: DEFAULT_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS,
  })
}
const immersiveDragAreaHeightPx = computed(() =>
  clampImmersiveDragAreaHeightPx(store.appSettings.immersiveDragAreaHeightPx),
)
const immersiveDragAreaDisplay = computed(() =>
  immersiveDragAreaHeightPx.value === 0
    ? t('settings.window.immersiveDragAreaOff')
    : `${immersiveDragAreaHeightPx.value}px`,
)
function stepImmersiveDragArea(direction: 1 | -1): void {
  void store.patchImmersiveSettings({
    immersiveDragAreaHeightPx: clampImmersiveDragAreaHeightPx(
      immersiveDragAreaHeightPx.value + direction * IMMERSIVE_DRAG_AREA_HEIGHT_STEP_PX,
    ),
  })
}
const immersiveHandleOpacity = computed(() =>
  clampImmersiveHandleOpacity(store.appSettings.immersiveHandleOpacity),
)
const immersiveHandleOpacityPercent = computed(() =>
  Math.round(immersiveHandleOpacity.value * 100),
)
const defaultImmersiveHandleOpacityPercent = Math.round(DEFAULT_IMMERSIVE_HANDLE_OPACITY * 100)
const immersiveTriggerHint = computed(() => {
  const mode = store.appSettings.immersiveToolbarTrigger
  if (mode === 'hover') return t('settings.window.immersiveTriggerHintHover')
  if (mode === 'shortcut') {
    return t('settings.window.immersiveTriggerHintShortcut', {
      shortcut: immersiveModeShortcut.value,
    })
  }
  return t('settings.window.immersiveTriggerHintHandle')
})
</script>

<template>
  <div class="flex flex-col gap-2.5 text-fs-12">
    <div class="flex flex-col gap-1">
      <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <span class="text-label-secondary font-medium shrink-0">{{
          t('settings.window.immersiveTriggerLabel')
        }}</span>
        <UiSegmentedControl
          class="max-w-full ml-auto"
          size="xs"
          :model-value="store.appSettings.immersiveToolbarTrigger"
          :options="immersiveTriggerOptions"
          @update:model-value="
            store.patchImmersiveSettings({
              immersiveToolbarTrigger: $event as ImmersiveToolbarTriggerMode,
            })
          "
        />
      </div>
      <p class="text-fs-11 text-label-tertiary leading-snug">
        {{ immersiveTriggerHint }}
      </p>
    </div>

    <div
      v-if="store.appSettings.immersiveToolbarTrigger === 'handle'"
      class="hairline-t pt-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
    >
      <span class="text-label-secondary font-medium shrink-0">{{
        t('settings.window.immersiveHandleOpacityLabel')
      }}</span>
      <div class="flex items-center gap-2 flex-1 min-w-[140px] max-w-[210px] ml-auto">
        <UiRange
          data-testid="immersive-handle-opacity-range"
          :min="MIN_IMMERSIVE_HANDLE_OPACITY"
          :max="MAX_IMMERSIVE_HANDLE_OPACITY"
          :step="IMMERSIVE_HANDLE_OPACITY_STEP"
          :model-value="immersiveHandleOpacity"
          class="flex-1 min-w-0"
          @update:model-value="
            store.patchImmersiveSettings({
              immersiveHandleOpacity: clampImmersiveHandleOpacity($event),
            })
          "
        />
        <button
          type="button"
          data-testid="immersive-handle-opacity-reset"
          class="px-2 min-h-6 py-0.5 min-w-[46px] rounded-lg text-label-primary hover:bg-slate-500/10 font-mono tnum font-semibold cursor-pointer"
          :title="
            t('settings.window.immersiveHandleOpacityResetTip', {
              percent: immersiveHandleOpacityPercent,
              defaultPercent: defaultImmersiveHandleOpacityPercent,
            })
          "
          @click="
            store.patchImmersiveSettings({
              immersiveHandleOpacity: DEFAULT_IMMERSIVE_HANDLE_OPACITY,
            })
          "
        >
          {{ immersiveHandleOpacityPercent }}%
        </button>
      </div>
    </div>

    <div
      v-if="store.appSettings.immersiveToolbarTrigger === 'hover'"
      class="hairline-t pt-2.5 flex flex-col gap-2"
    >
      <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <span class="text-label-secondary font-medium shrink-0">{{
          t('settings.window.immersiveHoverAreaLabel')
        }}</span>
        <UiSegmentedControl
          class="max-w-full ml-auto"
          size="xs"
          :model-value="store.appSettings.immersiveHoverArea"
          :options="immersiveHoverAreaOptions"
          @update:model-value="
            store.patchImmersiveSettings({ immersiveHoverArea: $event as ImmersiveHoverArea })
          "
        />
      </div>

      <div
        v-if="showImmersiveHoverCenterAnchor"
        data-testid="immersive-hover-center-anchor-row"
        class="flex flex-col gap-1"
      >
        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span class="text-label-secondary font-medium shrink-0">{{
            t('settings.window.immersiveHoverCenterAnchorLabel')
          }}</span>
          <UiSegmentedControl
            class="max-w-full ml-auto"
            size="xs"
            :model-value="store.appSettings.immersiveHoverCenterAnchor"
            :options="immersiveHoverCenterAnchorOptions"
            @update:model-value="
              store.patchImmersiveSettings({
                immersiveHoverCenterAnchor: $event as ImmersiveHoverCenterAnchor,
              })
            "
          />
        </div>
        <p class="text-fs-11 text-label-tertiary leading-snug">
          {{ t('settings.window.immersiveHoverCenterAnchorHint') }}
        </p>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <span class="text-label-secondary font-medium shrink-0">{{
          t('settings.window.immersiveHoverDelayLabel')
        }}</span>
        <div class="ui-field inline-flex items-center gap-0.5 rounded-xl p-0.5 ml-auto">
          <button
            type="button"
            data-testid="immersive-hover-delay-dec"
            class="w-6 h-6 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
            :disabled="immersiveHoverDelayMs <= MIN_IMMERSIVE_HOVER_DELAY_MS"
            @click="
              store.patchImmersiveSettings({
                immersiveHoverDelayMs: clampImmersiveHoverDelayMs(
                  immersiveHoverDelayMs - IMMERSIVE_HOVER_DELAY_STEP_MS,
                ),
              })
            "
          >
            <Minus class="w-3 h-3" />
          </button>
          <button
            type="button"
            data-testid="immersive-hover-delay-reset"
            class="px-2.5 min-h-6 py-0.5 rounded-lg text-label-primary hover:bg-slate-500/10 font-mono tnum font-semibold cursor-pointer"
            :title="
              t('settings.window.immersiveHoverDelayResetTip', {
                seconds: immersiveHoverDelaySecondsText,
              })
            "
            @click="
              store.patchImmersiveSettings({
                immersiveHoverDelayMs: DEFAULT_IMMERSIVE_HOVER_DELAY_MS,
              })
            "
          >
            {{ immersiveHoverDelayDisplay }}
          </button>
          <button
            type="button"
            data-testid="immersive-hover-delay-inc"
            class="w-6 h-6 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
            :disabled="immersiveHoverDelayMs >= MAX_IMMERSIVE_HOVER_DELAY_MS"
            @click="
              store.patchImmersiveSettings({
                immersiveHoverDelayMs: clampImmersiveHoverDelayMs(
                  immersiveHoverDelayMs + IMMERSIVE_HOVER_DELAY_STEP_MS,
                ),
              })
            "
          >
            <Plus class="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>

    <div
      v-if="store.appSettings.immersiveToolbarTrigger !== 'shortcut'"
      data-testid="immersive-toolbar-hide-delay-row"
      class="hairline-t pt-2.5 flex flex-col gap-1"
    >
      <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <span class="text-label-secondary font-medium shrink-0">{{
          t('settings.window.immersiveToolbarHideDelayLabel')
        }}</span>
        <div class="flex items-center gap-2 flex-1 min-w-[140px] max-w-[210px] ml-auto">
          <UiRange
            data-testid="immersive-toolbar-hide-delay-range"
            :aria-label="t('settings.window.immersiveToolbarHideDelayLabel')"
            :min="MIN_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS"
            :max="MAX_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS"
            :step="IMMERSIVE_TOOLBAR_HIDE_DELAY_STEP_MS"
            :model-value="immersiveToolbarHideDelayMs"
            class="flex-1 min-w-0"
            @update:model-value="onToolbarHideDelayInput"
            @change="commitToolbarHideDelay"
          />
          <button
            type="button"
            data-testid="immersive-toolbar-hide-delay-reset"
            class="px-2 min-h-6 py-0.5 min-w-[48px] text-center rounded-lg text-label-primary hover:bg-slate-500/10 font-mono tnum font-semibold cursor-pointer whitespace-nowrap"
            :title="
              t('settings.window.immersiveToolbarHideDelayResetTip', {
                seconds: immersiveToolbarHideDelaySecondsText,
              })
            "
            @click="resetToolbarHideDelay"
          >
            {{ immersiveToolbarHideDelayDisplay }}
          </button>
        </div>
      </div>
      <p class="text-fs-11 text-label-tertiary leading-snug">
        {{ t('settings.window.immersiveToolbarHideDelayHint') }}
      </p>
    </div>

    <div class="hairline-t pt-2.5 flex flex-col gap-1">
      <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <span class="text-label-secondary font-medium shrink-0">{{
          t('settings.window.immersiveDragAreaLabel')
        }}</span>
        <div class="ui-field inline-flex items-center gap-0.5 rounded-xl p-0.5 ml-auto">
          <button
            type="button"
            data-testid="immersive-drag-area-dec"
            class="w-6 h-6 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
            :disabled="immersiveDragAreaHeightPx <= MIN_IMMERSIVE_DRAG_AREA_HEIGHT_PX"
            @click="stepImmersiveDragArea(-1)"
          >
            <Minus class="w-3 h-3" />
          </button>
          <button
            type="button"
            data-testid="immersive-drag-area-reset"
            class="px-2.5 min-h-6 py-0.5 min-w-[52px] rounded-lg text-label-primary hover:bg-slate-500/10 font-mono tnum font-semibold cursor-pointer"
            :title="
              t('settings.window.immersiveDragAreaResetTip', {
                px: immersiveDragAreaHeightPx,
                defaultPx: DEFAULT_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
              })
            "
            @click="
              store.patchImmersiveSettings({
                immersiveDragAreaHeightPx: DEFAULT_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
              })
            "
          >
            {{ immersiveDragAreaDisplay }}
          </button>
          <button
            type="button"
            data-testid="immersive-drag-area-inc"
            class="w-6 h-6 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
            :disabled="immersiveDragAreaHeightPx >= MAX_IMMERSIVE_DRAG_AREA_HEIGHT_PX"
            @click="stepImmersiveDragArea(1)"
          >
            <Plus class="w-3 h-3" />
          </button>
        </div>
      </div>
      <p class="text-fs-11 text-label-tertiary leading-snug">
        {{ t('settings.window.immersiveDragAreaHint') }}
      </p>
    </div>
  </div>
</template>
