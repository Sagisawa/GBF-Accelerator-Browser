<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  ArrowLeftRight,
  ChevronDown,
  Keyboard,
  MapPin,
  Minus,
  Monitor,
  Pin,
  Plus,
} from 'lucide-vue-next'
import {
  clampGameZoomFactor,
  clampImmersiveDragAreaHeightPx,
  clampImmersiveHandleOpacity,
  clampImmersiveHoverDelayMs,
  DEFAULT_GAME_ZOOM_FACTOR,
  DEFAULT_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
  DEFAULT_IMMERSIVE_HANDLE_OPACITY,
  DEFAULT_IMMERSIVE_HOVER_DELAY_MS,
  IMMERSIVE_DRAG_AREA_HEIGHT_STEP_PX,
  IMMERSIVE_HANDLE_OPACITY_STEP,
  IMMERSIVE_HOVER_DELAY_STEP_MS,
  MAX_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
  MAX_IMMERSIVE_HANDLE_OPACITY,
  MAX_IMMERSIVE_HOVER_DELAY_MS,
  MIN_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
  MIN_IMMERSIVE_HANDLE_OPACITY,
  MIN_IMMERSIVE_HOVER_DELAY_MS,
  sanitizeCompanionStartPageUrl,
  sanitizeTopChromeOrder,
  sanitizeTopChromeTier,
  type AddressBarSearchEngine,
  type CompanionStartPageMode,
  type ImmersiveHoverArea,
  type ImmersiveToolbarTriggerMode,
} from '@shared/types'
import {
  getAddressBarShortcutLabel,
  getAlwaysOnTopShortcutLabel,
  getImmersiveModeShortcutLabel,
} from '@shared/platform'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiRange from '../../components/ui/UiRange.vue'
import UiSegmentedControl from '../../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../../components/ui/UiToggleSwitch.vue'

const props = defineProps<{
  expandImmersiveTrigger?: number
}>()

const store = useShellStore()
const { t } = useI18n()

const immersiveDetailsExpanded = ref(false)
watch(
  () => props.expandImmersiveTrigger,
  (next) => {
    if (next && next > 0) {
      immersiveDetailsExpanded.value = true
    }
  },
  { flush: 'sync' },
)
const showImmersiveDetails = computed(
  () => Boolean(store.layout.immersiveMode) || immersiveDetailsExpanded.value,
)

const zoomPercent = computed(() => Math.round((store.layout.gameZoomFactor ?? 1) * 100))
const isMac = computed(() => store.appMeta.platform === 'darwin')
const addressBarShortcut = computed(() => getAddressBarShortcutLabel(store.appMeta.platform))
const alwaysOnTopShortcut = computed(() => getAlwaysOnTopShortcutLabel(store.appMeta.platform))
const addressBarSearchOptions = computed<
  ReadonlyArray<{ value: AddressBarSearchEngine; label: string }>
>(() => [
  { value: 'google', label: t('settings.window.addressBarSearchGoogle') },
  { value: 'bing', label: t('settings.window.addressBarSearchBing') },
  { value: 'none', label: t('settings.window.addressBarSearchNone') },
])
const topChromeTierOptions = computed<
  ReadonlyArray<{ value: string; label: string }>
