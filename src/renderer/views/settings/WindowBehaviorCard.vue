<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  Check,
  ChevronDown,
  Keyboard,
  MapPin,
  Minus,
  Monitor,
  Pin,
  Plus,
  SlidersHorizontal,
} from 'lucide-vue-next'
import { sanitizeTopToolbarConfig } from '@shared/toolbar'
import {
  clampGameZoomFactor,
  clampImmersiveDragAreaHeightPx,
  clampImmersiveHandleOpacity,
  clampImmersiveHoverDelayMs,
  clampWindowOpacity,
  DEFAULT_GAME_ZOOM_FACTOR,
  DEFAULT_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
  DEFAULT_IMMERSIVE_HANDLE_OPACITY,
  DEFAULT_IMMERSIVE_HOVER_DELAY_MS,
  DEFAULT_WINDOW_OPACITY,
  IMMERSIVE_DRAG_AREA_HEIGHT_STEP_PX,
  IMMERSIVE_HANDLE_OPACITY_STEP,
  IMMERSIVE_HOVER_DELAY_STEP_MS,
  isTopChromeAddressRowVisible,
  isTopChromeBookmarkRowVisible,
  MAX_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
  MAX_IMMERSIVE_HANDLE_OPACITY,
  MAX_IMMERSIVE_HOVER_DELAY_MS,
  MAX_WINDOW_OPACITY,
  MIN_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
  MIN_IMMERSIVE_HANDLE_OPACITY,
  MIN_IMMERSIVE_HOVER_DELAY_MS,
  MIN_WINDOW_OPACITY,
  resolveTopChromeToggleTransition,
  sanitizeCompanionStartPageUrl,
  sanitizeTopChromeOrder,
  sanitizeTopChromeTier,
  WINDOW_OPACITY_STEP,
  type AddressBarSearchEngine,
  type CompanionStartPageMode,
  type ImmersiveHoverArea,
  type ImmersiveToolbarTriggerMode,
  type TopChromeOrder,
  type TopChromeRowKind,
} from '@shared/types'
import {
  getAddressBarShortcutLabel,
  getAlwaysOnTopShortcutLabel,
  getImmersiveModeShortcutLabel,
  getResetWindowOpacityShortcutLabel,
} from '@shared/platform'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiCollapsibleSection from '../../components/ui/UiCollapsibleSection.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiRange from '../../components/ui/UiRange.vue'
import UiSegmentedControl from '../../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../../components/ui/UiToggleSwitch.vue'

const props = defineProps<{
  expandImmersiveTrigger?: number
  expandCompanionTrigger?: number
}>()

const emit = defineEmits<{
  'open-top-toolbar-editor': []
}>()

const store = useShellStore()
const { t } = useI18n()

const activeTopToolbarCount = computed(
  () =>
    sanitizeTopToolbarConfig(store.appSettings.topToolbar).items.filter(
      (item) => item.visibility !== 'hidden',
    ).length,
)

const immersiveDetailsExpanded = ref(false)
const companionDetailsExpanded = ref(false)
watch(
  () => props.expandImmersiveTrigger,
  (next) => {
    if (next && next > 0) {
      immersiveDetailsExpanded.value = true
    }
  },
  { flush: 'sync' },
)
watch(
  () => props.expandCompanionTrigger,
  (next) => {
    if (next && next > 0) {
      companionDetailsExpanded.value = true
    }
  },
  { flush: 'sync' },
)
watch(
  () => store.appSettings.companionStartPage.mode,
  (mode) => {
    if (mode === 'custom') {
      companionDetailsExpanded.value = true
    }
  },
  { immediate: true },
)
const companionStartSummary = computed(() => {
  const mode = store.appSettings.companionStartPage.mode
  if (mode === 'mypage') return t('settings.window.companionStartMypage')
  if (mode === 'custom') return t('settings.window.companionStartCustom')
  return t('settings.window.companionStartCurrent')
})
const showImmersiveDetails = computed(
  () => Boolean(store.layout.immersiveMode) || immersiveDetailsExpanded.value,
)

