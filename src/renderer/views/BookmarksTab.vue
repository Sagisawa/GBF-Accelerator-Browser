<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import {
  Bookmark,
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
  assignBookmarkKeymap,
  BOOKMARK_PRESET_COLORS,
  describeKeyboardKey,
  describeMouseButton,
  formatBookmarkKeymapLabel,
  getBookmarkCustomFontSize,
  getBookmarkFontColor,
  MAX_BOOKMARK_OPACITY,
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
import { isGBFGamePageHost } from '@shared/types'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiCompoundField from '../components/ui/UiCompoundField.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../components/ui/UiToggleSwitch.vue'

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
  const topLevel: GroupedBookmarkEntry[] = []
  const subMap = new Map<number, GroupedBookmarkEntry[]>()

  bookmarks.value.forEach((item, listIndex) => {
    const pid = item.parent | 0
    if (!pid) {
      topLevel.push({ item, listIndex })
    } else {
      if (!subMap.has(pid)) subMap.set(pid, [])
      subMap.get(pid)!.push({ item, listIndex })
    }
  })

  topLevel.sort((a, b) => a.item.index - b.item.index)

  const subGroups: SubGroup[] = [...subMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([parentId, items]) => {
      const parentItem = topLevel.find((entry) => entry.item.index === parentId)?.item
      return {
        parentId,
        parentColor: parentItem?.background || '#64748b',
        items: [...items].sort((a, b) => a.item.index - b.item.index),
      }
    })

  return { topLevel, subGroups }
})

const editorOpen = ref(false)
const editorMode = ref<'add' | 'edit'>('add')
const editingListIndex = ref<number>(-1)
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
  for (const entry of groupedBookmarks.value.topLevel) {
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

const draft = reactive({
  name: '',
  url: '',
  background: '#297fc8',
  index: 1,
  parent: 0,
  keymap: '',
})

const draftUrlValid = computed(() => Boolean(sanitizeBookmarkUrl(draft.url)))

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
  const raw = store.layout.currentUrl || ''
  try {
    const parsed = new URL(raw)
    if (isGBFGamePageHost(parsed.hostname)) {
      return parsed.hash || '#mypage'
    }
  } catch {
    // Fallback
  }
  return raw || '#mypage'
}

function openAddModal(): void {
  confirmDeleteIndex.value = null
  confirmResetDefaults.value = false
  editorMode.value = 'add'
  editingListIndex.value = -1
  draft.name = ''
  draft.url = extractCurrentHashOrUrl()
  draft.background = pickRandomColor()
  draft.index = nextAvailableIndex()
  draft.parent = 0
  draft.keymap = ''
  awaitingKeyCapture.value = false
  editorOpen.value = true
}

function openEditModal(listIndex: number): void {
  const item = bookmarks.value[listIndex]
  if (!item) return
  confirmDeleteIndex.value = null
  confirmResetDefaults.value = false
  editorMode.value = 'edit'
  editingListIndex.value = listIndex
  draft.name = item.name
  draft.url = item.url
  draft.background = sanitizeBookmarkColor(item.background, '#297fc8')
  draft.index = item.index
  draft.parent = item.parent | 0
  draft.keymap = item.keymap || ''
  awaitingKeyCapture.value = false
  editorOpen.value = true
}

