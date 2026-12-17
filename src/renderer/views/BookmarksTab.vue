<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import {
  Bookmark,
  ChevronDown,
  Download,
  Edit3,
  EyeOff,
  Folder,
  Globe,
  GripVertical,
  Keyboard,
  MapPin,
  PanelTop,
  Plus,
  RotateCcw,
  Shuffle,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-vue-next'
import {
  allocateAppendedTopBookmarkIndex,
  allocateBookmarkId,
  assignBookmarkKeymap,
  BOOKMARK_PRESET_COLORS,
  buildDefaultBookmarkNameForUrl,
  describeKeyboardKey,
  describeMouseButton,
  ensureBookmarkIds,
  extractBookmarkUrlFromPageUrl,
  formatBookmarkKeymapLabel,
  getBookmarkCustomFontSize,
  getBookmarkFontColor,
  hideTopBarActionBookmarksInState,
  isBookmarkActionUrl,
  isBookmarkOverlayIconsEnabled,
  isBookmarkShownInOverlay,
  isBookmarkShownInTopBar,
  isTopBarOrderCustomized,
  MAX_BOOKMARK_OPACITY,
  MIN_BOOKMARK_OPACITY,
  resolveTopBarBookmarks,
  sanitizeBookmarkColor,
  sanitizeBookmarkUrl,
  setBookmarkTopBarVisibleInState,
  type BookmarkAlign,
  type BookmarkConfig,
  type BookmarkItem,
  type BookmarkMixed,
  type BookmarkPosition,
  type BookmarkSize,
  type BookmarkState,
} from '@shared/bookmarks'
import {
  buildDefaultQuickSiteTitle,
  GBF_QUICK_SITE_PRESETS,
  isExternalBrowsingUrl,
  lookupQuickSiteFavicon,
  normalizeQuickSiteUrl,
  resolveQuickSiteFaviconKey,
} from '@shared/addressBar'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiCompoundField from '../components/ui/UiCompoundField.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiRange from '../components/ui/UiRange.vue'
import UiSegmentedControl from '../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../components/ui/UiToggleSwitch.vue'
import TopBookmarkIcon from '../components/ui/TopBookmarkIcon.vue'

const store = useShellStore()
const { language, t } = useI18n()

const state = computed(() => store.bookmarkState)
const config = computed(() => state.value.config)
const bookmarks = computed(() => state.value.list)
const customPreviewFontSize = computed(() => getBookmarkCustomFontSize(config.value.customHeight))

const feedback = ref<{ type: 'info' | 'warn' | 'error'; text: string } | null>(null)
let feedbackTimer: number | null = null

function showFeedback(type: 'info' | 'warn' | 'error', text: string, durationMs = 5000): void {
  feedback.value = { type, text }
  if (feedbackTimer !== null) clearTimeout(feedbackTimer)
  feedbackTimer = window.setTimeout(() => {
    feedback.value = null
    feedbackTimer = null
  }, durationMs)
}

interface GroupedBookmarkEntry {
  item: BookmarkItem
  listIndex: number
}

interface SubGroup {
  parentId: number
  parentColor: string
  items: GroupedBookmarkEntry[]
}

const topBarEntries = computed(() =>
  resolveTopBarBookmarks(bookmarks.value, config.value.topBarOrder),
)

const groupedBookmarks = computed(() => {
  const overlayTopLevel: GroupedBookmarkEntry[] = []
  const hiddenOnlyTopLevel: GroupedBookmarkEntry[] = []
  const allTopLevel: GroupedBookmarkEntry[] = []
  const subMap = new Map<number, GroupedBookmarkEntry[]>()

  bookmarks.value.forEach((item, listIndex) => {
    const pid = item.parent | 0
    if (!pid) {
      const entry = { item, listIndex }
      allTopLevel.push(entry)
      if (isBookmarkShownInOverlay(item)) {
        overlayTopLevel.push(entry)
      } else if (!isBookmarkShownInTopBar(item)) {
        // Items shown on the Top Bookmark Bar are managed directly in the Top Bookmark Bar card;
        // only bookmarks hidden from BOTH bars need a fallback section here so they stay reachable.
        hiddenOnlyTopLevel.push(entry)
      }
    } else {
      if (!subMap.has(pid)) subMap.set(pid, [])
      subMap.get(pid)!.push({ item, listIndex })
    }
  })

  overlayTopLevel.sort((a, b) => a.item.index - b.item.index)
  hiddenOnlyTopLevel.sort((a, b) => a.item.index - b.item.index)

  const subGroups: SubGroup[] = [...subMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([parentId, items]) => {
      const parentItem = allTopLevel.find((entry) => entry.item.index === parentId)?.item
      return {
        parentId,
        parentColor: parentItem?.background || '#64748b',
        items: [...items].sort((a, b) => a.item.index - b.item.index),
      }
    })

  return { overlayTopLevel, hiddenOnlyTopLevel, subGroups }
})

const subGroupParentIds = computed(
  () => new Set(groupedBookmarks.value.subGroups.map((group) => group.parentId)),
)

const topBarOrderIsCustom = computed(() =>
  isTopBarOrderCustomized(bookmarks.value, config.value.topBarOrder),
)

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

const topBarCurationExpanded = ref(false)
const topBarCurationCardRef = ref<HTMLElement | null>(null)
const topBarOrderListRef = ref<HTMLElement | null>(null)

interface TopBarDragPending {
  pointerId: number
  startX: number
  startY: number
  fromPos: number
  fromOriginalIndex: number
  name: string
  url: string
  background: string
  captureEl: HTMLElement | null
}

interface TopBarDropTarget {
  insertSlot: number
  indicatorIndex: number
  indicatorSide: 'before' | 'after'
}

const TOP_BAR_DRAG_THRESHOLD_PX = 4
let topBarPendingDrag: TopBarDragPending | null = null
const draggingTopBarPos = ref<number | null>(null)
const topBarDropTarget = ref<TopBarDropTarget | null>(null)
const topBarDragGhost = ref<{
  name: string
  url: string
  background: string
  x: number
  y: number
} | null>(null)

function detachTopBarDragListeners(): void {
  if (typeof window === 'undefined') return
  window.removeEventListener('pointermove', onTopBarDragPointerMove)
  window.removeEventListener('pointerup', onTopBarDragPointerUp)
  window.removeEventListener('pointercancel', onTopBarDragPointerCancel)
  window.removeEventListener('blur', cancelTopBarDrag)
  window.removeEventListener('keydown', onTopBarDragKeyDown)
}

function clearTopBarDragState(): void {
  if (topBarPendingDrag?.captureEl) {
    try {
      topBarPendingDrag.captureEl.releasePointerCapture?.(topBarPendingDrag.pointerId)
    } catch {
      // Ignore already released capture
    }
  }
  topBarPendingDrag = null
  draggingTopBarPos.value = null
  topBarDropTarget.value = null
  topBarDragGhost.value = null
  detachTopBarDragListeners()
}

function cancelTopBarDrag(): void {
  clearTopBarDragState()
}

function onTopBarDragKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    cancelTopBarDrag()
  }
}

