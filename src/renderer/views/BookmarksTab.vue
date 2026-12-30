<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import {
  Bookmark,
  ChevronDown,
  Download,
  Edit3,
  Keyboard,
  MapPin,
  Plus,
  RotateCcw,
  Shuffle,
  Trash2,
  Upload,
  X,
} from 'lucide-vue-next'
import {
  CUSTOM_BOOKMARK_ICON_KINDS,
  sanitizeBookmarkCustomIcon,
  type CustomBookmarkIconKind,
} from '@shared/bookmarkIcons'
import {
  allocateBookmarkId,
  assignBookmarkKeymap,
  BOOKMARK_PRESET_COLORS,
  describeKeyboardKey,
  describeMouseButton,
  extractBookmarkUrlFromPageUrl,
  formatBookmarkKeymapLabel,
  getBookmarkCustomFontSize,
  getBookmarkFontColor,
  isBookmarkOverlayIconsEnabled,
  isBookmarkOverlayKeymapBadgesEnabled,
  isBookmarkShownInOverlay,
  isBookmarkShownInTopBar,
  MAX_BOOKMARK_CUSTOM_HEIGHT,
  MAX_BOOKMARK_CUSTOM_WIDTH,
  MAX_BOOKMARK_OPACITY,
  MIN_BOOKMARK_CUSTOM_HEIGHT,
  MIN_BOOKMARK_CUSTOM_WIDTH,
  MIN_BOOKMARK_OPACITY,
  sanitizeBookmarkColor,
  sanitizeBookmarkUrl,
  type BookmarkAlign,
  type BookmarkConfig,
  type BookmarkItem,
  type BookmarkMixed,
  type BookmarkPosition,
  type BookmarkSize,
} from '@shared/bookmarks'
import {
  buildDefaultQuickSiteTitle,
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
import UiCollapsibleSection from '../components/ui/UiCollapsibleSection.vue'
import UiConfirmAction from '../components/ui/UiConfirmAction.vue'
import UiCompoundField from '../components/ui/UiCompoundField.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiRange from '../components/ui/UiRange.vue'
import UiSegmentedControl from '../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../components/ui/UiToggleSwitch.vue'
import TopBookmarkIcon from '../components/ui/TopBookmarkIcon.vue'
import TopBarCurationCard from './bookmarks/TopBarCurationCard.vue'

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

const topBarCurationCardRef = ref<InstanceType<typeof TopBarCurationCard> | null>(null)

const visibleExternalOrigins = computed(() => {
  const origins = new Set<string>()
  const sources: BookmarkItem[] = [
    ...groupedBookmarks.value.hiddenOnlyTopLevel.map((e) => e.item),
  ]
  if (isBookmarkOverlayIconsEnabled(config.value)) {
    sources.push(...groupedBookmarks.value.overlayTopLevel.map((e) => e.item))
    for (const group of groupedBookmarks.value.subGroups) {
      sources.push(...group.items.map((e) => e.item))
    }
  }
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
const confirmDeleteSource = ref<'list' | 'top-bar'>('list')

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

const pendingDeleteInTopBar = computed(
  () => Boolean(pendingDeleteEntry.value) && confirmDeleteSource.value === 'top-bar',
)

const draft = reactive({
  id: '',
  name: '',
  url: '',
  background: '#297fc8',
  index: 1,
  parent: 0,
  keymap: '',
  icon: '' as CustomBookmarkIconKind | '',
  showInOverlay: true,
  showInTopBar: false,
})

const iconPickerOpen = ref(false)

const resolvedDraftUrl = computed<string | null>(() => {
  if (editorMinimalExternalTopBar.value) {
    return normalizeQuickSiteUrl(draft.url)
  }
  return sanitizeBookmarkUrl(draft.url)
})
const draftUrlValid = computed(() => Boolean(resolvedDraftUrl.value))
const draftIsExternalUrl = computed(() =>
  isExternalBrowsingUrl(resolvedDraftUrl.value ?? draft.url),
)
const draftHasChildren = computed(
  () =>
    editorMode.value === 'edit' &&
    (draft.parent | 0) === 0 &&
    subGroupParentIds.value.has(draft.index | 0),
)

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
  draft.icon = ''
  draft.showInOverlay = true
  draft.showInTopBar = false
  iconPickerOpen.value = false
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
  draft.icon = isExternalBrowsingUrl(item.url)
    ? ''
    : (sanitizeBookmarkCustomIcon(item.icon) ?? '')
  draft.showInOverlay = isBookmarkShownInOverlay(item)
  draft.showInTopBar = isBookmarkShownInTopBar(item)
  iconPickerOpen.value = false
  awaitingKeyCapture.value = false
  editorOpen.value = true
  scrollEditorIntoView()
}

function closeEditor(): void {
  editorOpen.value = false
  editorMinimalExternalTopBar.value = false
  iconPickerOpen.value = false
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

  const nextIcon = isExternalBrowsingUrl(cleanedUrl)
    ? undefined
    : sanitizeBookmarkCustomIcon(draft.icon)

  const nextItem: BookmarkItem = {
    ...(preservedId ? { id: preservedId } : {}),
    name: nextName,
    url: cleanedUrl,
    background: sanitizeBookmarkColor(draft.background, '#297fc8'),
    index: Math.max(1, Math.min(100, Math.trunc(Number(draft.index) || 1))),
    parent: normalizedParent,
    keymap: draft.keymap.trim(),
    ...(nextIcon ? { icon: nextIcon } : {}),
    ...(draft.showInOverlay ? {} : { showInOverlay: false }),
    ...(draft.showInTopBar !== defaultTopBar ? { showInTopBar: draft.showInTopBar } : {}),
  }

  let nextList = bookmarks.value.map((item) => ({ ...item }))
  let targetIndex = -1
  if (editorMode.value === 'add') {
    nextList.push(nextItem)
    targetIndex = nextList.length - 1
  } else {
    const resolvedIndex = draft.id
      ? nextList.findIndex((item) => item.id === draft.id)
      : editingListIndex.value
    if (resolvedIndex < 0 || resolvedIndex >= nextList.length) {
      closeEditor()
      return
    }
    nextList[resolvedIndex] = nextItem
    targetIndex = resolvedIndex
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

async function removeBookmark(listIndex: number): Promise<void> {
  const removedItem = bookmarks.value[listIndex]
  confirmDeleteIndex.value = null
  const nextList = bookmarks.value
    .filter((_item, idx) => idx !== listIndex)
    .map((item) => ({ ...item }))
  await store.setBookmarkList(nextList)
  if (editorOpen.value && editorMode.value === 'edit') {
    if ((draft.id && removedItem?.id === draft.id) || editingListIndex.value === listIndex) {
      closeEditor()
    } else if (listIndex < editingListIndex.value) {
      editingListIndex.value -= 1
    }
  }
}

function requestRemoveBookmark(listIndex: number, source: 'list' | 'top-bar' = 'list'): void {
  confirmResetDefaults.value = false
  if (confirmDeleteIndex.value === listIndex && confirmDeleteSource.value === source) {
    confirmDeleteIndex.value = null
    return
  }
  confirmDeleteIndex.value = listIndex
  confirmDeleteSource.value = source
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
  closeEditor()
  const importedCount = resp.result.importedCount ?? resp.result.state.list.length
  const preservedTopBar = resp.result.preservedTopBar === true
  if (resp.result.warnings.length > 0) {
    showFeedback(
      'warn',
      t(preservedTopBar ? 'bookmarks.importWarnPreservedTopBar' : 'bookmarks.importWarn', {
        count: resp.result.warnings.length,
        warnings: resp.result.warnings.join('; '),
      }),
      8000,
    )
  } else {
    showFeedback(
      'info',
      t(preservedTopBar ? 'bookmarks.importSuccessPreservedTopBar' : 'bookmarks.importSuccess', {
        count: importedCount,
      }),
      3500,
    )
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
  [
    () => store.pendingBookmarkTopBarFocus,
    topBarCurationCardRef,
    () => store.bookmarkStateLoading,
  ],
  ([pending, card, loading]) => {
    if (!pending || !card || loading) return
    if (store.consumePendingBookmarkTopBarFocus()) {
      card.focusAndExpand()
    }
  },
  { immediate: true, flush: 'post' },
)

const appearanceTuningOpen = ref(false)
const appearanceTuningSummary = computed(() => {
  const scalePct = Math.round((config.value.scale ?? 1) * 100)
  const opacityPct = Math.round((config.value.opacity ?? 1) * 100)
  return `${scalePct}% · ${opacityPct}% · ${config.value.margin}px`
})

function onEditorKeydown(event: KeyboardEvent): void {
  if (!editorOpen.value || event.key !== 'Escape' || event.isComposing) return
  event.preventDefault()
  event.stopPropagation()
  if (awaitingKeyCapture.value) {
    awaitingKeyCapture.value = false
    return
  }
  if (iconPickerOpen.value) {
    iconPickerOpen.value = false
    return
  }
  closeEditor()
}

watch(editorOpen, (open) => {
  if (typeof window === 'undefined') return
  if (open) {
    window.addEventListener('keydown', onEditorKeydown, true)
  } else {
    window.removeEventListener('keydown', onEditorKeydown, true)
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onEditorKeydown, true)
  }
  if (feedbackTimer !== null) {
    clearTimeout(feedbackTimer)
    feedbackTimer = null
  }
})
</script>

<template>
  <div class="relative h-full overflow-hidden">
  <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-fs-125">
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

      <p class="text-fs-12 text-label-tertiary leading-relaxed">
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
          :description="
            t('bookmarks.hoverBindDesc', {
              modKey: store.appMeta.platform === 'darwin' ? '⌘' : 'Ctrl',
            })
          "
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
      class="text-fs-12 leading-relaxed flex items-start justify-between gap-2 animate-fade-soft"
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

    <!-- Add / Edit Drawer is rendered as an in-panel floating sheet below the scroll layer so long lists preserve scroll position -->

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

      <UiConfirmAction
        :open="confirmResetDefaults"
        data-testid="bookmarks-reset-confirm"
        tone="amber"
        :title="t('bookmarks.confirmResetTitle')"
        :description="t('bookmarks.confirmResetDesc')"
        :confirm-label="t('bookmarks.confirmResetBtn')"
        confirm-variant="danger"
        @cancel="confirmResetDefaults = false"
        @confirm="handleResetDefaults"
      />

      <UiConfirmAction
        :open="Boolean(pendingDeleteEntry && !pendingDeleteInTopBar)"
        data-testid="bookmarks-delete-confirm"
        tone="rose"
        :confirm-label="t('bookmarks.confirmDeleteBtn')"
        confirm-variant="danger"
        @cancel="confirmDeleteIndex = null"
        @confirm="pendingDeleteEntry && removeBookmark(pendingDeleteEntry.listIndex)"
      >
        <span v-if="pendingDeleteEntry" class="font-medium break-words">
          {{ t('bookmarks.deleteTip') }}:
          <template v-if="isBookmarkShownInOverlay(pendingDeleteEntry.item)">
            #{{ pendingDeleteEntry.item.index }}
          </template>
          {{ pendingDeleteEntry.item.name }}
        </span>
      </UiConfirmAction>

      <!-- Floating overlay top-level tags -->
      <div class="flex flex-col gap-1.5">
        <div
          v-if="groupedBookmarks.hiddenOnlyTopLevel.length > 0"
          class="flex items-center justify-between gap-2 text-fs-11 font-medium text-label-tertiary px-0.5"
        >
          <span>{{ t('bookmarks.overlaySectionLabel') }}</span>
          <span class="font-mono tnum">{{ groupedBookmarks.overlayTopLevel.length }}</span>
        </div>
        <UiInsetPanel borderless data-testid="bookmarks-overlay-section" class="flex flex-wrap gap-1.5">
          <div
            v-if="groupedBookmarks.overlayTopLevel.length === 0"
            class="w-full text-center text-fs-12 text-label-tertiary py-2"
          >
            {{ t('bookmarks.emptyTopLevel') }}
          </div>
          <div
            v-for="entry in groupedBookmarks.overlayTopLevel"
            :key="`top-${entry.listIndex}`"
            class="group relative inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-fs-12 shadow-xs border border-black/15 transition-[filter,transform] duration-150 hover:brightness-95"
            :class="confirmDeleteIndex === entry.listIndex && !pendingDeleteInTopBar ? 'ring-2 ring-rose-500/80' : ''"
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
              <span class="opacity-75 font-mono tnum text-fs-10">#{{ entry.item.index }}</span>
              <TopBookmarkIcon
                v-if="isBookmarkOverlayIconsEnabled(config)"
                :url="entry.item.url"
                :has-children="subGroupParentIds.has(entry.item.index)"
                :icon="entry.item.icon"
                :favicons="store.quickSiteFavicons"
                size="sm"
              />
              <span class="font-medium">{{ entry.item.name }}</span>
              <span
                v-if="entry.item.keymap"
                class="px-1 rounded bg-black/25 text-fs-10 font-mono font-bold"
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
          class="absolute -top-2 right-2.5 px-2 py-0.5 rounded-full text-fs-105 font-mono tnum font-bold shadow-xs leading-none"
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
          class="group relative inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-fs-12 shadow-xs border border-black/15 transition-[filter,transform] duration-150 hover:brightness-95"
          :class="confirmDeleteIndex === entry.listIndex && !pendingDeleteInTopBar ? 'ring-2 ring-rose-500/80' : ''"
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
            <span class="opacity-75 font-mono tnum text-fs-10">#{{ entry.item.index }}</span>
            <TopBookmarkIcon
              v-if="isBookmarkOverlayIconsEnabled(config)"
              :url="entry.item.url"
              :icon="entry.item.icon"
              :favicons="store.quickSiteFavicons"
              size="sm"
            />
            <span class="font-medium">{{ entry.item.name }}</span>
            <span
              v-if="!isBookmarkShownInOverlay(entry.item) && isBookmarkShownInTopBar(entry.item)"
              class="px-1 rounded bg-black/25 text-fs-10 font-medium"
            >
              {{ t('bookmarks.topBarOnlyBadge') }}
            </span>
            <span
              v-if="entry.item.keymap"
              class="px-1 rounded bg-black/25 text-fs-10 font-mono font-bold"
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
        <div class="flex items-center justify-between gap-2 text-fs-11 font-medium text-label-tertiary px-0.5">
          <span>{{ t('bookmarks.hiddenOnlySectionLabel') }}</span>
          <span class="font-mono tnum">{{ groupedBookmarks.hiddenOnlyTopLevel.length }}</span>
        </div>
        <UiInsetPanel borderless data-testid="bookmarks-hidden-only-section" class="flex flex-wrap gap-1.5">
          <div
            v-for="entry in groupedBookmarks.hiddenOnlyTopLevel"
            :key="`hidden-only-${entry.listIndex}`"
            data-testid="bookmarks-hidden-only-item"
            class="group relative inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-fs-12 border border-black/[0.08] dark:border-white/[0.12] bg-white/80 dark:bg-white/[0.06] text-label-primary opacity-75 hover:opacity-100 hover:border-sky-500/40 transition-[opacity,border-color]"
            :class="confirmDeleteIndex === entry.listIndex && !pendingDeleteInTopBar ? 'ring-2 ring-rose-500/80 opacity-100' : ''"
            :title="`${entry.item.name} (${entry.item.url})`"
          >
            <button
              type="button"
              class="inline-flex items-center gap-1.5 cursor-pointer bg-transparent border-0 p-0 text-inherit focus:outline-none min-w-0"
              @click="openEditModal(entry.listIndex)"
            >
              <TopBookmarkIcon
                :url="entry.item.url"
                :icon="entry.item.icon"
                :favicons="store.quickSiteFavicons"
                size="sm"
              />
              <span class="font-medium max-w-[128px] truncate">{{ entry.item.name }}</span>
              <span
                v-if="entry.item.keymap"
                class="px-1 rounded bg-black/[0.08] dark:bg-white/[0.12] text-fs-10 font-mono font-bold text-label-secondary"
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
    <TopBarCurationCard
      ref="topBarCurationCardRef"
      :confirm-delete-index="confirmDeleteIndex"
      :pending-delete-in-top-bar="pendingDeleteInTopBar"
      :pending-delete-name="pendingDeleteEntry?.item.name ?? ''"
      @edit="openEditModal"
      @request-delete="requestRemoveBookmark($event, 'top-bar')"
      @confirm-delete="removeBookmark"
      @cancel-delete="confirmDeleteIndex = null"
      @feedback="showFeedback($event.type, $event.text, $event.durationMs)"
    />

    <!-- Appearance & Behavior Settings -->
    <UiCard>
      <UiCardHeader :title="t('bookmarks.appearanceTitle')" />

      <div class="flex flex-col text-fs-12">
        <div
          class="py-2.5 pt-0.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
          :title="config.position === 'left' ? t('bookmarks.posLeft') : t('bookmarks.posRight')"
        >
          <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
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
          <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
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
              <div class="text-fs-13 font-medium text-label-primary">{{ t('bookmarks.sizeLabel') }}</div>
              <div class="text-fs-11 text-label-tertiary font-mono tnum">{{ sizeDimensionHint }}</div>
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
              <div class="flex items-center gap-2 flex-1 min-w-0 max-w-[240px]">
                <UiRange
                  data-testid="bookmarks-custom-width-range"
                  :aria-label="t('bookmarks.customWidthLabel')"
                  :min="MIN_BOOKMARK_CUSTOM_WIDTH"
                  :max="MAX_BOOKMARK_CUSTOM_WIDTH"
                  :step="1"
                  :model-value="config.customWidth"
                  class="flex-1 min-w-0"
                  @update:model-value="updateConfigPatch({ customWidth: $event })"
                />
                <span class="w-12 shrink-0 text-right font-mono tnum text-label-secondary">
                  {{ config.customWidth }}px
                </span>
              </div>
            </div>

            <div class="flex items-center justify-between gap-2">
              <span class="text-label-secondary shrink-0">{{ t('bookmarks.customHeightLabel') }}</span>
              <div class="flex items-center gap-2 flex-1 min-w-0 max-w-[240px]">
                <UiRange
                  data-testid="bookmarks-custom-height-range"
                  :aria-label="t('bookmarks.customHeightLabel')"
                  :min="MIN_BOOKMARK_CUSTOM_HEIGHT"
                  :max="MAX_BOOKMARK_CUSTOM_HEIGHT"
                  :step="1"
                  :model-value="config.customHeight"
                  class="flex-1 min-w-0"
                  @update:model-value="updateConfigPatch({ customHeight: $event })"
                />
                <span class="w-12 shrink-0 text-right font-mono tnum text-label-secondary">
                  {{ config.customHeight }}px
                </span>
              </div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 pt-1 hairline-t">
              <span class="text-label-secondary shrink-0">{{ t('bookmarks.customSizeLabel') }}</span>
              <div class="flex flex-wrap items-center gap-2.5 min-w-0 max-w-full">
                <span
                  data-testid="bookmarks-custom-size-preview"
                  class="inline-flex shrink-0 max-w-full items-center justify-center overflow-hidden rounded-sm bg-white font-medium text-black shadow-sm"
                  :style="{
                    width: `${config.customWidth}px`,
                    height: `${config.customHeight}px`,
                    lineHeight: `${config.customHeight}px`,
                    fontSize: `${customPreviewFontSize}px`,
                    padding: `0 ${Math.min(4, Math.floor(config.customWidth * 0.15))}px`,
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
          <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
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
          :label="t('bookmarks.showKeymapBadgesLabel')"
          :description="t('bookmarks.showKeymapBadgesDesc')"
          :model-value="isBookmarkOverlayKeymapBadgesEnabled(config)"
          @update:model-value="updateConfigPatch({ showKeymapBadges: $event })"
        />

        <UiSettingRow
          :label="t('bookmarks.followGameZoomLabel')"
          :description="config.followGameZoom ? t('bookmarks.followGameZoomOn') : t('bookmarks.followGameZoomOff')"
          :model-value="config.followGameZoom"
          @update:model-value="updateConfigPatch({ followGameZoom: $event })"
        />

        <UiCollapsibleSection
          v-model="appearanceTuningOpen"
          :title="t('bookmarks.advancedTuningTitle')"
          :summary="appearanceTuningSummary"
          data-testid="bookmarks-appearance-tuning"
          class="mt-2"
        >
          <div class="flex flex-col text-fs-12">
            <div class="py-2 hairline-b flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <span class="text-fs-125 font-medium text-label-primary shrink-0">{{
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

            <div class="py-2 hairline-b flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <span class="text-fs-125 font-medium text-label-primary shrink-0">{{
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

            <div class="py-2 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
              <span class="text-fs-125 font-medium text-label-primary shrink-0">{{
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

            <div class="pt-2 pb-0.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
              <span class="text-fs-125 font-medium text-label-primary shrink-0">{{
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

          <p class="text-fs-115 text-label-tertiary leading-relaxed pt-1.5 hairline-t">
            {{ t('bookmarks.hideDelayNote') }}
          </p>
        </UiCollapsibleSection>
      </div>
    </UiCard>
  </div>

  <!-- In-panel floating editor drawer (preserves scroll position in long bookmark lists) -->
  <div
    v-if="editorOpen"
    data-testid="bookmark-editor-backdrop"
    class="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/35 dark:bg-black/55 backdrop-blur-[2px] px-3.5 pt-[48px] pb-4 animate-fade-soft"
    @click.self="closeEditor"
  >
    <div
      ref="editorCardRef"
      role="dialog"
      aria-modal="true"
      :aria-label="editorMode === 'add' ? t('bookmarks.addTitle') : t('bookmarks.editTitle')"
      data-testid="bookmark-editor-card"
      :data-editor-variant="editorMinimalExternalTopBar ? 'external-top-bar' : 'full'"
      class="w-full max-h-full overflow-y-auto surface-popover rounded-[20px] border !border-sky-500/45 p-4 flex flex-col gap-3.5 shadow-2xl animate-modal-in"
    >
      <UiCardHeader :title="editorMode === 'add' ? t('bookmarks.addTitle') : t('bookmarks.editTitle')">
        <template #actions>
          <button
            type="button"
            class="w-6 h-6 rounded-lg flex items-center justify-center text-label-tertiary hover:text-label-primary hover:bg-slate-500/10 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
            :aria-label="t('common.close')"
            @click="closeEditor"
          >
            <X class="w-3.5 h-3.5" />
          </button>
        </template>
      </UiCardHeader>

      <div class="grid grid-cols-[minmax(68px,auto)_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2.5 text-fs-12">
        <span class="text-label-secondary">{{ t('bookmarks.nameLabel') }}</span>
        <input
          ref="nameInputRef"
          v-model="draft.name"
          type="text"
          data-testid="bookmark-name-input"
          :placeholder="editorMinimalExternalTopBar ? t('bookmarks.topBarSiteNamePlaceholder') : t('bookmarks.namePlaceholder')"
          class="ui-input w-full min-w-0 rounded-lg px-2.5 py-1.5 text-fs-12"
          @keydown="editorMinimalExternalTopBar && onMinimalEditorInputKeydown($event)"
        />

        <span class="text-label-secondary">{{ t('bookmarks.urlLabel') }}</span>
        <input
          v-if="editorMinimalExternalTopBar"
          v-model="draft.url"
          type="text"
          data-testid="bookmark-url-input"
          :placeholder="t('bookmarks.topBarSiteUrlPlaceholder')"
          class="ui-input w-full min-w-0 rounded-lg px-2.5 py-1.5 font-mono text-fs-12"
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
            class="flex-1 px-2 py-0.5 font-mono text-fs-12"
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
              class="ui-control px-2 py-0.5 rounded-full text-fs-11 font-mono cursor-pointer"
              @click="draft.url = cmd"
            >
              {{ cmd }}
            </button>
          </div>

          <template v-if="!draftIsExternalUrl">
            <span class="text-label-secondary">{{ t('bookmarks.iconLabel') }}</span>
            <div class="flex flex-col gap-2 min-w-0">
              <div class="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  data-testid="bookmark-icon-picker-toggle"
                  :aria-expanded="iconPickerOpen"
                  :aria-label="t('bookmarks.iconLabel')"
                  class="ui-control h-7 rounded-lg px-2.5 inline-flex items-center gap-1.5 cursor-pointer text-label-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
                  @click="iconPickerOpen = !iconPickerOpen"
                >
                  <TopBookmarkIcon
                    :url="resolvedDraftUrl ?? draft.url"
                    :has-children="draftHasChildren"
                    :icon="draft.icon || undefined"
                    size="md"
                  />
                  <ChevronDown
                    class="w-3.5 h-3.5 shrink-0 text-label-tertiary transition-transform duration-150"
                    :class="iconPickerOpen ? 'rotate-180' : ''"
                  />
                </button>
                <button
                  v-if="draft.icon"
                  type="button"
                  data-testid="bookmark-icon-reset-btn"
                  class="w-7 h-7 shrink-0 rounded-lg ui-control flex items-center justify-center text-label-secondary hover:text-label-primary cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
                  :title="t('bookmarks.iconResetTip')"
                  :aria-label="t('bookmarks.iconResetTip')"
                  @click="draft.icon = ''"
                >
                  <RotateCcw class="w-3 h-3" />
                </button>
              </div>

              <UiInsetPanel
                v-if="iconPickerOpen"
                data-testid="bookmark-icon-picker-grid"
                class="p-2 flex flex-col gap-2 animate-fade-soft"
              >
                <button
                  type="button"
                  data-testid="bookmark-icon-option-auto"
                  :aria-pressed="!draft.icon"
                  class="w-full rounded-lg px-2 py-1 text-fs-115 flex items-center gap-1.5 border transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
                  :class="
                    !draft.icon
                      ? 'bg-sky-500/15 border-sky-500/55 text-sky-600 dark:text-sky-300 font-medium'
                      : 'border-black/[0.08] dark:border-white/[0.10] text-label-secondary hover:text-label-primary hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                  "
                  @click="draft.icon = ''"
                >
                  <TopBookmarkIcon
                    :url="resolvedDraftUrl ?? draft.url"
                    :has-children="draftHasChildren"
                    size="sm"
                  />
                  <span class="truncate">{{ t('bookmarks.iconAuto') }}</span>
                </button>

                <div class="grid grid-cols-6 gap-1">
                  <button
                    v-for="iconKind in CUSTOM_BOOKMARK_ICON_KINDS"
                    :key="iconKind"
                    type="button"
                    :data-testid="`bookmark-icon-option-${iconKind}`"
                    :aria-pressed="draft.icon === iconKind"
                    :aria-label="t(`common.iconNames.${iconKind}`)"
                    class="h-7 rounded-lg flex items-center justify-center border transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/55"
                    :class="
                      draft.icon === iconKind
                        ? 'bg-sky-500/15 border-sky-500/60 text-sky-600 dark:text-sky-300'
                        : 'border-transparent text-label-secondary hover:text-label-primary hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                    "
                    @click="draft.icon = iconKind"
                  >
                    <TopBookmarkIcon
                      url="#mypage"
                      :icon="iconKind"
                      size="md"
                    />
                  </button>
                </div>
              </UiInsetPanel>
            </div>
          </template>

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
              class="ui-input w-16 rounded-lg px-2 py-1 font-mono tnum text-fs-12"
            />
            <span class="text-label-secondary shrink-0">{{ t('bookmarks.parentLabel') }}</span>
            <select
              v-model.number="draft.parent"
              data-testid="bookmark-parent-select"
              class="ui-select flex-1 min-w-[110px] rounded-lg px-2 py-1 text-fs-12 cursor-pointer"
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
              class="flex-1 px-2 py-0.5 text-center font-mono text-fs-12 cursor-pointer"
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
            class="col-start-2 text-fs-11 text-sys-amber leading-snug"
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
                  class="px-2.5 py-1 rounded-lg text-fs-12 font-medium border transition-colors cursor-pointer"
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
                  class="px-2.5 py-1 rounded-lg text-fs-12 font-medium border transition-colors cursor-pointer"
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
                class="text-fs-11 text-label-tertiary leading-snug"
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
    </div>
  </div>
  </div>
</template>
