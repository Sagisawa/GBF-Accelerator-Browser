<script setup lang="ts">
import { computed } from 'vue'
import { Minus, Monitor, Plus } from 'lucide-vue-next'
import {
  clampGameZoomFactor,
  clampWindowOpacity,
  DEFAULT_GAME_ZOOM_FACTOR,
  DEFAULT_WINDOW_OPACITY,
  MAX_WINDOW_OPACITY,
  MIN_WINDOW_OPACITY,
  WINDOW_OPACITY_STEP,
} from '@shared/types'
import {
  getAlwaysOnTopShortcutLabel,
  getResetWindowOpacityShortcutLabel,
} from '@shared/platform'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiRange from '../../components/ui/UiRange.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../../components/ui/UiToggleSwitch.vue'

const store = useShellStore()
const { t } = useI18n()

const zoomPercent = computed(() => Math.round((store.layout.gameZoomFactor ?? 1) * 100))
const windowOpacity = computed(() => clampWindowOpacity(store.appSettings.windowOpacity))
const windowOpacityPercent = computed(() => Math.round(windowOpacity.value * 100))
const showOpacityUnfocusedOption = computed(
  () => windowOpacity.value < MAX_WINDOW_OPACITY || store.appSettings.windowOpacityOnlyWhenUnfocused,
)
const alwaysOnTopShortcut = computed(() => getAlwaysOnTopShortcutLabel(store.appMeta.platform))
const resetWindowOpacityShortcut = computed(() =>
  getResetWindowOpacityShortcutLabel(store.appMeta.platform),
)
</script>

<template>
  <UiCard
    data-settings-section="window-behavior"
    data-testid="settings-window-card"
    class="scroll-mt-2"
  >
    <UiCardHeader :title="t('settings.window.title')">
      <template #icon><Monitor class="w-4 h-4 text-sys-blue" /></template>
    </UiCardHeader>

    <div class="flex flex-col text-fs-12">
      <div class="py-2.5 pt-0.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <span class="text-fs-13 font-medium text-label-primary">{{
          t('settings.window.gameZoomLabel')
        }}</span>
        <div class="ui-field inline-flex items-center gap-0.5 rounded-xl p-0.5 ml-auto">
          <button
            type="button"
            class="w-6 h-6 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95"
            @click="store.setGameZoom(clampGameZoomFactor((store.layout.gameZoomFactor ?? 1) - 0.1))"
          >
            <Minus class="w-3 h-3" />
          </button>
          <button
            type="button"
            class="px-2.5 min-h-6 py-0.5 rounded-lg text-label-primary hover:bg-slate-500/10 font-mono tnum font-semibold cursor-pointer"
            :title="t('settings.window.gameZoomResetTip', { percent: zoomPercent })"
            @click="store.setGameZoom(DEFAULT_GAME_ZOOM_FACTOR)"
          >
            {{ zoomPercent }}%
          </button>
          <button
            type="button"
            class="w-6 h-6 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95"
            @click="store.setGameZoom(clampGameZoomFactor((store.layout.gameZoomFactor ?? 1) + 0.1))"
          >
            <Plus class="w-3 h-3" />
          </button>
        </div>
      </div>

      <UiSettingRow
        :label="t('settings.window.alwaysOnTop', { shortcut: alwaysOnTopShortcut })"
        :model-value="store.layout.alwaysOnTop"
        @update:model-value="store.toggleAlwaysOnTop()"
      />

      <div data-testid="window-opacity-row" class="py-2.5 hairline-b space-y-1.5">
        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
            t('settings.window.windowOpacityLabel')
          }}</span>
          <div class="flex items-center gap-2 ml-auto">
            <UiRange
              data-testid="window-opacity-slider"
              :min="MIN_WINDOW_OPACITY"
              :max="MAX_WINDOW_OPACITY"
              :step="WINDOW_OPACITY_STEP"
              :model-value="windowOpacity"
              class="w-28 sm:w-32"
              @update:model-value="store.setWindowOpacity(clampWindowOpacity($event))"
            />
            <button
              type="button"
              data-testid="window-opacity-reset"
              class="min-w-[46px] px-2 py-0.5 rounded-lg ui-control font-mono tnum text-fs-11 font-medium text-center cursor-pointer active:scale-95"
              :title="
                t('settings.window.windowOpacityResetTip', {
                  percent: windowOpacityPercent,
                  shortcut: resetWindowOpacityShortcut,
                })
              "
              @click="store.setWindowOpacity(DEFAULT_WINDOW_OPACITY)"
            >
              {{ windowOpacityPercent }}%
            </button>
          </div>
        </div>

        <p class="text-fs-11 text-label-tertiary leading-snug">
          {{ t('settings.window.windowOpacityHint', { shortcut: resetWindowOpacityShortcut }) }}
        </p>

        <div
          v-if="showOpacityUnfocusedOption"
          data-testid="window-opacity-unfocused-panel"
          class="rounded-xl inset-panel px-2.5 py-2 flex items-center justify-between gap-3 animate-fade-soft"
        >
          <div
            class="min-w-0 pr-1 cursor-pointer select-none"
            @click="
              store.setWindowOpacityOnlyWhenUnfocused(
                !store.appSettings.windowOpacityOnlyWhenUnfocused,
              )
            "
          >
            <div class="text-fs-12 font-medium text-label-primary">
              {{ t('settings.window.windowOpacityOnlyWhenUnfocused') }}
            </div>
            <div class="text-fs-11 text-label-tertiary leading-snug mt-0.5">
              {{ t('settings.window.windowOpacityOnlyWhenUnfocusedHint') }}
            </div>
          </div>
          <UiToggleSwitch
            data-testid="window-opacity-unfocused-toggle"
            :model-value="store.appSettings.windowOpacityOnlyWhenUnfocused"
            :aria-label="t('settings.window.windowOpacityOnlyWhenUnfocused')"
            @update:model-value="store.setWindowOpacityOnlyWhenUnfocused($event)"
          />
        </div>
      </div>

      <UiSettingRow
        :label="t('settings.window.keepRunningInBackground')"
        :title="t('settings.window.keepRunningInBackgroundHint')"
        :model-value="store.appSettings.keepRunningInBackground"
        @update:model-value="store.setKeepRunningInBackground($event)"
      />

      <UiSettingRow
        class="pb-0.5"
        :label="t('settings.window.overlayPersistentWhenUnfocused')"
        :title="t('settings.window.overlayPersistentWhenUnfocusedHint')"
        :model-value="store.appSettings.overlayPersistentWhenUnfocused"
        @update:model-value="store.setOverlayPersistentWhenUnfocused($event)"
      />
    </div>
  </UiCard>
</template>
