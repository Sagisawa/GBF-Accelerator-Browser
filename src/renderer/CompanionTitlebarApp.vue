<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { ArrowLeft, Ellipsis, Globe, Pin, RefreshCw, VolumeX } from 'lucide-vue-next'
import { isExternalBrowsingUrl } from '@shared/addressBar'
import { getHtmlLangForLanguage, normalizeAppLanguage, translate } from '@shared/i18n'
import { getAddressBarShortcutLabel, getAlwaysOnTopShortcutLabel } from '@shared/platform'
import {
  DEFAULT_ADDRESS_BAR_SEARCH_ENGINE,
  type AppTheme,
  type CompanionTitlebarAction,
  type CompanionTitlebarMaxButtonState,
  type CompanionTitlebarState,
} from '@shared/types'
import ToolbarAddressBar from './components/ui/ToolbarAddressBar.vue'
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
  alwaysOnTop: false,
  isMaximized: false,
  isFullScreen: false,
  hasDesktopPageBarActive: false,
  currentUrl: '',
  gameEntry: 'web',
  addressBarVisible: false,
  addressBarSearchEngine: DEFAULT_ADDRESS_BAR_SEARCH_ENGINE,
  isCurrentUrlQuickSite: false,
})

const nativeMaxBtnHovered = ref(false)
const nativeMaxBtnActive = ref(false)
const addressBarExpanded = ref(false)
const inlineAddressBarRef = ref<InstanceType<typeof ToolbarAddressBar> | null>(null)
const overlayAddressBarRef = ref<InstanceType<typeof ToolbarAddressBar> | null>(null)

const isMac = computed(() => state.value.platform === 'darwin')
const isMacWindowed = computed(() => isMac.value && !state.value.isFullScreen)
const addressBarShortcutLabel = computed(() => getAddressBarShortcutLabel(state.value.platform))
const alwaysOnTopShortcutLabel = computed(() => getAlwaysOnTopShortcutLabel(state.value.platform))
const isExternalCurrentUrl = computed(() => isExternalBrowsingUrl(state.value.currentUrl))

/**
 * Only ever a `data:image/...` URL may reach the `<img>`: the value crosses an IPC boundary and
 * the CSP allows `img-src 'self' data:`, so anything else is dropped rather than rendered.
 */
const safeFaviconUrl = computed(() => {
  if (!isExternalCurrentUrl.value) return null
  const raw = state.value.pageFaviconDataUrl
  return typeof raw === 'string' && raw.startsWith('data:image/') ? raw : null
})

const titleTooltipText = computed(() => state.value.titleTooltip || state.value.title)

function t(key: string, params?: Record<string, string | number>): string {
  return translate(state.value.language, key, params)
}

function applyState(next: CompanionTitlebarState | null | undefined): void {
  if (!next) return
  state.value = {
    ...next,
    alwaysOnTop: Boolean(next.alwaysOnTop),
    currentUrl: next.currentUrl ?? '',
    gameEntry: next.gameEntry ?? 'web',
    addressBarVisible: Boolean(next.addressBarVisible),
    addressBarSearchEngine: next.addressBarSearchEngine ?? DEFAULT_ADDRESS_BAR_SEARCH_ENGINE,
    isCurrentUrlQuickSite: Boolean(next.isCurrentUrlQuickSite),
  }
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', next.theme === 'dark')
    document.documentElement.lang = getHtmlLangForLanguage(next.language)
    document.documentElement.classList.toggle('platform-mac', next.platform === 'darwin')
    document.documentElement.classList.toggle('platform-win', next.platform === 'win32')
  }
}

function sendAction(action: CompanionTitlebarAction, anchorX?: number, url?: string): void {
  window.companionTitlebar?.sendAction({
    action,
    ...(typeof anchorX === 'number' ? { anchorX } : {}),
    ...(typeof url === 'string' ? { url } : {}),
  })
}

function openAddressBar(options?: { forceOverlay?: boolean }): void {
  const narrowWindow =
    typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 380
  if (!state.value.addressBarVisible || options?.forceOverlay || narrowWindow) {
    addressBarExpanded.value = true
    void nextTick(() => {
      overlayAddressBarRef.value?.focusAndSelect()
    })
    return
  }
  inlineAddressBarRef.value?.focusAndSelect()
}

