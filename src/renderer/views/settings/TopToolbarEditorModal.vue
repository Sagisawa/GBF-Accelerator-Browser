<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'
import {
  ArrowLeft,
  ArrowLeftRight,
  Columns2,
  Compass,
  Contrast,
  Ellipsis,
  FileCode2,
  Globe,
  GripVertical,
  Home,
  Link2,
  Maximize2,
  PanelTop,
  Pin,
  Puzzle,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Terminal,
  User,
  Volume2,
  X,
} from 'lucide-vue-next'
import {
  createDefaultTopToolbarConfig,
  getToolbarItemDefinition,
  reorderToolbarItemInZone,
  sanitizeTopToolbarConfig,
  setToolbarItemConfig,
  type ToolbarItemConfig,
  type ToolbarItemId,
  type ToolbarVisibilityMode,
  type ToolbarZone,
} from '@shared/toolbar'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_PROFILE_NAME,
  isTopChromeAddressRowVisible,
} from '@shared/types'
import { useI18n } from '../../i18n'
import {
  computeTopToolbarLayout,
  estimateToolbarInnerWidth,
  resolveActiveToolbarItems,
} from '../../lib/toolbarLayout'
import { useShellStore } from '../../stores/shellStore'
import ExtensionIcon from '../../components/ui/ExtensionIcon.vue'
import TarouDogIcon from '../../components/ui/TarouDogIcon.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiSegmentedControl from '../../components/ui/UiSegmentedControl.vue'
import UiToggleSwitch from '../../components/ui/UiToggleSwitch.vue'

type HostNavigableToolbarItemId =
  | 'primaryExtensionPanel'
  | 'userscripts'
  | 'customExtensions'

const emit = defineEmits<{
  close: []
  'navigate-host': [itemId: HostNavigableToolbarItemId]
}>()

const store = useShellStore()
const { t } = useI18n()

type PreviewWidthMode = 'current' | '320' | '480' | '640'

const REFERENCE_PREVIEW_WIDTHS = [320, 480, 640] as const

const isMac = computed(() => store.appMeta.platform === 'darwin')
const activeZone = ref<ToolbarZone>('right')

const currentWindowPreviewWidth = computed<number | null>(() => {
  const w = store.layout.mainToolbarPreviewWidth
  if (typeof w !== 'number' || !Number.isFinite(w) || w < 240) return null
  return Math.round(w)
})

const hasUserPickedPreviewWidth = ref(false)
const previewMode = ref<PreviewWidthMode>(
  currentWindowPreviewWidth.value !== null ? 'current' : '480',
)

function selectPreviewMode(next: PreviewWidthMode): void {
  hasUserPickedPreviewWidth.value = true
  previewMode.value = next
}

const config = computed(() => sanitizeTopToolbarConfig(store.appSettings.topToolbar))

const displayProfileName = computed(() => {
  const raw = store.layout.profileName
  if (!raw || (store.layout.profileId === 'default' && raw === DEFAULT_PROFILE_NAME)) {
    return t('common.defaultAccount')
  }
  return raw
})

const hasDedicatedAddressBarRow = computed(() =>
  isTopChromeAddressRowVisible(
    store.appSettings.topChromeTier,
    store.appSettings.topChromeOrder,
  ),
)

const leftItems = computed(() => config.value.items.filter((item) => item.zone === 'left'))
const rightItems = computed(() => config.value.items.filter((item) => item.zone === 'right'))

const leftActiveCount = computed(
  () => leftItems.value.filter((item) => item.visibility !== 'hidden').length,
)
const rightActiveCount = computed(
  () => rightItems.value.filter((item) => item.visibility !== 'hidden').length,
)

const currentZoneItems = computed(() =>
  activeZone.value === 'left' ? leftItems.value : rightItems.value,
)

const zoneTabOptions = computed<ReadonlyArray<{ value: ToolbarZone; label: string }>>(() => [
  {
    value: 'left',
    label: t('settings.window.topToolbarZoneLeftTab', { count: leftActiveCount.value }),
  },
  {
    value: 'right',
    label: t('settings.window.topToolbarZoneRightTab', { count: rightActiveCount.value }),
  },
])

const previewWidthOptions = computed<
  ReadonlyArray<{ value: PreviewWidthMode; label: string }>
>(() => {
  const currentW = currentWindowPreviewWidth.value
  const options: Array<{ value: PreviewWidthMode; label: string }> = []
  if (currentW !== null) {
    options.push({
      value: 'current',
      label: t('settings.window.topToolbarPreviewCurrent', { width: currentW }),
    })
  }
  const presetLabels: Record<320 | 480 | 640, string> = {
    320: t('settings.window.topToolbarPreviewUltraNarrow'),
    480: t('settings.window.topToolbarPreviewNarrow'),
    640: t('settings.window.topToolbarPreviewWide'),
  }
  for (const preset of REFERENCE_PREVIEW_WIDTHS) {
    if (currentW !== null && Math.abs(currentW - preset) <= 4) continue
    options.push({
      value: String(preset) as '320' | '480' | '640',
      label: presetLabels[preset],
    })
  }
  return options
})

