<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  watch,
  type ComponentPublicInstance,
} from 'vue'
import {
  ChevronDown,
  Edit3,
  EyeOff,
  Folder,
  Globe,
  GripVertical,
  PanelTop,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-vue-next'
import type { CustomBookmarkIconKind } from '@shared/bookmarkIcons'
import {
  allocateAppendedTopBookmarkIndex,
  allocateBookmarkId,
  BOOKMARK_PRESET_COLORS,
  buildDefaultBookmarkNameForUrl,
  ensureBookmarkIds,
  extractBookmarkUrlFromPageUrl,
  hideTopBarActionBookmarksInState,
  isBookmarkActionUrl,
  isBookmarkShownInOverlay,
  isBookmarkShownInTopBar,
  resolveTopBarBookmarks,
  resolveTopBarOverflowMode,
  setBookmarkTopBarVisibleInState,
  type BookmarkItem,
  type BookmarkState,
  type TopBarOverflowMode,
} from '@shared/bookmarks'
import {
  buildDefaultQuickSiteTitle,
  GBF_QUICK_SITE_PRESETS,
  isExternalBrowsingUrl,
  lookupQuickSiteFavicon,
  normalizeQuickSiteUrl,
  resolveQuickSiteFaviconKey,
} from '@shared/addressBar'
import { useI18n } from '../../i18n'
import { useSectionFocusFlash } from '../../composables/useSectionFocusFlash'
import { useShellStore } from '../../stores/shellStore'
import { formatPanelFontScalePercent } from '../../utils/panelFontScale'
import TopBookmarkIcon from '../../components/ui/TopBookmarkIcon.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../../components/ui/UiSegmentedControl.vue'

const props = defineProps<{
  confirmDeleteIndex: number | null
  pendingDeleteInTopBar: boolean
  pendingDeleteName: string
}>()

const emit = defineEmits<{
  edit: [listIndex: number]
  'request-delete': [listIndex: number]
  'confirm-delete': [listIndex: number]
  'cancel-delete': []
  feedback: [payload: { type: 'info' | 'warn' | 'error'; text: string; durationMs?: number }]
}>()

const store = useShellStore()
const { language, t } = useI18n()
const panelFontScalePercent = computed(() =>
  formatPanelFontScalePercent(store.appSettings.panelFontScale),
)

const state = computed(() => store.bookmarkState)
const config = computed(() => state.value.config)
const bookmarks = computed(() => state.value.list)

const topBarEntries = computed(() =>
  resolveTopBarBookmarks(bookmarks.value, config.value.topBarOrder),
)

const topBarOverflowMode = computed<TopBarOverflowMode>(() =>
  resolveTopBarOverflowMode(config.value),
)

const topBarOverflowModeOptions = computed<
  ReadonlyArray<{ value: TopBarOverflowMode; label: string }>
>(() => [
  { value: 'collapse', label: t('bookmarks.topBarOverflowModeCollapse') },
  { value: 'scroll', label: t('bookmarks.topBarOverflowModeScroll') },
])

async function updateTopBarOverflowMode(mode: TopBarOverflowMode): Promise<void> {
  if (mode === topBarOverflowMode.value) return
  await store.updateBookmarkConfig({ topBarOverflowMode: mode })
}

const hasVisibleActionBookmarks = computed(() =>
  topBarEntries.value.some((entry) => isBookmarkActionUrl(entry.item.url)),
)

const customSiteOpen = ref(false)
const customSiteUrl = ref('')
const customSiteName = ref('')
const customSiteError = ref(false)
const normalizedCustomSiteUrl = computed(() => normalizeQuickSiteUrl(customSiteUrl.value))

const topBarUrlSet = computed(() => {
  const urls = new Set<string>()
  for (const entry of topBarEntries.value) {
    urls.add(entry.item.url)
    const normalized = isExternalBrowsingUrl(entry.item.url)
      ? normalizeQuickSiteUrl(entry.item.url)
      : null
    if (normalized) urls.add(normalized)
  }
  return urls
})

const hasMissingQuickSitePresets = computed(() =>
  GBF_QUICK_SITE_PRESETS.some((preset) => !topBarUrlSet.value.has(preset.url)),
)

const parentNameMap = computed(() => {
  const map = new Map<number, string>()
  for (const item of bookmarks.value) {
    if ((item.parent | 0) === 0 && (item.index | 0) > 0 && !map.has(item.index)) {
      map.set(item.index, item.name || 'NoName')
    }
  }
  return map
})

const topBarCandidates = computed(() =>
  bookmarks.value
    .map((item, listIndex) => ({
      item,
      listIndex,
      parentName: item.parent > 0 ? (parentNameMap.value.get(item.parent) ?? `#${item.parent}`) : '',
    }))
    .filter(({ item }) => !isBookmarkShownInTopBar(item)),
)

const currentPageBookmarkUrl = computed(() => {
  const extracted = extractBookmarkUrlFromPageUrl(store.layout.currentUrl || '')
  return extracted && extracted !== 'none' ? extracted : null
})

const expanded = ref(false)
const cardRef = ref<HTMLElement | null>(null)
const orderListRef = ref<HTMLElement | null>(null)

interface VisualRowItem {
  index: number
  midX: number
}

interface VisualRow {
  top: number
  bottom: number
  items: VisualRowItem[]
}

interface TopBarDragPending {
  pointerId: number
  startX: number
  startY: number
  fromPos: number
  fromOriginalIndex: number
  name: string
  url: string
  icon?: CustomBookmarkIconKind
  background: string
  captureEl: HTMLElement | null
  rows: VisualRow[]
}

interface TopBarDropTarget {
  insertSlot: number
  indicatorIndex: number
  indicatorSide: 'before' | 'after'
}

const TOP_BAR_DRAG_THRESHOLD_PX = 4
let pendingDrag: TopBarDragPending | null = null
const draggingPos = ref<number | null>(null)
const dropTarget = ref<TopBarDropTarget | null>(null)
const dragGhost = ref<{
  name: string
  url: string
  icon?: CustomBookmarkIconKind
  background: string
  x: number
  y: number
} | null>(null)

function detachDragListeners(): void {
  if (typeof window === 'undefined') return
  window.removeEventListener('pointermove', onDragPointerMove)
  window.removeEventListener('pointerup', onDragPointerUp)
  window.removeEventListener('pointercancel', onDragPointerCancel)
  window.removeEventListener('blur', cancelDrag)
  window.removeEventListener('keydown', onDragKeyDown)
}

function clearDragState(): void {
  if (pendingDrag?.captureEl) {
    try {
      pendingDrag.captureEl.releasePointerCapture?.(pendingDrag.pointerId)
    } catch {
      // Ignore already released capture
    }
  }
  pendingDrag = null
  draggingPos.value = null
  dropTarget.value = null
  dragGhost.value = null
  detachDragListeners()
}

function cancelDrag(): void {
  clearDragState()
}

function onDragKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    cancelDrag()
  }
}