function handleAddressNavigate(url: string): void {
  addressBarExpanded.value = false
  sendAction('navigate', undefined, url)
  sendAction('focusGame')
}

function handleAddressCancel(): void {
  addressBarExpanded.value = false
  sendAction('focusGame')
}

function handleAddressFocusChange(focused: boolean): void {
  if (!focused && addressBarExpanded.value) {
    addressBarExpanded.value = false
  }
}

function openMoreMenu(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  sendAction('popupMenu', anchorX)
}

function openQuickSitesFromEvent(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement | null
  const anchorX = el ? Math.round(el.getBoundingClientRect().left) : undefined
  sendAction('popupQuickSites', anchorX)
}

function handleOverlayOpenQuickSites(anchorX: number): void {
  addressBarExpanded.value = false
  sendAction('popupQuickSites', anchorX)
}

let unsubscribeState: (() => void) | null = null
let unsubscribeMaxBtn: (() => void) | null = null
let unsubscribeFocusAddressBar: (() => void) | null = null
let receivedPushState = false
let isUnmounted = false

onMounted(() => {
  unsubscribeState =
    window.companionTitlebar?.onState?.((next) => {
      receivedPushState = true
      applyState(next)
    }) ?? null
  unsubscribeMaxBtn =
    window.companionTitlebar?.onMaxButtonState?.((btnState: CompanionTitlebarMaxButtonState) => {
      nativeMaxBtnHovered.value = Boolean(btnState?.hovered)
      nativeMaxBtnActive.value = Boolean(btnState?.active)
    }) ?? null
  unsubscribeFocusAddressBar =
    window.companionTitlebar?.onFocusAddressBar?.(() => {
      openAddressBar()
    }) ?? null
  void window.companionTitlebar
    ?.getState?.()
    .then((initial) => {
      if (!receivedPushState && !isUnmounted) {
        applyState(initial)
      }
    })
    .catch(() => {})
})

onBeforeUnmount(() => {
  isUnmounted = true
  unsubscribeState?.()
  unsubscribeState = null
  unsubscribeMaxBtn?.()
  unsubscribeMaxBtn = null
  unsubscribeFocusAddressBar?.()
  unsubscribeFocusAddressBar = null
})
</script>

