<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ArrowLeft, Ellipsis, RefreshCw, VolumeX } from 'lucide-vue-next'
import { getHtmlLangForLanguage, normalizeAppLanguage, translate } from '@shared/i18n'
import type {
  AppTheme,
  CompanionTitlebarAction,
  CompanionTitlebarMaxButtonState,
  CompanionTitlebarState,
} from '@shared/types'
import WindowCaptionButtons from './components/ui/WindowCaptionButtons.vue'

const TOOLBAR_BTN_SURFACE_CLASS =
  'hover:bg-black/[0.06] dark:hover:bg-white/[0.10] hover:shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:hover:shadow-[0_1px_3px_rgba(0,0,0,0.28)] active:bg-black/[0.11] dark:active:bg-white/[0.15] active:shadow-none'

const initialPlatform =
  (typeof window !== 'undefined' ? window.companionTitlebar?.platform : undefined) ?? 'win32'
const initialParams =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
const initialTheme: AppTheme = initialParams?.get('theme') === 'dark' ? 'dark' : 'light'
const initialLanguage = normalizeAppLanguage(initialParams?.get('lang'))

const state = ref<CompanionTitlebarState>({
  platform: initialPlatform,
  theme: initialTheme,
  language: initialLanguage,
  title: translate(initialLanguage, 'menus.companionWindow.title', {
    name: translate(initialLanguage, 'menus.companionWindow.defaultAccount'),
  }).replace(/^GBF\s+/i, ''),
  profileColor: '#38bdf8',
  isMuted: false,
  isMaximized: false,
  isFullScreen: false,
  hasDesktopPageBarActive: false,
})

const nativeMaxBtnHovered = ref(false)
const nativeMaxBtnActive = ref(false)

const isMac = computed(() => state.value.platform === 'darwin')
const isMacWindowed = computed(() => isMac.value && !state.value.isFullScreen)

function t(key: string, params?: Record<string, string | number>): string {
  return translate(state.value.language, key, params)
}

function applyState(next: CompanionTitlebarState | null | undefined): void {
  if (!next) return
  state.value = next
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', next.theme === 'dark')
    document.documentElement.lang = getHtmlLangForLanguage(next.language)
    document.documentElement.classList.toggle('platform-mac', next.platform === 'darwin')
    document.documentElement.classList.toggle('platform-win', next.platform === 'win32')
  }
}

function sendAction(action: CompanionTitlebarAction, anchorX?: number): void {
  window.companionTitlebar?.sendAction(
    typeof anchorX === 'number' ? { action, anchorX } : { action },
  )
}

function openMoreMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  sendAction('popupMenu', anchorX)
}

let unsubscribeState: (() => void) | null = null
let unsubscribeMaxBtn: (() => void) | null = null

onMounted(() => {
  unsubscribeState = window.companionTitlebar?.onState?.(applyState) ?? null
  unsubscribeMaxBtn =
    window.companionTitlebar?.onMaxButtonState?.((btnState: CompanionTitlebarMaxButtonState) => {
      nativeMaxBtnHovered.value = Boolean(btnState?.hovered)
      nativeMaxBtnActive.value = Boolean(btnState?.active)
    }) ?? null
  void window.companionTitlebar
    ?.getState?.()
    .then(applyState)
    .catch(() => {})
})

onBeforeUnmount(() => {
  unsubscribeState?.()
  unsubscribeState = null
  unsubscribeMaxBtn?.()
  unsubscribeMaxBtn = null
})
</script>

<template>
  <header
    class="relative h-[34px] w-full shrink-0 top-chrome-bar titlebar-drag flex items-center justify-between gap-1 overflow-hidden select-none"
    :class="isMac ? (isMacWindowed ? 'pl-[76px] pr-2' : 'pl-2 pr-2') : 'pl-1 pr-0'"
  >
    <div class="flex-1 min-w-0 h-full flex items-center justify-between gap-1 overflow-hidden">
      <div class="flex items-center gap-0.5 min-w-0">
        <button
          type="button"
          class="titlebar-no-drag w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer"
          :class="TOOLBAR_BTN_SURFACE_CLASS"
          :title="t('menus.companionWindow.back')"
          :aria-label="t('menus.companionWindow.back')"
          @click="sendAction('back')"
        >
          <ArrowLeft class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>

        <button
          type="button"
          class="titlebar-no-drag w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer"
          :class="TOOLBAR_BTN_SURFACE_CLASS"
          :title="t('menus.companionWindow.reload')"
          :aria-label="t('menus.companionWindow.reload')"
          @click="sendAction('reload')"
        >
          <RefreshCw class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>

        <div class="min-w-0 flex items-center gap-1.5 ml-0.5">
          <span
            class="w-2 h-2 rounded-full shrink-0 ring-1 ring-white/40"
            :style="{ backgroundColor: state.profileColor || '#38bdf8' }"
          />
          <span
            class="truncate text-[12px] font-medium text-label-secondary"
            :title="state.title"
          >
            {{ state.title }}
          </span>
        </div>
      </div>

      <div class="flex items-center justify-end gap-0.5 shrink-0">
        <button
          v-if="state.isMuted"
          type="button"
          class="titlebar-no-drag flex w-7 h-7 rounded-lg items-center justify-center bg-sys-amberBg text-sys-amber border border-amber-500/20 transition-all duration-150 cursor-pointer shrink-0"
          :title="t('menus.companionWindow.unmute')"
          :aria-label="t('menus.companionWindow.unmute')"
          @click="sendAction('toggleMute')"
        >
          <VolumeX class="w-3.5 h-3.5" :stroke-width="1.75" />
        </button>

        <button
          type="button"
          class="titlebar-no-drag relative w-7 h-7 rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer shrink-0"
          :class="TOOLBAR_BTN_SURFACE_CLASS"
          :title="t('toolbar.moreToolsTip')"
          :aria-label="t('toolbar.moreToolsTip')"
          @click="openMoreMenu"
        >
          <Ellipsis class="w-3.5 h-3.5" :stroke-width="1.75" />
          <span
            v-if="state.hasDesktopPageBarActive"
            class="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-sky-500"
          />
        </button>
      </div>
    </div>

    <div
      v-if="!isMac"
      class="w-px h-3.5 shrink-0 bg-black/[0.10] dark:bg-white/[0.14] max-[320px]:hidden"
      aria-hidden="true"
    />

    <WindowCaptionButtons
      v-if="!isMac"
      :is-maximized="state.isMaximized"
      :native-max-hovered="nativeMaxBtnHovered"
      :native-max-active="nativeMaxBtnActive"
      :minimize-title="t('toolbar.windowMinimize')"
      :maximize-title="t('toolbar.windowMaximize')"
      :restore-title="t('toolbar.windowRestore')"
      :close-title="t('toolbar.windowClose')"
      @minimize="sendAction('minimize')"
      @toggle-maximize="sendAction('toggleMaximize')"
      @close="sendAction('close')"
    />
  </header>
</template>
