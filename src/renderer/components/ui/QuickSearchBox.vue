<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { CornerDownLeft, Search, X } from 'lucide-vue-next'
import {
  filterQuickSearchItems,
  type QuickSearchItem,
} from '../../lib/settingsSearchIndex'
import { useI18n } from '../../i18n'

const props = withDefaults(
  defineProps<{
    items: readonly QuickSearchItem[]
    isMac?: boolean
  }>(),
  {
    isMac: false,
  },
)

const emit = defineEmits<{
  select: [item: QuickSearchItem]
}>()

const { t } = useI18n()

const inputRef = ref<HTMLInputElement | null>(null)
const listboxRef = ref<HTMLElement | null>(null)
const query = ref('')
const open = ref(false)
const activeIndex = ref(0)
let closeTimer: ReturnType<typeof setTimeout> | null = null

const shortcutHint = computed(() => (props.isMac ? '⌘K' : 'Ctrl K'))

const results = computed(() => filterQuickSearchItems(props.items, query.value, 12))

const activeOptionId = computed(() => {
  if (!open.value || results.value.length === 0) return undefined
  const item = results.value[activeIndex.value]
  return item ? `quick-search-opt-${item.id}` : undefined
})

watch(results, (next) => {
  if (next.length === 0) {
    activeIndex.value = 0
    return
  }
  if (activeIndex.value >= next.length) {
    activeIndex.value = next.length - 1
  }
})

function cancelCloseTimer(): void {
  if (closeTimer !== null) {
    clearTimeout(closeTimer)
    closeTimer = null
  }
}

function focusAndSelect(): void {
  cancelCloseTimer()
  open.value = true
  void nextTick(() => {
    inputRef.value?.focus()
    inputRef.value?.select()
  })
}

function clearQuery(): void {
  query.value = ''
  activeIndex.value = 0
  inputRef.value?.focus()
}

function onFocus(): void {
  cancelCloseTimer()
  open.value = true
}

function onBlur(): void {
  cancelCloseTimer()
  closeTimer = setTimeout(() => {
    open.value = false
    closeTimer = null
  }, 140)
}

function selectItem(item: QuickSearchItem): void {
  cancelCloseTimer()
  query.value = ''
  open.value = false
  activeIndex.value = 0
  inputRef.value?.blur()
  emit('select', item)
}

function scrollActiveOptionIntoView(): void {
  void nextTick(() => {
    const id = activeOptionId.value
    if (!id || !listboxRef.value) return
    const target = listboxRef.value.querySelector<HTMLElement>(`[id="${id}"]`)
    target?.scrollIntoView?.({ block: 'nearest' })
  })
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (!open.value) {
      open.value = true
      return
    }
    if (results.value.length > 0) {
      activeIndex.value = (activeIndex.value + 1) % results.value.length
      scrollActiveOptionIntoView()
    }
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (!open.value) {
      open.value = true
      return
    }
    if (results.value.length > 0) {
      activeIndex.value = (activeIndex.value - 1 + results.value.length) % results.value.length
      scrollActiveOptionIntoView()
    }
    return
  }
  if (event.key === 'Enter') {
    if (!open.value || results.value.length === 0) return
    const target = results.value[activeIndex.value]
    if (!target) return
    event.preventDefault()
    selectItem(target)
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    if (query.value) {
      query.value = ''
      activeIndex.value = 0
      return
    }
    open.value = false
    inputRef.value?.blur()
  }
}

onBeforeUnmount(() => {
  cancelCloseTimer()
})

defineExpose({ focusAndSelect })
</script>

<template>
  <div class="relative w-full" data-testid="settings-quick-search">
    <div class="ui-field flex items-center gap-2 rounded-xl px-2.5 py-1.5">
      <Search class="w-3.5 h-3.5 text-label-tertiary shrink-0" aria-hidden="true" />
      <input
        ref="inputRef"
        v-model="query"
        type="text"
        role="combobox"
        data-testid="settings-quick-search-input"
        data-settings-search-input
        autocomplete="off"
        spellcheck="false"
        class="flex-1 min-w-0 text-fs-12 leading-snug"
        :placeholder="t('settings.quickSearch.placeholder')"
        :aria-label="t('settings.quickSearch.ariaLabel')"
        :aria-expanded="open"
        aria-controls="settings-quick-search-listbox"
        :aria-activedescendant="activeOptionId"
        @focus="onFocus"
        @blur="onBlur"
        @keydown="onKeydown"
      />
      <button
        v-if="query"
        type="button"
        class="w-4 h-4 rounded flex items-center justify-center text-label-tertiary hover:text-label-primary cursor-pointer shrink-0"
        :aria-label="t('settings.quickSearch.clearAria')"
        @mousedown.prevent
        @click="clearQuery"
      >
        <X class="w-3 h-3" />
      </button>
      <kbd
        v-else
        class="px-1.5 py-0.5 rounded-md border border-hairline bg-surface-active text-label-tertiary font-mono text-fs-10 leading-none shrink-0 select-none"
      >
        {{ shortcutHint }}
      </kbd>
    </div>

    <div
      v-if="open"
      id="settings-quick-search-listbox"
      ref="listboxRef"
      role="listbox"
      data-testid="settings-quick-search-results"
      class="absolute left-0 right-0 top-[calc(100%+6px)] z-[25] rounded-2xl surface-popover max-h-[264px] overflow-y-auto scroll-py-1.5 p-1.5 flex flex-col gap-0.5 animate-fade-soft"
    >
      <div
        v-if="results.length === 0"
        class="px-3 py-4 text-center text-fs-12 text-label-tertiary"
      >
        {{ t('settings.quickSearch.empty') }}
      </div>
      <button
        v-for="(item, idx) in results"
        v-else
        :id="`quick-search-opt-${item.id}`"
        :key="item.id"
        type="button"
        role="option"
        :aria-selected="idx === activeIndex"
        class="w-full text-left px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 transition-colors cursor-pointer"
        :class="
          idx === activeIndex
            ? 'bg-sys-blueBg text-label-primary'
            : 'hover:bg-slate-500/8 text-label-secondary'
        "
        @mouseenter="activeIndex = idx"
        @mousedown.prevent
        @click="selectItem(item)"
      >
        <div class="flex items-center gap-2 min-w-0 flex-1">
          <span
            v-if="item.kind === 'profile'"
            class="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/10 dark:ring-white/20"
            :style="{ backgroundColor: item.color || '#38bdf8' }"
            aria-hidden="true"
          />
          <div class="min-w-0 flex-1">
            <div class="text-fs-125 font-medium text-label-primary truncate leading-snug">
              {{ item.label }}
            </div>
            <div class="text-fs-11 text-label-tertiary truncate leading-snug">
              {{ item.description }}
            </div>
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <span
            class="px-1.5 py-0.5 rounded-md border border-hairline bg-surface-active text-label-tertiary text-fs-10 leading-none"
          >
            {{ item.badge }}
          </span>
          <CornerDownLeft
            v-if="idx === activeIndex"
            class="w-3 h-3 text-sys-blue shrink-0"
            aria-hidden="true"
          />
        </div>
      </button>
    </div>
  </div>
</template>
