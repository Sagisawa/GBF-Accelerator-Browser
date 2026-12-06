<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Columns2, Globe, Search } from 'lucide-vue-next'
import {
  formatCompactAddressDisplay,
  resolveAddressBarInput,
  type AddressBarSearchEngine,
} from '@shared/addressBar'
import { translate } from '@shared/i18n'
import type { AppLanguage, GameEntryId } from '@shared/types'

const props = withDefaults(
  defineProps<{
    currentUrl: string
    gameEntry: GameEntryId
    searchEngine: AddressBarSearchEngine
    language?: AppLanguage
    platform?: string
    mode?: 'inline' | 'overlay'
    allowOpenInCompanion?: boolean
  }>(),
  {
    language: 'zh',
    platform: 'win32',
    mode: 'inline',
    allowOpenInCompanion: false,
  },
)

const emit = defineEmits<{
  navigate: [url: string]
  openInCompanion: [url: string]
  cancel: []
  focusChange: [focused: boolean]
}>()

const inputRef = ref<HTMLInputElement | null>(null)
const focused = ref(false)
const draft = ref('')
const errorReason = ref<'blocked-protocol' | 'invalid-url' | null>(null)
let selectAllOnMouseUp = false

function tr(key: string, params?: Record<string, string | number>): string {
  return translate(props.language, key, params)
}

const compactDisplay = computed(() => formatCompactAddressDisplay(props.currentUrl))

const placeholderText = computed(() =>
  props.searchEngine === 'none'
    ? tr('toolbar.addressBarPlaceholderUrlOnly')
    : tr('toolbar.addressBarPlaceholder'),
)

const openCompanionTip = computed(() =>
  tr('toolbar.addressBarOpenCompanionTip', {
    shortcut: props.platform === 'darwin' ? 'Option+Enter' : 'Alt+Enter',
  }),
)

const errorMessage = computed(() => {
  if (errorReason.value === 'blocked-protocol') {
    return tr('toolbar.addressBarBlockedProtocol')
  }
  if (errorReason.value === 'invalid-url') {
    return tr('toolbar.addressBarInvalidUrl')
  }
  return ''
})

const inputValue = computed(() =>
  focused.value || props.mode === 'overlay' ? draft.value : compactDisplay.value,
)

watch(
  () => props.currentUrl,
  (nextUrl) => {
    if (!focused.value) {
      draft.value = nextUrl
      errorReason.value = null
    }
  },
  { immediate: true },
)

function selectAllInput(): void {
  const el = inputRef.value
  if (!el) return
  try {
    el.select()
  } catch {
    // Ignore selection errors on detached elements
  }
}

function applyFocusAndSelect(): void {
  const el = inputRef.value
  if (!el) return
  el.focus()
  selectAllOnMouseUp = false
  if (!focused.value) {
    focused.value = true
    draft.value = props.currentUrl
    errorReason.value = null
    emit('focusChange', true)
  }
  selectAllInput()
}

function focusAndSelect(): void {
  if (inputRef.value) {
    applyFocusAndSelect()
    return
  }
  void nextTick(() => {
    applyFocusAndSelect()
  })
}

function handleMouseDown(): void {
  selectAllOnMouseUp = !focused.value
}

function handleFocus(): void {
  focused.value = true
  draft.value = props.currentUrl
  errorReason.value = null
  emit('focusChange', true)
  void nextTick(() => {
    selectAllInput()
  })
}

function handleMouseUp(event: MouseEvent): void {
  if (!selectAllOnMouseUp) return
  selectAllOnMouseUp = false
  const el = inputRef.value
  if (el && el.selectionStart === el.selectionEnd) {
    event.preventDefault()
    selectAllInput()
  }
}

function handleBlur(): void {
  selectAllOnMouseUp = false
  if (!focused.value) return
  focused.value = false
  draft.value = props.currentUrl
  errorReason.value = null
  emit('focusChange', false)
}

function handleInput(event: Event): void {
  draft.value = (event.target as HTMLInputElement).value
  if (errorReason.value) {
    errorReason.value = null
  }
}

function submit(target: 'current' | 'companion'): void {
  const result = resolveAddressBarInput(draft.value, {
    currentUrl: props.currentUrl,
    gameEntry: props.gameEntry,
    searchEngine: props.searchEngine,
  })
  if (!result.ok) {
    if (result.reason === 'empty') {
      errorReason.value = null
      if (props.mode === 'overlay') {
        emit('cancel')
      }
      return
    }
    errorReason.value = result.reason
    return
  }
  const targetUrl = result.url
  errorReason.value = null
  if (focused.value) {
    focused.value = false
    emit('focusChange', false)
  }
  draft.value = props.currentUrl
  inputRef.value?.blur()
  if (target === 'companion' && props.allowOpenInCompanion) {
    emit('openInCompanion', targetUrl)
  } else {
    emit('navigate', targetUrl)
  }
}

onBeforeUnmount(() => {
  if (focused.value) {
    focused.value = false
    emit('focusChange', false)
  }
})

function handleKeyDown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) {
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    errorReason.value = null
    draft.value = props.currentUrl
    inputRef.value?.blur()
    emit('cancel')
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation()
    submit(event.altKey && props.allowOpenInCompanion ? 'companion' : 'current')
  }
}

defineExpose({ focusAndSelect })
</script>

<template>
  <div
    data-testid="toolbar-address-bar"
    class="titlebar-no-drag ui-field flex items-center gap-1.5 rounded-full transition-all"
    :class="[
      mode === 'overlay'
        ? 'absolute inset-x-1 top-[5px] bottom-[5px] z-20 px-2.5 shadow-md'
        : 'h-6 w-full px-2.5',
      errorReason ? '!border-rose-500/80 ring-2 ring-rose-500/20' : '',
    ]"
    :title="errorMessage || undefined"
  >
    <Search
      v-if="searchEngine !== 'none' && focused"
      class="w-3 h-3 text-label-tertiary shrink-0"
      :stroke-width="1.75"
    />
    <Globe
      v-else
      class="w-3 h-3 shrink-0"
      :class="errorReason ? 'text-sys-red' : 'text-label-tertiary'"
      :stroke-width="1.75"
    />

    <input
      ref="inputRef"
      data-testid="toolbar-address-input"
      type="text"
      spellcheck="false"
      autocomplete="off"
      autocapitalize="off"
      class="flex-1 min-w-0 h-full bg-transparent text-[12px] leading-none text-label-primary placeholder:text-label-tertiary focus:outline-none"
      :value="inputValue"
      :placeholder="placeholderText"
      :aria-label="placeholderText"
      :aria-invalid="errorReason ? 'true' : undefined"
      @mousedown="handleMouseDown"
      @focus="handleFocus"
      @mouseup="handleMouseUp"
      @blur="handleBlur"
      @input="handleInput"
      @keydown="handleKeyDown"
    />

    <button
      v-if="allowOpenInCompanion && (focused || mode === 'overlay')"
      type="button"
      data-testid="toolbar-address-open-companion"
      class="w-4 h-4 rounded flex items-center justify-center shrink-0 text-label-tertiary hover:text-sys-blue transition-colors cursor-pointer"
      :title="openCompanionTip"
      :aria-label="openCompanionTip"
      @mousedown.prevent
      @click="submit('companion')"
    >
      <Columns2 class="w-3 h-3" :stroke-width="1.75" />
    </button>
  </div>
</template>