const zoomPercent = computed(() => Math.round((store.layout.gameZoomFactor ?? 1) * 100))
const windowOpacity = computed(() => clampWindowOpacity(store.appSettings.windowOpacity))
const windowOpacityPercent = computed(() => Math.round(windowOpacity.value * 100))
const isMac = computed(() => store.appMeta.platform === 'darwin')
const addressBarShortcut = computed(() => getAddressBarShortcutLabel(store.appMeta.platform))
const alwaysOnTopShortcut = computed(() => getAlwaysOnTopShortcutLabel(store.appMeta.platform))
const resetWindowOpacityShortcut = computed(() =>
  getResetWindowOpacityShortcutLabel(store.appMeta.platform),
)
const addressBarSearchOptions = computed<
  ReadonlyArray<{ value: AddressBarSearchEngine; label: string }>
>(() => [
  { value: 'google', label: t('settings.window.addressBarSearchGoogle') },
  { value: 'bing', label: t('settings.window.addressBarSearchBing') },
  { value: 'none', label: t('settings.window.addressBarSearchNone') },
])
const topChromeOrderOptions = computed<
  ReadonlyArray<{ value: TopChromeOrder; label: string }>
>(() => [
  { value: 'address-first', label: t('settings.window.topChromeOrderAddressFirst') },
  { value: 'bookmarks-first', label: t('settings.window.topChromeOrderBookmarksFirst') },
])
const hasDedicatedAddressBarRow = computed(() =>
  isTopChromeAddressRowVisible(store.appSettings.topChromeTier, store.appSettings.topChromeOrder),
)
const hasBookmarkBarRow = computed(() =>
  isTopChromeBookmarkRowVisible(store.appSettings.topChromeTier, store.appSettings.topChromeOrder),
)
const hasBothTopChromeRows = computed(
  () => hasDedicatedAddressBarRow.value && hasBookmarkBarRow.value,
)
let topChromeToggleInFlight: Promise<void> | null = null
const pendingTopChromeOps: Array<() => Promise<void>> = []

function enqueueTopChromeUpdate(work: () => Promise<void>): Promise<void> {
  if (!topChromeToggleInFlight) {
    const run = (async () => {
      try {
        await work()
      } finally {
        while (pendingTopChromeOps.length > 0) {
          const next = pendingTopChromeOps.shift()!
          try {
            await next()
          } catch {
            // Keep draining queued updates even if an IPC call rejects
          }
        }
        topChromeToggleInFlight = null
      }
    })()
    topChromeToggleInFlight = run
    return run
  }
  pendingTopChromeOps.push(work)
  return topChromeToggleInFlight
}

function toggleTopChromeRow(row: TopChromeRowKind): Promise<void> {
  return enqueueTopChromeUpdate(async () => {
    const currentTier = sanitizeTopChromeTier(store.appSettings.topChromeTier)
    const currentOrder = sanitizeTopChromeOrder(store.appSettings.topChromeOrder)
    const { nextTier, nextOrder } = resolveTopChromeToggleTransition(
      currentTier,
      currentOrder,
      row,
    )
    if (nextOrder !== currentOrder) {
      await store.setTopChromeOrder(nextOrder)
    }
    if (nextTier !== currentTier) {
      await store.setTopChromeTier(nextTier)
    }
  })
}