<template>
  <header
    class="relative h-[34px] w-full shrink-0 top-chrome-bar titlebar-drag flex items-center justify-between gap-1 overflow-hidden select-none"
    :class="isMac ? (isMacWindowed ? 'pl-[76px] pr-2' : 'pl-2 pr-2') : 'pl-1 pr-0'"
  >
    <div class="relative flex-1 min-w-0 h-full flex items-center justify-between gap-1 overflow-hidden">
      <div
        class="flex items-center gap-0.5 min-w-0 flex-1"
        :class="addressBarExpanded ? 'invisible pointer-events-none' : ''"
      >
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

        <div class="min-w-0 h-full flex items-center gap-1.5 ml-0.5 flex-1">
          <!-- Identity slot: account colour dot on GBF-family pages, the site icon on external
               pages. Kept outside `titlebar-no-drag` so the whole cluster stays draggable. -->
          <template v-if="isExternalCurrentUrl">
            <img
              v-if="safeFaviconUrl"
              data-testid="companion-page-favicon"
              :src="safeFaviconUrl"
              alt=""
              draggable="false"
              class="w-4 h-4 rounded-[3px] object-contain shrink-0 pointer-events-none"
            />
            <Globe
              v-else
              data-testid="companion-page-favicon-fallback"
              class="w-3.5 h-3.5 text-label-tertiary shrink-0"
              :class="state.addressBarVisible && !addressBarExpanded ? 'hidden min-[380px]:block' : ''"
              :stroke-width="1.75"
            />
          </template>
          <span
            v-else
            class="w-2 h-2 rounded-full shrink-0 ring-1 ring-white/40"
            :style="{ backgroundColor: state.profileColor || '#38bdf8' }"
          />
          <template v-if="state.addressBarVisible && !addressBarExpanded">
            <!-- Wide external windows show `[icon] page title` left of the inline address bar;
                 below 640px the text yields so the address bar keeps usable width. -->
            <span
              v-if="isExternalCurrentUrl"
              data-testid="companion-window-title"
              class="hidden min-[640px]:inline truncate text-[12px] font-medium text-label-primary max-w-[180px] min-[820px]:max-w-[280px] shrink-0 mr-1"
              :title="titleTooltipText"
            >
              {{ state.title }}
            </span>
            <div
              class="hidden min-[380px]:flex flex-1 min-w-0 items-center"
              :class="isExternalCurrentUrl ? 'max-w-[460px]' : ''"
            >
              <ToolbarAddressBar
                ref="inlineAddressBarRef"
                mode="inline"
                :current-url="state.currentUrl"
                :game-entry="state.gameEntry"
                :search-engine="state.addressBarSearchEngine"
                :language="state.language"
                :platform="state.platform"
                show-quick-sites-trigger
                :show-quick-site-star="isExternalCurrentUrl"
                :is-quick-site="state.isCurrentUrlQuickSite"
                @navigate="handleAddressNavigate"
                @open-quick-sites="(x) => sendAction('popupQuickSites', x)"
                @toggle-quick-site="sendAction('toggleQuickSite')"
                @cancel="handleAddressCancel"
                @focus-change="handleAddressFocusChange"
              />
            </div>
            <button
              type="button"
              data-testid="companion-address-trigger"
              class="titlebar-no-drag flex min-[380px]:hidden w-7 h-7 rounded-lg items-center justify-center shrink-0 text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer"
              :class="TOOLBAR_BTN_SURFACE_CLASS"
              :title="t('toolbar.addressBarTriggerTip', { shortcut: addressBarShortcutLabel })"
              :aria-label="t('toolbar.addressBarTriggerTip', { shortcut: addressBarShortcutLabel })"
              @click="openAddressBar({ forceOverlay: true })"
              @contextmenu.prevent="openQuickSitesFromEvent"
            >
              <Globe class="w-3.5 h-3.5" :stroke-width="1.75" />
            </button>
          </template>
          <span
            v-else
            data-testid="companion-window-title"
            class="truncate text-[12px] font-medium"
            :class="isExternalCurrentUrl ? 'text-label-primary' : 'text-label-secondary'"
            :title="titleTooltipText"
          >
            {{ state.title }}
          </span>
        </div>
      </div>

      <div
        class="flex items-center justify-end gap-0.5 shrink-0"
        :class="addressBarExpanded ? 'invisible pointer-events-none' : ''"
      >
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
          v-if="state.alwaysOnTop"
          type="button"
          class="titlebar-no-drag flex w-7 h-7 rounded-lg items-center justify-center bg-sys-blueBg text-sys-blue border border-sky-500/20 transition-all duration-150 cursor-pointer shrink-0"
          :title="t('toolbar.alwaysOnTopTip', { shortcut: alwaysOnTopShortcutLabel })"
          :aria-label="t('toolbar.alwaysOnTopTip', { shortcut: alwaysOnTopShortcutLabel })"
          @click="sendAction('toggleAlwaysOnTop')"
        >
          <Pin class="w-3.5 h-3.5" :stroke-width="1.75" />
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
      <ToolbarAddressBar
        v-if="addressBarExpanded"
        ref="overlayAddressBarRef"
        mode="overlay"
        :current-url="state.currentUrl"
        :game-entry="state.gameEntry"
        :search-engine="state.addressBarSearchEngine"
        :language="state.language"
        :platform="state.platform"
        show-quick-sites-trigger
        :show-quick-site-star="isExternalCurrentUrl"
        :is-quick-site="state.isCurrentUrlQuickSite"
        @navigate="handleAddressNavigate"
        @open-quick-sites="handleOverlayOpenQuickSites"
        @toggle-quick-site="sendAction('toggleQuickSite')"
        @cancel="handleAddressCancel"
        @focus-change="handleAddressFocusChange"
      />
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
