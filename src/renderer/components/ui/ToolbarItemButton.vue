<script setup lang="ts">
import { computed } from 'vue'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Columns2,
  Compass,
  Contrast,
  FileCode2,
  Home,
  Link2,
  Maximize2,
  PanelTop,
  Pin,
  Puzzle,
  RefreshCw,
  Terminal,
  Volume2,
  VolumeX,
} from 'lucide-vue-next'
import type { ToolbarItemId, ToolbarVisibilityMode } from '@shared/toolbar'
import { useI18n } from '../../i18n'
import TarouDogIcon from './TarouDogIcon.vue'

const props = defineProps<{
  itemId: ToolbarItemId
  buttonSizeClass: string
  surfaceClass: string
  displayProfileName: string
  profileColor: string
  showProfilePillLabel: boolean
  isMuted: boolean
  muteVisibility: ToolbarVisibilityMode
  alwaysOnTop: boolean
  alwaysOnTopVisibility: ToolbarVisibilityMode
  alwaysOnTopShortcutLabel: string
  immersiveMode: boolean
  immersiveShortcutLabel: string
  windowOpacity: number
  topChromeExpanded: boolean
  isDevToolsOpen: boolean
  copiedUrlRecently: boolean
  userscriptsToolbarTip: string
  customExtensionsToolbarTip: string
}>()

const emit = defineEmits<{
  back: []
  reload: []
  'hard-reload': []
  'reload-menu': [event: MouseEvent]
  home: []
  companion: []
  'companion-menu': [event: MouseEvent]
  'primary-extension-panel': []
  'userscripts-menu': [event: MouseEvent]
  'custom-extensions-menu': [event: MouseEvent]
  'top-chrome-drawer': []
  'quick-sites': [event: MouseEvent]
  'copy-url': []
  'profile-menu': [event: MouseEvent]
  'window-opacity-menu': [event: MouseEvent]
  'toggle-mute': []
  'toggle-always-on-top': []
  'toggle-immersive': []
  'toggle-devtools': []
}>()

const { t } = useI18n()

const opacityPercent = computed(() => Math.round((props.windowOpacity ?? 1) * 100))
const isDimmed = computed(() => (props.windowOpacity ?? 1) < 0.995)
</script>