function captureVisualRows(): VisualRow[] {
  const container = orderListRef.value
  if (!container) return []
  const els = container.querySelectorAll<HTMLElement>('[data-testid="top-bar-order-item"]')
  const rows: VisualRow[] = []
  for (let i = 0; i < els.length; i += 1) {
    const rect = els[i]!.getBoundingClientRect()
    const currentRow = rows[rows.length - 1]
    const rowTolerance = Math.max(8, rect.height * 0.5)
    const rowItem: VisualRowItem = {
      index: i,
      midX: rect.left + rect.width / 2,
    }
    if (!currentRow || Math.abs(rect.top - currentRow.top) > rowTolerance) {
      rows.push({
        top: rect.top,
        bottom: rect.bottom,
        items: [rowItem],
      })
    } else {
      currentRow.top = Math.min(currentRow.top, rect.top)
      currentRow.bottom = Math.max(currentRow.bottom, rect.bottom)
      currentRow.items.push(rowItem)
    }
  }
  return rows
}

function computeDropTargetFromRows(
  clientX: number,
  clientY: number,
  rows: readonly VisualRow[],
): TopBarDropTarget | null {
  if (rows.length === 0) return null

  let activeRow = rows[0]!
  if (clientY < rows[0]!.top) {
    activeRow = rows[0]!
  } else if (clientY > rows[rows.length - 1]!.bottom) {
    activeRow = rows[rows.length - 1]!
  } else {
    let bestDist = Number.POSITIVE_INFINITY
    for (const row of rows) {
      const dist =
        clientY >= row.top && clientY <= row.bottom
          ? 0
          : Math.min(Math.abs(clientY - row.top), Math.abs(clientY - row.bottom))
      if (dist < bestDist) {
        bestDist = dist
        activeRow = row
      }
    }
  }

  for (const item of activeRow.items) {
    if (clientX < item.midX) {
      return {
        insertSlot: item.index,
        indicatorIndex: item.index,
        indicatorSide: 'before',
      }
    }
  }

  const lastInRow = activeRow.items[activeRow.items.length - 1]!
  return {
    insertSlot: lastInRow.index + 1,
    indicatorIndex: lastInRow.index,
    indicatorSide: 'after',
  }
}

