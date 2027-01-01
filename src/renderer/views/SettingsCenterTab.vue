<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type Component,
} from 'vue'
import {
  Database,
  FlaskConical,
  Github,
  LayoutGrid,
  MessageSquare,
  Minus,
  MousePointerClick,
  Palette,
  Plus,
  Sparkles,
  Volume2,
} from 'lucide-vue-next'
import {
  clampPanelFontScale,
  DEFAULT_PANEL_FONT_SCALE,
  DEFAULT_PROFILE_NAME,
  getGameEntryUrl,
  MAX_PANEL_FONT_SCALE,
  MIN_PANEL_FONT_SCALE,
  PANEL_FONT_SCALE_STEP,
  type AppLanguage,
  type AppTheme,
  type ExperimentalSectionId,
  type GameEntryId,
  type GreeTouchEmulationMode,
  type HomePageMode,
  type ProfileInfo,
  type ToolPanelAttachmentMode,
} from '@shared/types'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import { useGlassTabBar } from '../composables/useGlassTabBar'
import { useSectionFocusFlash } from '../composables/useSectionFocusFlash'
import {
  buildQuickSearchIndex,
  type QuickSearchActionId,
  type QuickSearchItem,
  type SettingsSectionAnchor,
} from '../lib/settingsSearchIndex'
import BrandLogo from '../components/ui/BrandLogo.vue'
import QuickSearchBox from '../components/ui/QuickSearchBox.vue'
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiConfirmAction from '../components/ui/UiConfirmAction.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../components/ui/UiSegmentedControl.vue'
import UiToggleSwitch from '../components/ui/UiToggleSwitch.vue'
import DataBackupCard from './settings/DataBackupCard.vue'
import CustomExtensionsCard from './settings/CustomExtensionsCard.vue'
import ExtensionNotificationsCard from './settings/ExtensionNotificationsCard.vue'
import FeedbackCard from './settings/FeedbackCard.vue'
import HeroUpdateBanner from './settings/HeroUpdateBanner.vue'
import OverlayCompatCard from './settings/OverlayCompatCard.vue'
import UpdateCard from './settings/UpdateCard.vue'
import UserscriptsCard from './settings/UserscriptsCard.vue'
import WindowBehaviorCard from './settings/WindowBehaviorCard.vue'

const TopToolbarEditorModal = defineAsyncComponent(
  () => import('./settings/TopToolbarEditorModal.vue'),
)

type SettingsSubTab = 'general' | 'extensions' | 'maintenance'

const SECTION_TO_SUBTAB: Record<ExperimentalSectionId, SettingsSubTab> = {
  immersive: 'general',
  companion: 'general',
  quickSites: 'general',
  topToolbar: 'general',
  userscripts: 'extensions',
  extensions: 'extensions',
  update: 'maintenance',
}

const store = useShellStore()
const { t } = useI18n()

const activeSubTab = ref<SettingsSubTab>(
  store.pendingExperimentalSection ? SECTION_TO_SUBTAB[store.pendingExperimentalSection] : 'general',
)
const topBarOptionsExpandTrigger = ref(0)
const immersiveExpandTrigger = ref(0)
const companionExpandTrigger = ref(0)
const topToolbarEditorOpen = ref(false)

function handleTopToolbarNavigateHost(
  itemId: 'primaryExtensionPanel' | 'userscripts' | 'customExtensions',
): void {
  topToolbarEditorOpen.value = false
  if (itemId === 'primaryExtensionPanel') {
    store.setActiveTab('tarou')
    return
  }
  void focusSettingsSection({
    subTab: 'extensions',
    anchor: itemId === 'userscripts' ? 'userscripts' : 'extensions',
  })
}

const hasActiveExperimentalFeatures = computed(
  () =>
    store.userscriptStatus.masterEnabled ||
    store.customExtensionsStatus.masterEnabled ||
    store.layout.skipRaidAnimCss,
)

const updateSubTabDot = computed<'green' | 'blue' | undefined>(() => {
  const phase = store.updateState.phase
  if (phase === 'downloaded') return 'green'
  if (phase === 'available' || phase === 'downloading') return 'blue'
  return undefined
})

const subTabOptions = computed<
  ReadonlyArray<{
    value: SettingsSubTab
    label: string
    icon: Component
    dot?: 'blue' | 'green' | 'amber'
  }>
>(() => [
  { value: 'general', label: t('settings.subTabs.general'), icon: LayoutGrid },
  {
    value: 'extensions',
    label: t('settings.subTabs.extensions'),
    icon: FlaskConical,
    dot: hasActiveExperimentalFeatures.value ? 'amber' : undefined,
  },
  {
    value: 'maintenance',
    label: t('settings.subTabs.maintenance'),
    icon: Database,
    dot: updateSubTabDot.value,
  },
])
const scrollContainerRef = ref<HTMLElement | null>(null)
const heroUnitRef = ref<HTMLElement | null>(null)
const subTabStickyRef = ref<HTMLElement | null>(null)
const quickSearchRef = ref<InstanceType<typeof QuickSearchBox> | null>(null)

