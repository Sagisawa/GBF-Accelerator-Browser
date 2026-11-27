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
  BOOKMARK_PRESET_COLORS,
  describeKeyboardKey,
  getBookmarkFontColor,
  sanitizeBookmarkColor,
  sanitizeBookmarkUrl,
  type BookmarkAlign,
  type BookmarkConfig,
  type BookmarkItem,
  type BookmarkMixed,
  type BookmarkPosition,
  type BookmarkSize,
} from '@shared/bookmarks'
import { useShellStore } from '../stores/shellStore'

const store = useShellStore()

const state = computed(() => store.bookmarkState)
const config = computed(() => state.value.config)
const bookmarks = computed(() => state.value.list)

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

const draft = reactive({
  name: '',
  url: '',
  background: '#297fc8',
  index: 1,
  parent: 0,
  keymap: '',
})

const draftUrlValid = computed(() => Boolean(sanitizeBookmarkUrl(draft.url)))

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
    if (
      parsed.hostname.endsWith('granbluefantasy.jp') ||
      parsed.hostname === 'gbf.game.mbga.jp'
    ) {
      return parsed.hash || '#mypage'
    }
  } catch {
    // Fallback
  }
  return raw || '#mypage'
}

function openAddModal(): void {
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

async function saveDraft(): Promise<void> {
  const cleanedUrl = sanitizeBookmarkUrl(draft.url)
  if (!cleanedUrl) {
    showFeedback('error', '网址无效：请填写 #hash（如 #mypage）、http(s):// 链接或 reload/back/forward/back&forward/none')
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

  const nextList = bookmarks.value.map((item) => ({ ...item }))
  if (editorMode.value === 'add') {
    nextList.push(nextItem)
  } else if (editingListIndex.value >= 0 && editingListIndex.value < nextList.length) {
    nextList[editingListIndex.value] = nextItem
  }

  await store.setBookmarkList(nextList)
  closeEditor()
  showFeedback('info', editorMode.value === 'add' ? '已添加书签' : '已保存书签修改', 2500)
}

async function removeBookmark(listIndex: number): Promise<void> {
  const nextList = bookmarks.value
    .filter((_item, idx) => idx !== listIndex)
    .map((item) => ({ ...item }))
  await store.setBookmarkList(nextList)
  if (editorOpen.value && editingListIndex.value === listIndex) {
    closeEditor()
  }
}

function updateConfigPatch(patch: Partial<BookmarkConfig>): void {
  void store.updateBookmarkConfig(patch)
}

async function handleImport(): Promise<void> {
  const resp = await store.importBookmarkJson()
  if (resp.canceled || !resp.result) return
  if (!resp.result.ok) {
    showFeedback('error', `导入失败：${resp.result.error ?? '未知错误'}`, 6000)
    return
  }
  if (resp.result.warnings.length > 0) {
    showFeedback(
      'warn',
      `导入成功（${resp.result.warnings.length} 项不兼容配置已安全过滤）：${resp.result.warnings.join('；')}`,
      8000,
    )
  } else {
    showFeedback('info', `导入成功，共载入 ${resp.result.state.list.length} 个书签`, 3500)
  }
}

async function handleExport(): Promise<void> {
  const resp = await store.exportBookmarkJson()
  if (resp.canceled) return
  if (resp.error) {
    showFeedback('error', `导出失败：${resp.error}`, 5000)
    return
  }
  showFeedback('info', '书签配置已导出', 3000)
}

async function handleResetDefaults(): Promise<void> {
  await store.resetBookmarkDefaults()
  closeEditor()
  showFeedback('info', '已恢复默认书签与外观设置', 3000)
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
  <div class="h-full flex flex-col gap-3 p-3 overflow-y-auto text-xs">
    <!-- Master Toggles -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 font-semibold text-slate-100">
          <Bookmark class="w-4 h-4 text-sky-400" />
          <span>悬浮书签</span>
        </div>
        <label class="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
          <input
            type="checkbox"
            :checked="config.enabled"
            class="accent-sky-500"
            @change="updateConfigPatch({ enabled: ($event.target as HTMLInputElement).checked })"
          />
          <span>{{ config.enabled ? '已启用' : '已关闭' }}</span>
        </label>
      </div>

      <p class="text-[11px] text-slate-400 leading-relaxed">
        独立透明悬浮层贴合游戏视口边缘，不向游戏页面注入任何 DOM 或脚本；右键书签条可快速打开本页。
      </p>

      <div class="flex flex-col gap-1.5 text-[11px] text-slate-300 border-t border-slate-800/80 pt-2">
        <label class="flex items-center justify-between cursor-pointer">
          <span class="flex items-center gap-1.5">
            <Keyboard class="w-3.5 h-3.5 text-slate-400" />
            <span>启用书签键盘快捷键（输入框自动避让）</span>
          </span>
          <input
            type="checkbox"
            :checked="config.keymapEnabled"
            class="accent-sky-500"
            @change="updateConfigPatch({ keymapEnabled: ($event.target as HTMLInputElement).checked })"
          />
        </label>

        <label class="flex items-center justify-between cursor-pointer">
          <span>悬停书签后按键盘直接绑定</span>
          <input
            type="checkbox"
            :checked="config.hoverBindEnabled"
            class="accent-sky-500"
            @change="updateConfigPatch({ hoverBindEnabled: ($event.target as HTMLInputElement).checked })"
          />
        </label>
      </div>
    </section>

    <!-- Feedback Banner -->
    <div
      v-if="feedback"
      class="rounded-md px-2.5 py-2 text-[11px] border leading-relaxed flex items-start justify-between gap-2"
      :class="
        feedback.type === 'error'
          ? 'bg-rose-500/10 border-rose-500/40 text-rose-200'
          : feedback.type === 'warn'
            ? 'bg-amber-500/10 border-amber-500/40 text-amber-200'
            : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-200'
      "
    >
      <span>{{ feedback.text }}</span>
      <button
        type="button"
        class="p-0.5 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
        @click="feedback = null"
      >
        <X class="w-3 h-3" />
      </button>
    </div>

    <!-- Add / Edit Drawer -->
    <section
      v-if="editorOpen"
      class="rounded-lg bg-slate-900 border border-sky-500/40 p-3 flex flex-col gap-2"
    >
      <div class="flex items-center justify-between">
        <span class="font-semibold text-sky-300">
          {{ editorMode === 'add' ? '添加书签' : '编辑书签' }}
        </span>
        <button
          type="button"
          class="p-1 rounded text-slate-400 hover:text-slate-100 cursor-pointer"
          @click="closeEditor"
        >
          <X class="w-3.5 h-3.5" />
        </button>
      </div>

      <div class="grid grid-cols-[54px_1fr] items-center gap-x-2 gap-y-2 text-[11px]">
        <span class="text-slate-400">书签名</span>
        <input
          v-model="draft.name"
          type="text"
          placeholder="留空则默认取 URL 后缀"
          class="bg-slate-950 border border-slate-700/80 rounded px-2 py-1 text-slate-100 focus:outline-none focus:border-sky-500"
        />

        <span class="text-slate-400">网址</span>
        <div class="flex items-center gap-1">
          <input
            v-model="draft.url"
            type="text"
            placeholder="#mypage / https://... / reload"
            class="flex-1 min-w-0 bg-slate-950 border rounded px-2 py-1 font-mono text-slate-100 focus:outline-none"
            :class="
              draft.url && !draftUrlValid
                ? 'border-rose-500/70 focus:border-rose-400'
                : 'border-slate-700/80 focus:border-sky-500'
            "
          />
          <button
            type="button"
            class="px-1.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 shrink-0 cursor-pointer"
            title="填入当前游戏页 Hash"
            @click="draft.url = extractCurrentHashOrUrl()"
          >
            <MapPin class="w-3 h-3" />
          </button>
        </div>

        <span class="text-slate-400">快捷指令</span>
        <div class="flex flex-wrap gap-1">
          <button
            v-for="cmd in ['reload', 'back', 'forward', 'back&forward', 'none']"
            :key="cmd"
            type="button"
            class="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-mono text-slate-300 cursor-pointer"
            @click="draft.url = cmd"
          >
            {{ cmd }}
          </button>
        </div>

        <span class="text-slate-400">颜色</span>
        <div class="flex items-center gap-1.5">
          <input
            v-model="draft.background"
            type="color"
            class="w-7 h-6 rounded bg-transparent border-0 p-0 cursor-pointer"
          />
          <button
            type="button"
            class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center gap-1 cursor-pointer"
            @click="draft.background = pickRandomColor()"
          >
            <Shuffle class="w-3 h-3" />
            <span>随机</span>
          </button>
        </div>

        <span class="text-slate-400">序号</span>
        <div class="flex items-center gap-2">
          <input
            v-model.number="draft.index"
            type="number"
            min="1"
            max="100"
            class="w-20 bg-slate-950 border border-slate-700/80 rounded px-2 py-1 text-slate-100 focus:outline-none focus:border-sky-500"
          />
          <span class="text-slate-400">父书签</span>
          <input
            v-model.number="draft.parent"
            type="number"
            min="0"
            max="100"
            class="w-20 bg-slate-950 border border-slate-700/80 rounded px-2 py-1 text-slate-100 focus:outline-none focus:border-sky-500"
          />
        </div>

        <span class="text-slate-400">快捷键</span>
        <div class="flex items-center gap-1.5">
          <input
            ref="keyInputRef"
            type="text"
            readonly
            :value="awaitingKeyCapture ? '请按下键盘按键...' : draft.keymap"
            placeholder="点击后按键"
            class="flex-1 min-w-0 bg-slate-950 border rounded px-2 py-1 text-center font-mono cursor-pointer focus:outline-none"
            :class="
              awaitingKeyCapture
                ? 'border-sky-400 text-sky-300'
                : 'border-slate-700/80 text-slate-100'
            "
            @click="startKeyCapture"
            @blur="awaitingKeyCapture = false"
            @keydown="onKeyCaptureKeyDown"
          />
          <button
            type="button"
            class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
            @click="clearCapturedKey"
          >
            清空
          </button>
        </div>
      </div>

      <div class="flex justify-end gap-2 pt-1">
        <button
          type="button"
          class="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
          @click="closeEditor"
        >
          取消
        </button>
        <button
          type="button"
          :disabled="!draftUrlValid"
          class="px-3 py-1 rounded font-medium text-white cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed bg-sky-600 hover:bg-sky-500"
          @click="saveDraft"
        >
          保存
        </button>
      </div>
    </section>

    <!-- Bookmark List & Import/Export -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2.5">
      <div class="flex items-center justify-between gap-1.5 flex-wrap">
        <button
          type="button"
          class="px-2.5 py-1 rounded bg-emerald-600/90 hover:bg-emerald-500 text-white font-medium flex items-center gap-1 text-[11px] cursor-pointer"
          @click="openAddModal"
        >
          <Plus class="w-3.5 h-3.5" />
          <span>添加</span>
        </button>

        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 text-[11px] cursor-pointer"
            title="导入 GBF-Bookmark-Config.json"
            @click="handleImport"
          >
            <Upload class="w-3 h-3" />
            <span>导入</span>
          </button>
          <button
            type="button"
            class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 text-[11px] cursor-pointer"
            title="导出 GBF-Bookmark-Config.json"
            @click="handleExport"
          >
            <Download class="w-3 h-3" />
            <span>导出</span>
          </button>
          <button
            type="button"
            class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center gap-1 text-[11px] cursor-pointer"
            title="恢复默认书签与设置"
            @click="handleResetDefaults"
          >
            <RotateCcw class="w-3 h-3" />
            <span>默认</span>
          </button>
        </div>
      </div>

      <!-- Top-level tags -->
      <div class="rounded-md border border-slate-800 bg-slate-950/60 p-2 flex flex-wrap gap-1.5">
        <div
          v-if="groupedBookmarks.topLevel.length === 0"
          class="w-full text-center text-[11px] text-slate-500 py-2"
        >
          暂无顶级书签
        </div>
        <div
          v-for="entry in groupedBookmarks.topLevel"
          :key="`top-${entry.listIndex}`"
          class="group relative inline-flex items-center gap-1.5 rounded px-2 py-1 text-[11px] shadow-sm border border-black/15"
          :style="{
            backgroundColor: entry.item.background,
            color: getBookmarkFontColor(entry.item.background),
          }"
          :title="`${entry.item.name} (${entry.item.url})`"
        >
          <span class="opacity-70 font-mono text-[9px]">#{{ entry.item.index }}</span>
          <span class="font-medium">{{ entry.item.name }}</span>
          <span
            v-if="entry.item.keymap"
            class="px-1 rounded bg-black/25 text-[9px] font-mono font-bold"
          >
            {{ entry.item.keymap }}
          </span>
          <span class="inline-flex items-center gap-0.5 ml-0.5 opacity-80 group-hover:opacity-100">
            <button
              type="button"
              class="p-0.5 rounded bg-black/20 hover:bg-black/40 cursor-pointer"
              title="编辑"
              @click="openEditModal(entry.listIndex)"
            >
              <Edit3 class="w-2.5 h-2.5" />
            </button>
            <button
              type="button"
              class="p-0.5 rounded bg-black/20 hover:bg-rose-600 hover:text-white cursor-pointer"
              title="删除"
              @click="removeBookmark(entry.listIndex)"
            >
              <Trash2 class="w-2.5 h-2.5" />
            </button>
          </span>
        </div>
      </div>

      <!-- Sub-groups -->
      <div
        v-for="group in groupedBookmarks.subGroups"
        :key="`sub-${group.parentId}`"
        class="relative rounded-md border p-2 pt-3 flex flex-wrap gap-1.5 bg-slate-950/60"
        :style="{ borderColor: group.parentColor }"
      >
        <span
          class="absolute -top-2 right-2 px-1.5 py-0.2 rounded text-[10px] font-mono font-bold shadow"
          :style="{
            backgroundColor: group.parentColor,
            color: getBookmarkFontColor(group.parentColor),
          }"
        >
          父 #{{ group.parentId }}
        </span>
        <div
          v-for="entry in group.items"
          :key="`sub-item-${entry.listIndex}`"
          class="group relative inline-flex items-center gap-1.5 rounded px-2 py-1 text-[11px] shadow-sm border border-black/15"
          :style="{
            backgroundColor: entry.item.background,
            color: getBookmarkFontColor(entry.item.background),
          }"
          :title="`${entry.item.name} (${entry.item.url})`"
        >
          <span class="opacity-70 font-mono text-[9px]">#{{ entry.item.index }}</span>
          <span class="font-medium">{{ entry.item.name }}</span>
          <span
            v-if="entry.item.keymap"
            class="px-1 rounded bg-black/25 text-[9px] font-mono font-bold"
          >
            {{ entry.item.keymap }}
          </span>
          <span class="inline-flex items-center gap-0.5 ml-0.5 opacity-80 group-hover:opacity-100">
            <button
              type="button"
              class="p-0.5 rounded bg-black/20 hover:bg-black/40 cursor-pointer"
              title="编辑"
              @click="openEditModal(entry.listIndex)"
            >
              <Edit3 class="w-2.5 h-2.5" />
            </button>
            <button
              type="button"
              class="p-0.5 rounded bg-black/20 hover:bg-rose-600 hover:text-white cursor-pointer"
              title="删除"
              @click="removeBookmark(entry.listIndex)"
            >
              <Trash2 class="w-2.5 h-2.5" />
            </button>
          </span>
        </div>
      </div>
    </section>

    <!-- Appearance & Behavior Settings -->
    <section class="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-col gap-2">
      <div class="font-semibold text-slate-100">外观与行为选项</div>

      <div class="grid grid-cols-[72px_1fr] items-center gap-x-2 gap-y-2 text-[11px] text-slate-300">
        <span>停靠位置</span>
        <select
          :value="config.position"
          class="bg-slate-950 border border-slate-700/80 rounded px-2 py-1 text-slate-100 cursor-pointer focus:outline-none focus:border-sky-500"
          @change="
            updateConfigPatch({
              position: ($event.target as HTMLSelectElement).value as BookmarkPosition,
            })
          "
        >
          <option value="left">游戏视口左边</option>
          <option value="right">游戏视口右边</option>
        </select>

        <span>露边边距</span>
        <div class="flex items-center gap-2">
          <input
            type="number"
            min="0"
            max="100"
            :value="config.margin"
            class="w-20 bg-slate-950 border border-slate-700/80 rounded px-2 py-1 text-slate-100 focus:outline-none focus:border-sky-500"
            @change="
              updateConfigPatch({
                margin: Number(($event.target as HTMLInputElement).value),
              })
            "
          />
          <span class="text-slate-500">px (0~100)</span>
        </div>

        <span>文字对齐</span>
        <select
          :value="config.align"
          class="bg-slate-950 border border-slate-700/80 rounded px-2 py-1 text-slate-100 cursor-pointer focus:outline-none focus:border-sky-500"
          @change="
            updateConfigPatch({
              align: ($event.target as HTMLSelectElement).value as BookmarkAlign,
            })
          "
        >
          <option value="left">左对齐</option>
          <option value="center">居中</option>
          <option value="right">右对齐</option>
        </select>

        <span>滑出动画</span>
        <select
          :value="config.animation ? 'open' : 'close'"
          class="bg-slate-950 border border-slate-700/80 rounded px-2 py-1 text-slate-100 cursor-pointer focus:outline-none focus:border-sky-500"
          @change="
            updateConfigPatch({
              animation: ($event.target as HTMLSelectElement).value === 'open',
            })
          "
        >
          <option value="open">启用</option>
          <option value="close">禁用</option>
        </select>

        <span>标签尺寸</span>
        <select
          :value="config.size"
          class="bg-slate-950 border border-slate-700/80 rounded px-2 py-1 text-slate-100 cursor-pointer focus:outline-none focus:border-sky-500"
          @change="
            updateConfigPatch({
              size: Number(($event.target as HTMLSelectElement).value) as BookmarkSize,
            })
          "
        >
          <option :value="1">大 (74×28 / 12px)</option>
          <option :value="2">中 (62×24 / 11px)</option>
          <option :value="3">小 (56×21 / 10px)</option>
        </select>

        <span>对齐书签</span>
        <select
          :value="config.mixed"
          class="bg-slate-950 border border-slate-700/80 rounded px-2 py-1 text-slate-100 cursor-pointer focus:outline-none focus:border-sky-500"
          @change="
            updateConfigPatch({
              mixed: ($event.target as HTMLSelectElement).value as BookmarkMixed,
            })
          "
        >
          <option value="no">是（齐平）</option>
          <option value="yes">否（交错凸出）</option>
        </select>

        <span>静置透明度</span>
        <div class="flex items-center gap-2">
          <input
            type="range"
            min="0.3"
            max="1"
            step="0.05"
            :value="config.opacity"
            class="flex-1 accent-sky-500 cursor-pointer"
            @input="
              updateConfigPatch({
                opacity: Number(($event.target as HTMLInputElement).value),
              })
            "
          />
          <span class="w-10 text-right font-mono text-slate-400">
            {{ Math.round((config.opacity ?? 1) * 100) }}%
          </span>
        </div>

        <span>自动隐藏</span>
        <div class="flex items-center gap-2">
          <input
            type="number"
            min="-2"
            max="60"
            :value="config.hideDelay"
            class="w-20 bg-slate-950 border border-slate-700/80 rounded px-2 py-1 text-slate-100 focus:outline-none focus:border-sky-500"
            @change="
              updateConfigPatch({
                hideDelay: Number(($event.target as HTMLInputElement).value),
              })
            "
          />
          <span class="text-slate-500">秒 (-2~60)</span>
        </div>
      </div>

      <p class="text-[10px] text-slate-500 leading-relaxed pt-1">
        自动隐藏：&gt;0 等待指定秒数后淡出；0 直接隐藏仅悬停显露；-1 始终显示露边；-2 始终完全展开（建议配合静置透明度 75%~85% 防遮挡，悬停自动恢复 100%）。
      </p>
    </section>
  </div>
</template>