function onDragPointerMove(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  if (draggingPos.value === null) {
    const dist = Math.hypot(
      event.clientX - pendingDrag.startX,
      event.clientY - pendingDrag.startY,
    )
    if (dist < TOP_BAR_DRAG_THRESHOLD_PX) return
    pendingDrag.rows = captureVisualRows()
    draggingPos.value = pendingDrag.fromPos
    try {
      pendingDrag.captureEl?.setPointerCapture?.(event.pointerId)
    } catch {
      // Ignore synthetic/non-capturing environments
    }
  }

  event.preventDefault()
  dragGhost.value = {
    name: pendingDrag.name,
    url: pendingDrag.url,
    icon: pendingDrag.icon,
    background: pendingDrag.background,
    x: event.clientX,
    y: event.clientY,
  }
  dropTarget.value = computeDropTargetFromRows(event.clientX, event.clientY, pendingDrag.rows)
}

function onDragPointerUp(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  const wasDragging = draggingPos.value !== null
  const fromPos = pendingDrag.fromPos
  const fromOriginalIndex = pendingDrag.fromOriginalIndex
  const rows = pendingDrag.rows
  const finalTarget = wasDragging
    ? (dropTarget.value ?? computeDropTargetFromRows(event.clientX, event.clientY, rows))
    : null
  const total = topBarEntries.value.length

  clearDragState()

  if (!wasDragging || !finalTarget || total <= 1) return
  const rawTarget =
    finalTarget.insertSlot > fromPos ? finalTarget.insertSlot - 1 : finalTarget.insertSlot
  const clampedPos = Math.max(0, Math.min(total - 1, rawTarget))
  if (clampedPos !== fromPos) {
    void moveTopBarEntry(fromOriginalIndex, clampedPos)
  }
}

function onDragPointerCancel(event: PointerEvent): void {
  if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return
  cancelDrag()
}

function onChipPointerDown(
  entry: { item: BookmarkItem; originalIndex: number },
  pos: number,
  event: PointerEvent,
): void {
  if (
    event.button !== 0 ||
    (event.pointerType === 'touch' && !event.isPrimary) ||
    pendingDrag !== null
  ) {
    return
  }
  if (topBarEntries.value.length <= 1) return
  const target = event.target as HTMLElement | null
  if (target?.closest?.('button')) return

  pendingDrag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    fromPos: pos,
    fromOriginalIndex: entry.originalIndex,
    name: entry.item.name || 'NoName',
    url: entry.item.url,
    icon: entry.item.icon,
    background: entry.item.background || '#297fc8',
    captureEl: (event.currentTarget as HTMLElement | null) ?? null,
    rows: [],
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', onDragPointerMove)
    window.addEventListener('pointerup', onDragPointerUp)
    window.addEventListener('pointercancel', onDragPointerCancel)
    window.addEventListener('blur', cancelDrag)
    window.addEventListener('keydown', onDragKeyDown)
  }
}

function onChipKeyDown(
  entry: { originalIndex: number },
  pos: number,
  event: KeyboardEvent,
): void {
  if (event.key === 'ArrowLeft' && pos > 0) {
    event.preventDefault()
    void moveTopBarEntry(entry.originalIndex, pos - 1)
  } else if (event.key === 'ArrowRight' && pos < topBarEntries.value.length - 1) {
    event.preventDefault()
    void moveTopBarEntry(entry.originalIndex, pos + 1)
  }
}

function showDropIndicator(pos: number, side: 'before' | 'after'): boolean {
  const fromPos = draggingPos.value
  const target = dropTarget.value
  if (fromPos === null || !target) return false
  if (target.insertSlot === fromPos || target.insertSlot === fromPos + 1) return false
  return target.indicatorIndex === pos && target.indicatorSide === side
}

