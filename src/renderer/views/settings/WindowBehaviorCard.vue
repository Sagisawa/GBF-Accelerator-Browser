<script setup lang="ts">
import { computed, ref, watch, type Component } from 'vue'
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ChevronDown,
  Columns2,
  Ellipsis,
  Globe,
  Keyboard,
  MapPin,
  Minus,
  Monitor,
  Pencil,
  Pin,
  Plus,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-vue-next'
import {
  buildDefaultQuickSiteTitle,
  formatCompactAddressDisplay,
  mergeQuickSitePresets,
  normalizeQuickSiteUrl,
  resolveQuickSiteFaviconKey,
} from '@shared/addressBar'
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
  MAX_ADDRESS_BAR_QUICK_SITES,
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
  type QuickSiteItem,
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
  expandQuickSitesTrigger?: number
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

const quickSitesExpanded = ref(false)
type QuickSitesHintSegment =
  | { kind: 'text'; text: string }
  | { kind: 'globeTrigger' }
  | { kind: 'icon'; icon: Component; testId: string }

const QUICK_SITES_HINT_ICON_MAP: Record<string, { icon: Component; testId: string }> = {
  '{globeIcon}': { icon: Globe, testId: 'quick-sites-hint-globe-icon' },
  '{companionIcon}': { icon: Columns2, testId: 'quick-sites-hint-companion-icon' },
  '{moreIcon}': { icon: Ellipsis, testId: 'quick-sites-hint-more-icon' },
  '{starIcon}': { icon: Star, testId: 'quick-sites-hint-star-icon' },
}

const quickSitesUsageHintSegments = computed<QuickSitesHintSegment[]>(() => {
  const raw = t('settings.window.quickSitesUsageHint')
  return raw
    .split(/(\{globeTrigger\}|\{globeIcon\}|\{companionIcon\}|\{moreIcon\}|\{starIcon\})/g)
    .filter((part) => part.length > 0)
    .map((part) => {
      if (part === '{globeTrigger}') return { kind: 'globeTrigger' }
      const entry = QUICK_SITES_HINT_ICON_MAP[part]
      return entry ? { kind: 'icon', ...entry } : { kind: 'text', text: part }
    })
})
watch(
  () => props.expandQuickSitesTrigger,
  (next) => {
    if (next && next > 0) {
      quickSitesExpanded.value = true
    }
  },
  { immediate: true, flush: 'sync' },
)

/**
 * Favicons are fetched only while the list is actually visible: expanding it is the one
 * user action that proves the icons are about to be looked at.
 */
watch(
  quickSitesExpanded,
  (expanded) => {
    if (expanded) void store.loadQuickSiteFavicons()
  },
  { immediate: true },
)

const quickSites = computed<QuickSiteItem[]>(() => store.appSettings.addressBarQuickSites ?? [])
const quickSitesAtLimit = computed(() => quickSites.value.length >= MAX_ADDRESS_BAR_QUICK_SITES)
const hasMissingQuickSitePresets = computed(
  () => mergeQuickSitePresets(quickSites.value).length > quickSites.value.length,
)
const editingQuickSiteId = ref<string | null>(null)
const quickSiteTitleDraft = ref('')
const quickSiteUrlDraft = ref('')
const quickSiteFormError = ref<'invalid-url' | 'limit-reached' | null>(null)

/**
 * Persists the list and, when a specific URL was just added/edited, asks the main process to
 * clear that origin's failure cooldown and refetch. The save must land first: the IPC handler
 * only accepts retry URLs that are already part of the saved list.
 */
function persistQuickSites(next: QuickSiteItem[], retryUrl?: string): void {
  const task = store.setAddressBarQuickSites(next)
  if (!retryUrl) {
    void task
    return
  }
  void task.then(() => store.loadQuickSiteFavicons([retryUrl]))
}

function resetQuickSiteForm(): void {
  editingQuickSiteId.value = null
  quickSiteTitleDraft.value = ''
  quickSiteUrlDraft.value = ''
  quickSiteFormError.value = null
}