function updateTopChromeOrder(order: TopChromeOrder): Promise<void> {
  return enqueueTopChromeUpdate(async () => {
    await store.setTopChromeOrder(order)
  })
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

    <div class="flex flex-col text-fs-12">
      <div class="py-2.5 pt-0.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <span class="text-fs-13 font-medium text-label-primary tnum">{{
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

      <div class="flex flex-col">
        <UiSettingRow
          :label="t('settings.window.alwaysOnTop', { shortcut: alwaysOnTopShortcut })"
          :model-value="store.layout.alwaysOnTop"
          @update:model-value="store.toggleAlwaysOnTop()"
        >
          <template #meta><Pin class="w-3.5 h-3.5 text-sys-blue" /></template>
        </UiSettingRow>

        <div data-testid="window-opacity-row" class="py-2.5 hairline-b space-y-2">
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

          <div class="text-fs-12 text-label-tertiary leading-snug">
            {{ t('settings.window.windowOpacityHint', { shortcut: resetWindowOpacityShortcut }) }}
          </div>

          <div class="rounded-xl inset-panel px-2.5 py-2 flex items-center justify-between gap-3">
            <div class="min-w-0 pr-1">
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
          :label="t('settings.window.overlayPersistentWhenUnfocused')"
          :title="t('settings.window.overlayPersistentWhenUnfocusedHint')"
          :model-value="store.appSettings.overlayPersistentWhenUnfocused"
          @update:model-value="store.setOverlayPersistentWhenUnfocused($event)"
        />

        <UiSettingRow
          data-testid="window-auto-snap-row"
          :label="t('settings.window.windowAutoSnapEnabled')"
          :description="t('settings.window.windowAutoSnapEnabledHint')"
          :model-value="store.appSettings.windowAutoSnapEnabled"
          @update:model-value="store.setWindowAutoSnapEnabled($event)"
        />

        <div data-testid="top-chrome-tier-row" class="py-2.5 hairline-b space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
              t('settings.window.topChromeTierLabel')
            }}</span>
            <div class="inline-flex items-center gap-1.5 max-w-full ml-auto">
              <button
                type="button"
                data-testid="top-chrome-toggle-address"
                :aria-pressed="hasDedicatedAddressBarRow"
                class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-fs-11 border transition-colors cursor-pointer whitespace-nowrap select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50"
                :class="
                  hasDedicatedAddressBarRow
                    ? 'bg-sky-500/15 border-sky-500/50 text-sky-600 dark:text-sky-300 font-semibold'
                    : 'ui-control text-label-secondary hover:text-label-primary font-medium'
                "
                @click="toggleTopChromeRow('address')"
              >
                <Check v-if="hasDedicatedAddressBarRow" class="w-3 h-3 shrink-0" :stroke-width="2.2" />
                <Plus v-else class="w-3 h-3 shrink-0 opacity-70" :stroke-width="2" />
                <span>{{ t('settings.window.topChromeRowAddress') }}</span>
              </button>
              <button
                type="button"
                data-testid="top-chrome-toggle-bookmarks"
                :aria-pressed="hasBookmarkBarRow"
                class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-fs-11 border transition-colors cursor-pointer whitespace-nowrap select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50"
                :class="
                  hasBookmarkBarRow
                    ? 'bg-sky-500/15 border-sky-500/50 text-sky-600 dark:text-sky-300 font-semibold'
                    : 'ui-control text-label-secondary hover:text-label-primary font-medium'
                "
                @click="toggleTopChromeRow('bookmarks')"
              >
                <Check v-if="hasBookmarkBarRow" class="w-3 h-3 shrink-0" :stroke-width="2.2" />
                <Plus v-else class="w-3 h-3 shrink-0 opacity-70" :stroke-width="2" />
                <span>{{ t('settings.window.topChromeRowBookmarks') }}</span>
              </button>
            </div>
          </div>

          <div data-testid="address-bar-visible-row" class="space-y-2">
            <div class="text-fs-12 text-label-tertiary leading-relaxed">
              {{ t('settings.window.topChromeTierHint', { shortcut: addressBarShortcut }) }}
            </div>

            <div class="rounded-xl inset-panel p-2.5 flex flex-col gap-2.5 text-fs-12">
              <div
                v-if="hasBothTopChromeRows"
                data-testid="top-chrome-order-row"
                class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
              >
                <span class="text-label-secondary font-medium shrink-0">{{
                  t('settings.window.topChromeOrderLabel')
                }}</span>
                <UiSegmentedControl
                  class="max-w-full ml-auto"
                  size="xs"
                  :model-value="sanitizeTopChromeOrder(store.appSettings.topChromeOrder)"
                  :options="topChromeOrderOptions"
                  @update:model-value="updateTopChromeOrder($event as TopChromeOrder)"
                />
              </div>

              <div
                v-if="!hasDedicatedAddressBarRow"
                data-testid="inline-address-bar-row"
                class="flex items-center justify-between gap-3"
              >
                <div
                  class="min-w-0 pr-1 cursor-pointer select-none"
                  @click="store.setAddressBarVisible(!store.appSettings.addressBarVisible)"
                >
                  <div class="text-label-secondary font-medium leading-snug">
                    {{ t('settings.window.addressBarVisibleLabel') }}
                  </div>
                  <div class="text-fs-11 text-label-tertiary leading-snug mt-0.5">
                    {{ t('settings.window.addressBarVisibleHint') }}
                  </div>
                </div>
                <UiToggleSwitch
                  :model-value="store.appSettings.addressBarVisible"
                  :aria-label="t('settings.window.addressBarVisibleLabel')"
                  @update:model-value="store.setAddressBarVisible($event)"
                />
              </div>

              <div
                class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
                :class="hasBothTopChromeRows || !hasDedicatedAddressBarRow ? 'hairline-t pt-2.5' : ''"
              >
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
            </div>
          </div>
        </div>

        <div
          data-settings-section="topToolbar"
          data-testid="top-toolbar-curation-row"
          class="py-2.5 hairline-b -mx-1.5 px-1.5 flex items-center justify-between gap-3 scroll-mt-2"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-fs-13 font-medium text-label-primary">
                {{ t('settings.window.topToolbarTitle') }}
              </span>
              <UiBadge variant="neutral">
                {{ t('settings.window.topToolbarCountBadge', { count: activeTopToolbarCount }) }}
              </UiBadge>
            </div>
            <p class="text-fs-11 text-label-tertiary leading-snug mt-0.5">
              {{ t('settings.window.topToolbarSummaryHint') }}
            </p>
          </div>
          <UiButton
            size="xs"
            variant="desktop"
            class="shrink-0"
            data-testid="top-toolbar-open-editor-btn"
            @click="emit('open-top-toolbar-editor')"
          >
            <template #icon><SlidersHorizontal class="w-3.5 h-3.5 text-sys-blue" /></template>
            {{ t('settings.window.topToolbarEditBtn') }}
          </UiButton>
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
              class="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl inset-panel text-fs-12 text-label-secondary hover:text-label-primary transition-colors cursor-pointer"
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
              class="rounded-xl inset-panel p-2.5 flex flex-col gap-2.5 text-fs-12 animate-fade-soft"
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
                      store.setImmersiveHandleOpacity(clampImmersiveHandleOpacity($event))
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
                      class="px-2.5 min-h-6 py-0.5 rounded-lg text-label-primary hover:bg-slate-500/10 font-mono tnum font-semibold cursor-pointer"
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
                      class="px-2.5 min-h-6 py-0.5 min-w-[52px] rounded-lg text-label-primary hover:bg-slate-500/10 font-mono tnum font-semibold cursor-pointer"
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
                <p class="text-fs-11 text-label-tertiary leading-snug">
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
          <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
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

        <UiCollapsibleSection
          v-model="companionDetailsExpanded"
          :title="t('settings.window.companionStartPageLabel')"
          :summary="companionStartSummary"
          data-testid="companion-details-section"
        >
          <div class="flex flex-wrap items-center justify-end pt-1">
            <UiSegmentedControl
              class="max-w-full"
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
              class="w-full ui-input rounded-lg px-2.5 py-1.5 font-mono text-fs-12"
              :class="isCompanionCustomUrlInvalid ? '!border-rose-500/70' : ''"
              @blur="commitCompanionCustomUrl"
              @keydown.enter="commitCompanionCustomUrl"
            />
            <p v-if="isCompanionCustomUrlInvalid" class="text-fs-11 text-sys-red leading-snug">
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
            <p class="text-fs-11 text-label-tertiary leading-snug">
              {{ t('settings.window.companionStartCustomHint') }}
            </p>
          </UiInsetPanel>
        </UiCollapsibleSection>
      </div>
    </div>
  </UiCard>

  <UiCard>
    <UiCardHeader :title="t('settings.interaction.title')">
      <template #icon><Keyboard class="w-4 h-4 text-sys-blue" /></template>
    </UiCardHeader>

    <div class="flex flex-col text-fs-12">
      <UiSettingRow
        :label="t('settings.gameInput.raidAutoPaste')"
        :description="t('settings.gameInput.raidAutoPasteHint')"
        :model-value="store.appSettings.raidIdAutoPasteEnabled"
        @update:model-value="store.setRaidIdAutoPasteEnabled($event)"
      />

      <div class="pt-2.5 flex flex-col gap-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-fs-13 font-medium text-label-primary leading-snug">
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

          <div v-if="bossKeyHint" class="text-fs-115 text-sys-amber">
            {{ bossKeyHint }}
          </div>
          <UiInsetPanel v-if="store.appSettings.bossKeyError" tone="rose" class="text-fs-12">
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