const visibleTopBarExternalOrigins = computed(() => {
  if (!expanded.value) return []
  const origins = new Set<string>()
  for (const item of bookmarks.value) {
    if (!isExternalBrowsingUrl(item.url)) continue
    const key = resolveQuickSiteFaviconKey(item.url)
    if (key) origins.add(key)
  }
  return Array.from(origins).sort()
})

let lastLoadedOriginsKey = ''
watch(
  visibleTopBarExternalOrigins,
  (origins) => {
    if (origins.length === 0) return
    const key = origins.join('|')
    const hasUncached = origins.some(
      (origin) => !lookupQuickSiteFavicon(store.quickSiteFavicons, origin),
    )
    if (key !== lastLoadedOriginsKey || hasUncached) {
      lastLoadedOriginsKey = key
      void store.loadQuickSiteFavicons()
    }
  },
  { immediate: true },
)

watch(expanded, (isExpanded) => {
  if (isExpanded) return
  cancelDrag()
  customSiteOpen.value = false
  customSiteError.value = false
  if (props.pendingDeleteInTopBar) {
    emit('cancel-delete')
  }
})

watch(
  () => topBarEntries.value.map((entry) => `${entry.key}@${entry.originalIndex}`).join('|'),
  () => {
    if (pendingDrag !== null) {
      cancelDrag()
    }
  },
)

async function applyTopBarBookmarkState(nextState: BookmarkState): Promise<void> {
  const afterList = await store.setBookmarkList(nextState.list)
  const expectedOrder = nextState.config.topBarOrder ?? []
  const actualOrder = afterList?.config?.topBarOrder ?? []
  if (JSON.stringify(expectedOrder) !== JSON.stringify(actualOrder)) {
    await store.updateBookmarkConfig({ topBarOrder: expectedOrder })
  }
}

async function appendTopBarOnlyItems(
  entries: ReadonlyArray<{ url: string; name: string }>,
): Promise<boolean> {
  if (entries.length === 0) return false
  const listWithIds = ensureBookmarkIds(bookmarks.value)
  const nextList = listWithIds.map((item) => ({ ...item }))
  const addedOrShownIds: string[] = []
  let changed = false

  for (const entry of entries) {
    const isExt = isExternalBrowsingUrl(entry.url)
    const normalized = isExt ? normalizeQuickSiteUrl(entry.url) : entry.url
    if (!normalized) continue
    const existingIdx = nextList.findIndex(
      (item) =>
        item.url === normalized ||
        (isExt && isExternalBrowsingUrl(item.url) && normalizeQuickSiteUrl(item.url) === normalized),
    )
    if (existingIdx !== -1) {
      const existing = nextList[existingIdx]!
      if (!isBookmarkShownInTopBar(existing)) {
        const updated: BookmarkItem = { ...existing }
        if ((updated.parent | 0) === 0) {
          delete updated.showInTopBar
        } else {
          updated.showInTopBar = true
        }
        nextList[existingIdx] = updated
        if (updated.id) addedOrShownIds.push(updated.id)
        changed = true
      }
      continue
    }
    const newId = allocateBookmarkId(nextList)
    nextList.push({
      id: newId,
      name: entry.name,
      url: normalized,
      background:
        BOOKMARK_PRESET_COLORS[nextList.length % BOOKMARK_PRESET_COLORS.length] ?? '#297fc8',
      index: allocateAppendedTopBookmarkIndex(nextList),
      parent: 0,
      keymap: '',
      showInOverlay: false,
    })
    addedOrShownIds.push(newId)
    changed = true
  }

  if (!changed) return false
  const hadCustomOrder = Boolean(config.value.topBarOrder && config.value.topBarOrder.length > 0)
  const afterList = await store.setBookmarkList(nextList)
  if (hadCustomOrder && addedOrShownIds.length > 0) {
    const existingOrder = afterList?.config?.topBarOrder ?? config.value.topBarOrder ?? []
    const appended = addedOrShownIds.filter((id) => !existingOrder.includes(id))
    if (appended.length > 0) {
      await store.updateBookmarkConfig({ topBarOrder: [...existingOrder, ...appended] })
    }
  }
  return true
}

async function toggleBookmarkInTopBar(listIndex: number): Promise<void> {
  const item = bookmarks.value[listIndex]
  if (!item) return
  const nextState = setBookmarkTopBarVisibleInState(
    state.value,
    listIndex,
    !isBookmarkShownInTopBar(item),
  )
  await applyTopBarBookmarkState(nextState)
}