watch(
  [currentWindowPreviewWidth, previewWidthOptions],
  ([currentW, options]) => {
    if (currentW !== null && !hasUserPickedPreviewWidth.value) {
      previewMode.value = 'current'
      return
    }
    if (!options.some((opt) => opt.value === previewMode.value)) {
      previewMode.value = currentW !== null ? 'current' : '480'
    }
  },
)

const ITEM_LABEL_KEYS: Record<ToolbarItemId, string> = {
  back: 'settings.window.topToolbarItemBack',
  reload: 'settings.window.topToolbarItemReload',
  home: 'settings.window.topToolbarItemHome',
  companion: 'settings.window.topToolbarItemCompanion',
  primaryExtensionPanel: 'settings.window.topToolbarItemPrimaryExtensionPanel',
  userscripts: 'settings.window.topToolbarItemUserscripts',
  customExtensions: 'settings.window.topToolbarItemCustomExtensions',
  topChromeDrawer: 'settings.window.topToolbarItemTopChromeDrawer',
  quickSites: 'settings.window.topToolbarItemQuickSites',
  copyUrl: 'settings.window.topToolbarItemCopyUrl',
  profile: 'settings.window.topToolbarItemProfile',
  windowOpacity: 'settings.window.topToolbarItemWindowOpacity',
  mute: 'settings.window.topToolbarItemMute',
  alwaysOnTop: 'settings.window.topToolbarItemAlwaysOnTop',
  immersive: 'settings.window.topToolbarItemImmersive',
  devtools: 'settings.window.topToolbarItemDevtools',
  panel: 'settings.window.topToolbarItemPanel',
}

const ITEM_ICONS: Record<ToolbarItemId, Component> = {
  back: ArrowLeft,
  reload: RefreshCw,
  home: Home,
  companion: Columns2,
  primaryExtensionPanel: TarouDogIcon,
  userscripts: FileCode2,
  customExtensions: Puzzle,
  topChromeDrawer: PanelTop,
  quickSites: Compass,
  copyUrl: Link2,
  profile: User,
  windowOpacity: Contrast,
  mute: Volume2,
  alwaysOnTop: Pin,
  immersive: Maximize2,
  devtools: Terminal,
  panel: ExtensionIcon,
}

function getItemLabel(id: ToolbarItemId): string {
  return t(ITEM_LABEL_KEYS[id])
}

function getItemIcon(id: ToolbarItemId): Component {
  return ITEM_ICONS[id]
}

function isHostNavigableItem(id: ToolbarItemId): id is HostNavigableToolbarItemId {
  return id === 'primaryExtensionPanel' || id === 'userscripts' || id === 'customExtensions'
}

function isItemHostInactive(id: ToolbarItemId): boolean {
  if (id === 'primaryExtensionPanel') return !store.tarouStatus.loaded
  if (id === 'userscripts') return !store.userscriptStatus.masterEnabled
  if (id === 'customExtensions') return !store.customExtensionsStatus.masterEnabled
  return false
}

function canMoveZone(id: ToolbarItemId): boolean {
  return !getToolbarItemDefinition(id).fixedZone
}

function isMultiModeItem(id: ToolbarItemId): boolean {
  return getToolbarItemDefinition(id).allowedModes.length > 2
}

const multiOnlyModeOptions = computed<
  ReadonlyArray<{ value: ToolbarVisibilityMode; label: string }>
>(() => [
  { value: 'hidden', label: t('settings.window.topToolbarModeHidden') },
  { value: 'multi-only', label: t('settings.window.topToolbarModeMultiOnly') },
  { value: 'always', label: t('settings.window.topToolbarModeAlways') },
])

const whenActiveModeOptions = computed<
  ReadonlyArray<{ value: ToolbarVisibilityMode; label: string }>
>(() => [
  { value: 'hidden', label: t('settings.window.topToolbarModeHidden') },
  { value: 'when-active', label: t('settings.window.topToolbarModeWhenActive') },
  { value: 'always', label: t('settings.window.topToolbarModeAlways') },
])

function getModeControlOptions(
  id: ToolbarItemId,
): ReadonlyArray<{ value: ToolbarVisibilityMode; label: string }> {
  const allowed = getToolbarItemDefinition(id).allowedModes
  return allowed.includes('multi-only')
    ? multiOnlyModeOptions.value
    : whenActiveModeOptions.value
}

const activeToolbarBalls = computed(() =>
  store.floatingBallState?.enabled
    ? (store.floatingBallState.balls ?? []).filter(
        (b) => b.enabled && b.displayMode === 'toolbar',
      )
    : [],
)