function closeEditor(): void {
  editorOpen.value = false
  awaitingKeyCapture.value = false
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
  const cleanedUrl = sanitizeBookmarkUrl(draft.url)
  if (!cleanedUrl) {
    showFeedback('error', t('bookmarks.invalidUrl'))
    return
  }

  const nextItem: BookmarkItem = {
    name: draft.name.trim() || cleanedUrl.replace(/^#/, '') || 'NoName',
    url: cleanedUrl,
    background: sanitizeBookmarkColor(draft.background, '#297fc8'),
    index: Math.max(1, Math.min(100, Math.trunc(Number(draft.index) || 1))),
    parent: Math.max(0, Math.min(100, Math.trunc(Number(draft.parent) || 0))),
    keymap: draft.keymap.trim(),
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
  closeEditor()
  showFeedback('info', editorMode.value === 'add' ? t('bookmarks.addedToast') : t('bookmarks.updatedToast'), 2500)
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
  () => store.pendingBookmarkEditIndex,
  (idx) => {
    if (idx !== null) {
      const consumed = store.consumePendingBookmarkEditIndex()
      if (consumed !== null) {
        openEditModal(consumed)
      }
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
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
    <UiCard v-if="editorOpen" class="!border-sky-500/40 animate-modal-in">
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
          v-model="draft.name"
          type="text"
          :placeholder="t('bookmarks.namePlaceholder')"
          class="ui-input w-full min-w-0 rounded-lg px-2.5 py-1.5 text-[12px]"
        />

        <span class="text-label-secondary">{{ t('bookmarks.urlLabel') }}</span>
        <UiCompoundField
          class="w-full min-w-0"
          :class="draft.url && !draftUrlValid ? '!border-rose-500/70' : ''"
        >
          <input
            v-model="draft.url"
            type="text"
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
      </div>

      <div class="flex justify-end gap-2 pt-2 hairline-t">
        <UiButton variant="desktop" @click="closeEditor">{{ t('common.cancel') }}</UiButton>
        <UiButton variant="primary" :disabled="!draftUrlValid" @click="saveDraft">{{
          t('common.save')
        }}</UiButton>
      </div>
    </UiCard>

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
        v-if="pendingDeleteEntry"
        data-testid="bookmarks-delete-confirm"
        tone="rose"
        class="flex flex-wrap items-center justify-between gap-2 text-[12px] animate-fade-soft"
      >
        <span class="font-medium truncate min-w-0">
          {{ t('bookmarks.deleteTip') }}: #{{ pendingDeleteEntry.item.index }} {{ pendingDeleteEntry.item.name }}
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

      <!-- Top-level tags -->
      <UiInsetPanel borderless class="flex flex-wrap gap-1.5">
        <div
          v-if="groupedBookmarks.topLevel.length === 0"
          class="w-full text-center text-[12px] text-label-tertiary py-2"
        >
          {{ t('bookmarks.emptyTopLevel') }}
        </div>
        <div
          v-for="entry in groupedBookmarks.topLevel"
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
      </div>
    </UiCard>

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
                <input
                  type="range"
                  min="40"
                  max="120"
                  step="1"
                  :value="config.customWidth"
                  class="ui-range flex-1 min-w-0"
                  @input="
                    updateConfigPatch({
                      customWidth: Number(($event.target as HTMLInputElement).value),
                    })
                  "
                />
                <span class="w-11 shrink-0 text-right font-mono tnum text-label-secondary">
                  {{ config.customWidth }}px
                </span>
              </div>
            </div>

            <div class="flex items-center justify-between gap-2">
              <span class="text-label-secondary shrink-0">{{ t('bookmarks.customHeightLabel') }}</span>
              <div class="flex items-center gap-2 flex-1 min-w-0 max-w-[200px]">
                <input
                  type="range"
                  min="16"
                  max="48"
                  step="1"
                  :value="config.customHeight"
                  class="ui-range flex-1 min-w-0"
                  @input="
                    updateConfigPatch({
                      customHeight: Number(($event.target as HTMLInputElement).value),
                    })
                  "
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
            <input
              type="range"
              min="0.5"
              max="2.5"
              step="0.05"
              :value="config.scale ?? 1"
              class="ui-range flex-1 min-w-0"
              @input="
                updateConfigPatch({
                  scale: Number(($event.target as HTMLInputElement).value),
                })
              "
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
            <input
              type="range"
              data-testid="bookmarks-opacity-slider"
              :min="MIN_BOOKMARK_OPACITY"
              :max="MAX_BOOKMARK_OPACITY"
              step="0.05"
              :value="config.opacity"
              class="ui-range flex-1 min-w-0"
              @input="
                updateConfigPatch({
                  opacity: Number(($event.target as HTMLInputElement).value),
                })
              "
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