async function moveTopBarEntry(originalIndex: number, targetPosition: number): Promise<void> {
  await store.reorderTopBarBookmark(originalIndex, targetPosition)
}

async function hideActionBookmarksFromTopBar(): Promise<void> {
  const nextState = hideTopBarActionBookmarksInState(state.value)
  await applyTopBarBookmarkState(nextState)
  emit('feedback', { type: 'info', text: t('bookmarks.topBarHidActionsToast'), durationMs: 2500 })
}

function toggleCustomSiteForm(): void {
  customSiteOpen.value = !customSiteOpen.value
  customSiteError.value = false
}

async function fillQuickSitePresetsToTopBar(): Promise<void> {
  const changed = await appendTopBarOnlyItems(
    GBF_QUICK_SITE_PRESETS.map((preset) => ({ url: preset.url, name: preset.title })),
  )
  if (changed) {
    void store.loadQuickSiteFavicons()
  }
}

async function submitCustomSiteToTopBar(): Promise<void> {
  const normalizedUrl = normalizeQuickSiteUrl(customSiteUrl.value)
  if (!normalizedUrl) {
    customSiteError.value = true
    return
  }
  customSiteError.value = false
  const label = buildDefaultQuickSiteTitle(normalizedUrl, customSiteName.value)

  const existingVisible = bookmarks.value.find(
    (item) =>
      isBookmarkShownInTopBar(item) &&
      (item.url === normalizedUrl ||
        (isExternalBrowsingUrl(item.url) && normalizeQuickSiteUrl(item.url) === normalizedUrl)),
  )
  if (existingVisible) {
    emit('feedback', {
      type: 'info',
      text: t('bookmarks.topBarAlreadyExistsToast', { name: existingVisible.name || label }),
      durationMs: 2500,
    })
    return
  }

  const existingHidden = bookmarks.value.find(
    (item) =>
      !isBookmarkShownInTopBar(item) &&
      (item.url === normalizedUrl ||
        (isExternalBrowsingUrl(item.url) && normalizeQuickSiteUrl(item.url) === normalizedUrl)),
  )
  await appendTopBarOnlyItems([{ url: normalizedUrl, name: label }])
  customSiteUrl.value = ''
  customSiteName.value = ''
  if (!existingHidden) {
    void store.loadQuickSiteFavicons([normalizedUrl])
  }
  emit('feedback', {
    type: 'info',
    text: t('bookmarks.topBarSiteAddedToast', { name: existingHidden?.name || label }),
    durationMs: 2500,
  })
}

function onCustomSiteInputKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Enter') {
    event.preventDefault()
    void submitCustomSiteToTopBar()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    customSiteOpen.value = false
    customSiteError.value = false
  }
}

async function addCurrentPageToTopBarOnly(): Promise<void> {
  const targetUrl = currentPageBookmarkUrl.value
  if (!targetUrl) return
  const existingVisible = bookmarks.value.find(
    (item) => item.url === targetUrl && isBookmarkShownInTopBar(item),
  )
  if (existingVisible) {
    emit('feedback', {
      type: 'info',
      text: t('bookmarks.topBarAlreadyExistsToast', { name: existingVisible.name || targetUrl }),
      durationMs: 2500,
    })
    return
  }

  await appendTopBarOnlyItems([
    { url: targetUrl, name: buildDefaultBookmarkNameForUrl(targetUrl, language.value) },
  ])
  if (isExternalBrowsingUrl(targetUrl)) {
    void store.loadQuickSiteFavicons([targetUrl])
  }
  emit('feedback', {
    type: 'info',
    text: t('bookmarks.topBarAddedCurrentToast'),
    durationMs: 2500,
  })
}

const { flash: flashCurationCard } = useSectionFocusFlash()
const curationCardRef = ref<ComponentPublicInstance | null>(null)

function focusAndExpand(): void {
  expanded.value = true
  void nextTick(() => {
    cardRef.value?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    const cardEl = curationCardRef.value?.$el
    if (cardEl instanceof HTMLElement) {
      flashCurationCard(cardEl)
    }
  })
}

defineExpose({ focusAndExpand })

onBeforeUnmount(() => {
  clearDragState()
})
</script>