// Use true runtime steady-state eligibility so `when-active` items only occupy preview width
// when actually active right now; switching `when-active` <-> `always` updates preview live.
const previewActiveItems = computed(() =>
  resolveActiveToolbarItems({
    config: config.value,
    tarouLoaded: store.tarouStatus.loaded,
    userscriptsMasterEnabled: store.userscriptStatus.masterEnabled,
    customExtensionsMasterEnabled: store.customExtensionsStatus.masterEnabled,
    isMuted: store.layout.isMuted,
    alwaysOnTop: store.layout.alwaysOnTop,
    windowOpacity: store.appSettings.windowOpacity,
    profileCount: store.profiles.length,
  }),
)

const previewViewportNumber = computed(() => {
  if (previewMode.value === 'current' && currentWindowPreviewWidth.value !== null) {
    return currentWindowPreviewWidth.value
  }
  const parsed = Number(previewMode.value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 480
})

const previewLayout = computed(() => {
  const vp = previewViewportNumber.value
  const innerWidth = estimateToolbarInnerWidth(vp, {
    isMac: isMac.value,
    isMacWindowed: isMac.value && !(previewMode.value === 'current' && store.layout.isFullScreen),
  })
  return computeTopToolbarLayout({
    innerWidth,
    viewportWidth: vp,
    leftItems: previewActiveItems.value.leftItems,
    rightItems: previewActiveItems.value.rightItems,
    showPanelButton: previewActiveItems.value.showPanelButton,
    floatingBallCount: activeToolbarBalls.value.length,
    wantsInlineAddressBar:
      store.appSettings.addressBarVisible && !hasDedicatedAddressBarRow.value,
    activeAlertIds: previewActiveItems.value.activeAlertIds,
  })
})

const previewOverflowItems = computed(() => {
  const rawOverflowIds =
    previewViewportNumber.value < 360
      ? previewLayout.value.overflowIds.filter((id) => id !== 'profile')
      : previewLayout.value.overflowIds
  const names = rawOverflowIds.map((id) => getItemLabel(id))
  if (previewLayout.value.floatingBallsOverflowed) {
    names.push(t('tabs.floatingBall'))
  }
  if (previewLayout.value.addressTriggerOverflowed) {
    names.push(t('settings.window.topToolbarPreviewInlineAddress'))
  }
  return names
})

const previewOverflowNames = computed(() => previewOverflowItems.value.join('、'))

function commitConfig(next: typeof config.value): void {
  void store.patchTopBarSettings({ topToolbar: next })
}

function setItemVisibility(id: ToolbarItemId, visibility: ToolbarVisibilityMode): void {
  commitConfig(setToolbarItemConfig(config.value, id, { visibility }))
}

function toggleBinaryItem(id: ToolbarItemId, enabled: boolean): void {
  setItemVisibility(id, enabled ? 'always' : 'hidden')
}

function swapItemZone(item: ToolbarItemConfig): void {
  if (!canMoveZone(item.id)) return
  const nextZone: ToolbarZone = item.zone === 'left' ? 'right' : 'left'
  commitConfig(setToolbarItemConfig(config.value, item.id, { zone: nextZone }))
}

function resetToDefault(): void {
  void store.patchTopBarSettings({
    topToolbar: createDefaultTopToolbarConfig(),
    ...(store.appSettings.addressBarVisible !== DEFAULT_APP_SETTINGS.addressBarVisible
      ? { addressBarVisible: DEFAULT_APP_SETTINGS.addressBarVisible }
      : {}),
  })
}

function toggleInlineAddressBar(enabled: boolean): void {
  void store.patchTopBarSettings({ addressBarVisible: enabled })
}

function onRowKeyDown(item: ToolbarItemConfig, pos: number, event: KeyboardEvent): void {
  if (event.target !== event.currentTarget) return
  const zoneLen = currentZoneItems.value.length
  if (event.key === 'ArrowUp' && pos > 0) {
    event.preventDefault()
    commitConfig(
      reorderToolbarItemInZone(config.value, item.id, item.zone, pos - 1, { onlyVisible: false }),
    )
  } else if (event.key === 'ArrowDown' && pos < zoneLen - 1) {
    event.preventDefault()
    commitConfig(
      reorderToolbarItemInZone(config.value, item.id, item.zone, pos + 1, { onlyVisible: false }),
    )
  }
}

// Smooth 1D vertical pointer drag-to-reorder within the active zone list
interface VerticalDragState {
  pointerId: number
  zone: ToolbarZone
  itemId: ToolbarItemId
  fromPos: number
  startY: number
  rowMidYs: number[]
  scrollTopAtSnapshot: number
}

const listRef = ref<HTMLElement | null>(null)
let pendingDrag: VerticalDragState | null = null
let dragRafId: number | null = null
let latestDragClientY = 0
const draggingItemId = ref<ToolbarItemId | null>(null)
const dropTarget = ref<{ index: number; side: 'before' | 'after' } | null>(null)

function cancelDragRaf(): void {
  if (dragRafId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(dragRafId)
  }
  dragRafId = null
}

function detachDragListeners(): void {
  if (typeof window === 'undefined') return
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', clearDrag)
  window.removeEventListener('blur', clearDrag)
}

function clearDrag(): void {
  cancelDragRaf()
  pendingDrag = null
  draggingItemId.value = null
  dropTarget.value = null
  detachDragListeners()
}

function snapshotVerticalRowMidYs(): { rowMidYs: number[]; scrollTopAtSnapshot: number } {
  const container = listRef.value
  if (!container) return { rowMidYs: [], scrollTopAtSnapshot: 0 }
  const rows = container.querySelectorAll<HTMLElement>('[data-toolbar-row]')
  const rowMidYs: number[] = []
  for (let i = 0; i < rows.length; i += 1) {
    const rect = rows[i]!.getBoundingClientRect()
    rowMidYs.push(rect.top + rect.height / 2)
  }
  return { rowMidYs, scrollTopAtSnapshot: container.scrollTop }
}

function computeVerticalDropSlotFromMidYs(
  clientY: number,
  rowMidYs: readonly number[],
  scrollTopAtSnapshot: number,
): { insertSlot: number; index: number; side: 'before' | 'after' } | null {
  if (rowMidYs.length === 0) return null
  const currentScrollTop = listRef.value?.scrollTop ?? scrollTopAtSnapshot
  const adjustedY = clientY + (currentScrollTop - scrollTopAtSnapshot)
  for (let i = 0; i < rowMidYs.length; i += 1) {
    if (adjustedY < rowMidYs[i]!) {
      return { insertSlot: i, index: i, side: 'before' }
    }
  }
  return { insertSlot: rowMidYs.length, index: rowMidYs.length - 1, side: 'after' }
}

function resolveVerticalDropSlot(
  clientY: number,
  drag: VerticalDragState,
): { insertSlot: number; index: number; side: 'before' | 'after' } | null {
  if (drag.rowMidYs.length === 0) {
    const snap = snapshotVerticalRowMidYs()
    drag.rowMidYs = snap.rowMidYs
    drag.scrollTopAtSnapshot = snap.scrollTopAtSnapshot
  }
  return computeVerticalDropSlotFromMidYs(clientY, drag.rowMidYs, drag.scrollTopAtSnapshot)
}

function applyDropTargetForClientY(clientY: number): void {
  if (!pendingDrag || draggingItemId.value === null) return
  const slot = resolveVerticalDropSlot(clientY, pendingDrag)
  if (!slot) return
  const prev = dropTarget.value
  if (!prev || prev.index !== slot.index || prev.side !== slot.side) {
    dropTarget.value = { index: slot.index, side: slot.side }
  }
}

function onPointerMove(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  if (draggingItemId.value === null) {
    if (Math.abs(event.clientY - pendingDrag.startY) < 4) return
    draggingItemId.value = pendingDrag.itemId
    const snap = snapshotVerticalRowMidYs()
    pendingDrag.rowMidYs = snap.rowMidYs
    pendingDrag.scrollTopAtSnapshot = snap.scrollTopAtSnapshot
  }
  event.preventDefault()
  latestDragClientY = event.clientY
  if (typeof requestAnimationFrame === 'function') {
    if (dragRafId !== null) return
    dragRafId = requestAnimationFrame(() => {
      dragRafId = null
      applyDropTargetForClientY(latestDragClientY)
    })
  } else {
    applyDropTargetForClientY(latestDragClientY)
  }
}

function onPointerUp(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  const wasDragging = draggingItemId.value !== null
  const drag = pendingDrag
  const slot = wasDragging ? resolveVerticalDropSlot(event.clientY, drag) : null
  clearDrag()
  if (!wasDragging || !slot) return
  const targetPos = slot.insertSlot > drag.fromPos ? slot.insertSlot - 1 : slot.insertSlot
  if (targetPos !== drag.fromPos) {
    commitConfig(
      reorderToolbarItemInZone(config.value, drag.itemId, drag.zone, targetPos, {
        onlyVisible: false,
      }),
    )
  }
}

function onGripPointerDown(item: ToolbarItemConfig, pos: number, event: PointerEvent): void {
  if (event.button !== 0 || pendingDrag !== null || currentZoneItems.value.length <= 1) return
  event.preventDefault()
  pendingDrag = {
    pointerId: event.pointerId,
    zone: item.zone,
    itemId: item.id,
    fromPos: pos,
    startY: event.clientY,
    rowMidYs: [],
    scrollTopAtSnapshot: 0,
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', clearDrag)
    window.addEventListener('blur', clearDrag)
  }
}

function onModalKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.isComposing) return
  event.preventDefault()
  event.stopPropagation()
  if (pendingDrag !== null) {
    clearDrag()
    return
  }
  emit('close')
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onModalKeydown)
  }
})

