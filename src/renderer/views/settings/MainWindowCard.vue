<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Minus, Monitor, Plus, RotateCcw } from 'lucide-vue-next'
import {
  clampGameZoomFactor,
  clampWindowOpacity,
  DEFAULT_GAME_ZOOM_FACTOR,
  DEFAULT_WINDOW_OPACITY,
  GAME_ZOOM_STEP,
  MAX_GAME_ZOOM_FACTOR,
  MAX_WINDOW_OPACITY,
  MIN_GAME_ZOOM_FACTOR,
  MIN_WINDOW_OPACITY,
  parseGameZoomPercentInput,
  stepGameZoomFactor,
  WINDOW_OPACITY_STEP,
} from '@shared/types'
import {
  getAlwaysOnTopShortcutLabel,
  getResetWindowOpacityShortcutLabel,
} from '@shared/platform'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiRange from '../../components/ui/UiRange.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../../components/ui/UiToggleSwitch.vue'

const store = useShellStore()
const { t } = useI18n()

const MIN_ZOOM_PERCENT = Math.round(MIN_GAME_ZOOM_FACTOR * 100)
const MAX_ZOOM_PERCENT = Math.round(MAX_GAME_ZOOM_FACTOR * 100)
const DEFAULT_ZOOM_PERCENT = Math.round(DEFAULT_GAME_ZOOM_FACTOR * 100)

const zoomInputRef = ref<HTMLInputElement | null>(null)
const isEditingZoom = ref(false)
const isZoomDraftDirty = ref(false)
const zoomDraft = ref('')
const pendingZoom = ref<number | null>(null)
let zoomRequestSeq = 0
let selectOnNextMouseUp = false

const effectiveZoomFactor = computed(() =>
  clampGameZoomFactor(pendingZoom.value ?? store.layout.gameZoomFactor ?? DEFAULT_GAME_ZOOM_FACTOR),
)
const zoomPercent = computed(() => Math.round(effectiveZoomFactor.value * 100))
const isCustomZoom = computed(() => zoomPercent.value !== DEFAULT_ZOOM_PERCENT)
const zoomInputDisplay = computed(() => {
  if (!isEditingZoom.value) return `${zoomPercent.value}%`
  return isZoomDraftDirty.value ? zoomDraft.value : String(zoomPercent.value)
})

async function applyGameZoom(rawZoom: number): Promise<void> {
  const nextZoom = clampGameZoomFactor(rawZoom)
  if (nextZoom === effectiveZoomFactor.value) return
  pendingZoom.value = nextZoom
  const seq = ++zoomRequestSeq
  try {
    await store.setGameZoom(nextZoom)
  } catch (err) {
    console.error('[MainWindowCard] Failed to set game zoom:', err)
  } finally {
    if (seq === zoomRequestSeq) {
      pendingZoom.value = null
    }
  }
}

function stepGameZoom(direction: 1 | -1): void {
  void applyGameZoom(stepGameZoomFactor(effectiveZoomFactor.value, direction, GAME_ZOOM_STEP))
}

function resetGameZoom(): void {
  isEditingZoom.value = false
  isZoomDraftDirty.value = false
  selectOnNextMouseUp = false
  zoomInputRef.value?.blur()
  void applyGameZoom(DEFAULT_GAME_ZOOM_FACTOR)
}

function onZoomInputFocus(event: FocusEvent): void {
  isEditingZoom.value = true
  isZoomDraftDirty.value = false
  zoomDraft.value = String(zoomPercent.value)
  selectOnNextMouseUp = true
  const input = event.target as HTMLInputElement | null
  void nextTick(() => {
    input?.select()
  })
}

function onZoomInputMouseUp(event: MouseEvent): void {
  if (!selectOnNextMouseUp) return
  event.preventDefault()
  selectOnNextMouseUp = false
  ;(event.target as HTMLInputElement | null)?.select()
}

function onZoomInput(event: Event): void {
  selectOnNextMouseUp = false
  isZoomDraftDirty.value = true
  zoomDraft.value = (event.target as HTMLInputElement).value
}