const isMac = computed(() => store.appMeta.platform === 'darwin')
const isEngineConnected = computed(() => store.engineInfo.mode !== 'unavailable')

function displaySearchProfileName(profile: ProfileInfo): string {
  if (profile.isDefault && profile.name === DEFAULT_PROFILE_NAME) {
    return t('common.defaultAccount')
  }
  return profile.name
}

const quickSearchItems = computed(() =>
  buildQuickSearchIndex({
    t,
    profiles: store.profiles,
    currentProfileId: store.layout.profileId,
    isMac: isMac.value,
    isWindows: store.appMeta.platform === 'win32',
    isGreeEntry: isGreeEntry.value,
    engineConnected: isEngineConnected.value,
    language: store.appSettings.language,
    displayProfileName: displaySearchProfileName,
  }),
)

function focusQuickSearchFromShortcut(): void {
  const container = scrollContainerRef.value
  if (container && container.scrollTop > 0) {
    container.scrollTop = 0
  }
  void nextTick(() => {
    quickSearchRef.value?.focusAndSelect()
  })
}

const windowBehaviorSectionRef = ref<HTMLElement | null>(null)
const { flash: flashSection } = useSectionFocusFlash()
let focusRequestSeq = 0

function resolveSettingsTarget(
  anchor: SettingsSectionAnchor | 'quickSites',
): HTMLElement | null {
  const root = scrollContainerRef.value
  if (!root) return null
  if (anchor === 'quickSites') {
    return windowBehaviorSectionRef.value
  }
  const matched = root.querySelector<HTMLElement>(`[data-settings-section="${anchor}"]`)
  if (matched) return matched
  if (anchor === 'immersive' || anchor === 'companion' || anchor === 'topToolbar') {
    return windowBehaviorSectionRef.value
  }
  return null
}

async function focusSettingsSection(options: {
  subTab: SettingsSubTab
  anchor: SettingsSectionAnchor | 'quickSites'
  block?: 'start' | 'center'
  flash?: boolean
  openTopToolbarEditor?: boolean
}): Promise<boolean> {
  const seq = ++focusRequestSeq
  const needsSubTabSwitch = activeSubTab.value !== options.subTab
  activeSubTab.value = options.subTab
  if (options.openTopToolbarEditor) {
    topToolbarEditorOpen.value = true
  }
  const expandHandler =
    options.anchor === 'quickSites' ? undefined : anchorExpandHandlers[options.anchor]
  if (expandHandler) {
    if (needsSubTabSwitch) {
      // Wait for the target sub-tab card to mount so its prop watcher observes the trigger increment.
      await nextTick()
      if (seq !== focusRequestSeq) return false
    }
    expandHandler()
  }
  await nextTick()
  if (seq !== focusRequestSeq) return false
  const target = resolveSettingsTarget(options.anchor)
  if (!target) return false
  target.scrollIntoView?.({ behavior: 'smooth', block: options.block ?? 'center' })
  if (options.flash !== false) {
    flashSection(target)
  }
  return true
}

const quickSearchActionHandlers: Record<QuickSearchActionId, () => void> = {
  'toggle-theme': () => void store.toggleTheme(),
  'open-companion': () => void store.openCompanionUrl(),
  'open-top-bar-bookmarks': () => void store.openBookmarkManager('top-bar'),
  'run-healthcheck': () => store.requestNetworkHealthCheck(),
  'clear-ram-cache': () => {
    store.setActiveTab('accelerator')
    void store.clearEngineCache(true)
  },
  'reopen-onboarding': () => void store.completeOnboarding(false),
}

const anchorExpandHandlers: Partial<Record<SettingsSectionAnchor, () => void>> = {
  'top-bar': () => {
    topBarOptionsExpandTrigger.value += 1
  },
  immersive: () => {
    immersiveExpandTrigger.value += 1
  },
  companion: () => {
    companionExpandTrigger.value += 1
  },
}

function openFeedbackSection(): void {
  void focusSettingsSection({
    subTab: 'maintenance',
    anchor: 'feedback',
  })
}

function handleQuickSearchSelect(item: QuickSearchItem): void {
  if (item.kind === 'profile') {
    void store.switchProfile(item.profileId)
    return
  }
  if (item.kind === 'action') {
    quickSearchActionHandlers[item.actionId]()
    return
  }
  if (item.tab !== 'experimental') {
    store.setActiveTab(item.tab)
    return
  }
  void focusSettingsSection({
    subTab: item.subTab,
    anchor: item.sectionAnchor,
    openTopToolbarEditor: item.sectionAnchor === 'topToolbar',
  })
}