onBeforeUnmount(() => {
  clearDrag()
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onModalKeydown)
  }
})
</script>

<template>
  <div
    data-testid="top-toolbar-editor-backdrop"
    class="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/35 dark:bg-black/55 backdrop-blur-[2px] px-3.5 pt-[48px] pb-4 animate-fade-soft"
    @click.self="emit('close')"
  >
    <div
      role="dialog"
      aria-modal="true"
      :aria-label="t('settings.window.topToolbarTitle')"
      data-testid="top-toolbar-editor-modal"
      class="w-full max-w-[480px] max-h-full surface-popover rounded-[20px] border !border-sky-500/45 shadow-2xl flex flex-col overflow-hidden animate-modal-in"
    >
      <!-- Sticky Top: Title + Live Preview + Inline Address Bar Toggle + Zone Switcher -->
      <div class="px-4 pt-3.5 pb-3 hairline-b flex flex-col gap-2.5 shrink-0">
        <UiCardHeader :title="t('settings.window.topToolbarTitle')">
          <template #icon><SlidersHorizontal class="w-4 h-4 text-sys-blue" /></template>
          <template #actions>
            <button
              type="button"
              data-testid="top-toolbar-editor-close"
              class="w-6 h-6 rounded-lg flex items-center justify-center text-label-tertiary hover:text-label-primary hover:bg-slate-500/10 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
              :aria-label="t('common.close')"
              @click="emit('close')"
            >
              <X class="w-3.5 h-3.5" />
            </button>
          </template>
        </UiCardHeader>

        <!-- Authentic Miniature Titlebar Preview + Row-1 Inline Address Bar Toggle -->
        <div class="rounded-xl inset-panel p-2 flex flex-col gap-2">
          <div
            data-testid="top-toolbar-preview-bar"
            class="h-[30px] w-full rounded-lg border border-black/[0.08] dark:border-white/[0.12] bg-white/85 dark:bg-slate-900/80 px-1.5 flex items-center justify-between gap-1 overflow-hidden select-none"
          >
            <div v-if="isMac" class="flex items-center gap-1 pr-1 shrink-0 opacity-60" aria-hidden="true">
              <span class="w-2 h-2 rounded-full bg-rose-400" />
              <span class="w-2 h-2 rounded-full bg-amber-400" />
              <span class="w-2 h-2 rounded-full bg-emerald-400" />
            </div>

            <!-- Preview Left Cluster -->
            <div class="flex items-center gap-0.5 shrink-0">
              <template v-for="id in previewLayout.visibleLeftIds" :key="`prev-l-${id}`">
                <span
                  v-if="id === 'profile' && previewLayout.showProfilePillLabel"
                  data-testid="top-toolbar-preview-profile-pill"
                  class="h-5 px-1.5 rounded-full flex items-center gap-1 bg-black/[0.05] dark:bg-white/[0.10] text-label-primary max-w-[68px]"
                  :title="displayProfileName"
                >
                  <span
                    class="w-2 h-2 rounded-full shrink-0"
                    :style="{ backgroundColor: store.layout.profileColor || '#38bdf8' }"
                  />
                  <span class="text-fs-10 font-medium truncate">{{ displayProfileName }}</span>
                </span>
                <span
                  v-else-if="id === 'profile'"
                  data-testid="top-toolbar-preview-profile-dot"
                  class="w-5 h-5 rounded flex items-center justify-center bg-black/[0.03] dark:bg-white/[0.06]"
                  :title="displayProfileName"
                >
                  <span
                    class="w-2.5 h-2.5 rounded-full ring-1 ring-black/10 dark:ring-white/25"
                    :style="{ backgroundColor: store.layout.profileColor || '#38bdf8' }"
                  />
                </span>
                <span
                  v-else
                  class="w-5 h-5 rounded flex items-center justify-center text-label-secondary bg-black/[0.03] dark:bg-white/[0.06]"
                  :title="getItemLabel(id)"
                >
                  <component :is="getItemIcon(id)" class="w-3 h-3" :stroke-width="1.75" />
                </span>
              </template>

              <span
                v-for="slotIdx in previewLayout.floatingBallMaxSlots"
                :key="`prev-ball-${slotIdx}`"
                class="w-4 h-4 rounded flex items-center justify-center bg-black/[0.03] dark:bg-white/[0.06]"
                :title="t('tabs.floatingBall')"
              >
                <span
                  class="w-2 h-2 rounded-full"
                  :style="{ backgroundColor: activeToolbarBalls[slotIdx - 1]?.color || '#38bdf8' }"
                />
              </span>
            </div>

            <!-- Preview Center: Centered Inline Address Bar / Centered Globe Trigger (with both-side drag gutters) or Drag Spacer -->
            <template v-if="previewLayout.showInlineAddressBar">
              <div
                data-testid="top-toolbar-preview-drag-zone"
                class="flex-1 min-w-[14px] h-4 rounded border border-dashed border-sky-500/40 bg-sky-500/[0.07]"
                :title="t('settings.window.topToolbarDragZoneLabel', { px: previewLayout.estimatedDragPx })"
              />
              <div
                data-testid="top-toolbar-preview-inline-address"
                class="h-5 flex-[2] min-w-[68px] max-w-[136px] rounded-md border border-black/[0.08] dark:border-white/[0.12] bg-black/[0.03] dark:bg-white/[0.07] px-1.5 flex items-center gap-1 text-label-tertiary overflow-hidden"
                :title="t('settings.window.addressBarVisibleLabel')"
              >
                <Globe class="w-2.5 h-2.5 shrink-0 text-sys-blue" :stroke-width="1.75" />
                <span class="text-fs-10 truncate">
                  {{ t('settings.window.topToolbarPreviewInlineAddress') }}
                </span>
              </div>
              <div
                data-testid="top-toolbar-preview-drag-zone-right"
                class="flex-1 min-w-[14px] h-4 rounded border border-dashed border-sky-500/40 bg-sky-500/[0.07]"
                :title="t('settings.window.topToolbarDragZoneLabel', { px: previewLayout.estimatedDragPx })"
              />
            </template>
            <template v-else-if="previewLayout.showAddressTriggerButton">
              <div
                data-testid="top-toolbar-preview-drag-zone"
                class="flex-1 min-w-[14px] h-4 rounded border border-dashed border-sky-500/40 bg-sky-500/[0.07]"
                :title="t('settings.window.topToolbarDragZoneLabel', { px: previewLayout.estimatedDragPx })"
              />
              <span
                data-testid="top-toolbar-preview-address-trigger"
                class="w-5 h-5 rounded flex items-center justify-center text-sys-blue bg-sky-500/10 shrink-0"
                :title="t('settings.window.topToolbarPreviewInlineAddress')"
              >
                <Globe class="w-3 h-3" :stroke-width="1.75" />
              </span>
              <div
                data-testid="top-toolbar-preview-drag-zone-right"
                class="flex-1 min-w-[14px] h-4 rounded border border-dashed border-sky-500/40 bg-sky-500/[0.07]"
                :title="t('settings.window.topToolbarDragZoneLabel', { px: previewLayout.estimatedDragPx })"
              />
            </template>
            <div
              v-else
              data-testid="top-toolbar-preview-drag-zone"
              class="flex-1 min-w-[28px] h-4 rounded border border-dashed border-sky-500/40 bg-sky-500/[0.07] flex items-center justify-center px-1 overflow-hidden"
            >
              <span class="text-fs-10 font-medium text-sys-blue truncate">
                {{ t('settings.window.topToolbarDragZoneLabel', { px: previewLayout.estimatedDragPx }) }}
              </span>
            </div>

            <!-- Preview Right Cluster -->
            <div class="flex items-center gap-0.5 shrink-0">
              <template v-for="id in previewLayout.visibleRightIds" :key="`prev-r-${id}`">
                <span
                  v-if="id === 'profile' && previewLayout.showProfilePillLabel"
                  data-testid="top-toolbar-preview-profile-pill"
                  class="h-5 px-1.5 rounded-full flex items-center gap-1 bg-black/[0.05] dark:bg-white/[0.10] text-label-primary max-w-[68px]"
                  :title="displayProfileName"
                >
                  <span
                    class="w-2 h-2 rounded-full shrink-0"
                    :style="{ backgroundColor: store.layout.profileColor || '#38bdf8' }"
                  />
                  <span class="text-fs-10 font-medium truncate">{{ displayProfileName }}</span>
                </span>
                <span
                  v-else-if="id === 'profile'"
                  data-testid="top-toolbar-preview-profile-dot"
                  class="w-5 h-5 rounded flex items-center justify-center bg-black/[0.03] dark:bg-white/[0.06]"
                  :title="displayProfileName"
                >
                  <span
                    class="w-2.5 h-2.5 rounded-full ring-1 ring-black/10 dark:ring-white/25"
                    :style="{ backgroundColor: store.layout.profileColor || '#38bdf8' }"
                  />
                </span>
                <span
                  v-else
                  class="w-5 h-5 rounded flex items-center justify-center text-label-secondary bg-black/[0.03] dark:bg-white/[0.06]"
                  :title="getItemLabel(id)"
                >
                  <component :is="getItemIcon(id)" class="w-3 h-3" :stroke-width="1.75" />
                </span>
              </template>

              <span
                class="relative w-5 h-5 rounded flex items-center justify-center text-label-primary bg-black/[0.05] dark:bg-white/[0.09]"
                :title="t('toolbar.moreToolsTip')"
              >
                <Ellipsis class="w-3 h-3" :stroke-width="1.75" />
                <span
                  v-if="previewOverflowItems.length > 0"
                  class="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-slate-500"
                />
              </span>

              <span
                v-if="previewLayout.showPanelButton"
                class="h-5 rounded flex items-center justify-center gap-0.5 text-label-secondary bg-black/[0.03] dark:bg-white/[0.06]"
                :class="previewLayout.showPanelLabel ? 'px-1.5' : 'w-5'"
                :title="getItemLabel('panel')"
              >
                <ExtensionIcon class="w-3 h-3 shrink-0" :stroke-width="1.75" />
                <span v-if="previewLayout.showPanelLabel" class="text-fs-10 font-medium">
                  {{ t('toolbar.panelLabel') }}
                </span>
              </span>
            </div>

            <div
              v-if="!isMac"
              class="flex items-center gap-1 pl-1 ml-0.5 border-l border-black/[0.08] dark:border-white/[0.12] text-fs-10 text-label-tertiary shrink-0 opacity-65"
              aria-hidden="true"
            >
              <span>─</span>
              <span>□</span>
              <span>×</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <p
              v-if="previewOverflowItems.length > 0"
              data-testid="top-toolbar-preview-overflow-note"
              class="text-fs-11 text-sys-amber leading-snug min-w-0 flex-1"
            >
              {{
                t('settings.window.topToolbarPreviewOverflowHint', {
                  width: previewViewportNumber,
                  count: previewOverflowItems.length,
                  items: previewOverflowNames,
                  minDrag: previewLayout.minDragPx,
                })
              }}
            </p>
            <p v-else class="text-fs-11 text-label-tertiary leading-snug min-w-0 flex-1">
              {{
                t('settings.window.topToolbarPreviewFitsHint', {
                  width: previewViewportNumber,
                  dragPx: previewLayout.estimatedDragPx,
                })
              }}
            </p>
            <UiSegmentedControl
              data-testid="top-toolbar-preview-width-tabs"
              size="xs"
              class="shrink-0"
              :model-value="previewMode"
              :options="previewWidthOptions"
              @update:model-value="selectPreviewMode($event as PreviewWidthMode)"
            />
          </div>

          <!-- Synced Row-1 Inline Address Bar Quick Toggle -->
          <div
            data-testid="top-toolbar-inline-address-row"
            class="hairline-t pt-2 px-0.5 flex items-center justify-between gap-2.5"
          >
            <div class="flex items-center gap-2 min-w-0">
              <Globe
                class="w-3.5 h-3.5 shrink-0"
                :class="
                  store.appSettings.addressBarVisible && !hasDedicatedAddressBarRow
                    ? 'text-sys-blue'
                    : 'text-label-tertiary'
                "
                :stroke-width="1.75"
              />
              <div class="min-w-0">
                <div class="text-fs-12 font-medium text-label-primary leading-tight truncate">
                  {{ t('settings.window.addressBarVisibleLabel') }}
                </div>
                <div class="text-fs-105 text-label-tertiary leading-snug truncate">
                  {{ t('settings.window.addressBarVisibleHint') }}
                </div>
              </div>
            </div>
            <span
              v-if="hasDedicatedAddressBarRow"
              class="text-fs-105 text-label-tertiary px-2 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] shrink-0"
            >
              {{ t('settings.window.topToolbarPreviewDedicatedAddressActive') }}
            </span>
            <UiToggleSwitch
              v-else
              data-testid="top-toolbar-inline-address-toggle"
              class="shrink-0"
              :model-value="store.appSettings.addressBarVisible"
              :aria-label="t('settings.window.addressBarVisibleLabel')"
              @update:model-value="toggleInlineAddressBar"
            />
          </div>
        </div>

        <!-- Zone Switcher -->
        <div class="flex items-center justify-between gap-2">
          <UiSegmentedControl
            data-testid="top-toolbar-zone-tabs"
            size="xs"
            :model-value="activeZone"
            :options="zoneTabOptions"
            @update:model-value="activeZone = $event as ToolbarZone"
          />
        </div>
      </div>

      <!-- Scrollable Clean Single-Column Row List -->
      <div
        ref="listRef"
        data-testid="top-toolbar-editor-list"
        class="flex-1 min-h-0 overflow-y-auto px-4 pt-2 pb-2 flex flex-col select-none"
        :class="draggingItemId !== null ? 'cursor-grabbing' : ''"
      >
        <p class="text-fs-11 text-label-tertiary pb-1.5 leading-snug">
          {{ t('settings.window.topToolbarOrderHint') }}
        </p>

        <div
          v-for="(item, pos) in currentZoneItems"
          :key="item.id"
          data-toolbar-row
          :data-testid="`top-toolbar-row-${item.id}`"
          tabindex="0"
          class="group relative py-2.5 hairline-b last:border-b-0 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 rounded-lg"
          :class="draggingItemId === item.id ? 'opacity-40' : ''"
          @keydown="onRowKeyDown(item, pos, $event)"
        >
          <span
            v-if="dropTarget && dropTarget.index === pos && dropTarget.side === 'before'"
            class="pointer-events-none absolute left-0 right-0 top-0 h-0.5 rounded-full bg-sky-500"
          />
          <span
            v-if="dropTarget && dropTarget.index === pos && dropTarget.side === 'after'"
            class="pointer-events-none absolute left-0 right-0 bottom-0 h-0.5 rounded-full bg-sky-500"
          />

          <div class="flex items-center gap-2 min-w-[110px] flex-1">
            <button
              type="button"
              :data-testid="`top-toolbar-grip-${item.id}`"
              class="w-5 h-6 rounded flex items-center justify-center text-label-tertiary opacity-45 hover:opacity-100 cursor-grab active:cursor-grabbing shrink-0"
              :title="t('settings.window.topToolbarDragReorderTip')"
              :aria-label="t('settings.window.topToolbarDragReorderTip')"
              @pointerdown="onGripPointerDown(item, pos, $event)"
            >
              <GripVertical class="w-3.5 h-3.5" />
            </button>

            <span
              class="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors"
              :class="
                item.visibility === 'hidden'
                  ? 'bg-black/[0.03] dark:bg-white/[0.04] text-label-tertiary'
                  : 'bg-sky-500/10 text-sys-blue'
              "
            >
              <component :is="getItemIcon(item.id)" class="w-3.5 h-3.5" :stroke-width="1.75" />
            </span>

            <div class="min-w-0 flex flex-col">
              <div class="flex items-center gap-1.5 min-w-0">
                <span
                  class="text-fs-13 font-medium truncate transition-colors"
                  :class="item.visibility === 'hidden' ? 'text-label-tertiary' : 'text-label-primary'"
                >
                  {{ getItemLabel(item.id) }}
                </span>
                <button
                  v-if="isItemHostInactive(item.id) && isHostNavigableItem(item.id)"
                  type="button"
                  :data-testid="`top-toolbar-host-jump-${item.id}`"
                  class="text-fs-10 text-label-tertiary hover:text-sys-blue px-1.5 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08] hover:bg-sky-500/10 transition-colors cursor-pointer shrink-0"
                  :title="t('settings.window.topToolbarHostInactiveJumpTip')"
                  @click="emit('navigate-host', item.id)"
                >
                  {{ t('settings.window.topToolbarHostInactiveShort') }}
                </button>
              </div>
              <span
                v-if="isItemHostInactive(item.id) && item.visibility !== 'hidden'"
                class="text-fs-105 text-sys-amber leading-snug"
              >
                {{ t('settings.window.topToolbarHostInactiveEnabledNote') }}
              </span>
            </div>
          </div>

          <div class="shrink-0 flex items-center gap-1.5 ml-auto">
            <button
              v-if="canMoveZone(item.id)"
              type="button"
              :data-testid="`top-toolbar-swap-${item.id}`"
              class="w-6 h-6 rounded-md flex items-center justify-center text-label-tertiary opacity-50 hover:opacity-100 hover:text-sys-blue hover:bg-black/[0.05] dark:hover:bg-white/[0.08] focus-visible:opacity-100 transition-all cursor-pointer shrink-0"
              :title="
                item.zone === 'left'
                  ? t('settings.window.topToolbarMoveToRightTip')
                  : t('settings.window.topToolbarMoveToLeftTip')
              "
              :aria-label="
                item.zone === 'left'
                  ? t('settings.window.topToolbarMoveToRightTip')
                  : t('settings.window.topToolbarMoveToLeftTip')
              "
              @click="swapItemZone(item)"
            >
              <ArrowLeftRight class="w-3.5 h-3.5" />
            </button>

            <UiSegmentedControl
              v-if="isMultiModeItem(item.id)"
              :data-testid="`top-toolbar-mode-${item.id}`"
              size="xs"
              :model-value="item.visibility"
              :options="getModeControlOptions(item.id)"
              @update:model-value="setItemVisibility(item.id, $event as ToolbarVisibilityMode)"
            />

            <UiToggleSwitch
              v-else
              :data-testid="`top-toolbar-toggle-${item.id}`"
              :model-value="item.visibility !== 'hidden'"
              :aria-label="getItemLabel(item.id)"
              @update:model-value="toggleBinaryItem(item.id, $event)"
            />
          </div>
        </div>

        <p
          v-if="activeZone === 'right'"
          data-testid="top-toolbar-companion-sync-note"
          class="text-fs-11 text-label-tertiary pt-2 leading-snug"
        >
          {{ t('settings.window.topToolbarCompanionSyncNote') }}
        </p>
      </div>

      <!-- Sticky Footer -->
      <div class="px-4 py-3 hairline-t flex items-center justify-between gap-2 shrink-0">
        <UiButton
          size="xs"
          variant="desktop"
          data-testid="top-toolbar-preset-default"
          @click="resetToDefault"
        >
          <template #icon><RotateCcw class="w-3 h-3" /></template>
          {{ t('settings.window.topToolbarReset') }}
        </UiButton>

        <UiButton
          size="sm"
          variant="primary"
          data-testid="top-toolbar-editor-done"
          @click="emit('close')"
        >
          {{ t('settings.window.topToolbarDoneBtn') }}
        </UiButton>
      </div>
    </div>
  </div>
</template>