function commitZoomDraft(): void {
  const parsed = parseGameZoomPercentInput(zoomDraft.value)
  if (parsed !== null) {
    void applyGameZoom(parsed)
  }
}

function onZoomInputBlur(): void {
  selectOnNextMouseUp = false
  if (!isEditingZoom.value) return
  if (isZoomDraftDirty.value) {
    commitZoomDraft()
  }
  isEditingZoom.value = false
  isZoomDraftDirty.value = false
}

function onZoomInputKeydown(event: KeyboardEvent): void {
  selectOnNextMouseUp = false
  if (event.isComposing || event.key === 'Process') return
  if (event.key === 'Enter') {
    event.preventDefault()
    if (isZoomDraftDirty.value) {
      commitZoomDraft()
    }
    isEditingZoom.value = false
    isZoomDraftDirty.value = false
    zoomInputRef.value?.blur()
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    isEditingZoom.value = false
    isZoomDraftDirty.value = false
    zoomInputRef.value?.blur()
    return
  }
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()
    const direction: 1 | -1 = event.key === 'ArrowUp' ? 1 : -1
    const step = event.shiftKey ? GAME_ZOOM_STEP : 0.01
    const base =
      (isZoomDraftDirty.value ? parseGameZoomPercentInput(zoomDraft.value) : null) ??
      effectiveZoomFactor.value
    const nextZoom = stepGameZoomFactor(base, direction, step)
    zoomDraft.value = String(Math.round(nextZoom * 100))
    isZoomDraftDirty.value = false
    void applyGameZoom(nextZoom)
  }
}