function getSubTabStickyThreshold(): number | null {
  const container = scrollContainerRef.value
  const hero = heroUnitRef.value
  const stickyWrapper = subTabStickyRef.value
  if (!container || !hero || !stickyWrapper) return null
  const stickyStyle = getComputedStyle(stickyWrapper)
  if (stickyStyle.position !== 'sticky') return null
  const stickyTop = Number.parseFloat(stickyStyle.top)
  if (!Number.isFinite(stickyTop)) return null
  const containerStyle = getComputedStyle(container)
  const rowGap = Number.parseFloat(containerStyle.rowGap)
  const safeRowGap = Number.isFinite(rowGap) ? rowGap : 0
  return Math.max(0, hero.offsetHeight + safeRowGap - stickyTop)
}

function onSelectSubTab(next: SettingsSubTab): void {
  if (next === activeSubTab.value) return
  focusRequestSeq += 1
  const container = scrollContainerRef.value
  const prevThreshold = getSubTabStickyThreshold()
  const wasStuck =
    container !== null &&
    prevThreshold !== null &&
    prevThreshold > 0 &&
    container.scrollTop >= prevThreshold - 1
  activeSubTab.value = next
  if (wasStuck && container) {
    void nextTick().then(() => {
      if (activeSubTab.value !== next) return
      const nextThreshold = getSubTabStickyThreshold()
      if (nextThreshold !== null) {
        container.scrollTop = Math.round(nextThreshold)
      }
    })
  }
}

const {
  navRef: subTabNavRef,
  indicator: subTabIndicator,
  setButtonRef: setSubTabButtonRef,
  onNavPointerMove: onSubTabNavPointerMove,
  onNavPointerLeave: onSubTabNavPointerLeave,
  handleTablistKeydown: handleSubTabKeydown,
} = useGlassTabBar<SettingsSubTab>({
  activeId: activeSubTab,
  animateDeps: [
    () => store.appSettings.language,
    () => store.appSettings.panelFontScale,
    hasActiveExperimentalFeatures,
    updateSubTabDot,
  ],
})

const panelFontScale = computed(() => clampPanelFontScale(store.appSettings.panelFontScale))
const panelFontScalePercent = computed(() => Math.round(panelFontScale.value * 100))
const panelFontScaleControlRef = ref<HTMLElement | null>(null)
const panelFontScaleResetRef = ref<HTMLButtonElement | null>(null)

function getControlCenterY(control: HTMLElement): number {
  const rect = control.getBoundingClientRect()
  return rect.top + rect.height / 2
}

function applyPanelFontScaleAnchored(targetScale: number): void {
  const nextScale = clampPanelFontScale(targetScale)
  if (nextScale === panelFontScale.value) return
  const container = scrollContainerRef.value
  const control = panelFontScaleControlRef.value
  const beforeCenterY = container && control ? getControlCenterY(control) : null
  void store.setPanelFontScale(nextScale)
  if (beforeCenterY === null || !container || !control) return
  void nextTick().then(() => {
    const afterCenterY = getControlCenterY(control)
    const delta = afterCenterY - beforeCenterY
    if (Number.isFinite(delta) && Math.abs(delta) >= 0.5) {
      container.scrollTop = Math.max(0, container.scrollTop + delta)
    }
  })
}

function stepPanelFontScale(direction: 1 | -1): void {
  applyPanelFontScaleAnchored(panelFontScale.value + direction * PANEL_FONT_SCALE_STEP)
}

function resetPanelFontScale(): void {
  applyPanelFontScaleAnchored(DEFAULT_PANEL_FONT_SCALE)
}

function onPanelFontScaleKeydown(event: KeyboardEvent): void {
  let nextTarget: number | null = null
  if (
    event.key === 'ArrowRight' ||
    event.key === 'ArrowUp' ||
    event.key === '+' ||
    event.key === '='
  ) {
    event.preventDefault()
    nextTarget = clampPanelFontScale(panelFontScale.value + PANEL_FONT_SCALE_STEP)
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown' || event.key === '-') {
    event.preventDefault()
    nextTarget = clampPanelFontScale(panelFontScale.value - PANEL_FONT_SCALE_STEP)
  } else if (event.key === '0') {
    event.preventDefault()
    nextTarget = DEFAULT_PANEL_FONT_SCALE
  } else {
    return
  }
  const activeEl = typeof document !== 'undefined' ? document.activeElement : null
  const willDisableFocusedButton =
    (nextTarget <= MIN_PANEL_FONT_SCALE &&
      activeEl instanceof HTMLButtonElement &&
      activeEl.dataset.testid === 'panel-font-scale-dec') ||
    (nextTarget >= MAX_PANEL_FONT_SCALE &&
      activeEl instanceof HTMLButtonElement &&
      activeEl.dataset.testid === 'panel-font-scale-inc')
  if (willDisableFocusedButton) {
    panelFontScaleResetRef.value?.focus()
  }
  applyPanelFontScaleAnchored(nextTarget)
}