function startEditQuickSite(site: QuickSiteItem): void {
  editingQuickSiteId.value = site.id
  quickSiteTitleDraft.value = site.title
  quickSiteUrlDraft.value = site.url
  quickSiteFormError.value = null
}

function submitQuickSiteForm(): void {
  const normalizedUrl = normalizeQuickSiteUrl(quickSiteUrlDraft.value)
  if (!normalizedUrl) {
    quickSiteFormError.value = 'invalid-url'
    return
  }
  const title = buildDefaultQuickSiteTitle(normalizedUrl, quickSiteTitleDraft.value)
  const current = quickSites.value.map((item) => ({ ...item }))

  if (editingQuickSiteId.value) {
    const idx = current.findIndex((item) => item.id === editingQuickSiteId.value)
    if (idx !== -1) {
      const targetId = current[idx]!.id
      const deduplicated = current.filter(
        (item, index) => index === idx || item.url !== normalizedUrl,
      )
      const nextIdx = deduplicated.findIndex((item) => item.id === targetId)
      if (nextIdx !== -1) {
        deduplicated[nextIdx] = { id: targetId, title, url: normalizedUrl }
      }
      persistQuickSites(deduplicated, normalizedUrl)
      resetQuickSiteForm()
      return
    }
  }

  const existingByUrlIdx = current.findIndex((item) => item.url === normalizedUrl)
  if (existingByUrlIdx !== -1) {
    current[existingByUrlIdx] = { id: current[existingByUrlIdx]!.id, title, url: normalizedUrl }
    persistQuickSites(current, normalizedUrl)
    resetQuickSiteForm()
    return
  }

  if (current.length >= MAX_ADDRESS_BAR_QUICK_SITES) {
    quickSiteFormError.value = 'limit-reached'
    return
  }
  const usedIds = new Set(current.map((item) => item.id))
  let seq = 1
  while (usedIds.has(`site-${seq}`)) {
    seq += 1
  }
  current.push({ id: `site-${seq}`, title, url: normalizedUrl })
  persistQuickSites(current, normalizedUrl)
  resetQuickSiteForm()
}

function onQuickSiteInputKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) {
    return
  }
  submitQuickSiteForm()
}

function removeQuickSite(id: string): void {
  if (editingQuickSiteId.value === id) {
    resetQuickSiteForm()
  }
  void store.setAddressBarQuickSites(quickSites.value.filter((item) => item.id !== id))
}

function moveQuickSite(index: number, delta: -1 | 1): void {
  const targetIndex = index + delta
  if (targetIndex < 0 || targetIndex >= quickSites.value.length) return
  const next = quickSites.value.map((item) => ({ ...item }))
  const [moved] = next.splice(index, 1)
  if (!moved) return
  next.splice(targetIndex, 0, moved)
  void store.setAddressBarQuickSites(next)
}

function fillQuickSitePresets(): void {
  void store.setAddressBarQuickSites(mergeQuickSitePresets(quickSites.value))
}

function openQuickSite(url: string): void {
  void store.openCompanionUrl({ url })
}

/** Cached favicon data URL for a saved site, or `''` when the list should show `<Globe>`. */
function resolveQuickSiteFavicon(rawUrl: string): string {
  const key = resolveQuickSiteFaviconKey(rawUrl)
  if (!key) return ''
  return store.quickSiteFavicons[key] ?? ''
}