>(() => {
  const bookmarksFirst =
    sanitizeTopChromeOrder(store.appSettings.topChromeOrder) === 'bookmarks-first'
  return [
    { value: '0', label: t('settings.window.topChromeTierCompact') },
    {
      value: '1',
      label: bookmarksFirst
        ? t('settings.window.topChromeTierBookmarks')
        : t('settings.window.topChromeTierAddress'),
    },
    {
      value: '2',
      label: bookmarksFirst
        ? t('settings.window.topChromeTierAddress')
        : t('settings.window.topChromeTierBookmarks'),
    },
  ]
})
function toggleTopChromeOrder(): void {
  const current = sanitizeTopChromeOrder(store.appSettings.topChromeOrder)
  void store.setTopChromeOrder(current === 'bookmarks-first' ? 'address-first' : 'bookmarks-first')
}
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
const immersiveHoverDelayMs = computed(() =>
  clampImmersiveHoverDelayMs(store.appSettings.immersiveHoverDelayMs),
)
const immersiveHoverDelaySecondsText = computed(() =>
  (immersiveHoverDelayMs.value / 1000).toFixed(1),
)
const immersiveHoverDelayDisplay = computed(() =>
  immersiveHoverDelayMs.value === 0
    ? `0s (${t('settings.window.immersiveHoverDelayInstant')})`
    : `${immersiveHoverDelaySecondsText.value}s`,
)
const immersiveDragAreaHeightPx = computed(() =>
  clampImmersiveDragAreaHeightPx(store.appSettings.immersiveDragAreaHeightPx),
)
const immersiveDragAreaDisplay = computed(() =>
  immersiveDragAreaHeightPx.value === 0
    ? t('settings.window.immersiveDragAreaOff')
    : `${immersiveDragAreaHeightPx.value}px`,
)
function stepImmersiveDragArea(direction: 1 | -1): void {
  void store.setImmersiveDragAreaHeightPx(
    clampImmersiveDragAreaHeightPx(
      immersiveDragAreaHeightPx.value + direction * IMMERSIVE_DRAG_AREA_HEIGHT_STEP_PX,
    ),
  )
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
const currentImmersiveTriggerLabel = computed(() => {
  const mode = store.appSettings.immersiveToolbarTrigger
  return (
    immersiveTriggerOptions.value.find((opt) => opt.value === mode)?.label ??
    t('settings.window.immersiveTriggerHandle')
  )
})

const companionStartOptions = computed<
  ReadonlyArray<{ value: CompanionStartPageMode; label: string }>
>(() => [
  { value: 'current', label: t('settings.window.companionStartCurrent') },
  { value: 'mypage', label: t('settings.window.companionStartMypage') },
  { value: 'custom', label: t('settings.window.companionStartCustom') },
])
const companionCustomUrlDraft = ref('')
watch(
  [
    () => store.appSettings.companionStartPage.mode,
    () => store.appSettings.companionStartPage.customUrl,
  ],
  ([, nextUrl]) => {
    companionCustomUrlDraft.value = nextUrl ?? ''
  },
  { immediate: true },
)
const isCompanionCustomUrlInvalid = computed(() => {
  const trimmed = companionCustomUrlDraft.value.trim()
  return trimmed.length > 0 && !sanitizeCompanionStartPageUrl(trimmed)
})
const isCompanionCustomUrlDirty = computed(() => {
  const trimmed = companionCustomUrlDraft.value.trim()
  const saved = store.appSettings.companionStartPage.customUrl
  if (!trimmed) {
    return saved !== ''
  }
  const cleaned = sanitizeCompanionStartPageUrl(trimmed)
  return Boolean(cleaned) && cleaned !== saved
})
const isCompanionCustomUrlSaved = computed(
  () =>
    !isCompanionCustomUrlDirty.value &&
    !isCompanionCustomUrlInvalid.value &&
    Boolean(store.appSettings.companionStartPage.customUrl),
)
const currentCompanionCandidate = computed(() =>
  sanitizeCompanionStartPageUrl(store.layout.currentUrl),
)
const canUseCurrentUrlForCompanion = computed(() => Boolean(currentCompanionCandidate.value))

function commitCompanionCustomUrl(): void {
  const trimmed = companionCustomUrlDraft.value.trim()
  if (!trimmed) {
    companionCustomUrlDraft.value = ''
    void store.setCompanionStartPage({
      mode: store.appSettings.companionStartPage.mode,
      customUrl: '',
    })
    return
  }
  const cleaned = sanitizeCompanionStartPageUrl(trimmed)
  if (!cleaned) return
  companionCustomUrlDraft.value = cleaned
  void store.setCompanionStartPage({
    mode: store.appSettings.companionStartPage.mode,
    customUrl: cleaned,
  })
}

function useCurrentUrlForCompanion(): void {
  const current = currentCompanionCandidate.value
  if (!current) return
  companionCustomUrlDraft.value = current
  void store.setCompanionStartPage({
    mode: store.appSettings.companionStartPage.mode,
    customUrl: current,
  })
}

const recordingBossKey = ref(false)
const bossKeyHint = ref<string | null>(null)
const bossKeyDetailsExpanded = ref(false)
const showBossKeyDetails = computed(
  () =>
    store.appSettings.bossKey.enabled ||
    Boolean(store.appSettings.bossKeyError) ||
    bossKeyDetailsExpanded.value,
)
const BOSS_KEY_PRESETS = computed(() =>
  isMac.value ? ['Option+Q', 'Command+Shift+H', 'F9'] : ['Alt+Q', 'Ctrl+Shift+H', 'F9'],
)

function formatBossKeyLabel(acc: string): string {
  return isMac.value ? acc.replace(/\bAlt\b/g, 'Option') : acc
}

function eventToAccelerator(e: KeyboardEvent): string | null {
  const modifierCodes = new Set([
    'ControlLeft',
    'ControlRight',
    'AltLeft',
    'AltRight',
    'ShiftLeft',
    'ShiftRight',
    'MetaLeft',
    'MetaRight',
  ])
  if (modifierCodes.has(e.code)) return null

  const mods: string[] = []
  if (e.ctrlKey) mods.push('Ctrl')
  if (e.altKey) mods.push(isMac.value ? 'Option' : 'Alt')
  if (e.shiftKey) mods.push('Shift')
  if (e.metaKey) mods.push(isMac.value ? 'Command' : 'Super')

  let mainKey = ''
  if (/^Key([A-Z])$/.test(e.code)) {
    mainKey = e.code.slice(3)
  } else if (/^Digit([0-9])$/.test(e.code)) {
    mainKey = e.code.slice(5)
  } else if (/^F([1-9]|1[0-2])$/.test(e.code)) {
    mainKey = e.code
  } else {
    const map: Record<string, string> = {
      Space: 'Space',
      Tab: 'Tab',
      Enter: 'Return',
      Backspace: 'Backspace',
      Delete: 'Delete',
      Insert: 'Insert',
      Home: 'Home',
      End: 'End',
      PageUp: 'PageUp',
      PageDown: 'PageDown',
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right',
      Backquote: '`',
      Minus: '-',
      Equal: '=',
      BracketLeft: '[',
      BracketRight: ']',
      Backslash: '\\',
      Semicolon: ';',
      Quote: "'",
      Comma: ',',
      Period: '.',
      Slash: '/',
    }
    mainKey = map[e.code] ?? ''
  }

  if (!mainKey) return null
  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(mainKey)
  if (!isFunctionKey && mods.length === 0) {
    bossKeyHint.value = t(
      isMac.value ? 'settings.bossKey.hintNeedModifierMac' : 'settings.bossKey.hintNeedModifier',
    )
    return null
  }
  return [...mods, mainKey].join('+')
}

function onBossKeyRecordKeydown(e: KeyboardEvent): void {
  if (!recordingBossKey.value) return
  e.preventDefault()
  e.stopPropagation()
  if (e.code === 'Escape') {
    recordingBossKey.value = false
    bossKeyHint.value = null
    return
  }
  const acc = eventToAccelerator(e)
  if (!acc) return
  recordingBossKey.value = false
  bossKeyHint.value = null
  void store.updateBossKey({ accelerator: acc })
}

function applyBossKeyPreset(acc: string): void {
  recordingBossKey.value = false
  bossKeyHint.value = null
  void store.updateBossKey({ accelerator: acc })
}
</script>

<template>
  <UiCard>
    <UiCardHeader :title="t('settings.window.title')">
      <template #icon><Monitor class="w-4 h-4 text-sys-blue" /></template>
    </UiCardHeader>

    <div class="flex flex-col text-[12px]">
      <div class="py-2.5 pt-0.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <span class="text-[13px] font-medium text-label-primary tnum">{{
          t('settings.window.gameZoom', { percent: zoomPercent })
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
            class="px-2.5 h-6 rounded-lg text-label-primary hover:bg-slate-500/10 font-mono tnum font-semibold cursor-pointer"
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

      <div class="flex flex-col">
        <UiSettingRow
          :label="t('settings.window.alwaysOnTop', { shortcut: alwaysOnTopShortcut })"
          :model-value="store.layout.alwaysOnTop"
          @update:model-value="store.toggleAlwaysOnTop()"
        >
          <template #meta><Pin class="w-3.5 h-3.5 text-sys-blue" /></template>
        </UiSettingRow>

        <UiSettingRow
          :label="t('settings.window.keepRunningInBackground')"
          :title="t('settings.window.keepRunningInBackgroundHint')"
          :model-value="store.appSettings.keepRunningInBackground"
          @update:model-value="store.setKeepRunningInBackground($event)"
        />

        <UiSettingRow
          :label="t('settings.window.overlayPersistentWhenUnfocused')"
          :title="t('settings.window.overlayPersistentWhenUnfocusedHint')"
          :model-value="store.appSettings.overlayPersistentWhenUnfocused"
          @update:model-value="store.setOverlayPersistentWhenUnfocused($event)"
        />

        <UiSettingRow
          data-testid="address-bar-visible-row"
          :label="t('settings.window.addressBarVisibleLabel', { shortcut: addressBarShortcut })"
          :description="t('settings.window.addressBarVisibleHint', { shortcut: addressBarShortcut })"
          :model-value="store.appSettings.addressBarVisible"
          @update:model-value="store.setAddressBarVisible($event)"
        >
          <div class="rounded-xl inset-panel p-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 text-[12px]">
            <span class="text-label-secondary font-medium shrink-0">{{
              t('settings.window.addressBarSearchLabel')
            }}</span>
            <UiSegmentedControl
              class="max-w-full ml-auto"
              size="xs"
              :model-value="store.appSettings.addressBarSearchEngine"
              :options="addressBarSearchOptions"
              @update:model-value="
                store.setAddressBarSearchEngine($event as AddressBarSearchEngine)
              "
            />
          </div>
        </UiSettingRow>

        <div data-testid="top-chrome-tier-row" class="py-2.5 hairline-b space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <span class="text-[13px] font-medium text-label-primary shrink-0">{{
              t('settings.window.topChromeTierLabel')
            }}</span>
            <div class="inline-flex items-center gap-1.5 max-w-full ml-auto">
              <UiSegmentedControl
                class="max-w-full"
                size="xs"
                :model-value="String(store.appSettings.topChromeTier ?? 0)"
                :options="topChromeTierOptions"
                @update:model-value="store.setTopChromeTier(sanitizeTopChromeTier(Number($event)))"
              />
              <button
                type="button"
                data-testid="top-chrome-order-swap"
                class="h-[26px] w-[26px] rounded-full border border-hairline bg-surface-active/80 hover:bg-surface-active text-label-secondary hover:text-label-primary transition-all cursor-pointer flex items-center justify-center shrink-0"
                :title="t('settings.window.topChromeOrderSwapTip')"
                :aria-label="t('settings.window.topChromeOrderSwapTip')"
                @click="toggleTopChromeOrder"
              >
                <ArrowLeftRight class="w-3.5 h-3.5" :stroke-width="1.75" />
              </button>
            </div>
          </div>
          <div class="text-[12px] text-label-tertiary leading-relaxed">
            {{ t('settings.window.topChromeTierHint') }}
          </div>
        </div>

        <div
          data-settings-section="immersive"
          class="-mx-1.5 px-1.5 flex flex-col scroll-mt-2"
        >
          <UiSettingRow
            :label="t('settings.window.immersiveModeLabel', { shortcut: immersiveModeShortcut })"
            :title="t('settings.window.immersiveModeHint')"
            :model-value="Boolean(store.layout.immersiveMode)"
            @update:model-value="store.toggleImmersiveMode()"
          >
            <button
              v-if="!store.layout.immersiveMode"
              type="button"
              data-testid="immersive-details-toggle"
              :aria-expanded="immersiveDetailsExpanded"
              class="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl inset-panel text-[12px] text-label-secondary hover:text-label-primary transition-colors cursor-pointer"
              @click="immersiveDetailsExpanded = !immersiveDetailsExpanded"
            >
              <span class="inline-flex items-center gap-1.5 font-medium">
                <ChevronDown
                  class="w-3.5 h-3.5 shrink-0 transition-transform duration-200 ease-fluid"
                  :class="immersiveDetailsExpanded ? 'rotate-180' : ''"
                />
                <span>
                  {{
                    t(
                      immersiveDetailsExpanded
                        ? 'settings.window.immersiveDetailsCollapse'
                        : 'settings.window.immersiveDetailsExpand',
                    )
                  }}
                </span>
              </span>
              <UiBadge v-if="!immersiveDetailsExpanded" variant="neutral">
                {{ currentImmersiveTriggerLabel }}
              </UiBadge>
            </button>

            <div
              v-if="showImmersiveDetails"
              class="rounded-xl inset-panel p-2.5 flex flex-col gap-2.5 text-[12px] animate-fade-soft"
            >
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
                      store.setImmersiveToolbarTrigger($event as ImmersiveToolbarTriggerMode)
                    "
                  />
                </div>
                <p class="text-[11px] text-label-tertiary leading-snug">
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
                      store.setImmersiveHandleOpacity(clampImmersiveHandleOpacity($event))
                    "
                  />
                  <button
                    type="button"
                    data-testid="immersive-handle-opacity-reset"
                    class="px-2 h-6 min-w-[46px] rounded-lg text-label-primary hover:bg-slate-500/10 font-mono tnum font-semibold cursor-pointer"
                    :title="
                      t('settings.window.immersiveHandleOpacityResetTip', {
                        percent: immersiveHandleOpacityPercent,
                        defaultPercent: defaultImmersiveHandleOpacityPercent,
                      })
                    "
                    @click="store.setImmersiveHandleOpacity(DEFAULT_IMMERSIVE_HANDLE_OPACITY)"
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
                      store.setImmersiveHoverArea($event as ImmersiveHoverArea)
                    "
                  />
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
                        store.setImmersiveHoverDelayMs(
                          clampImmersiveHoverDelayMs(
                            immersiveHoverDelayMs - IMMERSIVE_HOVER_DELAY_STEP_MS,
                          ),
                        )
                      "
                    >
                      <Minus class="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      data-testid="immersive-hover-delay-reset"
                      class="px-2.5 h-6 rounded-lg text-label-primary hover:bg-slate-500/10 font-mono tnum font-semibold cursor-pointer"
                      :title="
                        t('settings.window.immersiveHoverDelayResetTip', {
                          seconds: immersiveHoverDelaySecondsText,
                        })
                      "
                      @click="store.setImmersiveHoverDelayMs(DEFAULT_IMMERSIVE_HOVER_DELAY_MS)"
                    >
                      {{ immersiveHoverDelayDisplay }}
                    </button>
                    <button
                      type="button"
                      data-testid="immersive-hover-delay-inc"
                      class="w-6 h-6 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
                      :disabled="immersiveHoverDelayMs >= MAX_IMMERSIVE_HOVER_DELAY_MS"
                      @click="
                        store.setImmersiveHoverDelayMs(
                          clampImmersiveHoverDelayMs(
                            immersiveHoverDelayMs + IMMERSIVE_HOVER_DELAY_STEP_MS,
                          ),
                        )
                      "
                    >
                      <Plus class="w-3 h-3" />
                    </button>
                  </div>
                </div>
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
                      class="px-2.5 h-6 min-w-[52px] rounded-lg text-label-primary hover:bg-slate-500/10 font-mono tnum font-semibold cursor-pointer"
                      :title="
                        t('settings.window.immersiveDragAreaResetTip', {
                          px: immersiveDragAreaHeightPx,
                          defaultPx: DEFAULT_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
                        })
                      "
                      @click="store.setImmersiveDragAreaHeightPx(DEFAULT_IMMERSIVE_DRAG_AREA_HEIGHT_PX)"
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
                <p class="text-[11px] text-label-tertiary leading-snug">
                  {{ t('settings.window.immersiveDragAreaHint') }}
                </p>
              </div>
            </div>
          </UiSettingRow>
        </div>
      </div>

      <div
        data-settings-section="companion"
        class="hairline-t pt-3 -mx-1.5 px-1.5 flex flex-col gap-2.5 scroll-mt-2"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-[13px] font-medium text-label-primary shrink-0">{{
            t('settings.window.companionWindows')
          }}</span>
          <UiButton
            size="xs"
            variant="desktop"
            class="ml-auto"
            :title="t('settings.window.closeAllCompanionsTip')"
            @click="store.closeAllCompanions()"
          >
            {{ t('settings.window.closeAllCompanions') }}
          </UiButton>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span class="text-[13px] font-medium text-label-primary shrink-0">{{
            t('settings.window.companionStartPageLabel')
          }}</span>
          <UiSegmentedControl
            class="max-w-full ml-auto"
            size="xs"
            :model-value="store.appSettings.companionStartPage.mode"
            :options="companionStartOptions"
            @update:model-value="
              store.setCompanionStartPage({
                mode: $event as CompanionStartPageMode,
                customUrl: store.appSettings.companionStartPage.customUrl,
              })
            "
          />
        </div>

        <UiInsetPanel
          v-if="store.appSettings.companionStartPage.mode === 'custom'"
          class="p-2.5 flex flex-col gap-2"
        >
          <input
            v-model="companionCustomUrlDraft"
            type="text"
            data-testid="companion-start-custom-url"
            placeholder="#quest/assist / https://gbf.wiki/"
            class="w-full ui-input rounded-lg px-2.5 py-1.5 font-mono text-[12px]"
            :class="isCompanionCustomUrlInvalid ? '!border-rose-500/70' : ''"
            @blur="commitCompanionCustomUrl"
            @keydown.enter="commitCompanionCustomUrl"
          />
          <p v-if="isCompanionCustomUrlInvalid" class="text-[11px] text-sys-red leading-snug">
            {{ t('settings.window.companionStartInvalidUrl') }}
          </p>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <UiButton
              size="xs"
              variant="desktop"
              data-testid="companion-start-use-current"
              :disabled="!canUseCurrentUrlForCompanion"
              :title="
                t('settings.window.companionStartUseCurrentTip', {
                  url: store.layout.currentUrl,
                })
              "
              @click="useCurrentUrlForCompanion"
            >
              <template #icon><MapPin class="w-3 h-3 text-sys-blue" /></template>
              {{ t('settings.window.companionStartUseCurrent') }}
            </UiButton>
            <UiButton
              size="xs"
              :variant="isCompanionCustomUrlDirty ? 'primary' : 'desktop'"
              data-testid="companion-start-save"
              :disabled="!isCompanionCustomUrlDirty"
              @mousedown.prevent
              @click="commitCompanionCustomUrl"
            >
              {{
                isCompanionCustomUrlSaved
                  ? t('settings.window.companionStartSaved')
                  : t('settings.window.companionStartSave')
              }}
            </UiButton>
          </div>
          <p class="text-[11px] text-label-tertiary leading-snug">
            {{ t('settings.window.companionStartCustomHint') }}
          </p>
        </UiInsetPanel>
      </div>
    </div>
  </UiCard>

  <UiCard>
    <UiCardHeader :title="t('settings.interaction.title')">
      <template #icon><Keyboard class="w-4 h-4 text-sys-blue" /></template>
    </UiCardHeader>

    <div class="flex flex-col text-[12px]">
      <UiSettingRow
        :label="t('settings.gameInput.raidAutoPaste')"
        :description="t('settings.gameInput.raidAutoPasteHint')"
        :model-value="store.appSettings.raidIdAutoPasteEnabled"
        @update:model-value="store.setRaidIdAutoPasteEnabled($event)"
      />

      <div class="pt-2.5 flex flex-col gap-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-[13px] font-medium text-label-primary leading-snug">
              {{ t('settings.bossKey.title') }}
            </span>
            <UiBadge
              v-if="
                !store.appSettings.bossKeyError &&
                store.appSettings.bossKey.enabled &&
                store.appSettings.bossKeyRegistered
              "
              variant="green"
              dot
              mono
            >
              {{ formatBossKeyLabel(store.appSettings.bossKey.accelerator) }}
            </UiBadge>
            <UiBadge
              v-else-if="!store.appSettings.bossKey.enabled && store.appSettings.bossKey.accelerator"
              variant="neutral"
              mono
            >
              {{ formatBossKeyLabel(store.appSettings.bossKey.accelerator) }}
            </UiBadge>
          </div>
          <div class="flex items-center gap-1.5 shrink-0 ml-auto">
            <UiButton
              v-if="!store.appSettings.bossKey.enabled && !store.appSettings.bossKeyError"
              size="xs"
              variant="ghost"
              data-testid="boss-key-details-toggle"
              :aria-expanded="bossKeyDetailsExpanded"
              @click="bossKeyDetailsExpanded = !bossKeyDetailsExpanded"
            >
              {{
                t(
                  bossKeyDetailsExpanded
                    ? 'settings.bossKey.collapseBtn'
                    : 'settings.bossKey.configureBtn',
                )
              }}
            </UiButton>
            <UiToggleSwitch
              :model-value="store.appSettings.bossKey.enabled"
              :aria-label="t('settings.bossKey.ariaLabel')"
              @update:model-value="store.updateBossKey({ enabled: $event })"
            />
          </div>
        </div>

        <div
          v-if="showBossKeyDetails"
          class="rounded-xl inset-panel p-2.5 flex flex-col gap-2.5 animate-fade-soft"
        >
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              class="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg border font-mono tnum text-left truncate transition-all cursor-pointer"
              :class="
                recordingBossKey
                  ? 'bg-sys-blueBg border-sky-500 text-sys-blue'
                  : 'ui-input hover:border-sky-500/40'
              "
              @click="recordingBossKey = !recordingBossKey; bossKeyHint = null"
              @keydown="onBossKeyRecordKeydown"
              @blur="recordingBossKey = false; bossKeyHint = null"
            >
              {{
                recordingBossKey
                  ? t('settings.bossKey.pressCombo')
                  : store.appSettings.bossKey.accelerator
                    ? formatBossKeyLabel(store.appSettings.bossKey.accelerator)
                    : t('settings.bossKey.unset')
              }}
            </button>
            <div class="flex flex-wrap items-center gap-1.5">
              <UiButton
                v-for="preset in BOSS_KEY_PRESETS"
                :key="preset"
                size="xs"
                variant="desktop"
                class="font-mono"
                @click="applyBossKeyPreset(preset)"
              >
                {{ preset }}
              </UiButton>
            </div>
          </div>

          <div v-if="bossKeyHint" class="text-[11.5px] text-sys-amber">
            {{ bossKeyHint }}
          </div>
          <UiInsetPanel v-if="store.appSettings.bossKeyError" tone="rose" class="text-[12px]">
            {{ t('settings.bossKey.conflictPrefix', { error: store.appSettings.bossKeyError }) }}
          </UiInsetPanel>

          <UiSettingRow
            class="pb-0.5 pt-1"
            :label="t('settings.bossKey.muteOnHide')"
            :model-value="store.appSettings.bossKey.muteOnHide"
            @update:model-value="store.updateBossKey({ muteOnHide: $event })"
          />
        </div>
      </div>
    </div>
  </UiCard>
</template>