function computeTopBarDropTarget2D(clientX: number, clientY: number): TopBarDropTarget | null {
  const container = topBarOrderListRef.value
  if (!container) return null
  const els = container.querySelectorAll<HTMLElement>('[data-testid="top-bar-order-item"]')
  if (els.length === 0) return null

  interface RowItem {
    index: number
    rect: DOMRect
  }
  interface VisualRow {
    top: number
    bottom: number
    items: RowItem[]
  }

  const rows: VisualRow[] = []
  for (let i = 0; i < els.length; i += 1) {
    const rect = els[i]!.getBoundingClientRect()
    const currentRow = rows[rows.length - 1]
    const rowTolerance = Math.max(8, rect.height * 0.5)
    if (!currentRow || Math.abs(rect.top - currentRow.top) > rowTolerance) {
      rows.push({
        top: rect.top,
        bottom: rect.bottom,
        items: [{ index: i, rect }],
      })
    } else {
      currentRow.top = Math.min(currentRow.top, rect.top)
      currentRow.bottom = Math.max(currentRow.bottom, rect.bottom)
      currentRow.items.push({ index: i, rect })
    }
  }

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
    const midX = item.rect.left + item.rect.width / 2
    if (clientX < midX) {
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

function onTopBarDragPointerMove(event: PointerEvent): void {
  if (!topBarPendingDrag || event.pointerId !== topBarPendingDrag.pointerId) return
  if (draggingTopBarPos.value === null) {
    const dist = Math.hypot(
      event.clientX - topBarPendingDrag.startX,
      event.clientY - topBarPendingDrag.startY,
    )
    if (dist < TOP_BAR_DRAG_THRESHOLD_PX) return
    draggingTopBarPos.value = topBarPendingDrag.fromPos
    try {
      topBarPendingDrag.captureEl?.setPointerCapture?.(event.pointerId)
    } catch {
      // Ignore synthetic/non-capturing environments
    }
  }

  event.preventDefault()
  topBarDragGhost.value = {
    name: topBarPendingDrag.name,
    url: topBarPendingDrag.url,
    background: topBarPendingDrag.background,
    x: event.clientX,
    y: event.clientY,
  }
  topBarDropTarget.value = computeTopBarDropTarget2D(event.clientX, event.clientY)
}

function onTopBarDragPointerUp(event: PointerEvent): void {
  if (!topBarPendingDrag || event.pointerId !== topBarPendingDrag.pointerId) return
  const wasDragging = draggingTopBarPos.value !== null
  const fromPos = topBarPendingDrag.fromPos
  const fromOriginalIndex = topBarPendingDrag.fromOriginalIndex
  const finalTarget = wasDragging
    ? (topBarDropTarget.value ?? computeTopBarDropTarget2D(event.clientX, event.clientY))
    : null
  const total = topBarEntries.value.length

  clearTopBarDragState()

  if (!wasDragging || !finalTarget || total <= 1) return
  const rawTarget =
    finalTarget.insertSlot > fromPos ? finalTarget.insertSlot - 1 : finalTarget.insertSlot
  const clampedPos = Math.max(0, Math.min(total - 1, rawTarget))
  if (clampedPos !== fromPos) {
    void moveTopBarEntry(fromOriginalIndex, clampedPos)
  }
}

function onTopBarDragPointerCancel(event: PointerEvent): void {
  if (!topBarPendingDrag || event.pointerId !== topBarPendingDrag.pointerId) return
  cancelTopBarDrag()
}

function onTopBarChipPointerDown(
  entry: { item: BookmarkItem; originalIndex: number },
  pos: number,
  event: PointerEvent,
): void {
  if (
    event.button !== 0 ||
    (event.pointerType === 'touch' && !event.isPrimary) ||
    topBarPendingDrag !== null
  ) {
    return
  }
  if (topBarEntries.value.length <= 1) return
  const target = event.target as HTMLElement | null
  if (target?.closest?.('button')) return

  topBarPendingDrag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    fromPos: pos,
    fromOriginalIndex: entry.originalIndex,
    name: entry.item.name || 'NoName',
    url: entry.item.url,
    background: entry.item.background || '#297fc8',
    captureEl: (event.currentTarget as HTMLElement | null) ?? null,
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', onTopBarDragPointerMove)
    window.addEventListener('pointerup', onTopBarDragPointerUp)
    window.addEventListener('pointercancel', onTopBarDragPointerCancel)
    window.addEventListener('blur', cancelTopBarDrag)
    window.addEventListener('keydown', onTopBarDragKeyDown)
  }
}

function onTopBarChipKeyDown(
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

function showTopBarDropIndicator(pos: number, side: 'before' | 'after'): boolean {
  const fromPos = draggingTopBarPos.value
  const target = topBarDropTarget.value
  if (fromPos === null || !target) return false
  if (target.insertSlot === fromPos || target.insertSlot === fromPos + 1) return false
  return target.indicatorIndex === pos && target.indicatorSide === side
}

const visibleExternalOrigins = computed(() => {
  const origins = new Set<string>()
  const sources = topBarCurationExpanded.value
    ? [...topBarEntries.value.map((e) => e.item), ...groupedBookmarks.value.hiddenOnlyTopLevel.map((e) => e.item)]
    : groupedBookmarks.value.hiddenOnlyTopLevel.map((e) => e.item)
  for (const item of sources) {
    if (!isExternalBrowsingUrl(item.url)) continue
    const key = resolveQuickSiteFaviconKey(item.url)
    if (key) origins.add(key)
  }
  return Array.from(origins).sort()
})

let lastLoadedListOriginsKey = ''
watch(
  visibleExternalOrigins,
  (origins) => {
    if (origins.length === 0) return
    const key = origins.join('|')
    const hasUncached = origins.some(
      (origin) => !lookupQuickSiteFavicon(store.quickSiteFavicons, origin),
    )
    if (key !== lastLoadedListOriginsKey || hasUncached) {
      lastLoadedListOriginsKey = key
      void store.loadQuickSiteFavicons()
    }
  },
  { immediate: true },
)

watch(topBarCurationExpanded, (expanded) => {
  if (expanded) {
    if (bookmarks.value.some((item) => isExternalBrowsingUrl(item.url))) {
      void store.loadQuickSiteFavicons()
    }
    return
  }
  cancelTopBarDrag()
  customSiteOpen.value = false
  customSiteError.value = false
})

watch(
  () => topBarEntries.value.map((entry) => `${entry.key}@${entry.originalIndex}`).join('|'),
  () => {
    if (topBarPendingDrag !== null) {
      cancelTopBarDrag()
    }
  },
)

const editorOpen = ref(false)
const editorMode = ref<'add' | 'edit'>('add')
const editorMinimalExternalTopBar = ref(false)
const editingListIndex = ref<number>(-1)
const editorCardRef = ref<HTMLElement | null>(null)
const nameInputRef = ref<HTMLInputElement | null>(null)
const awaitingKeyCapture = ref(false)
const keyInputRef = ref<HTMLInputElement | null>(null)
const confirmResetDefaults = ref(false)
const confirmDeleteIndex = ref<number | null>(null)

const positionOptions = computed<ReadonlyArray<{ value: BookmarkPosition; label: string }>>(() => [
  { value: 'left', label: t('bookmarks.posLeftShort') },
  { value: 'right', label: t('bookmarks.posRightShort') },
])

const alignOptions = computed<ReadonlyArray<{ value: BookmarkAlign; label: string }>>(() => [
  { value: 'left', label: t('bookmarks.alignLeft') },
  { value: 'center', label: t('bookmarks.alignCenter') },
  { value: 'right', label: t('bookmarks.alignRight') },
])

const sizeOptions = computed<ReadonlyArray<{ value: string; label: string }>>(() => [
  { value: '1', label: t('bookmarks.sizeLargeShort') },
  { value: '2', label: t('bookmarks.sizeMediumShort') },
  { value: '3', label: t('bookmarks.sizeSmallShort') },
  { value: '4', label: t('bookmarks.sizeCustomShort') },
])

const sizeDimensionHint = computed(() => {
  switch (config.value.size) {
    case 1:
      return t('bookmarks.sizeLarge')
    case 2:
      return t('bookmarks.sizeMedium')
    case 3:
      return t('bookmarks.sizeSmall')
    default:
      return t('bookmarks.sizeCustom')
  }
})

const mixedOptions = computed<ReadonlyArray<{ value: BookmarkMixed; label: string }>>(() => [
  { value: 'no', label: t('bookmarks.mixedAlignedShort') },
  { value: 'yes', label: t('bookmarks.mixedStaggeredShort') },
])

const parentOptions = computed<ReadonlyArray<{ value: number; label: string }>>(() => {
  const opts: Array<{ value: number; label: string }> = [
    { value: 0, label: t('bookmarks.parentTopLevel') },
  ]
  const seenIds = new Set<number>([0])
  for (const entry of groupedBookmarks.value.overlayTopLevel) {
    if (editorMode.value === 'edit' && entry.listIndex === editingListIndex.value) continue
    if (seenIds.has(entry.item.index)) continue
    seenIds.add(entry.item.index)
    opts.push({
      value: entry.item.index,
      label: t('bookmarks.parentGroupOption', { id: entry.item.index, name: entry.item.name }),
    })
  }
  const currentParent = draft.parent | 0
  if (currentParent > 0 && !seenIds.has(currentParent)) {
    opts.push({
      value: currentParent,
      label: t('bookmarks.parentTag', { id: currentParent }),
    })
  }
  return opts
})

const pendingDeleteEntry = computed(() => {
  if (confirmDeleteIndex.value === null) return null
  const item = bookmarks.value[confirmDeleteIndex.value]
  return item ? { listIndex: confirmDeleteIndex.value, item } : null
})

const pendingDeleteInTopBar = computed(() => {
  const entry = pendingDeleteEntry.value
  if (!entry) return false
  return !isBookmarkShownInOverlay(entry.item) && isBookmarkShownInTopBar(entry.item)
})

const draft = reactive({
  id: '',
  name: '',
  url: '',
  background: '#297fc8',
  index: 1,
  parent: 0,
  keymap: '',
  showInOverlay: true,
  showInTopBar: false,
})

const resolvedDraftUrl = computed<string | null>(() => {
  if (editorMinimalExternalTopBar.value) {
    return normalizeQuickSiteUrl(draft.url)
  }
  return sanitizeBookmarkUrl(draft.url)
})
const draftUrlValid = computed(() => Boolean(resolvedDraftUrl.value))

function isMinimalExternalTopBarBookmark(item: BookmarkItem): boolean {
  return (
    isExternalBrowsingUrl(item.url) &&
    !isBookmarkShownInOverlay(item) &&
    isBookmarkShownInTopBar(item) &&
    (item.parent | 0) === 0
  )
}

const conflictingBookmark = computed(() => {
  const cleaned = draft.keymap.trim()
  if (!cleaned) return null
  return (
    bookmarks.value.find(
      (item, idx) => idx !== editingListIndex.value && item.keymap.trim() === cleaned,
    ) ?? null
  )
})

function pickRandomColor(): string {
  return BOOKMARK_PRESET_COLORS[Math.floor(Math.random() * BOOKMARK_PRESET_COLORS.length)]
}

function nextAvailableIndex(): number {
  const used = new Set(bookmarks.value.filter((b) => !b.parent).map((b) => b.index))
  let candidate = 1
  while (used.has(candidate) && candidate < 100) {
    candidate++
  }
  return candidate
}

function extractCurrentHashOrUrl(): string {
  return extractBookmarkUrlFromPageUrl(store.layout.currentUrl || '') || '#mypage'
}

function scrollEditorIntoView(): void {
  void nextTick(() => {
    editorCardRef.value?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    nameInputRef.value?.focus?.({ preventScroll: true })
  })
}

function openAddModal(): void {
  confirmDeleteIndex.value = null
  confirmResetDefaults.value = false
  editorMode.value = 'add'
  editorMinimalExternalTopBar.value = false
  editingListIndex.value = -1
  draft.id = ''
  draft.name = ''
  draft.url = extractCurrentHashOrUrl()
  draft.background = pickRandomColor()
  draft.index = nextAvailableIndex()
  draft.parent = 0
  draft.keymap = ''
  draft.showInOverlay = true
  draft.showInTopBar = false
  awaitingKeyCapture.value = false
  editorOpen.value = true
  scrollEditorIntoView()
}

function openEditModal(listIndex: number): void {
  const item = bookmarks.value[listIndex]
  if (!item) return
  confirmDeleteIndex.value = null
  confirmResetDefaults.value = false
  editorMode.value = 'edit'
  editorMinimalExternalTopBar.value = isMinimalExternalTopBarBookmark(item)
  editingListIndex.value = listIndex
  draft.id = item.id || ''
  draft.name = item.name
  draft.url = item.url
  draft.background = sanitizeBookmarkColor(item.background, '#297fc8')
  draft.index = item.index
  draft.parent = item.parent | 0
  draft.keymap = item.keymap || ''
  draft.showInOverlay = isBookmarkShownInOverlay(item)
  draft.showInTopBar = isBookmarkShownInTopBar(item)
  awaitingKeyCapture.value = false
  editorOpen.value = true
  scrollEditorIntoView()
}

function closeEditor(): void {
  editorOpen.value = false
  editorMinimalExternalTopBar.value = false
  awaitingKeyCapture.value = false
}

function onMinimalEditorInputKeydown(event: KeyboardEvent): void {
  if (!editorMinimalExternalTopBar.value) return
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Enter') {
    event.preventDefault()
    if (draftUrlValid.value) {
      void saveDraft()
    }
  } else if (event.key === 'Escape') {
    event.preventDefault()
    closeEditor()
  }
}

function startKeyCapture(): void {
  awaitingKeyCapture.value = true
  keyInputRef.value?.focus()
}

function clearCapturedKey(): void {
  awaitingKeyCapture.value = false
  draft.keymap = ''
}

function onKeyCaptureKeyDown(event: KeyboardEvent): void {
  if (!awaitingKeyCapture.value) return
  event.preventDefault()
  event.stopPropagation()
  const formatted = describeKeyboardKey({
    key: event.key,
    code: event.code,
    ctrlKey: event.ctrlKey,
    altKey: event.altKey,
    shiftKey: event.shiftKey,
    metaKey: event.metaKey,
  })
  if (!formatted) return
  draft.keymap = formatted
  awaitingKeyCapture.value = false
}

function onKeyCaptureMouseDown(event: MouseEvent): void {
  if (!awaitingKeyCapture.value) return
  const formatted = describeMouseButton({
    button: event.button,
    ctrlKey: event.ctrlKey,
    altKey: event.altKey,
    shiftKey: event.shiftKey,
    metaKey: event.metaKey,
  })
  if (!formatted) return
  event.preventDefault()
  event.stopPropagation()
  draft.keymap = formatted
  awaitingKeyCapture.value = false
}

function onKeyCaptureMouseUp(event: MouseEvent): void {
  if (event.button === 1 || event.button === 3 || event.button === 4) {
    event.preventDefault()
    event.stopPropagation()
  }
}

async function saveDraft(): Promise<void> {
  const minimalMode = editorMinimalExternalTopBar.value
  const cleanedUrl = resolvedDraftUrl.value
  if (!cleanedUrl) {
    showFeedback(
      'error',
      minimalMode ? t('bookmarks.topBarSiteInvalidUrl') : t('bookmarks.invalidUrl'),
    )
    return
  }

  const normalizedParent = Math.max(0, Math.min(100, Math.trunc(Number(draft.parent) || 0)))
  const defaultTopBar = normalizedParent === 0
  const preservedId =
    editorMode.value === 'edit'
      ? draft.id || undefined
      : allocateBookmarkId(bookmarks.value)

  const nextName = minimalMode
    ? buildDefaultQuickSiteTitle(cleanedUrl, draft.name)
    : draft.name.trim() || cleanedUrl.replace(/^#/, '') || 'NoName'

  const nextItem: BookmarkItem = {
    ...(preservedId ? { id: preservedId } : {}),
    name: nextName,
    url: cleanedUrl,
    background: sanitizeBookmarkColor(draft.background, '#297fc8'),
    index: Math.max(1, Math.min(100, Math.trunc(Number(draft.index) || 1))),
    parent: normalizedParent,
    keymap: draft.keymap.trim(),
    ...(draft.showInOverlay ? {} : { showInOverlay: false }),
    ...(draft.showInTopBar !== defaultTopBar ? { showInTopBar: draft.showInTopBar } : {}),
  }

  let nextList = bookmarks.value.map((item) => ({ ...item }))
  let targetIndex = -1
  if (editorMode.value === 'add') {
    nextList.push(nextItem)
    targetIndex = nextList.length - 1
  } else if (editingListIndex.value >= 0 && editingListIndex.value < nextList.length) {
    nextList[editingListIndex.value] = nextItem
    targetIndex = editingListIndex.value
  }
  if (targetIndex >= 0 && nextItem.keymap) {
    nextList = assignBookmarkKeymap(nextList, targetIndex, nextItem.keymap)
  }

  await store.setBookmarkList(nextList)
  if (isExternalBrowsingUrl(cleanedUrl)) {
    void store.loadQuickSiteFavicons([cleanedUrl])
  }
  closeEditor()
  showFeedback('info', editorMode.value === 'add' ? t('bookmarks.addedToast') : t('bookmarks.updatedToast'), 2500)
}

async function applyTopBarBookmarkState(nextState: BookmarkState): Promise<void> {
  const afterList = await store.setBookmarkList(nextState.list)
  const expectedOrder = nextState.config.topBarOrder ?? []
  const actualOrder = afterList?.config?.topBarOrder ?? []
  if (JSON.stringify(expectedOrder) !== JSON.stringify(actualOrder)) {
    await store.updateBookmarkConfig({ topBarOrder: expectedOrder })
  }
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
  showFeedback('info', t('bookmarks.topBarHidActionsToast'), 2500)
}

async function resetTopBarOrder(): Promise<void> {
  await store.updateBookmarkConfig({ topBarOrder: [] })
  showFeedback('info', t('bookmarks.topBarOrderResetToast'), 2500)
}

function toggleCustomSiteForm(): void {
  customSiteOpen.value = !customSiteOpen.value
  customSiteError.value = false
}

async function fillQuickSitePresetsToTopBar(): Promise<void> {
  const listWithIds = ensureBookmarkIds(bookmarks.value)
  const nextList = listWithIds.map((item) => ({ ...item }))
  const addedOrShownIds: string[] = []
  let changed = false

  for (const preset of GBF_QUICK_SITE_PRESETS) {
    const normalizedUrl = normalizeQuickSiteUrl(preset.url)
    if (!normalizedUrl) continue
    const existingIdx = nextList.findIndex(
      (item) =>
        item.url === normalizedUrl ||
        (isExternalBrowsingUrl(item.url) && normalizeQuickSiteUrl(item.url) === normalizedUrl),
    )
    if (existingIdx !== -1) {
      const existing = nextList[existingIdx]!
      if (!isBookmarkShownInTopBar(existing)) {
        nextList[existingIdx] = {
          ...existing,
          showInTopBar: true,
        }
        if (existing.id) addedOrShownIds.push(existing.id)
        changed = true
      }
      continue
    }
    const newId = allocateBookmarkId(nextList)
    nextList.push({
      id: newId,
      name: preset.title,
      url: normalizedUrl,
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

  if (!changed) return
  const hadCustomOrder = Boolean(config.value.topBarOrder && config.value.topBarOrder.length > 0)
  const afterList = await store.setBookmarkList(nextList)
  if (hadCustomOrder) {
    const existingOrder = afterList?.config?.topBarOrder ?? config.value.topBarOrder ?? []
    const appended = addedOrShownIds.filter((id) => !existingOrder.includes(id))
    if (appended.length > 0) {
      await store.updateBookmarkConfig({ topBarOrder: [...existingOrder, ...appended] })
    }
  }
  void store.loadQuickSiteFavicons()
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
    (item) => item.url === normalizedUrl && isBookmarkShownInTopBar(item),
  )
  if (existingVisible) {
    showFeedback(
      'info',
      t('bookmarks.topBarAlreadyExistsToast', { name: existingVisible.name || label }),
      2500,
    )
    return
  }

  const existingHiddenIdx = bookmarks.value.findIndex(
    (item) => item.url === normalizedUrl && !isBookmarkShownInTopBar(item),
  )
  if (existingHiddenIdx !== -1) {
    const existingName = bookmarks.value[existingHiddenIdx]?.name || label
    const nextState = setBookmarkTopBarVisibleInState(state.value, existingHiddenIdx, true)
    await applyTopBarBookmarkState(nextState)
    customSiteUrl.value = ''
    customSiteName.value = ''
    showFeedback(
      'info',
      t('bookmarks.topBarSiteAddedToast', { name: existingName }),
      2500,
    )
    return
  }

  const listWithIds = ensureBookmarkIds(bookmarks.value)
  const newId = allocateBookmarkId(listWithIds)
  const newItem: BookmarkItem = {
    id: newId,
    name: label,
    url: normalizedUrl,
    background:
      BOOKMARK_PRESET_COLORS[listWithIds.length % BOOKMARK_PRESET_COLORS.length] ?? '#297fc8',
    index: allocateAppendedTopBookmarkIndex(listWithIds),
    parent: 0,
    keymap: '',
    showInOverlay: false,
  }
  const nextList = [...listWithIds, newItem]
  const hadCustomOrder = Boolean(config.value.topBarOrder && config.value.topBarOrder.length > 0)
  const afterList = await store.setBookmarkList(nextList)
  if (hadCustomOrder) {
    const existingOrder = afterList?.config?.topBarOrder ?? config.value.topBarOrder ?? []
    if (!existingOrder.includes(newId)) {
      await store.updateBookmarkConfig({ topBarOrder: [...existingOrder, newId] })
    }
  }
  customSiteUrl.value = ''
  customSiteName.value = ''
  void store.loadQuickSiteFavicons([normalizedUrl])
  showFeedback('info', t('bookmarks.topBarSiteAddedToast', { name: label }), 2500)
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
    showFeedback(
      'info',
      t('bookmarks.topBarAlreadyExistsToast', { name: existingVisible.name || targetUrl }),
      2500,
    )
    return
  }

  const existingHiddenIdx = bookmarks.value.findIndex(
    (item) => item.url === targetUrl && !isBookmarkShownInTopBar(item),
  )
  if (existingHiddenIdx !== -1) {
    const nextState = setBookmarkTopBarVisibleInState(state.value, existingHiddenIdx, true)
    await applyTopBarBookmarkState(nextState)
    showFeedback('info', t('bookmarks.topBarAddedCurrentToast'), 2500)
    return
  }

  const listWithIds = ensureBookmarkIds(bookmarks.value)
  const newId = allocateBookmarkId(listWithIds)
  const newItem: BookmarkItem = {
    id: newId,
    name: buildDefaultBookmarkNameForUrl(targetUrl, language.value),
    url: targetUrl,
    background: BOOKMARK_PRESET_COLORS[listWithIds.length % BOOKMARK_PRESET_COLORS.length] ?? '#297fc8',
    index: allocateAppendedTopBookmarkIndex(listWithIds),
    parent: 0,
    keymap: '',
    showInOverlay: false,
  }
  const nextList = [...listWithIds, newItem]
  const hadCustomOrder = Boolean(config.value.topBarOrder && config.value.topBarOrder.length > 0)
  const afterList = await store.setBookmarkList(nextList)
  if (hadCustomOrder) {
    const existingOrder = afterList?.config?.topBarOrder ?? config.value.topBarOrder ?? []
    if (!existingOrder.includes(newId)) {
      await store.updateBookmarkConfig({ topBarOrder: [...existingOrder, newId] })
    }
  }
  showFeedback('info', t('bookmarks.topBarAddedCurrentToast'), 2500)
}

async function removeBookmark(listIndex: number): Promise<void> {
  confirmDeleteIndex.value = null
  const nextList = bookmarks.value
    .filter((_item, idx) => idx !== listIndex)
    .map((item) => ({ ...item }))
  await store.setBookmarkList(nextList)
  if (editorOpen.value) {
    if (editingListIndex.value === listIndex) {
      closeEditor()
    } else if (listIndex < editingListIndex.value) {
      editingListIndex.value -= 1
    }
  }
}

function requestRemoveBookmark(listIndex: number): void {
  confirmResetDefaults.value = false
  confirmDeleteIndex.value = confirmDeleteIndex.value === listIndex ? null : listIndex
}

function requestResetDefaults(): void {
  confirmDeleteIndex.value = null
  confirmResetDefaults.value = !confirmResetDefaults.value
}

function updateConfigPatch(patch: Partial<BookmarkConfig>): void {
  void store.updateBookmarkConfig(patch)
}

async function handleImport(): Promise<void> {
  const resp = await store.importBookmarkJson()
  if (resp.canceled || !resp.result) return
  if (!resp.result.ok) {
    showFeedback('error', t('bookmarks.importFailed', { error: resp.result.error ?? t('common.unknownError') }), 6000)
    return
  }
  confirmDeleteIndex.value = null
  confirmResetDefaults.value = false
  if (resp.result.warnings.length > 0) {
    showFeedback(
      'warn',
      t('bookmarks.importWarn', {
        count: resp.result.warnings.length,
        warnings: resp.result.warnings.join('; '),
      }),
      8000,
    )
  } else {
    showFeedback('info', t('bookmarks.importSuccess', { count: resp.result.state.list.length }), 3500)
  }
}

async function handleExport(): Promise<void> {
  const resp = await store.exportBookmarkJson()
  if (resp.canceled) return
  if (resp.error) {
    showFeedback('error', t('bookmarks.exportFailed', { error: resp.error }), 5000)
    return
  }
  showFeedback('info', t('bookmarks.exportedToast'), 3000)
}

async function handleResetDefaults(): Promise<void> {
  confirmResetDefaults.value = false
  confirmDeleteIndex.value = null
  await store.resetBookmarkDefaults()
  closeEditor()
  showFeedback('info', t('bookmarks.resetToast'), 3000)
}

watch(
  [
    () => store.pendingBookmarkEditIndex,
    () => bookmarks.value.length,
    () => store.bookmarkStateLoading,
  ],
  ([idx, len, loading]) => {
    if (idx === null || loading) return
    if (idx < 0 || idx >= len) return
    const consumed = store.consumePendingBookmarkEditIndex()
    if (consumed !== null) {
      openEditModal(consumed)
    }
  },
  { immediate: true, flush: 'post' },
)

watch(
  () => store.pendingBookmarkTopBarFocus,
  (pending) => {
    if (pending && store.consumePendingBookmarkTopBarFocus()) {
      topBarCurationExpanded.value = true
      void nextTick(() => {
        topBarCurationCardRef.value?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
      })
    }
  },
  { immediate: true, flush: 'post' },
)

onBeforeUnmount(() => {
  clearTopBarDragState()
  if (feedbackTimer !== null) {
    clearTimeout(feedbackTimer)
    feedbackTimer = null
  }
})
</script>

<template>
  <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-[12.5px]">
    <!-- Master Toggles -->
    <UiCard>
      <UiCardHeader :title="t('bookmarks.title')">
        <template #icon><Bookmark class="w-4 h-4 text-sys-blue" /></template>
        <template #actions>
          <UiToggleSwitch
            :model-value="config.enabled"
            :aria-label="t('bookmarks.enableAria')"
            @update:model-value="updateConfigPatch({ enabled: $event })"
          />
        </template>
      </UiCardHeader>

      <p class="text-[12px] text-label-tertiary leading-relaxed">
        {{ t('bookmarks.intro') }}
      </p>

      <div class="flex flex-col hairline-t pt-1">
        <UiSettingRow
          :label="t('bookmarks.keymapLabel')"
          :description="t('bookmarks.keymapDesc')"
          :model-value="config.keymapEnabled"
          @update:model-value="updateConfigPatch({ keymapEnabled: $event })"
        >
          <template #meta><Keyboard class="w-3.5 h-3.5 text-label-tertiary" /></template>
        </UiSettingRow>
        <UiSettingRow
          :label="t('bookmarks.hoverBindLabel')"
          :model-value="config.hoverBindEnabled"
          @update:model-value="updateConfigPatch({ hoverBindEnabled: $event })"
        />
        <UiSettingRow
          :label="t('bookmarks.reloadOnSameUrlLabel')"
          :description="t('bookmarks.reloadOnSameUrlDesc')"
          :model-value="config.reloadOnSameUrl"
          @update:model-value="updateConfigPatch({ reloadOnSameUrl: $event })"
        />
      </div>
    </UiCard>

    <!-- Feedback Banner -->
    <UiInsetPanel
      v-if="feedback"
      :tone="feedback.type === 'error' ? 'rose' : feedback.type === 'warn' ? 'amber' : 'emerald'"
      class="text-[12px] leading-relaxed flex items-start justify-between gap-2 animate-fade-soft"
    >
      <span>{{ feedback.text }}</span>
      <button
        type="button"
        class="p-0.5 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
        @click="feedback = null"
      >
        <X class="w-3.5 h-3.5" />
      </button>
    </UiInsetPanel>

    <!-- Add / Edit Drawer -->
    <div
      v-if="editorOpen"
      ref="editorCardRef"
      data-testid="bookmark-editor-card"
      :data-editor-variant="editorMinimalExternalTopBar ? 'external-top-bar' : 'full'"
      class="scroll-mt-2"
    >
    <UiCard class="!border-sky-500/40 animate-modal-in">
      <UiCardHeader :title="editorMode === 'add' ? t('bookmarks.addTitle') : t('bookmarks.editTitle')">
        <template #actions>
          <button
            type="button"
            class="w-6 h-6 rounded-lg flex items-center justify-center text-label-tertiary hover:text-label-primary hover:bg-slate-500/10 cursor-pointer"
            @click="closeEditor"
          >
            <X class="w-3.5 h-3.5" />
          </button>
        </template>
      </UiCardHeader>

      <div class="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2.5 text-[12px]">
        <span class="text-label-secondary">{{ t('bookmarks.nameLabel') }}</span>
        <input
          ref="nameInputRef"
          v-model="draft.name"
          type="text"
          data-testid="bookmark-name-input"
          :placeholder="editorMinimalExternalTopBar ? t('bookmarks.topBarSiteNamePlaceholder') : t('bookmarks.namePlaceholder')"
          class="ui-input w-full min-w-0 rounded-lg px-2.5 py-1.5 text-[12px]"
          @keydown="editorMinimalExternalTopBar && onMinimalEditorInputKeydown($event)"
        />

        <span class="text-label-secondary">{{ t('bookmarks.urlLabel') }}</span>
        <input
          v-if="editorMinimalExternalTopBar"
          v-model="draft.url"
          type="text"
          data-testid="bookmark-url-input"
          :placeholder="t('bookmarks.topBarSiteUrlPlaceholder')"
          class="ui-input w-full min-w-0 rounded-lg px-2.5 py-1.5 font-mono text-[12px]"
          :class="draft.url && !draftUrlValid ? '!border-rose-500/70' : ''"
          @keydown="onMinimalEditorInputKeydown"
        />
        <UiCompoundField
          v-else
          class="w-full min-w-0"
          :class="draft.url && !draftUrlValid ? '!border-rose-500/70' : ''"
        >
          <input
            v-model="draft.url"
            type="text"
            data-testid="bookmark-url-input"
            placeholder="#mypage / https://... / reload"
            class="flex-1 px-2 py-0.5 font-mono text-[12px]"
          />
          <UiButton
            size="xs"
            variant="desktop"
            class="shrink-0"
            :title="t('bookmarks.fillCurrentHashTip')"
            @click="draft.url = extractCurrentHashOrUrl()"
          >
            <template #icon><MapPin class="w-3.5 h-3.5 text-sys-blue" /></template>
          </UiButton>
        </UiCompoundField>

        <template v-if="!editorMinimalExternalTopBar">
          <span class="text-label-secondary">{{ t('bookmarks.quickCmdLabel') }}</span>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="cmd in ['reload', 'back', 'forward', 'back&forward', 'none']"
              :key="cmd"
              type="button"
              class="ui-control px-2 py-0.5 rounded-full text-[11px] font-mono cursor-pointer"
              @click="draft.url = cmd"
            >
              {{ cmd }}
            </button>
          </div>

          <span class="text-label-secondary">{{ t('bookmarks.colorLabel') }}</span>
          <div class="flex flex-wrap items-center gap-1.5 min-w-0">
            <button
              v-for="preset in BOOKMARK_PRESET_COLORS"
              :key="preset"
              type="button"
              data-testid="bookmark-color-swatch"
              class="w-4 h-4 rounded-full border transition-transform cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
              :class="
                draft.background.toLowerCase() === preset.toLowerCase()
                  ? 'ring-2 ring-sky-500 ring-offset-1 ring-offset-white dark:ring-offset-slate-900 scale-110 border-white'
                  : 'border-black/20 hover:scale-105'
              "
              :style="{ backgroundColor: preset }"
              :title="t('bookmarks.presetColorTip', { color: preset })"
              :aria-label="t('bookmarks.presetColorTip', { color: preset })"
              @click="draft.background = preset"
            />
            <input
              v-model="draft.background"
              type="color"
              class="w-6 h-5 rounded-md bg-transparent border-0 p-0 cursor-pointer ml-0.5"
            />
            <UiButton size="xs" variant="desktop" @click="draft.background = pickRandomColor()">
              <template #icon><Shuffle class="w-3.5 h-3.5" /></template>
              {{ t('bookmarks.randomColor') }}
            </UiButton>
          </div>

          <span class="text-label-secondary">{{ t('bookmarks.indexLabel') }}</span>
          <div class="flex flex-wrap items-center gap-2 min-w-0">
            <input
              v-model.number="draft.index"
              type="number"
              min="1"
              max="100"
              class="ui-input w-16 rounded-lg px-2 py-1 font-mono tnum text-[12px]"
            />
            <span class="text-label-secondary shrink-0">{{ t('bookmarks.parentLabel') }}</span>
            <select
              v-model.number="draft.parent"
              data-testid="bookmark-parent-select"
              class="ui-select flex-1 min-w-[110px] rounded-lg px-2 py-1 text-[12px] cursor-pointer"
            >
              <option
                v-for="opt in parentOptions"
                :key="opt.value"
                :value="opt.value"
              >
                {{ opt.label }}
              </option>
            </select>
          </div>

          <span class="text-label-secondary">{{ t('bookmarks.keymapFieldLabel') }}</span>
          <UiCompoundField class="w-full min-w-0">
            <input
              ref="keyInputRef"
              type="text"
              readonly
              :value="awaitingKeyCapture ? t('bookmarks.pressKeyPlaceholder') : formatBookmarkKeymapLabel(draft.keymap, language)"
              :placeholder="t('bookmarks.clickToBindPlaceholder')"
              class="flex-1 px-2 py-0.5 text-center font-mono text-[12px] cursor-pointer"
              :class="awaitingKeyCapture ? '!text-sys-blue' : ''"
              @click="startKeyCapture"
              @blur="awaitingKeyCapture = false"
              @keydown="onKeyCaptureKeyDown"
              @mousedown="onKeyCaptureMouseDown"
              @mouseup="onKeyCaptureMouseUp"
              @auxclick.prevent
            />
            <UiButton size="xs" variant="desktop" class="shrink-0 whitespace-nowrap" @click="clearCapturedKey">{{
              t('bookmarks.clearKey')
            }}</UiButton>
          </UiCompoundField>
          <p
            v-if="conflictingBookmark"
            class="col-start-2 text-[11px] text-sys-amber leading-snug"
          >
            {{ t('bookmarks.keymapConflictTransfer', { name: conflictingBookmark.name }) }}
          </p>

          <template v-if="editorMode === 'edit'">
            <span class="text-label-secondary">{{ t('bookmarks.displayTargetsLabel') }}</span>
            <div class="flex flex-col gap-1.5 min-w-0">
              <div class="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="bookmark-draft-overlay-toggle"
                  :aria-pressed="draft.showInOverlay"
                  class="px-2.5 py-1 rounded-lg text-[12px] font-medium border transition-colors cursor-pointer"
                  :class="
                    draft.showInOverlay
                      ? 'bg-sky-500/15 border-sky-500/50 text-sky-600 dark:text-sky-300'
                      : 'ui-control text-label-tertiary'
                  "
                  @click="draft.showInOverlay = !draft.showInOverlay"
                >
                  {{ t('bookmarks.showInOverlayOption') }}
                </button>
                <button
                  type="button"
                  data-testid="bookmark-draft-topbar-toggle"
                  :aria-pressed="draft.showInTopBar"
                  class="px-2.5 py-1 rounded-lg text-[12px] font-medium border transition-colors cursor-pointer"
                  :class="
                    draft.showInTopBar
                      ? 'bg-sky-500/15 border-sky-500/50 text-sky-600 dark:text-sky-300'
                      : 'ui-control text-label-tertiary'
                  "
                  @click="draft.showInTopBar = !draft.showInTopBar"
                >
                  {{ t('bookmarks.showInTopBarOption') }}
                </button>
              </div>
              <p
                v-if="!draft.showInOverlay && !draft.showInTopBar"
                class="text-[11px] text-label-tertiary leading-snug"
              >
                {{ t('bookmarks.bothHiddenHint') }}
              </p>
            </div>
          </template>
        </template>
      </div>

      <div class="flex justify-end gap-2 pt-2 hairline-t">
        <UiButton variant="desktop" @click="closeEditor">{{ t('common.cancel') }}</UiButton>
        <UiButton variant="primary" :disabled="!draftUrlValid" @click="saveDraft">{{
          t('common.save')
        }}</UiButton>
      </div>
    </UiCard>
    </div>

    <!-- Bookmark List & Import/Export -->
    <UiCard>
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <UiButton variant="success" @click="openAddModal">
          <template #icon><Plus class="w-3.5 h-3.5" /></template>
          {{ t('bookmarks.addBtn') }}
        </UiButton>

        <div class="flex flex-wrap items-center gap-1.5">
          <UiButton variant="desktop" :title="t('bookmarks.importTip')" @click="handleImport">
            <template #icon><Upload class="w-3.5 h-3.5" /></template>
            {{ t('bookmarks.importBtn') }}
          </UiButton>
          <UiButton variant="desktop" :title="t('bookmarks.exportTip')" @click="handleExport">
            <template #icon><Download class="w-3.5 h-3.5" /></template>
            {{ t('bookmarks.exportBtn') }}
          </UiButton>
          <UiButton
            variant="desktop"
            data-testid="bookmarks-reset-defaults-btn"
            :title="t('bookmarks.defaultsTip')"
            @click="requestResetDefaults"
          >
            <template #icon><RotateCcw class="w-3.5 h-3.5" /></template>
            {{ t('bookmarks.defaultsBtn') }}
          </UiButton>
        </div>
      </div>

      <UiInsetPanel
        v-if="confirmResetDefaults"
        data-testid="bookmarks-reset-confirm"
        tone="amber"
        class="flex flex-col gap-2 text-[12px] animate-fade-soft"
      >
        <div class="font-semibold">{{ t('bookmarks.confirmResetTitle') }}</div>
        <p class="opacity-90 leading-snug">{{ t('bookmarks.confirmResetDesc') }}</p>
        <div class="flex items-center justify-end gap-2">
          <UiButton size="xs" variant="desktop" @click="confirmResetDefaults = false">
            {{ t('common.cancel') }}
          </UiButton>
          <UiButton size="xs" variant="danger" @click="handleResetDefaults">
            {{ t('bookmarks.confirmResetBtn') }}
          </UiButton>
        </div>
      </UiInsetPanel>

      <UiInsetPanel
        v-if="pendingDeleteEntry && !pendingDeleteInTopBar"
        data-testid="bookmarks-delete-confirm"
        tone="rose"
        class="flex flex-wrap items-center justify-between gap-2 text-[12px] animate-fade-soft"
      >
        <span class="font-medium truncate min-w-0">
          {{ t('bookmarks.deleteTip') }}:
          <template v-if="isBookmarkShownInOverlay(pendingDeleteEntry.item)">
            #{{ pendingDeleteEntry.item.index }}
          </template>
          {{ pendingDeleteEntry.item.name }}
        </span>
        <div class="flex items-center gap-1.5 shrink-0 ml-auto">
          <UiButton size="xs" variant="desktop" @click="confirmDeleteIndex = null">
            {{ t('common.cancel') }}
          </UiButton>
          <UiButton size="xs" variant="danger" @click="removeBookmark(pendingDeleteEntry.listIndex)">
            {{ t('bookmarks.confirmDeleteBtn') }}
          </UiButton>
        </div>
      </UiInsetPanel>

      <!-- Floating overlay top-level tags -->
      <div class="flex flex-col gap-1.5">
        <div
          v-if="groupedBookmarks.hiddenOnlyTopLevel.length > 0"
          class="flex items-center justify-between gap-2 text-[11px] font-medium text-label-tertiary px-0.5"
        >
          <span>{{ t('bookmarks.overlaySectionLabel') }}</span>
          <span class="font-mono tnum">{{ groupedBookmarks.overlayTopLevel.length }}</span>
        </div>
        <UiInsetPanel borderless data-testid="bookmarks-overlay-section" class="flex flex-wrap gap-1.5">
          <div
            v-if="groupedBookmarks.overlayTopLevel.length === 0"
            class="w-full text-center text-[12px] text-label-tertiary py-2"
          >
            {{ t('bookmarks.emptyTopLevel') }}
          </div>
          <div
            v-for="entry in groupedBookmarks.overlayTopLevel"
            :key="`top-${entry.listIndex}`"
            class="group relative inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] shadow-xs border border-black/15 transition-[filter,transform] duration-150 hover:brightness-95"
            :class="confirmDeleteIndex === entry.listIndex ? 'ring-2 ring-rose-500/80' : ''"
            :style="{
              backgroundColor: entry.item.background,
              color: getBookmarkFontColor(entry.item.background),
            }"
            :title="`${entry.item.name} (${entry.item.url})`"
          >
            <button
              type="button"
              class="inline-flex items-center gap-1.5 cursor-pointer bg-transparent border-0 p-0 text-inherit focus:outline-none"
              @click="openEditModal(entry.listIndex)"
            >
              <span class="opacity-75 font-mono tnum text-[10px]">#{{ entry.item.index }}</span>
              <TopBookmarkIcon
                v-if="isBookmarkOverlayIconsEnabled(config)"
                :url="entry.item.url"
                :has-children="subGroupParentIds.has(entry.item.index)"
                :favicons="store.quickSiteFavicons"
                size="sm"
              />
              <span class="font-medium">{{ entry.item.name }}</span>
              <span
                v-if="entry.item.keymap"
                class="px-1 rounded bg-black/25 text-[10px] font-mono font-bold"
              >
                {{ formatBookmarkKeymapLabel(entry.item.keymap, language) }}
              </span>
            </button>
            <span
              class="inline-flex items-center gap-0.5 ml-0.5 opacity-25 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150"
            >
              <button
                type="button"
                class="p-0.5 rounded bg-black/20 hover:bg-black/40 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                :title="t('bookmarks.editTip')"
                :aria-label="t('bookmarks.editTip')"
                @click.stop="openEditModal(entry.listIndex)"
              >
                <Edit3 class="w-2.5 h-2.5" />
              </button>
              <button
                type="button"
                class="p-0.5 rounded bg-black/20 hover:bg-rose-600 hover:text-white cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                :title="t('bookmarks.deleteTip')"
                :aria-label="t('bookmarks.deleteTip')"
                @click.stop="requestRemoveBookmark(entry.listIndex)"
              >
                <Trash2 class="w-2.5 h-2.5" />
              </button>
            </span>
          </div>
        </UiInsetPanel>
      </div>

      <!-- Sub-groups -->
      <div
        v-for="group in groupedBookmarks.subGroups"
        :key="`sub-${group.parentId}`"
        class="relative rounded-xl border p-2.5 pt-3.5 flex flex-wrap gap-1.5 inset-panel"
        :style="{ borderColor: group.parentColor }"
      >
        <span
          class="absolute -top-2 right-2.5 px-2 py-0.5 rounded-full text-[10.5px] font-mono tnum font-bold shadow-xs leading-none"
          :style="{
            backgroundColor: group.parentColor,
            color: getBookmarkFontColor(group.parentColor),
          }"
        >
          {{ t('bookmarks.parentTag', { id: group.parentId }) }}
        </span>
        <div
          v-for="entry in group.items"
          :key="`sub-item-${entry.listIndex}`"
          class="group relative inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] shadow-xs border border-black/15 transition-[filter,transform] duration-150 hover:brightness-95"
          :class="confirmDeleteIndex === entry.listIndex ? 'ring-2 ring-rose-500/80' : ''"
          :style="{
            backgroundColor: entry.item.background,
            color: getBookmarkFontColor(entry.item.background),
          }"
          :title="`${entry.item.name} (${entry.item.url})`"
        >
          <button
            type="button"
            class="inline-flex items-center gap-1.5 cursor-pointer bg-transparent border-0 p-0 text-inherit focus:outline-none"
            @click="openEditModal(entry.listIndex)"
          >
            <span class="opacity-75 font-mono tnum text-[10px]">#{{ entry.item.index }}</span>
            <TopBookmarkIcon
              v-if="isBookmarkOverlayIconsEnabled(config)"
              :url="entry.item.url"
              :favicons="store.quickSiteFavicons"
              size="sm"
            />
            <span class="font-medium">{{ entry.item.name }}</span>
            <span
              v-if="!isBookmarkShownInOverlay(entry.item)"
              class="px-1 rounded bg-black/25 text-[10px] font-medium"
            >
              {{ t('bookmarks.topBarOnlyBadge') }}
            </span>
            <span
              v-if="entry.item.keymap"
              class="px-1 rounded bg-black/25 text-[10px] font-mono font-bold"
            >
              {{ formatBookmarkKeymapLabel(entry.item.keymap, language) }}
            </span>
          </button>
          <span
            class="inline-flex items-center gap-0.5 ml-0.5 opacity-25 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150"
          >
            <button
              type="button"
              class="p-0.5 rounded bg-black/20 hover:bg-black/40 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              :title="t('bookmarks.editTip')"
              :aria-label="t('bookmarks.editTip')"
              @click.stop="openEditModal(entry.listIndex)"
            >
              <Edit3 class="w-2.5 h-2.5" />
            </button>
            <button
              type="button"
              class="p-0.5 rounded bg-black/20 hover:bg-rose-600 hover:text-white cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              :title="t('bookmarks.deleteTip')"
              :aria-label="t('bookmarks.deleteTip')"
              @click.stop="requestRemoveBookmark(entry.listIndex)"
            >
              <Trash2 class="w-2.5 h-2.5" />
            </button>
          </span>
        </div>
      </div>

      <!-- Fallback section for bookmarks hidden from both overlay and top bar (shortcut-only) -->
      <div
        v-if="groupedBookmarks.hiddenOnlyTopLevel.length > 0"
        class="flex flex-col gap-1.5 pt-2.5 hairline-t"
      >
        <div class="flex items-center justify-between gap-2 text-[11px] font-medium text-label-tertiary px-0.5">
          <span>{{ t('bookmarks.hiddenOnlySectionLabel') }}</span>
          <span class="font-mono tnum">{{ groupedBookmarks.hiddenOnlyTopLevel.length }}</span>
        </div>
        <UiInsetPanel borderless data-testid="bookmarks-hidden-only-section" class="flex flex-wrap gap-1.5">
          <div
            v-for="entry in groupedBookmarks.hiddenOnlyTopLevel"
            :key="`hidden-only-${entry.listIndex}`"
            data-testid="bookmarks-hidden-only-item"
            class="group relative inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] border border-black/[0.08] dark:border-white/[0.12] bg-white/80 dark:bg-white/[0.06] text-label-primary opacity-75 hover:opacity-100 hover:border-sky-500/40 transition-[opacity,border-color]"
            :class="confirmDeleteIndex === entry.listIndex ? 'ring-2 ring-rose-500/80 opacity-100' : ''"
            :title="`${entry.item.name} (${entry.item.url})`"
          >
            <button
              type="button"
              class="inline-flex items-center gap-1.5 cursor-pointer bg-transparent border-0 p-0 text-inherit focus:outline-none min-w-0"
              @click="openEditModal(entry.listIndex)"
            >
              <TopBookmarkIcon
                :url="entry.item.url"
                :favicons="store.quickSiteFavicons"
                size="sm"
              />
              <span class="font-medium max-w-[128px] truncate">{{ entry.item.name }}</span>
              <span
                v-if="entry.item.keymap"
                class="px-1 rounded bg-black/[0.08] dark:bg-white/[0.12] text-[10px] font-mono font-bold text-label-secondary"
              >
                {{ formatBookmarkKeymapLabel(entry.item.keymap, language) }}
              </span>
            </button>
            <span
              class="inline-flex items-center gap-0.5 ml-0.5 opacity-30 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150"
            >
              <button
                type="button"
                class="p-0.5 rounded cursor-pointer text-label-secondary hover:text-label-primary hover:bg-black/[0.08] dark:hover:bg-white/[0.12] focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
                :title="t('bookmarks.editTip')"
                :aria-label="t('bookmarks.editTip')"
                @click.stop="openEditModal(entry.listIndex)"
              >
                <Edit3 class="w-2.5 h-2.5" />
              </button>
              <button
                type="button"
                class="p-0.5 rounded cursor-pointer text-label-secondary hover:text-white hover:bg-rose-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/55"
                :title="t('bookmarks.deleteTip')"
                :aria-label="t('bookmarks.deleteTip')"
                @click.stop="requestRemoveBookmark(entry.listIndex)"
              >
                <Trash2 class="w-2.5 h-2.5" />
              </button>
            </span>
          </div>
        </UiInsetPanel>
      </div>
    </UiCard>

    <!-- Top Bookmark Bar Curation (Collapsible) -->
    <div ref="topBarCurationCardRef" class="scroll-mt-2">
    <UiCard :compact="!topBarCurationExpanded" data-testid="top-bar-curation-card">
      <button
        type="button"
        data-testid="top-bar-curation-toggle"
        :aria-expanded="topBarCurationExpanded"
        class="w-full flex items-center justify-between gap-2 text-left cursor-pointer rounded-xl -m-1 p-1 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors"
        @click="topBarCurationExpanded = !topBarCurationExpanded"
      >
        <div class="flex items-center gap-2 min-w-0">
          <PanelTop class="w-4 h-4 text-sys-blue shrink-0" />
          <span class="text-[13px] font-semibold tracking-tight text-label-primary truncate">
            {{ t('bookmarks.topBarCardTitle') }}
          </span>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <span class="px-2 py-0.5 rounded-full text-[11px] font-mono tnum bg-black/[0.06] dark:bg-white/[0.10] text-label-secondary">
            {{ topBarEntries.length }} / {{ bookmarks.length }}
          </span>
          <ChevronDown
            class="w-4 h-4 text-label-tertiary transition-transform duration-200 ease-fluid"
            :class="topBarCurationExpanded ? 'rotate-180' : ''"
          />
        </div>
      </button>

      <div
        v-if="topBarCurationExpanded"
        data-testid="top-bar-curation-body"
        class="flex flex-col gap-3 pt-2 hairline-t animate-fade-soft"
      >
        <p class="text-[12px] text-label-tertiary leading-relaxed">
          {{ t('bookmarks.topBarCardDesc') }}
        </p>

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
          <UiButton
            v-if="topBarOrderIsCustom"
            size="xs"
            variant="desktop"
            data-testid="top-bar-reset-order-btn"
            @click="resetTopBarOrder"
          >
            <template #icon><RotateCcw class="w-3 h-3" /></template>
            {{ t('bookmarks.topBarResetOrderBtn') }}
          </UiButton>
        </div>

        <UiInsetPanel
          v-if="customSiteOpen"
          data-testid="top-bar-add-site-form"
          class="p-2.5 flex flex-col gap-1.5 text-[12px] animate-fade-soft"
        >
          <div class="flex flex-wrap items-center gap-1.5">
            <input
              v-model="customSiteUrl"
              type="text"
              data-testid="top-bar-site-url-input"
              :placeholder="t('bookmarks.topBarSiteUrlPlaceholder')"
              class="flex-[2] min-w-[160px] h-7 ui-input rounded-lg px-2.5 font-mono text-[12px]"
              :class="customSiteError ? '!border-rose-500/70' : ''"
              @input="customSiteError = false"
              @keydown="onCustomSiteInputKeydown"
            />
            <input
              v-model="customSiteName"
              type="text"
              data-testid="top-bar-site-name-input"
              :placeholder="t('bookmarks.topBarSiteNamePlaceholder')"
              class="flex-1 min-w-[100px] h-7 ui-input rounded-lg px-2.5 text-[12px]"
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

          <p v-if="customSiteError" class="text-[11px] text-rose-500 leading-snug">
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
          v-if="pendingDeleteEntry && pendingDeleteInTopBar"
          data-testid="top-bar-delete-confirm"
          tone="rose"
          class="flex flex-wrap items-center justify-between gap-2 text-[12px] animate-fade-soft"
        >
          <span class="font-medium truncate min-w-0">
            {{ t('bookmarks.deleteTip') }}: {{ pendingDeleteEntry.item.name }}
          </span>
          <div class="flex items-center gap-1.5 shrink-0 ml-auto">
            <UiButton size="xs" variant="desktop" @click="confirmDeleteIndex = null">
              {{ t('common.cancel') }}
            </UiButton>
            <UiButton size="xs" variant="danger" @click="removeBookmark(pendingDeleteEntry.listIndex)">
              {{ t('bookmarks.confirmDeleteBtn') }}
            </UiButton>
          </div>
        </UiInsetPanel>

        <div
          ref="topBarOrderListRef"
          data-testid="top-bar-order-list"
          class="rounded-xl p-2.5 inset-panel flex flex-wrap gap-1.5 select-none"
          :class="draggingTopBarPos !== null ? 'cursor-grabbing' : ''"
        >
          <div
            v-if="topBarEntries.length === 0"
            class="w-full text-center text-[12px] text-label-tertiary py-2"
          >
            {{ t('bookmarks.topBarEmptyList') }}
          </div>
          <div
            v-for="(entry, pos) in topBarEntries"
            :key="`topbar-${entry.key}`"
            data-testid="top-bar-order-item"
            tabindex="0"
            class="group relative inline-flex items-center gap-1 rounded-lg pl-1.5 pr-1 py-1 text-[12px] border border-black/[0.08] dark:border-white/[0.12] bg-white/80 dark:bg-white/[0.06] text-label-primary transition-[opacity,transform,border-color] duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
            :class="[
              topBarEntries.length > 1
                ? draggingTopBarPos !== null
                  ? 'cursor-grabbing'
                  : 'cursor-grab hover:border-sky-500/40'
                : '',
              draggingTopBarPos === pos ? 'opacity-35 scale-[0.97]' : '',
              confirmDeleteIndex === entry.originalIndex ? 'ring-2 ring-rose-500/80' : '',
            ]"
            :title="`${entry.item.name} (${entry.item.url})`"
            @pointerdown="onTopBarChipPointerDown(entry, pos, $event)"
            @keydown="onTopBarChipKeyDown(entry, pos, $event)"
          >
            <span
              v-if="showTopBarDropIndicator(pos, 'before')"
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
              class="px-1 rounded bg-black/[0.06] dark:bg-white/[0.10] text-[10px] font-mono tnum text-label-tertiary"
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
                @click.stop="openEditModal(entry.originalIndex)"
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
                @click.stop="requestRemoveBookmark(entry.originalIndex)"
              >
                <Trash2 class="w-2.5 h-2.5" />
              </button>
            </span>
            <span
              v-if="showTopBarDropIndicator(pos, 'after')"
              data-testid="top-bar-order-drop-indicator"
              class="absolute -right-[4px] top-0.5 bottom-0.5 w-[2px] rounded-full bg-sky-500 pointer-events-none z-10"
            />
          </div>
        </div>

        <Teleport to="body">
          <div
            v-if="topBarDragGhost"
            data-testid="top-bar-drag-ghost"
            class="fixed left-0 top-0 z-50 pointer-events-none inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-medium border border-sky-500/50 bg-white/95 dark:bg-slate-800/95 text-label-primary shadow-md"
            :style="{
              transform: `translate3d(${Math.round(topBarDragGhost.x + 10)}px, ${Math.round(topBarDragGhost.y - 14)}px, 0)`,
            }"
          >
            <TopBookmarkIcon
              :url="topBarDragGhost.url"
              :favicons="store.quickSiteFavicons"
              size="sm"
            />
            <span class="max-w-[120px] truncate">{{ topBarDragGhost.name }}</span>
          </div>
        </Teleport>

        <div v-if="topBarCandidates.length > 0" data-testid="top-bar-candidates" class="flex flex-col gap-1.5 pt-1 hairline-t">
          <span class="text-[11px] font-medium text-label-tertiary">
            {{ t('bookmarks.topBarCandidatesLabel') }}
          </span>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="cand in topBarCandidates"
              :key="`cand-${cand.listIndex}`"
              type="button"
              data-testid="top-bar-add-candidate"
              class="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] ui-control hover:border-sky-500/45 transition-colors cursor-pointer"
              :title="t('bookmarks.pinToTopBarTip')"
              @click="toggleBookmarkInTopBar(cand.listIndex)"
            >
              <Plus class="w-3 h-3 shrink-0 text-label-tertiary" />
              <TopBookmarkIcon
                :url="cand.item.url"
                :favicons="store.quickSiteFavicons"
                size="sm"
              />
              <span v-if="cand.parentName" class="text-[11px] text-label-tertiary">{{ cand.parentName }} /</span>
              <span class="max-w-[112px] truncate">{{ cand.item.name || 'NoName' }}</span>
            </button>
          </div>
        </div>
      </div>
    </UiCard>
    </div>

    <!-- Appearance & Behavior Settings -->
    <UiCard>
      <UiCardHeader :title="t('bookmarks.appearanceTitle')" />

      <div class="flex flex-col text-[12px]">
        <div
          class="py-2.5 pt-0.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
          :title="config.position === 'left' ? t('bookmarks.posLeft') : t('bookmarks.posRight')"
        >
          <span class="text-[13px] font-medium text-label-primary shrink-0">{{
            t('bookmarks.positionLabel')
          }}</span>
          <UiSegmentedControl
            data-testid="bookmarks-position-control"
            class="max-w-full ml-auto"
            size="xs"
            :model-value="config.position"
            :options="positionOptions"
            @update:model-value="updateConfigPatch({ position: $event as BookmarkPosition })"
          />
        </div>

        <div class="py-2.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span class="text-[13px] font-medium text-label-primary shrink-0">{{
            t('bookmarks.alignLabel')
          }}</span>
          <UiSegmentedControl
            data-testid="bookmarks-align-control"
            class="max-w-full ml-auto"
            size="xs"
            :model-value="config.align"
            :options="alignOptions"
            @update:model-value="updateConfigPatch({ align: $event as BookmarkAlign })"
          />
        </div>

        <div class="py-2.5 hairline-b flex flex-col gap-2">
          <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <div class="min-w-0">
              <div class="text-[13px] font-medium text-label-primary">{{ t('bookmarks.sizeLabel') }}</div>
              <div class="text-[11px] text-label-tertiary font-mono tnum">{{ sizeDimensionHint }}</div>
            </div>
            <UiSegmentedControl
              data-testid="bookmarks-size-control"
              class="max-w-full ml-auto"
              size="xs"
              :model-value="String(config.size)"
              :options="sizeOptions"
              @update:model-value="updateConfigPatch({ size: Number($event) as BookmarkSize })"
            />
          </div>

          <UiInsetPanel
            v-if="config.size === 4"
            class="flex flex-col gap-2.5 p-2.5 animate-fade-soft"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-label-secondary shrink-0">{{ t('bookmarks.customWidthLabel') }}</span>
              <div class="flex items-center gap-2 flex-1 min-w-0 max-w-[200px]">
                <UiRange
                  :min="40"
                  :max="120"
                  :step="1"
                  :model-value="config.customWidth"
                  class="flex-1 min-w-0"
                  @update:model-value="updateConfigPatch({ customWidth: $event })"
                />
                <span class="w-11 shrink-0 text-right font-mono tnum text-label-secondary">
                  {{ config.customWidth }}px
                </span>
              </div>
            </div>

            <div class="flex items-center justify-between gap-2">
              <span class="text-label-secondary shrink-0">{{ t('bookmarks.customHeightLabel') }}</span>
              <div class="flex items-center gap-2 flex-1 min-w-0 max-w-[200px]">
                <UiRange
                  :min="16"
                  :max="48"
                  :step="1"
                  :model-value="config.customHeight"
                  class="flex-1 min-w-0"
                  @update:model-value="updateConfigPatch({ customHeight: $event })"
                />
                <span class="w-11 shrink-0 text-right font-mono tnum text-label-secondary">
                  {{ config.customHeight }}px
                </span>
              </div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 pt-1 hairline-t">
              <span class="text-label-secondary shrink-0">{{ t('bookmarks.customSizeLabel') }}</span>
              <div class="flex flex-wrap items-center gap-2.5 min-w-0">
                <span
                  class="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-sm bg-white font-medium text-black shadow-sm"
                  :style="{
                    width: `${config.customWidth}px`,
                    height: `${config.customHeight}px`,
                    lineHeight: `${config.customHeight}px`,
                    fontSize: `${customPreviewFontSize}px`,
                    padding: '0 4px',
                    boxSizing: 'border-box',
                  }"
                >Abc</span>
                <span class="font-mono tnum text-label-tertiary">
                  {{ config.customWidth }}×{{ config.customHeight }} / {{ customPreviewFontSize }}px
                </span>
              </div>
            </div>
          </UiInsetPanel>
        </div>

        <div class="py-2.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span class="text-[13px] font-medium text-label-primary shrink-0">{{
            t('bookmarks.mixedLabel')
          }}</span>
          <UiSegmentedControl
            data-testid="bookmarks-mixed-control"
            class="max-w-full ml-auto"
            size="xs"
            :model-value="config.mixed"
            :options="mixedOptions"
            @update:model-value="updateConfigPatch({ mixed: $event as BookmarkMixed })"
          />
        </div>

        <UiSettingRow
          :label="t('bookmarks.animationLabel')"
          :model-value="config.animation"
          @update:model-value="updateConfigPatch({ animation: $event })"
        />

        <UiSettingRow
          :label="t('bookmarks.showIconsLabel')"
          :description="t('bookmarks.showIconsDesc')"
          :model-value="isBookmarkOverlayIconsEnabled(config)"
          @update:model-value="updateConfigPatch({ showIcons: $event })"
        />

        <UiSettingRow
          :label="t('bookmarks.followGameZoomLabel')"
          :description="config.followGameZoom ? t('bookmarks.followGameZoomOn') : t('bookmarks.followGameZoomOff')"
          :model-value="config.followGameZoom"
          @update:model-value="updateConfigPatch({ followGameZoom: $event })"
        />

        <div class="py-2.5 hairline-b flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <span class="text-[13px] font-medium text-label-primary shrink-0">{{
            t('bookmarks.scaleLabel')
          }}</span>
          <div class="flex items-center gap-2 flex-1 min-w-[140px] max-w-[210px] ml-auto">
            <UiRange
              :min="0.5"
              :max="2.5"
              :step="0.05"
              :model-value="config.scale ?? 1"
              class="flex-1 min-w-0"
              @update:model-value="updateConfigPatch({ scale: $event })"
            />
            <span class="w-11 shrink-0 text-right font-mono tnum text-label-secondary">
              {{ Math.round((config.scale ?? 1) * 100) }}%
            </span>
          </div>
        </div>

        <div class="py-2.5 hairline-b flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <span class="text-[13px] font-medium text-label-primary shrink-0">{{
            t('bookmarks.opacityLabel')
          }}</span>
          <div class="flex items-center gap-2 flex-1 min-w-[140px] max-w-[210px] ml-auto">
            <UiRange
              data-testid="bookmarks-opacity-slider"
              :min="MIN_BOOKMARK_OPACITY"
              :max="MAX_BOOKMARK_OPACITY"
              :step="0.05"
              :model-value="config.opacity ?? 1"
              class="flex-1 min-w-0"
              @update:model-value="updateConfigPatch({ opacity: $event })"
            />
            <span class="w-10 shrink-0 text-right font-mono tnum text-label-secondary">
              {{ Math.round((config.opacity ?? 1) * 100) }}%
            </span>
          </div>
        </div>

        <div class="py-2.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span class="text-[13px] font-medium text-label-primary shrink-0">{{
            t('bookmarks.marginLabel')
          }}</span>
          <div class="flex items-center gap-2 ml-auto">
            <input
              type="number"
              min="0"
              max="100"
              :value="config.margin"
              class="ui-input w-16 rounded-lg px-2 py-1 font-mono tnum"
              @change="
                updateConfigPatch({
                  margin: Number(($event.target as HTMLInputElement).value),
                })
              "
            />
            <span class="text-label-tertiary shrink-0">{{ t('bookmarks.marginUnit') }}</span>
          </div>
        </div>

        <div class="pt-2.5 pb-0.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span class="text-[13px] font-medium text-label-primary shrink-0">{{
            t('bookmarks.hideDelayLabel')
          }}</span>
          <div class="flex items-center gap-2 ml-auto">
            <input
              type="number"
              min="-2"
              max="60"
              :value="config.hideDelay"
              class="ui-input w-16 rounded-lg px-2 py-1 font-mono tnum"
              @change="
                updateConfigPatch({
                  hideDelay: Number(($event.target as HTMLInputElement).value),
                })
              "
            />
            <span class="text-label-tertiary shrink-0">{{ t('bookmarks.hideDelayUnit') }}</span>
          </div>
        </div>
      </div>

      <p class="text-[11.5px] text-label-tertiary leading-relaxed pt-2 hairline-t">
        {{ t('bookmarks.hideDelayNote') }}
      </p>
    </UiCard>
  </div>
</template>