<template>
  <div ref="cardRef" class="scroll-mt-2">
    <UiCard ref="curationCardRef" :compact="!expanded" data-testid="top-bar-curation-card">
      <button
        type="button"
        data-testid="top-bar-curation-toggle"
        :aria-expanded="expanded"
        class="w-full flex items-center justify-between gap-2 text-left cursor-pointer rounded-xl -m-1 p-1 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors"
        @click="expanded = !expanded"
      >
        <div class="flex items-center gap-2 min-w-0">
          <PanelTop class="w-4 h-4 text-sys-blue shrink-0" />
          <span class="text-fs-13 font-semibold tracking-tight text-label-primary truncate">
            {{ t('bookmarks.topBarCardTitle') }}
          </span>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <span class="px-2 py-0.5 rounded-full text-fs-11 font-medium tnum bg-black/[0.06] dark:bg-white/[0.10] text-label-secondary">
            {{ t('bookmarks.topBarCountBadge', { count: topBarEntries.length }) }}
          </span>
          <ChevronDown
            class="w-4 h-4 text-label-tertiary transition-transform duration-200 ease-fluid"
            :class="expanded ? 'rotate-180' : ''"
          />
        </div>
      </button>

      <div
        v-if="expanded"
        data-testid="top-bar-curation-body"
        class="flex flex-col gap-3 pt-2 hairline-t animate-fade-soft"
      >
        <p class="text-fs-12 text-label-tertiary leading-relaxed">
          {{ t('bookmarks.topBarCardDesc') }}
        </p>

        <div
          data-testid="top-bar-overflow-mode-row"
          class="rounded-xl inset-panel px-2.5 py-2 flex flex-col gap-1.5 text-fs-12"
        >
          <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <span class="font-medium text-label-secondary shrink-0">
              {{ t('bookmarks.topBarOverflowModeLabel') }}
            </span>
            <UiSegmentedControl
              class="max-w-full ml-auto"
              size="xs"
              data-testid="top-bar-overflow-mode-control"
              :model-value="topBarOverflowMode"
              :options="topBarOverflowModeOptions"
              @update:model-value="updateTopBarOverflowMode($event as TopBarOverflowMode)"
            />
          </div>
          <p class="text-fs-11 text-label-tertiary leading-snug">
            {{ t('bookmarks.topBarOverflowModeHint') }}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <UiButton
            size="xs"
            variant="desktop"
            data-testid="top-bar-add-current-btn"
            :disabled="!currentPageBookmarkUrl"
            :title="t('bookmarks.topBarAddCurrentTip')"
            @click="addCurrentPageToTopBarOnly"
          >
            <template #icon><Plus class="w-3 h-3" /></template>
            {{ t('bookmarks.topBarAddCurrentBtn') }}
          </UiButton>
          <UiButton
            size="xs"
            :variant="customSiteOpen ? 'primary' : 'desktop'"
            data-testid="top-bar-add-site-btn"
            :title="t('bookmarks.topBarAddSiteTip')"
            @click="toggleCustomSiteForm"
          >
            <template #icon><Globe class="w-3 h-3" /></template>
            {{ t('bookmarks.topBarAddSiteBtn') }}
          </UiButton>
          <UiButton
            v-if="hasVisibleActionBookmarks"
            size="xs"
            variant="desktop"
            data-testid="top-bar-hide-actions-btn"
            :title="t('bookmarks.topBarHideActionsTip')"
            @click="hideActionBookmarksFromTopBar"
          >
            <template #icon><EyeOff class="w-3 h-3" /></template>
            {{ t('bookmarks.topBarHideActionsBtn') }}
          </UiButton>
        </div>

        <UiInsetPanel
          v-if="customSiteOpen"
          data-testid="top-bar-add-site-form"
          class="p-2.5 flex flex-col gap-1.5 text-fs-12 animate-fade-soft"
        >
          <div class="flex flex-wrap items-center gap-1.5">
            <input
              v-model="customSiteUrl"
              type="text"
              data-testid="top-bar-site-url-input"
              :placeholder="t('bookmarks.topBarSiteUrlPlaceholder')"
              class="flex-[2] min-w-[160px] min-h-7 py-1 ui-input rounded-lg px-2.5 font-mono text-fs-12"
              :class="customSiteError ? '!border-rose-500/70' : ''"
              @input="customSiteError = false"
              @keydown="onCustomSiteInputKeydown"
            />
            <input
              v-model="customSiteName"
              type="text"
              data-testid="top-bar-site-name-input"
              :placeholder="t('bookmarks.topBarSiteNamePlaceholder')"
              class="flex-1 min-w-[100px] min-h-7 py-1 ui-input rounded-lg px-2.5 text-fs-12"
              @keydown="onCustomSiteInputKeydown"
            />
            <UiButton
              size="xs"
              variant="primary"
              data-testid="top-bar-site-submit-btn"
              :disabled="!normalizedCustomSiteUrl"
              @click="submitCustomSiteToTopBar"
            >
              {{ t('common.add') }}
            </UiButton>
          </div>

          <p v-if="customSiteError" class="text-fs-11 text-rose-500 leading-snug">
            {{ t('bookmarks.topBarSiteInvalidUrl') }}
          </p>

          <div v-if="hasMissingQuickSitePresets" class="flex justify-start pt-0.5">
            <UiButton
              size="xs"
              variant="desktop"
              data-testid="top-bar-fill-site-presets"
              @click="fillQuickSitePresetsToTopBar"
            >
              <template #icon><Sparkles class="w-3 h-3 text-sys-blue" /></template>
              {{ t('settings.window.quickSitesFillPresets') }}
            </UiButton>
          </div>
        </UiInsetPanel>

        <UiInsetPanel
          v-if="pendingDeleteInTopBar && confirmDeleteIndex !== null"
          data-testid="top-bar-delete-confirm"
          tone="rose"
          class="flex flex-wrap items-center justify-between gap-2 text-fs-12 animate-fade-soft"
        >
          <span class="font-medium truncate min-w-0">
            {{ t('bookmarks.deleteTip') }}: {{ pendingDeleteName }}
          </span>
          <div class="flex items-center gap-1.5 shrink-0 ml-auto">
            <UiButton size="xs" variant="desktop" @click="emit('cancel-delete')">
              {{ t('common.cancel') }}
            </UiButton>
            <UiButton size="xs" variant="danger" @click="emit('confirm-delete', confirmDeleteIndex)">
              {{ t('bookmarks.confirmDeleteBtn') }}
            </UiButton>
          </div>
        </UiInsetPanel>

        <div
          ref="orderListRef"
          data-testid="top-bar-order-list"
          class="rounded-xl p-2.5 inset-panel flex flex-wrap gap-1.5 select-none"
          :class="draggingPos !== null ? 'cursor-grabbing' : ''"
        >
          <div
            v-if="topBarEntries.length === 0"
            class="w-full text-center text-fs-12 text-label-tertiary py-2"
          >
            {{ t('bookmarks.topBarEmptyList') }}
          </div>
          <div
            v-for="(entry, pos) in topBarEntries"
            :key="`topbar-${entry.key}`"
            data-testid="top-bar-order-item"
            tabindex="0"
            class="group relative inline-flex items-center gap-1 rounded-lg pl-1.5 pr-1 py-1 text-fs-12 border border-black/[0.08] dark:border-white/[0.12] bg-white/80 dark:bg-white/[0.06] text-label-primary transition-[opacity,transform,border-color] duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
            :class="[
              topBarEntries.length > 1
                ? draggingPos !== null
                  ? 'cursor-grabbing'
                  : 'cursor-grab hover:border-sky-500/40'
                : '',
              draggingPos === pos ? 'opacity-35 scale-[0.97]' : '',
              confirmDeleteIndex === entry.originalIndex && pendingDeleteInTopBar ? 'ring-2 ring-rose-500/80' : '',
            ]"
            :title="`${entry.item.name} (${entry.item.url})`"
            @pointerdown="onChipPointerDown(entry, pos, $event)"
            @keydown="onChipKeyDown(entry, pos, $event)"
          >
            <span
              v-if="showDropIndicator(pos, 'before')"
              data-testid="top-bar-order-drop-indicator"
              class="absolute -left-[4px] top-0.5 bottom-0.5 w-[2px] rounded-full bg-sky-500 pointer-events-none z-10"
            />
            <GripVertical
              v-if="topBarEntries.length > 1"
              class="w-3 h-3 shrink-0 text-label-tertiary opacity-50 group-hover:opacity-90 transition-opacity"
              :stroke-width="1.8"
            />
            <TopBookmarkIcon
              :url="entry.item.url"
              :has-children="entry.hasChildren"
              :icon="entry.item.icon"
              :favicons="store.quickSiteFavicons"
              size="sm"
            />
            <span class="font-medium max-w-[112px] truncate">{{ entry.item.name || 'NoName' }}</span>
            <Folder
              v-if="entry.hasChildren"
              class="w-3 h-3 shrink-0 text-label-tertiary"
              :stroke-width="1.8"
            />
            <span
              v-else-if="entry.item.parent > 0"
              class="px-1 rounded bg-black/[0.06] dark:bg-white/[0.10] text-fs-10 font-mono tnum text-label-tertiary"
            >
              #{{ entry.item.parent }}
            </span>
            <span
              class="inline-flex items-center gap-0.5 ml-0.5 opacity-45 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150"
            >
              <button
                type="button"
                data-testid="top-bar-edit-item"
                class="w-4 h-4 rounded flex items-center justify-center text-label-tertiary hover:text-label-primary hover:bg-black/[0.08] dark:hover:bg-white/[0.12] cursor-pointer"
                :title="t('bookmarks.editTip')"
                :aria-label="t('bookmarks.editTip')"
                @click.stop="emit('edit', entry.originalIndex)"
              >
                <Edit3 class="w-2.5 h-2.5" />
              </button>
              <button
                v-if="isBookmarkShownInOverlay(entry.item)"
                type="button"
                data-testid="top-bar-remove-item"
                class="w-4 h-4 rounded flex items-center justify-center text-label-tertiary hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                :title="t('bookmarks.removeFromTopBarTip')"
                :aria-label="t('bookmarks.removeFromTopBarTip')"
                @click.stop="toggleBookmarkInTopBar(entry.originalIndex)"
              >
                <X class="w-3 h-3" />
              </button>
              <button
                v-else
                type="button"
                data-testid="top-bar-delete-item"
                class="w-4 h-4 rounded flex items-center justify-center text-label-tertiary hover:text-white hover:bg-rose-600 cursor-pointer"
                :title="t('bookmarks.deleteTip')"
                :aria-label="t('bookmarks.deleteTip')"
                @click.stop="emit('request-delete', entry.originalIndex)"
              >
                <Trash2 class="w-2.5 h-2.5" />
              </button>
            </span>
            <span
              v-if="showDropIndicator(pos, 'after')"
              data-testid="top-bar-order-drop-indicator"
              class="absolute -right-[4px] top-0.5 bottom-0.5 w-[2px] rounded-full bg-sky-500 pointer-events-none z-10"
            />
          </div>
        </div>

        <Teleport to="body">
          <div
            v-if="dragGhost"
            data-testid="top-bar-drag-ghost"
            :data-panel-font-scale="panelFontScalePercent"
            class="panel-font-scope fixed left-0 top-0 z-50 pointer-events-none inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-fs-12 font-medium border border-sky-500/50 bg-white/95 dark:bg-slate-800/95 text-label-primary shadow-md"
            :style="{
              transform: `translate3d(${Math.round(dragGhost.x + 10)}px, ${Math.round(dragGhost.y - 14)}px, 0)`,
            }"
          >
            <TopBookmarkIcon
              :url="dragGhost.url"
              :icon="dragGhost.icon"
              :favicons="store.quickSiteFavicons"
              size="sm"
            />
            <span class="max-w-[120px] truncate">{{ dragGhost.name }}</span>
          </div>
        </Teleport>

        <div v-if="topBarCandidates.length > 0" data-testid="top-bar-candidates" class="flex flex-col gap-1.5 pt-1 hairline-t">
          <span class="text-fs-11 font-medium text-label-tertiary">
            {{ t('bookmarks.topBarCandidatesLabel') }}
          </span>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="cand in topBarCandidates"
              :key="`cand-${cand.listIndex}`"
              type="button"
              data-testid="top-bar-add-candidate"
              class="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-fs-12 ui-control hover:border-sky-500/45 transition-colors cursor-pointer"
              :title="t('bookmarks.pinToTopBarTip')"
              @click="toggleBookmarkInTopBar(cand.listIndex)"
            >
              <Plus class="w-3 h-3 shrink-0 text-label-tertiary" />
              <TopBookmarkIcon
                :url="cand.item.url"
                :icon="cand.item.icon"
                :favicons="store.quickSiteFavicons"
                size="sm"
              />
              <span v-if="cand.parentName" class="text-fs-11 text-label-tertiary">{{ cand.parentName }} /</span>
              <span class="max-w-[112px] truncate">{{ cand.item.name || 'NoName' }}</span>
            </button>
          </div>
        </div>
      </div>
    </UiCard>
  </div>
</template>