const LANGUAGE_OPTIONS: ReadonlyArray<{ value: AppLanguage; label: string }> = [
  { value: 'zh', label: '简中' },
  { value: 'ja', label: '日本語' },
  { value: 'en', label: 'EN' },
]

const homePageOptions = computed<
  ReadonlyArray<{ value: HomePageMode; label: string }>
>(() => [
  { value: 'top', label: t('settings.appearance.homeTop') },
  { value: 'mypage', label: t('settings.appearance.homeMypage') },
  { value: 'custom', label: t('settings.appearance.homeCustom') },
])

const homeCustomPlaceholder = computed(() =>
  getGameEntryUrl(store.appSettings.gameEntry, '#mypage'),
)

const themeOptions = computed<ReadonlyArray<{ value: AppTheme; label: string }>>(() => [
  { value: 'dark', label: t('settings.appearance.themeDark') },
  { value: 'light', label: t('settings.appearance.themeLight') },
])

const gameEntryOptions = computed<ReadonlyArray<{ value: GameEntryId; label: string }>>(() => [
  { value: 'web', label: t('settings.window.gameEntryShortWeb') },
  { value: 'steam', label: t('settings.window.gameEntryShortSteam') },
  { value: 'gree', label: t('settings.window.gameEntryShortGree') },
])

const toolPanelAttachmentOptions = computed<
  ReadonlyArray<{ value: ToolPanelAttachmentMode; label: string }>
>(() => [
  { value: 'detached', label: t('settings.window.attachmentDetached') },
  { value: 'inline', label: t('settings.window.attachmentInline') },
])

const pendingAnimRiskConfirm = ref(false)

/** The GREE touch emulation only exists for the mobile SP entry, so hide it elsewhere. */
const isGreeEntry = computed(() => store.layout.gameEntry === 'gree')

const greeTouchOptions = computed<
  ReadonlyArray<{ value: GreeTouchEmulationMode; label: string }>
>(() => [
  { value: 'off', label: t('settings.greeTouch.modeOff') },
  { value: 'auto', label: t('settings.greeTouch.modeAuto') },
  { value: 'always', label: t('settings.greeTouch.modeAlways') },
])

const greeTouchInsetTone = computed<'emerald' | 'sky' | 'amber'>(() => {
  if (store.layout.greeTouchEmulation === 'auto') return 'sky'
  if (store.layout.greeTouchEmulation === 'always') return 'amber'
  return 'emerald'
})

const greeTouchNoteKey = computed(() => {
  if (store.layout.greeTouchEmulation === 'auto') return 'settings.greeTouch.autoNote'
  if (store.layout.greeTouchEmulation === 'always') return 'settings.greeTouch.alwaysNote'
  return 'settings.greeTouch.offNote'
})

function onGreeTouchModeChange(nextMode: string): void {
  void store.setGreeTouchEmulation(nextMode as GreeTouchEmulationMode)
}

function onSkipRaidAnimSwitch(nextChecked: boolean): void {
  if (nextChecked) {
    pendingAnimRiskConfirm.value = true
    return
  }
  pendingAnimRiskConfirm.value = false
  void store.setSkipRaidAnimCss(false)
}

async function confirmEnableSkipRaidAnim(): Promise<void> {
  pendingAnimRiskConfirm.value = false
  await store.setSkipRaidAnimCss(true)
}

function cancelEnableSkipRaidAnim(): void {
  pendingAnimRiskConfirm.value = false
}

async function scrollToPendingSection(): Promise<void> {
  const section = store.pendingExperimentalSection
  if (!section) return
  store.consumePendingExperimentalSection()
  const isInlineHighlight =
    section === 'immersive' || section === 'companion' || section === 'topToolbar'
  await focusSettingsSection({
    subTab: SECTION_TO_SUBTAB[section],
    anchor: section,
    block: isInlineHighlight ? 'center' : 'start',
    flash: isInlineHighlight,
    openTopToolbarEditor: section === 'topToolbar',
  })
}

onMounted(() => {
  void scrollToPendingSection()
  if (store.consumePendingSettingsSearch()) {
    focusQuickSearchFromShortcut()
  }
})

onBeforeUnmount(() => {
  focusRequestSeq += 1
})