<template>
  <button
    v-if="itemId === 'back'"
    type="button"
    data-testid="toolbar-item-back"
    class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer shrink-0"
    :class="[buttonSizeClass, surfaceClass]"
    :title="t('toolbar.back')"
    @click="emit('back')"
  >
    <ArrowLeft class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>

  <button
    v-else-if="itemId === 'reload'"
    type="button"
    data-testid="toolbar-item-reload"
    class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer shrink-0"
    :class="[buttonSizeClass, surfaceClass]"
    :title="t('toolbar.reloadTipWithHard')"
    :aria-label="t('toolbar.reload')"
    @click="$event.shiftKey ? emit('hard-reload') : emit('reload')"
    @contextmenu.prevent="emit('reload-menu', $event)"
  >
    <RefreshCw class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>

  <button
    v-else-if="itemId === 'home'"
    type="button"
    data-testid="toolbar-item-home"
    class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-label-primary transition-all duration-150 cursor-pointer shrink-0"
    :class="[buttonSizeClass, surfaceClass]"
    :title="t('toolbar.home')"
    @click="emit('home')"
  >
    <Home class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>

  <button
    v-else-if="itemId === 'companion'"
    type="button"
    data-testid="toolbar-item-companion"
    class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-blue transition-all duration-150 cursor-pointer shrink-0"
    :class="[buttonSizeClass, surfaceClass]"
    :title="t('toolbar.companion')"
    @click="emit('companion')"
    @contextmenu.prevent="emit('companion-menu', $event)"
  >
    <Columns2 class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>

  <button
    v-else-if="itemId === 'primaryExtensionPanel'"
    type="button"
    data-testid="toolbar-item-primaryExtensionPanel"
    class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-blue transition-all duration-150 cursor-pointer shrink-0"
    :class="[buttonSizeClass, surfaceClass]"
    :title="t('tabs.openWindowPanel')"
    :aria-label="t('tabs.openWindowPanel')"
    @click="emit('primary-extension-panel')"
  >
    <TarouDogIcon class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>

  <button
    v-else-if="itemId === 'userscripts'"
    type="button"
    data-testid="toolbar-item-userscripts"
    class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-amber transition-all duration-150 cursor-pointer shrink-0"
    :class="[buttonSizeClass, surfaceClass]"
    :title="userscriptsToolbarTip"
    :aria-label="t('toolbar.userscriptsMenuLabel')"
    @click="emit('userscripts-menu', $event)"
  >
    <FileCode2 class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>

  <button
    v-else-if="itemId === 'customExtensions'"
    type="button"
    data-testid="toolbar-item-customExtensions"
    class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-blue transition-all duration-150 cursor-pointer shrink-0"
    :class="[buttonSizeClass, surfaceClass]"
    :title="customExtensionsToolbarTip"
    :aria-label="t('toolbar.customExtensionsMenuLabel')"
    @click="emit('custom-extensions-menu', $event)"
  >
    <Puzzle class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>

  <button
    v-else-if="itemId === 'topChromeDrawer'"
    type="button"
    data-testid="toolbar-item-topChromeDrawer"
    class="titlebar-no-drag rounded-lg flex items-center justify-center transition-all duration-150 cursor-pointer shrink-0"
    :class="[
      buttonSizeClass,
      topChromeExpanded
        ? 'bg-sys-blueBg text-sys-blue border border-sky-500/20'
        : `text-label-secondary hover:text-label-primary ${surfaceClass}`,
    ]"
    :title="t('toolbar.topChromeDrawerTip')"
    :aria-label="t('toolbar.topChromeDrawerTip')"
    @click="emit('top-chrome-drawer')"
  >
    <PanelTop class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>

  <button
    v-else-if="itemId === 'quickSites'"
    type="button"
    data-testid="toolbar-item-quickSites"
    class="titlebar-no-drag rounded-lg flex items-center justify-center text-label-secondary hover:text-sys-blue transition-all duration-150 cursor-pointer shrink-0"
    :class="[buttonSizeClass, surfaceClass]"
    :title="t('toolbar.quickSitesBtnTip')"
    :aria-label="t('toolbar.quickSitesBtnTip')"
    @click="emit('quick-sites', $event)"
  >
    <Compass class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>

  <button
    v-else-if="itemId === 'copyUrl'"
    type="button"
    data-testid="toolbar-item-copyUrl"
    class="titlebar-no-drag rounded-lg flex items-center justify-center transition-all duration-150 cursor-pointer shrink-0"
    :class="[
      buttonSizeClass,
      copiedUrlRecently
        ? 'bg-emerald-500/15 text-sys-green border border-emerald-500/30'
        : `text-label-secondary hover:text-label-primary ${surfaceClass}`,
    ]"
    :title="copiedUrlRecently ? t('menus.toolbar.copiedCurrentUrlToast') : t('toolbar.copyUrlBtnTip')"
    :aria-label="t('toolbar.copyUrlBtnTip')"
    @click="emit('copy-url')"
  >
    <Check v-if="copiedUrlRecently" class="w-3.5 h-3.5" :stroke-width="2" />
    <Link2 v-else class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>

  <template v-else-if="itemId === 'profile'">
    <button
      type="button"
      data-testid="toolbar-profile-dot"
      class="titlebar-no-drag rounded-lg items-center justify-center transition-all duration-150 cursor-pointer shrink-0"
      :class="[
        showProfilePillLabel
          ? 'hidden min-[360px]:flex min-[520px]:hidden w-6 h-6 min-[420px]:w-7 min-[420px]:h-7'
          : 'hidden min-[360px]:flex w-6 h-6 min-[420px]:w-7 min-[420px]:h-7',
        surfaceClass,
      ]"
      :title="t('toolbar.profileTitle', { name: displayProfileName })"
      :aria-label="t('toolbar.profileTitle', { name: displayProfileName })"
      @click="emit('profile-menu', $event)"
    >
      <span
        class="w-2.5 h-2.5 rounded-full shrink-0 ring-2 ring-black/10 dark:ring-white/25"
        :style="{ backgroundColor: profileColor || '#38bdf8' }"
      />
    </button>

    <button
      v-if="showProfilePillLabel"
      type="button"
      data-testid="toolbar-profile-pill"
      class="titlebar-no-drag liquid-pill h-6 px-2.5 rounded-full text-label-primary hover:opacity-90 hidden min-[520px]:flex items-center justify-center gap-1.5 text-[11.5px] transition-all active:scale-[0.98] cursor-pointer min-w-0 max-w-[112px] shrink-0"
      :title="t('toolbar.profileTitle', { name: displayProfileName })"
      @click="emit('profile-menu', $event)"
    >
      <span
        class="w-2 h-2 rounded-full shrink-0 ring-1 ring-white/40"
        :style="{ backgroundColor: profileColor || '#38bdf8' }"
      />
      <span class="truncate font-medium">{{ displayProfileName }}</span>
      <ChevronDown class="w-3 h-3 text-label-tertiary shrink-0" />
    </button>
  </template>

  <button
    v-else-if="itemId === 'windowOpacity'"
    type="button"
    data-testid="toolbar-item-windowOpacity"
    class="titlebar-no-drag rounded-lg flex items-center justify-center active:scale-95 transition-all cursor-pointer shrink-0"
    :class="[
      buttonSizeClass,
      isDimmed
        ? 'bg-sys-blueBg text-sys-blue border border-sky-500/20'
        : `text-label-secondary hover:text-label-primary ${surfaceClass}`,
    ]"
    :title="t('toolbar.windowOpacityBtnTip', { percent: opacityPercent })"
    :aria-label="t('toolbar.windowOpacityBtnTip', { percent: opacityPercent })"
    @click="emit('window-opacity-menu', $event)"
  >
    <Contrast class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>

  <button
    v-else-if="itemId === 'mute'"
    type="button"
    data-testid="toolbar-item-mute"
    class="titlebar-no-drag flex rounded-lg items-center justify-center active:scale-95 transition-all cursor-pointer shrink-0"
    :class="[
      buttonSizeClass,
      isMuted
        ? 'bg-sys-amberBg text-sys-amber border border-amber-500/20'
        : `text-label-secondary hover:text-label-primary ${surfaceClass}`,
    ]"
    :title="isMuted ? t('toolbar.mutedTip') : t('toolbar.unmutedTip')"
    :aria-label="isMuted ? t('toolbar.mutedTip') : t('toolbar.unmutedTip')"
    :aria-pressed="isMuted"
    @click="emit('toggle-mute')"
  >
    <VolumeX v-if="isMuted" class="w-3.5 h-3.5" :stroke-width="1.75" />
    <Volume2 v-else class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>

  <button
    v-else-if="itemId === 'alwaysOnTop'"
    type="button"
    data-testid="toolbar-item-alwaysOnTop"
    class="titlebar-no-drag rounded-lg items-center justify-center active:scale-95 transition-all cursor-pointer shrink-0"
    :class="[
      buttonSizeClass,
      alwaysOnTopVisibility === 'when-active' ? 'hidden min-[320px]:flex' : 'flex',
      alwaysOnTop
        ? 'bg-sys-blueBg text-sys-blue border border-sky-500/20'
        : `text-label-secondary hover:text-sys-blue ${surfaceClass}`,
    ]"
    :title="
      alwaysOnTop
        ? t('toolbar.alwaysOnTopTip', { shortcut: alwaysOnTopShortcutLabel })
        : t('toolbar.pinWindowTip', { shortcut: alwaysOnTopShortcutLabel })
    "
    :aria-label="
      alwaysOnTop
        ? t('toolbar.alwaysOnTopTip', { shortcut: alwaysOnTopShortcutLabel })
        : t('toolbar.pinWindowTip', { shortcut: alwaysOnTopShortcutLabel })
    "
    :aria-pressed="alwaysOnTop"
    @click="emit('toggle-always-on-top')"
  >
    <Pin class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>

  <button
    v-else-if="itemId === 'immersive'"
    type="button"
    data-testid="toolbar-item-immersive"
    class="titlebar-no-drag rounded-lg flex items-center justify-center active:scale-95 transition-all cursor-pointer shrink-0"
    :class="[
      buttonSizeClass,
      immersiveMode
        ? 'bg-sys-blueBg text-sys-blue border border-sky-500/20'
        : `text-label-secondary hover:text-label-primary ${surfaceClass}`,
    ]"
    :title="t('toolbar.immersiveBtnTip', { shortcut: immersiveShortcutLabel })"
    :aria-label="t('toolbar.immersiveBtnTip', { shortcut: immersiveShortcutLabel })"
    :aria-pressed="immersiveMode"
    @click="emit('toggle-immersive')"
  >
    <Maximize2 class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>

  <button
    v-else-if="itemId === 'devtools'"
    type="button"
    data-testid="toolbar-item-devtools"
    class="titlebar-no-drag rounded-lg flex items-center justify-center active:scale-95 transition-all cursor-pointer shrink-0"
    :class="[
      buttonSizeClass,
      isDevToolsOpen
        ? 'bg-sys-blueBg text-sys-blue border border-sky-500/20'
        : `text-label-secondary hover:text-label-primary ${surfaceClass}`,
    ]"
    :title="t('toolbar.devtoolsTip')"
    :aria-label="t('toolbar.devtoolsTip')"
    :aria-pressed="isDevToolsOpen"
    @click="emit('toggle-devtools')"
  >
    <Terminal class="w-3.5 h-3.5" :stroke-width="1.75" />
  </button>
</template>