function formatQuickSiteDisplayUrl(url: string): string {
  const compact = formatCompactAddressDisplay(url)
  try {
    return decodeURI(compact)
  } catch {
    return compact
  }
}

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

          <div
            data-settings-section="quickSites"
            class="flex flex-col gap-2"
          >
            <button
              type="button"
              data-testid="quick-sites-toggle"
              :aria-expanded="quickSitesExpanded"
              class="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl inset-panel text-[12px] text-label-secondary hover:text-label-primary transition-colors cursor-pointer"
              @click="quickSitesExpanded = !quickSitesExpanded"
            >
              <span class="inline-flex items-center gap-1.5 font-medium">
                <ChevronDown
                  class="w-3.5 h-3.5 shrink-0 transition-transform duration-200 ease-fluid"
                  :class="quickSitesExpanded ? 'rotate-180' : ''"
                />
                <span>{{ t('settings.window.quickSitesToggleLabel', { count: quickSites.length }) }}</span>
              </span>
            </button>

            <UiInsetPanel
              v-if="quickSitesExpanded"
              data-testid="quick-sites-panel"
              class="p-2.5 flex flex-col gap-2 text-[12px] animate-fade-soft"
            >
              <p
                data-testid="quick-sites-usage-hint"
                class="text-[12px] text-label-tertiary leading-snug"
              >
                <template v-for="(seg, idx) in quickSitesUsageHintSegments" :key="idx">
                  <span
                    v-if="seg.kind === 'globeTrigger'"
                    data-testid="quick-sites-hint-globe-trigger"
                    class="inline-flex items-center gap-0.5 text-label-secondary align-[-2px]"
                    aria-hidden="true"
                  >
                    <Globe class="w-3 h-3" :stroke-width="1.75" />
                    <ChevronDown class="w-2.5 h-2.5 opacity-75" :stroke-width="2" />
                  </span>
                  <span
                    v-else-if="seg.kind === 'icon'"
                    :data-testid="seg.testId"
                    class="inline-flex items-center text-label-secondary align-[-2px]"
                    aria-hidden="true"
                  >
                    <component :is="seg.icon" class="w-3 h-3" :stroke-width="1.75" />
                  </span>
                  <template v-else>{{ seg.text }}</template>
                </template>
              </p>

              <p
                v-if="quickSites.length === 0"
                class="text-[12px] text-label-tertiary leading-snug"
              >
                {{ t('settings.window.quickSitesEmptyHint') }}
              </p>

              <div
                v-else
                class="flex flex-col gap-1"
              >
                <div
                  v-for="(site, idx) in quickSites"
                  :key="site.id"
                  data-testid="quick-site-row"
                  class="flex items-center justify-between gap-1.5 rounded-lg px-2 py-1 bg-black/[0.03] dark:bg-white/[0.04]"
                >
                  <button
                    type="button"
                    data-testid="quick-site-open"
                    class="min-w-0 flex-1 text-left flex items-center gap-1.5 hover:text-sys-blue transition-colors cursor-pointer"
                    :title="`${t('settings.window.quickSitesOpenTip')} (${site.url})`"
                    @click="openQuickSite(site.url)"
                  >
                    <img
                      v-if="resolveQuickSiteFavicon(site.url)"
                      data-testid="quick-site-favicon"
                      :src="resolveQuickSiteFavicon(site.url)"
                      alt=""
                      draggable="false"
                      class="w-3.5 h-3.5 rounded-[3px] object-contain shrink-0"
                    />
                    <Globe
                      v-else
                      data-testid="quick-site-favicon-fallback"
                      class="w-3.5 h-3.5 shrink-0 text-label-tertiary"
                      :stroke-width="1.75"
                    />
                    <span class="font-medium text-label-primary shrink-0 max-w-[55%] truncate">{{
                      site.title
                    }}</span>
                    <span class="min-w-0 flex-1 text-label-tertiary truncate font-mono">{{
                      formatQuickSiteDisplayUrl(site.url)
                    }}</span>
                  </button>

                  <div class="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      data-testid="quick-site-move-up"
                      class="w-6 h-6 rounded flex items-center justify-center text-label-tertiary hover:text-label-primary disabled:opacity-35 cursor-pointer"
                      :disabled="idx === 0"
                      :title="t('settings.window.quickSitesMoveUp')"
                      :aria-label="t('settings.window.quickSitesMoveUp')"
                      @click="moveQuickSite(idx, -1)"
                    >
                      <ArrowUp class="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      data-testid="quick-site-move-down"
                      class="w-6 h-6 rounded flex items-center justify-center text-label-tertiary hover:text-label-primary disabled:opacity-35 cursor-pointer"
                      :disabled="idx === quickSites.length - 1"
                      :title="t('settings.window.quickSitesMoveDown')"
                      :aria-label="t('settings.window.quickSitesMoveDown')"
                      @click="moveQuickSite(idx, 1)"
                    >
                      <ArrowDown class="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      data-testid="quick-site-edit"
                      class="w-6 h-6 rounded flex items-center justify-center text-label-tertiary hover:text-label-primary cursor-pointer"
                      :title="t('settings.window.quickSitesEdit')"
                      :aria-label="t('settings.window.quickSitesEdit')"
                      @click="startEditQuickSite(site)"
                    >
                      <Pencil class="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      data-testid="quick-site-delete"
                      class="w-6 h-6 rounded flex items-center justify-center text-label-tertiary hover:text-sys-red cursor-pointer"
                      :title="t('settings.window.quickSitesDelete')"
                      :aria-label="t('settings.window.quickSitesDelete')"
                      @click="removeQuickSite(site.id)"
                    >
                      <Trash2 class="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>

              <div class="flex flex-col gap-1.5 pt-1 hairline-t">
                <div class="flex flex-wrap items-center gap-1.5">
                  <input
                    v-model="quickSiteTitleDraft"
                    type="text"
                    data-testid="quick-site-title-input"
                    class="flex-1 min-w-[96px] h-7 ui-input rounded-lg px-2.5 text-[12px]"
                    :placeholder="t('settings.window.quickSitesAddTitlePlaceholder')"
                    @keydown.enter="onQuickSiteInputKeydown"
                  />
                  <input
                    v-model="quickSiteUrlDraft"
                    type="text"
                    data-testid="quick-site-url-input"
                    class="flex-[2] min-w-[155px] h-7 ui-input rounded-lg px-2.5 font-mono text-[12px]"
                    :class="quickSiteFormError === 'invalid-url' ? '!border-rose-500/70' : ''"
                    :placeholder="t('settings.window.quickSitesAddUrlPlaceholder')"
                    @input="quickSiteFormError = null"
                    @keydown.enter="onQuickSiteInputKeydown"
                  />
                  <UiButton
                    size="xs"
                    variant="primary"
                    data-testid="quick-site-submit"
                    :disabled="!editingQuickSiteId && quickSitesAtLimit"
                    @click="submitQuickSiteForm"
                  >
                    {{
                      editingQuickSiteId
                        ? t('settings.window.quickSitesSaveBtn')
                        : t('settings.window.quickSitesAddBtn')
                    }}
                  </UiButton>
                  <UiButton
                    v-if="editingQuickSiteId"
                    size="xs"
                    variant="desktop"
                    data-testid="quick-site-cancel"
                    @click="resetQuickSiteForm"
                  >
                    {{ t('settings.window.quickSitesCancelBtn') }}
                  </UiButton>
                </div>

                <p
                  v-if="quickSiteFormError === 'invalid-url'"
                  class="text-[12px] text-sys-red leading-snug"
                >
                  {{ t('settings.window.quickSitesInvalidUrl') }}
                </p>
                <p
                  v-else-if="quickSiteFormError === 'limit-reached' || (!editingQuickSiteId && quickSitesAtLimit)"
                  class="text-[12px] text-label-tertiary leading-snug"
                >
                  {{ t('settings.window.quickSitesLimitReached', { max: MAX_ADDRESS_BAR_QUICK_SITES }) }}
                </p>

                <div v-if="hasMissingQuickSitePresets" class="flex justify-start">
                  <UiButton
                    size="xs"
                    variant="desktop"
                    data-testid="quick-sites-fill-presets"
                    @click="fillQuickSitePresets"
                  >
                    <template #icon><Sparkles class="w-3 h-3 text-sys-blue" /></template>
                    {{ t('settings.window.quickSitesFillPresets') }}
                  </UiButton>
                </div>
              </div>
            </UiInsetPanel>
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