watch(
  () => store.pendingSettingsSearchFocus,
  (pending) => {
    if (pending && store.consumePendingSettingsSearch()) {
      focusQuickSearchFromShortcut()
    }
  },
)

watch(
  () => store.pendingExperimentalSection,
  (section) => {
    if (section) {
      void scrollToPendingSection()
    }
  },
)
</script>

<template>
  <div class="relative h-full overflow-hidden">
  <div
    ref="scrollContainerRef"
    class="panel-scroll panel-scroll-with-subtabs h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-fs-12"
  >
    <!-- Upper header unit: Brand Hero + conditional update notice -->
    <div ref="heroUnitRef" class="flex flex-col gap-4 pt-[52px] shrink-0">
      <!-- Brand Hero (always visible on first screen) -->
      <div class="flex items-center gap-3 pt-0.5">
        <BrandLogo
          class="w-10 h-10 shrink-0 drop-shadow-[0_4px_12px_rgba(251,114,153,0.4)] dark:drop-shadow-[0_4px_12px_rgba(56,189,248,0.35)]"
        />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="text-fs-15 font-bold text-label-primary tracking-tight leading-tight">
              {{ store.appMeta.shortName }}
            </span>
            <UiBadge variant="neutral" mono>v{{ store.appMeta.version }}</UiBadge>
            <button
              type="button"
              class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-fs-11 font-medium leading-tight border border-hairline bg-surface-active text-label-secondary hover:text-label-primary hover:bg-slate-500/12 active:scale-95 transition-all cursor-pointer shrink-0 select-none"
              :title="t('settings.about.openRepoTip', { url: store.appMeta.repoUrl })"
              @click="store.openAppRepo()"
            >
              <Github class="w-3 h-3 shrink-0" />
              <span>{{ t('settings.about.openRepo') }}</span>
            </button>
            <button
              type="button"
              data-testid="hero-feedback-btn"
              class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-fs-11 font-medium leading-tight border border-hairline bg-surface-active text-label-secondary hover:text-label-primary hover:bg-slate-500/12 active:scale-95 transition-all cursor-pointer shrink-0 select-none"
              :title="t('settings.about.feedbackTip')"
              @click="openFeedbackSection()"
            >
              <MessageSquare class="w-3 h-3 shrink-0" />
              <span>{{ t('settings.about.feedback') }}</span>
            </button>
          </div>
          <p class="text-fs-12 text-label-tertiary mt-0.5 truncate" :title="t('settings.about.tagline')">
            {{ t('settings.about.tagline') }}
          </p>
        </div>
      </div>

      <HeroUpdateBanner v-if="activeSubTab !== 'maintenance'" />

      <QuickSearchBox
        ref="quickSearchRef"
        :items="quickSearchItems"
        :is-mac="isMac"
        @select="handleQuickSearchSelect"
      />
    </div>

    <!-- Settings Section Tab Bar (sticks below floating top nav-glass bar once scrolled) -->
    <div
      ref="subTabStickyRef"
      data-testid="settings-subtabs-sticky"
      class="panel-sticky-subtabs z-20 shrink-0 pointer-events-none"
    >
      <nav
        ref="subTabNavRef"
        role="tablist"
        :aria-label="t('settings.subTabs.tablistLabel')"
        data-testid="settings-subtabs"
        class="nav-glass nav-specular pointer-events-auto shrink-0 w-fit max-w-full rounded-full p-0.5 flex items-center gap-0.5 overflow-hidden cursor-default select-none"
        @pointermove="onSubTabNavPointerMove"
        @pointerleave="onSubTabNavPointerLeave"
        @keydown="
          handleSubTabKeydown(
            $event,
            subTabOptions.map((tab) => tab.value),
            onSelectSubTab,
          )
        "
      >
        <div
          v-if="subTabIndicator.ready"
          class="glass-float absolute top-0.5 bottom-0.5 left-0 rounded-full pointer-events-none z-0"
          :class="
            subTabIndicator.animate
              ? 'transition-[transform,width] duration-[240ms] ease-liquid'
              : ''
          "
          :style="{
            width: `${subTabIndicator.width}px`,
            transform: `translate3d(${subTabIndicator.x}px, 0, 0)`,
          }"
          aria-hidden="true"
        />
        <button
          v-for="tab in subTabOptions"
          :key="tab.value"
          :ref="(el) => setSubTabButtonRef(tab.value, el)"
          type="button"
          role="tab"
          :title="tab.label"
          :aria-selected="activeSubTab === tab.value"
          :tabindex="activeSubTab === tab.value ? 0 : -1"
          class="relative z-10 min-h-7 py-1 px-2.5 rounded-full text-fs-subtab transition-colors duration-150 cursor-pointer flex items-center justify-center gap-1 min-w-0 select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
          :class="
            activeSubTab === tab.value
              ? 'text-sys-blue font-bold'
              : 'text-label-secondary hover:text-label-primary hover:bg-slate-500/10 font-medium'
          "
          @click="onSelectSubTab(tab.value)"
        >
          <component
            :is="tab.icon"
            class="w-3.5 h-3.5 shrink-0"
            :stroke-width="activeSubTab === tab.value ? 2.1 : 1.85"
          />
          <span class="truncate leading-none">{{ tab.label }}</span>
          <span
            v-if="tab.dot"
            class="w-1.5 h-1.5 rounded-full shrink-0"
            :class="
              tab.dot === 'green'
                ? 'bg-emerald-500'
                : tab.dot === 'amber'
                  ? 'bg-amber-500'
                  : 'bg-sky-500'
            "
            aria-hidden="true"
          />
        </button>
      </nav>
    </div>

    <!-- Sub-tab 1: General -->
    <div v-if="activeSubTab === 'general'" key="general" class="flex flex-col gap-4 animate-tab-in">
      <!-- Appearance Theme & Language Card -->
      <UiCard data-settings-section="appearance" class="scroll-mt-2">
        <UiCardHeader :title="t('settings.appearance.title')">
          <template #icon><Palette class="w-4 h-4 text-sys-blue" /></template>
        </UiCardHeader>

        <div class="flex flex-col text-fs-12">
          <div class="py-2.5 pt-0.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
              t('settings.appearance.themeLabel')
            }}</span>
            <UiSegmentedControl
              class="max-w-full ml-auto"
              size="xs"
              :model-value="store.appSettings.theme"
              :options="themeOptions"
              @update:model-value="(val, ev) => store.setTheme(val as AppTheme, ev)"
            />
          </div>
          <div class="py-2.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
              t('settings.appearance.languageLabel')
            }}</span>
            <UiSegmentedControl
              class="max-w-full ml-auto"
              size="xs"
              :model-value="store.appSettings.language"
              :options="LANGUAGE_OPTIONS"
              @update:model-value="store.setLanguage($event as AppLanguage)"
            />
          </div>
          <div
            data-testid="panel-font-scale-row"
            class="py-2.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
            :title="t('settings.appearance.panelFontScaleHint')"
          >
            <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
              t('settings.appearance.panelFontScaleLabel')
            }}</span>
            <div
              ref="panelFontScaleControlRef"
              class="ui-field inline-flex items-center gap-0.5 rounded-xl p-0.5 ml-auto shrink-0"
              @keydown="onPanelFontScaleKeydown"
            >
              <button
                type="button"
                data-testid="panel-font-scale-dec"
                class="w-6 h-6 shrink-0 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
                :disabled="panelFontScale <= MIN_PANEL_FONT_SCALE"
                :title="t('settings.appearance.panelFontScaleDecrease')"
                :aria-label="t('settings.appearance.panelFontScaleDecrease')"
                @click="stepPanelFontScale(-1)"
              >
                <Minus class="w-3 h-3" />
              </button>
              <button
                ref="panelFontScaleResetRef"
                type="button"
                data-testid="panel-font-scale-reset"
                class="w-[64px] shrink-0 px-1 min-h-6 py-0.5 rounded-lg text-center text-label-primary hover:bg-slate-500/10 font-mono tnum font-semibold cursor-pointer"
                :title="t('settings.appearance.panelFontScaleResetTip', { percent: panelFontScalePercent })"
                @click="resetPanelFontScale"
              >
                {{ panelFontScalePercent }}%
              </button>
              <button
                type="button"
                data-testid="panel-font-scale-inc"
                class="w-6 h-6 shrink-0 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
                :disabled="panelFontScale >= MAX_PANEL_FONT_SCALE"
                :title="t('settings.appearance.panelFontScaleIncrease')"
                :aria-label="t('settings.appearance.panelFontScaleIncrease')"
                @click="stepPanelFontScale(1)"
              >
                <Plus class="w-3 h-3" />
              </button>
            </div>
          </div>
          <div
            class="py-2.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
            :title="t('settings.window.attachmentHint')"
          >
            <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
              t('settings.window.toolPanelAttachment')
            }}</span>
            <UiSegmentedControl
              class="max-w-full ml-auto"
              size="xs"
              :model-value="store.appSettings.toolPanelAttachment"
              :options="toolPanelAttachmentOptions"
              @update:model-value="
                store.patchWindowSettings({ toolPanelAttachment: $event as ToolPanelAttachmentMode })
              "
            />
          </div>
          <div
            class="py-2.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
            :title="t('settings.window.gameEntryHint')"
          >
            <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
              t('settings.window.gameEntry')
            }}</span>
            <UiSegmentedControl
              class="max-w-full ml-auto"
              size="xs"
              :model-value="store.appSettings.gameEntry"
              :options="gameEntryOptions"
              @update:model-value="store.patchGeneralSettings({ gameEntry: $event as GameEntryId })"
            />
          </div>
          <div class="py-2.5 pb-0.5 flex flex-col gap-2">
            <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
              <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
                t('settings.appearance.homeLabel')
              }}</span>
              <UiSegmentedControl
                class="max-w-full ml-auto"
                size="xs"
                :model-value="store.appSettings.homePage.mode"
                :options="homePageOptions"
                @update:model-value="
                  store.patchNavigationSettings({
                    homePage: { ...store.appSettings.homePage, mode: $event as HomePageMode },
                  })
                "
              />
            </div>
            <div
              v-if="store.appSettings.homePage.mode === 'custom'"
              class="flex flex-col gap-1.5"
            >
              <input
                type="url"
                class="w-full ui-input rounded-lg px-2.5 py-1.5 text-fs-12"
                :value="store.appSettings.homePage.customUrl"
                :placeholder="homeCustomPlaceholder"
                @change="
                  store.patchNavigationSettings({
                    homePage: {
                      mode: 'custom',
                      customUrl: ($event.target as HTMLInputElement).value,
                    },
                  })
                "
              />
              <p class="text-fs-11 text-label-tertiary leading-snug">
                {{ t('settings.appearance.homeCustomHint') }}
              </p>
            </div>
          </div>
        </div>
      </UiCard>

      <!-- GREE Touch Emulation Card (GREE entry only, sits right below Game Entry) -->
      <UiCard v-if="isGreeEntry" data-settings-section="gree-touch">
        <UiCardHeader :title="t('settings.greeTouch.title')">
          <template #icon><MousePointerClick class="w-4 h-4 text-sys-blue" /></template>
          <template #badge><UiBadge variant="blue">{{ t('settings.greeTouch.badge') }}</UiBadge></template>
        </UiCardHeader>

        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
            t('settings.greeTouch.modeLabel')
          }}</span>
          <UiSegmentedControl
            data-testid="gree-touch-mode-control"
            class="max-w-full ml-auto"
            size="xs"
            role="group"
            :aria-label="t('settings.greeTouch.ariaLabel')"
            :model-value="store.layout.greeTouchEmulation"
            :options="greeTouchOptions"
            @update:model-value="onGreeTouchModeChange"
          />
        </div>

        <p class="text-fs-12 text-label-tertiary leading-relaxed">
          {{ t('settings.greeTouch.description') }}
        </p>

        <UiInsetPanel
          :tone="greeTouchInsetTone"
          class="text-fs-12"
        >
          {{ t(greeTouchNoteKey) }}
        </UiInsetPanel>
      </UiCard>

      <!-- GREE Background Audio Focus Emulation Card (GREE entry only, opt-in) -->
      <UiCard v-if="isGreeEntry" data-testid="gree-focus-emulation-card" data-settings-section="gree-focus">
        <UiCardHeader :title="t('settings.greeFocus.title')">
          <template #icon><Volume2 class="w-4 h-4 text-sys-blue" /></template>
          <template #badge><UiBadge variant="blue">{{ t('settings.greeFocus.badge') }}</UiBadge></template>
          <template #actions>
            <UiToggleSwitch
              data-testid="gree-focus-emulation-switch"
              :model-value="store.layout.greeFocusEmulation"
              :aria-label="t('settings.greeFocus.ariaLabel')"
              @update:model-value="store.setGreeFocusEmulation($event)"
            />
          </template>
        </UiCardHeader>

        <p class="text-fs-12 text-label-tertiary leading-relaxed">
          {{ t('settings.greeFocus.description') }}
        </p>

        <UiInsetPanel
          :tone="store.layout.greeFocusEmulation ? 'emerald' : 'sky'"
          class="text-fs-12"
        >
          {{ t(store.layout.greeFocusEmulation ? 'settings.greeFocus.onNote' : 'settings.greeFocus.offNote') }}
        </UiInsetPanel>

        <UiInsetPanel
          v-if="store.layout.greeFocusEmulation && !store.appSettings.keepRunningInBackground"
          tone="amber"
          data-testid="gree-focus-bg-throttle-warning"
          class="text-fs-12"
        >
          {{ t('settings.greeFocus.bgThrottleWarning') }}
        </UiInsetPanel>
      </UiCard>

      <div ref="windowBehaviorSectionRef" class="flex flex-col gap-4">
        <WindowBehaviorCard
          :expand-top-bar-options-trigger="topBarOptionsExpandTrigger"
          :expand-immersive-trigger="immersiveExpandTrigger"
          :expand-companion-trigger="companionExpandTrigger"
          @open-top-toolbar-editor="topToolbarEditorOpen = true"
        />
        <ExtensionNotificationsCard />
      </div>
    </div>

    <!-- Sub-tab 2: Labs & Add-ons -->
    <div v-else-if="activeSubTab === 'extensions'" key="extensions" class="flex flex-col gap-4 animate-tab-in">
      <div data-settings-section="userscripts" class="scroll-mt-2">
        <UserscriptsCard />
      </div>
      <div data-settings-section="extensions" class="scroll-mt-2">
        <CustomExtensionsCard />
      </div>

      <!-- Experimental Raid Animation CSS Card -->
      <UiCard data-settings-section="raid-anim">
        <UiCardHeader :title="t('settings.raidAnim.title')">
          <template #icon><FlaskConical class="w-4 h-4 text-sys-amber" /></template>
          <template #badge><UiBadge variant="amber">{{ t('settings.raidAnim.badge') }}</UiBadge></template>
          <template #actions>
            <UiToggleSwitch
              :model-value="store.layout.skipRaidAnimCss"
              :aria-label="t('settings.raidAnim.ariaLabel')"
              @update:model-value="onSkipRaidAnimSwitch"
            />
          </template>
        </UiCardHeader>

        <p class="text-fs-12 text-label-tertiary leading-relaxed">
          {{ t('settings.raidAnim.descriptionPrefix') }}<code class="code-chip">game.granbluefantasy.jp</code> / <code class="code-chip">gbf.game.mbga.jp</code> / <code class="code-chip">steam.granbluefantasy.com</code>{{ t('settings.raidAnim.descriptionMid1') }}<code class="code-chip">cssOrigin: 'user'</code>{{ t('settings.raidAnim.descriptionMid2') }}<code class="code-chip">.cnt-raid .prt-command*</code>{{ t('settings.raidAnim.descriptionSuffix') }}
        </p>

        <UiConfirmAction
          :open="pendingAnimRiskConfirm && !store.layout.skipRaidAnimCss"
          tone="amber"
          :title="t('settings.raidAnim.confirmTitle')"
          :cancel-label="t('settings.raidAnim.confirmCancel')"
          :confirm-label="t('settings.raidAnim.confirmEnable')"
          confirm-variant="primary"
          @cancel="cancelEnableSkipRaidAnim"
          @confirm="confirmEnableSkipRaidAnim"
        >
          <p class="opacity-90 leading-relaxed">
            {{ t('settings.raidAnim.confirmBodyPrefix') }}<code class="code-chip">&lt;style&gt;</code>{{ t('settings.raidAnim.confirmBodyMid') }}<code class="code-chip">getComputedStyle</code>{{ t('settings.raidAnim.confirmBodyMid2') }}<code class="code-chip">transitionend</code>{{ t('settings.raidAnim.confirmBodySuffix') }}
          </p>
        </UiConfirmAction>

        <UiInsetPanel
          v-if="!pendingAnimRiskConfirm && store.layout.skipRaidAnimCss"
          tone="amber"
          class="text-fs-12"
        >
          {{ t('settings.raidAnim.enabledNote') }}
        </UiInsetPanel>
      </UiCard>

      <div
        v-if="store.appMeta.platform === 'win32'"
        data-settings-section="overlay-compat"
        class="scroll-mt-2"
      >
        <OverlayCompatCard />
      </div>
    </div>

    <!-- Sub-tab 3: Data & Maintenance -->
    <div v-else key="maintenance" class="flex flex-col gap-4 animate-tab-in">
      <div data-settings-section="update" class="scroll-mt-2">
        <UpdateCard />
      </div>

      <div data-settings-section="feedback" class="scroll-mt-2">
        <FeedbackCard />
      </div>

      <!-- Onboarding Card -->
      <UiCard data-settings-section="onboarding">
        <UiCardHeader :title="t('settings.onboarding.title')">
          <template #icon><Sparkles class="w-4 h-4 text-sys-blue" /></template>
          <template #actions>
            <UiButton size="xs" variant="desktop" @click="store.completeOnboarding(false)">
              <template #icon><Sparkles class="w-3.5 h-3.5 text-sys-blue" /></template>
              {{ t('settings.onboarding.reopen') }}
            </UiButton>
          </template>
        </UiCardHeader>
        <p class="text-fs-12 text-label-tertiary leading-relaxed">
          {{ t('settings.onboarding.description') }}
        </p>
      </UiCard>

      <div data-settings-section="data-backup" class="scroll-mt-2">
        <DataBackupCard />
      </div>
    </div>
  </div>

  <TopToolbarEditorModal
    v-if="topToolbarEditorOpen"
    @close="topToolbarEditorOpen = false"
    @navigate-host="handleTopToolbarNavigateHost"
  />
  </div>
</template>