const windowOpacity = computed(() => clampWindowOpacity(store.appSettings.windowOpacity))
const windowOpacityPercent = computed(() => Math.round(windowOpacity.value * 100))
const showOpacityUnfocusedOption = computed(
  () => windowOpacity.value < MAX_WINDOW_OPACITY || store.appSettings.windowOpacityOnlyWhenUnfocused,
)
const alwaysOnTopShortcut = computed(() => getAlwaysOnTopShortcutLabel(store.appMeta.platform))
const resetWindowOpacityShortcut = computed(() =>
  getResetWindowOpacityShortcutLabel(store.appMeta.platform),
)
const showDirectCompositionOption = computed(() => store.appMeta.platform === 'win32')
const directCompositionNeedsRestart = computed(
  () =>
    showDirectCompositionOption.value &&
    typeof store.appMeta.directCompositionDisabled === 'boolean' &&
    store.appSettings.disableDirectComposition !== store.appMeta.directCompositionDisabled,
)
const directCompositionForcedByCli = computed(
  () =>
    directCompositionNeedsRestart.value &&
    Boolean(store.appMeta.directCompositionDisabledByCli) &&
    !store.appSettings.disableDirectComposition,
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
      <div
        data-testid="game-zoom-row"
        class="py-2.5 pt-0.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
      >
        <span class="text-fs-13 font-medium text-label-primary">{{
          t('settings.window.gameZoomLabel')
        }}</span>
        <div class="flex items-center gap-1.5 ml-auto shrink-0">
          <button
            v-if="isCustomZoom"
            type="button"
            data-testid="game-zoom-reset"
            class="w-7 h-7 rounded-lg ui-control flex items-center justify-center text-label-secondary hover:text-label-primary cursor-pointer active:scale-95"
            :title="t('settings.window.gameZoomResetTip', { percent: zoomPercent })"
            :aria-label="t('settings.window.gameZoomResetTip', { percent: zoomPercent })"
            @mousedown.prevent
            @click="resetGameZoom"
          >
            <RotateCcw class="w-3.5 h-3.5" />
          </button>
          <div class="ui-field inline-flex items-center gap-0.5 rounded-xl p-0.5">
            <button
              type="button"
              data-testid="game-zoom-dec"
              class="w-6 h-6 shrink-0 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
              :disabled="effectiveZoomFactor <= MIN_GAME_ZOOM_FACTOR"
              :title="t('settings.window.gameZoomDecrease')"
              :aria-label="t('settings.window.gameZoomDecrease')"
              @click="stepGameZoom(-1)"
            >
              <Minus class="w-3 h-3" />
            </button>
            <input
              ref="zoomInputRef"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              spellcheck="false"
              data-testid="game-zoom-input"
              class="w-[64px] shrink-0 min-h-6 px-1 py-0.5 rounded-lg text-center text-label-primary hover:bg-slate-500/10 focus:bg-transparent font-mono tnum font-semibold cursor-text"
              :value="zoomInputDisplay"
              :aria-label="t('settings.window.gameZoomLabel')"
              :title="
                t('settings.window.gameZoomInputTip', {
                  percent: zoomPercent,
                  min: MIN_ZOOM_PERCENT,
                  max: MAX_ZOOM_PERCENT,
                })
              "
              @focus="onZoomInputFocus"
              @mouseup="onZoomInputMouseUp"
              @input="onZoomInput"
              @blur="onZoomInputBlur"
              @keydown="onZoomInputKeydown"
            />
            <button
              type="button"
              data-testid="game-zoom-inc"
              class="w-6 h-6 shrink-0 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
              :disabled="effectiveZoomFactor >= MAX_GAME_ZOOM_FACTOR"
              :title="t('settings.window.gameZoomIncrease')"
              :aria-label="t('settings.window.gameZoomIncrease')"
              @click="stepGameZoom(1)"
            >
              <Plus class="w-3 h-3" />
            </button>
          </div>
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
              @update:model-value="
                store.patchWindowSettings({ windowOpacity: clampWindowOpacity($event) })
              "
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
              @click="store.patchWindowSettings({ windowOpacity: DEFAULT_WINDOW_OPACITY })"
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
              store.patchWindowSettings({
                windowOpacityOnlyWhenUnfocused: !store.appSettings.windowOpacityOnlyWhenUnfocused,
              })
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
            @update:model-value="
              store.patchWindowSettings({ windowOpacityOnlyWhenUnfocused: $event })
            "
          />
        </div>
      </div>

      <UiSettingRow
        :label="t('settings.window.keepRunningInBackground')"
        :title="t('settings.window.keepRunningInBackgroundHint')"
        :model-value="store.appSettings.keepRunningInBackground"
        @update:model-value="store.patchGeneralSettings({ keepRunningInBackground: $event })"
      />

      <UiSettingRow
        :class="{ 'pb-0.5': !showDirectCompositionOption }"
        :label="t('settings.window.overlayPersistentWhenUnfocused')"
        :title="t('settings.window.overlayPersistentWhenUnfocusedHint')"
        :model-value="store.appSettings.overlayPersistentWhenUnfocused"
        @update:model-value="
          store.patchWindowSettings({ overlayPersistentWhenUnfocused: $event })
        "
      />

      <UiSettingRow
        v-if="showDirectCompositionOption"
        data-testid="disable-direct-composition-row"
        class="pb-0.5"
        :label="t('settings.window.disableDirectComposition')"
        :description="t('settings.window.disableDirectCompositionHint')"
        :model-value="store.appSettings.disableDirectComposition"
        @update:model-value="
          store.patchWindowSettings({ disableDirectComposition: $event })
        "
      >
        <UiInsetPanel
          v-if="directCompositionForcedByCli"
          data-testid="disable-direct-composition-cli-notice"
          class="text-fs-11 leading-snug text-label-secondary animate-fade-soft"
        >
          {{ t('settings.window.disableDirectCompositionCliNotice') }}
        </UiInsetPanel>
        <UiInsetPanel
          v-else-if="directCompositionNeedsRestart"
          data-testid="disable-direct-composition-restart-notice"
          tone="amber"
          class="flex items-center justify-between gap-2 text-fs-11 leading-snug animate-fade-soft"
        >
          <span>{{ t('settings.window.disableDirectCompositionRestartNotice') }}</span>
          <UiButton
            data-testid="disable-direct-composition-restart-btn"
            size="xs"
            class="shrink-0"
            @click="store.restartApp()"
          >
            {{ t('settings.window.disableDirectCompositionRestartBtn') }}
          </UiButton>
        </UiInsetPanel>
      </UiSettingRow>
    </div>
  </UiCard>
</template>
