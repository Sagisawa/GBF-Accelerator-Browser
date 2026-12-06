<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'
import {
  Database,
  Download,
  ExternalLink,
  FlaskConical,
  Github,
  LayoutGrid,
  MousePointerClick,
  PackageOpen,
  Palette,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from 'lucide-vue-next'
import {
  getGameEntryUrl,
  type AppLanguage,
  type AppTheme,
  type ExperimentalSectionId,
  type GameEntryId,
  type HomePageMode,
  type ToolPanelAttachmentMode,
} from '@shared/types'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import { canDownloadInApp } from '../utils/updateUi'
import BrandLogo from '../components/ui/BrandLogo.vue'
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../components/ui/UiSegmentedControl.vue'
import UiToggleSwitch from '../components/ui/UiToggleSwitch.vue'
import DataBackupCard from './settings/DataBackupCard.vue'
import CustomExtensionsCard from './settings/CustomExtensionsCard.vue'
import ExtensionNotificationsCard from './settings/ExtensionNotificationsCard.vue'
import UpdateCard from './settings/UpdateCard.vue'
import UserscriptsCard from './settings/UserscriptsCard.vue'
import WindowBehaviorCard from './settings/WindowBehaviorCard.vue'

type SettingsSubTab = 'general' | 'extensions' | 'maintenance'

const SECTION_TO_SUBTAB: Record<ExperimentalSectionId, SettingsSubTab> = {
  immersive: 'general',
  companion: 'general',
  userscripts: 'extensions',
  extensions: 'extensions',
}

const store = useShellStore()
const { t } = useI18n()

const activeSubTab = ref<SettingsSubTab>(
  store.pendingExperimentalSection ? SECTION_TO_SUBTAB[store.pendingExperimentalSection] : 'general',
)
const immersiveExpandTrigger = ref(0)

const hasActiveExperimentalFeatures = computed(
  () =>
    store.userscriptStatus.masterEnabled ||
    store.customExtensionsStatus.masterEnabled ||
    store.layout.skipRaidAnimCss,
)

const updateBusy = computed(
  () => store.updateState.phase === 'checking' || store.updateState.phase === 'downloading',
)
const updateProgressPercent = computed(() =>
  Math.max(0, Math.min(100, Math.round(store.updateState.progress?.percent ?? 0))),
)
const canDownloadUpdateInApp = computed(() => canDownloadInApp(store.updateState))
const updateSubTabDot = computed<'green' | 'blue' | undefined>(() => {
  const phase = store.updateState.phase
  if (phase === 'downloaded') return 'green'
  if (phase === 'available' || phase === 'downloading') return 'blue'
  return undefined
})
const showHeroUpdateBanner = computed(
  () =>
    activeSubTab.value !== 'maintenance' &&
    (store.updateState.phase === 'available' ||
      store.updateState.phase === 'downloading' ||
      store.updateState.phase === 'downloaded' ||
      store.updateState.phase === 'error'),
)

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
function onSelectSubTab(next: SettingsSubTab): void {
  activeSubTab.value = next
}

const subTabNavRef = ref<HTMLElement | null>(null)
const subTabButtonRefs: Partial<Record<SettingsSubTab, HTMLButtonElement | null>> = {}
const subTabIndicator = ref<{ x: number; width: number; ready: boolean; animate: boolean }>({
  x: 0,
  width: 0,
  ready: false,
  animate: false,
})
let subTabResizeObserver: ResizeObserver | null = null
let subTabSpecularFrame: number | null = null
let subTabSpecularPoint: { x: number; y: number } | null = null

function onSubTabNavPointerMove(event: PointerEvent): void {
  if (event.pointerType === 'touch') return
  subTabSpecularPoint = { x: event.clientX, y: event.clientY }
  if (subTabSpecularFrame !== null) return
  subTabSpecularFrame = requestAnimationFrame(() => {
    subTabSpecularFrame = null
    const nav = subTabNavRef.value
    const point = subTabSpecularPoint
    if (!nav || !point) return
    const rect = nav.getBoundingClientRect()
    nav.style.setProperty('--specular-x', `${Math.round(point.x - rect.left)}px`)
    nav.style.setProperty('--specular-y', `${Math.round(point.y - rect.top)}px`)
    nav.style.setProperty('--specular-opacity', '1')
  })
}

function onSubTabNavPointerLeave(): void {
  subTabSpecularPoint = null
  if (subTabSpecularFrame !== null) {
    cancelAnimationFrame(subTabSpecularFrame)
    subTabSpecularFrame = null
  }
  subTabNavRef.value?.style.setProperty('--specular-opacity', '0')
}

function setSubTabButtonRef(id: SettingsSubTab, el: unknown): void {
  subTabButtonRefs[id] = el instanceof HTMLButtonElement ? el : null
}

function updateSubTabIndicator(animate: boolean): void {
  const nav = subTabNavRef.value
  const btn = subTabButtonRefs[activeSubTab.value]
  if (!nav || !btn || btn.offsetWidth <= 0) {
    subTabIndicator.value = { x: 0, width: 0, ready: false, animate: false }
    return
  }
  const shouldAnimate = animate && subTabIndicator.value.ready
  subTabIndicator.value = {
    x: btn.offsetLeft,
    width: btn.offsetWidth,
    ready: true,
    animate: shouldAnimate,
  }
}

watch(
  subTabNavRef,
  async (nav) => {
    subTabResizeObserver?.disconnect()
    subTabResizeObserver = null
    if (!nav) {
      subTabIndicator.value = { x: 0, width: 0, ready: false, animate: false }
      return
    }
    if (typeof ResizeObserver !== 'undefined') {
      subTabResizeObserver = new ResizeObserver(() => {
        updateSubTabIndicator(false)
      })
      subTabResizeObserver.observe(nav)
    }
    await nextTick()
    updateSubTabIndicator(false)
  },
  { flush: 'post' },
)

watch(
  [
    activeSubTab,
    () => store.appSettings.language,
    hasActiveExperimentalFeatures,
    updateSubTabDot,
  ],
  async () => {
    await nextTick()
    updateSubTabIndicator(true)
  },
  { flush: 'post' },
)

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

function onGreeTouchSwitch(nextChecked: boolean): void {
  void store.setGreeTouchEmulation(Boolean(nextChecked))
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

const userscriptsSectionRef = ref<HTMLElement | null>(null)
const extensionsSectionRef = ref<HTMLElement | null>(null)
const windowBehaviorSectionRef = ref<HTMLElement | null>(null)
const SECTION_HIGHLIGHT_CLASS = 'section-focus-flash'
const SECTION_HIGHLIGHT_MS = 1600
let sectionFlashTimer: ReturnType<typeof setTimeout> | null = null
let sectionFlashTarget: HTMLElement | null = null

function clearSectionFlash(): void {
  if (sectionFlashTimer !== null) {
    clearTimeout(sectionFlashTimer)
    sectionFlashTimer = null
  }
  if (sectionFlashTarget) {
    sectionFlashTarget.classList.remove(SECTION_HIGHLIGHT_CLASS)
    sectionFlashTarget = null
  }
}

function flashSection(target: HTMLElement): void {
  clearSectionFlash()
  void target.offsetWidth
  target.classList.add(SECTION_HIGHLIGHT_CLASS)
  sectionFlashTarget = target
  sectionFlashTimer = setTimeout(() => {
    target.classList.remove(SECTION_HIGHLIGHT_CLASS)
    sectionFlashTimer = null
    sectionFlashTarget = null
  }, SECTION_HIGHLIGHT_MS)
}

async function scrollToPendingSection(): Promise<void> {
  const section = store.pendingExperimentalSection
  if (!section) return
  activeSubTab.value = SECTION_TO_SUBTAB[section]
  if (section === 'immersive') {
    immersiveExpandTrigger.value += 1
  }
  await nextTick()
  const immersiveTarget =
    windowBehaviorSectionRef.value?.querySelector<HTMLElement>('[data-settings-section="immersive"]') ??
    windowBehaviorSectionRef.value
  const companionTarget =
    windowBehaviorSectionRef.value?.querySelector<HTMLElement>('[data-settings-section="companion"]') ??
    windowBehaviorSectionRef.value
  const targetMap: Record<ExperimentalSectionId, HTMLElement | null> = {
    userscripts: userscriptsSectionRef.value,
    extensions: extensionsSectionRef.value,
    immersive: immersiveTarget,
    companion: companionTarget,
  }
  const target = targetMap[section]
  if (!target) return
  store.consumePendingExperimentalSection()
  if (section === 'immersive' || section === 'companion') {
    target.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
    flashSection(target)
    return
  }
  target.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
}

onMounted(() => {
  void scrollToPendingSection()
})

onBeforeUnmount(() => {
  clearSectionFlash()
  if (subTabSpecularFrame !== null) {
    cancelAnimationFrame(subTabSpecularFrame)
    subTabSpecularFrame = null
  }
  subTabSpecularPoint = null
  subTabResizeObserver?.disconnect()
  subTabResizeObserver = null
})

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
  <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-[12px]">
    <!-- Upper header unit: Brand Hero + conditional update notice + section tabs -->
    <div class="flex flex-col gap-4 shrink-0">
      <!-- Brand Hero (always visible on first screen) -->
      <div class="flex items-center gap-3 pt-0.5">
        <BrandLogo
          class="w-10 h-10 shrink-0 drop-shadow-[0_4px_12px_rgba(251,114,153,0.4)] dark:drop-shadow-[0_4px_12px_rgba(56,189,248,0.35)]"
        />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="text-[15px] font-bold text-label-primary tracking-tight leading-tight">
              {{ store.appMeta.shortName }}
            </span>
            <UiBadge variant="neutral" mono>v{{ store.appMeta.version }}</UiBadge>
            <button
              type="button"
              class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium leading-tight border border-hairline bg-surface-active text-label-secondary hover:text-label-primary hover:bg-slate-500/12 active:scale-95 transition-all cursor-pointer shrink-0 select-none"
              :title="t('settings.about.openRepoTip', { url: store.appMeta.repoUrl })"
              @click="store.openAppRepo()"
            >
              <Github class="w-3 h-3 shrink-0" />
              <span>{{ t('settings.about.openRepo') }}</span>
            </button>
            <button
              type="button"
              data-testid="hero-check-update"
              class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium leading-tight border border-hairline bg-surface-active text-label-secondary hover:text-label-primary hover:bg-slate-500/12 active:scale-95 transition-all cursor-pointer shrink-0 select-none disabled:opacity-50 disabled:pointer-events-none"
              :disabled="updateBusy"
              :title="t('settings.update.checkBtn')"
              @click="store.checkForUpdates()"
            >
              <RefreshCw
                class="w-3 h-3 text-sys-blue shrink-0"
                :class="store.updateState.phase === 'checking' ? 'animate-spin' : ''"
              />
              <span>
                {{
                  store.updateState.phase === 'checking'
                    ? t('settings.update.checkingBtn')
                    : store.updateState.phase === 'not-available'
                      ? t('settings.update.badgeUpToDate')
                      : t('settings.update.checkBtn')
                }}
              </span>
            </button>
          </div>
          <p class="text-[12px] text-label-tertiary mt-0.5 truncate" :title="t('settings.about.tagline')">
            {{ t('settings.about.tagline') }}
          </p>
        </div>
      </div>

      <UiInsetPanel
        v-if="showHeroUpdateBanner"
        data-testid="hero-update-banner"
        :tone="
          store.updateState.phase === 'error'
            ? 'rose'
            : store.updateState.phase === 'downloaded'
              ? 'emerald'
              : 'sky'
        "
        class="shrink-0 flex flex-col gap-2 text-[12px] animate-fade-soft"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="font-medium leading-snug min-w-0 flex-1">
            <template v-if="store.updateState.phase === 'available'">
              {{
                t('settings.update.statusAvailable', {
                  version: store.updateState.availableVersion ?? '',
                })
              }}
            </template>
            <template v-else-if="store.updateState.phase === 'downloading'">
              {{
                store.updateState.stageNote === 'extracting'
                  ? t('settings.update.statusExtracting', {
                      version: store.updateState.availableVersion ?? '',
                    })
                  : t('settings.update.statusDownloading', {
                      version: store.updateState.availableVersion ?? '',
                      percent: updateProgressPercent,
                    })
              }}
            </template>
            <template v-else-if="store.updateState.phase === 'downloaded'">
              {{
                store.updateState.installMode === 'portable'
                  ? t('settings.update.statusDownloadedPortable', {
                      version: store.updateState.availableVersion ?? '',
                    })
                  : store.updateState.installMode === 'download-only'
                    ? t('settings.update.statusDownloadedPackage', {
                        version: store.updateState.availableVersion ?? '',
                      })
                    : t('settings.update.statusDownloaded', {
                        version: store.updateState.availableVersion ?? '',
                      })
              }}
            </template>
            <template v-else-if="store.updateState.phase === 'error'">
              {{
                t('settings.update.statusError', {
                  error: store.updateState.error || t('common.unknownError'),
                })
              }}
            </template>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            <UiButton size="xs" variant="ghost" @click="store.openUpdateDialog()">
              <template #icon><ExternalLink class="w-3 h-3" /></template>
              {{ t('settings.update.openDialogBtn') }}
            </UiButton>
            <template v-if="store.updateState.phase === 'available'">
              <UiButton
                v-if="canDownloadUpdateInApp"
                size="xs"
                variant="primary"
                @click="store.downloadUpdate()"
              >
                <template #icon><Download class="w-3 h-3" /></template>
                {{ t('settings.update.downloadBtn') }}
              </UiButton>
              <UiButton
                v-else
                size="xs"
                variant="primary"
                @click="store.openUpdateDownloadPage()"
              >
                <template #icon><ExternalLink class="w-3 h-3" /></template>
                {{ t('settings.update.openDownloadPageBtn') }}
              </UiButton>
            </template>
            <template v-else-if="store.updateState.phase === 'downloaded'">
              <UiButton
                v-if="store.updateState.installMode === 'download-only'"
                size="xs"
                variant="primary"
                @click="store.openDownloadedUpdate()"
              >
                <template #icon><PackageOpen class="w-3 h-3" /></template>
                {{ t('settings.update.openPackageBtn') }}
              </UiButton>
              <UiButton
                v-else
                size="xs"
                variant="primary"
                @click="store.installUpdate()"
              >
                <template #icon><RotateCcw class="w-3 h-3" /></template>
                {{
                  store.updateState.installMode === 'portable'
                    ? t('settings.update.restartAndUpdateBtn')
                    : t('settings.update.installNowBtn')
                }}
              </UiButton>
            </template>
          </div>
        </div>

        <div
          v-if="store.updateState.phase === 'downloading'"
          class="w-full h-1.5 rounded-full bg-black/15 dark:bg-white/15 overflow-hidden"
        >
          <div
            class="h-full bg-sky-500 transition-[width] duration-200"
            :class="store.updateState.stageNote === 'extracting' ? 'animate-pulse' : ''"
            :style="{ width: `${updateProgressPercent}%` }"
          />
        </div>
      </UiInsetPanel>

      <!-- Settings Section Tab Bar (matches workspace top nav-glass bar) -->
      <nav
        ref="subTabNavRef"
        data-testid="settings-subtabs"
        class="nav-glass nav-specular shrink-0 w-fit max-w-full rounded-full p-0.5 flex items-center gap-0.5 overflow-hidden cursor-default select-none"
        @pointermove="onSubTabNavPointerMove"
        @pointerleave="onSubTabNavPointerLeave"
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
          :title="tab.label"
          :aria-pressed="activeSubTab === tab.value"
          class="relative z-10 h-7 px-2.5 rounded-full text-[11.5px] transition-colors duration-150 cursor-pointer flex items-center justify-center gap-1 min-w-0 select-none"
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
    <template v-if="activeSubTab === 'general'">
      <!-- Appearance Theme & Language Card -->
      <UiCard>
        <UiCardHeader :title="t('settings.appearance.title')">
          <template #icon><Palette class="w-4 h-4 text-sys-blue" /></template>
        </UiCardHeader>

        <div class="flex flex-col text-[12px]">
          <div class="py-2.5 pt-0.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <span class="text-[13px] font-medium text-label-primary shrink-0">{{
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
            <span class="text-[13px] font-medium text-label-primary shrink-0">{{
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
            class="py-2.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
            :title="t('settings.window.attachmentHint')"
          >
            <span class="text-[13px] font-medium text-label-primary shrink-0">{{
              t('settings.window.toolPanelAttachment')
            }}</span>
            <UiSegmentedControl
              class="max-w-full ml-auto"
              size="xs"
              :model-value="store.appSettings.toolPanelAttachment"
              :options="toolPanelAttachmentOptions"
              @update:model-value="store.setToolPanelAttachment($event as ToolPanelAttachmentMode)"
            />
          </div>
          <div
            class="py-2.5 hairline-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
            :title="t('settings.window.gameEntryHint')"
          >
            <span class="text-[13px] font-medium text-label-primary shrink-0">{{
              t('settings.window.gameEntry')
            }}</span>
            <UiSegmentedControl
              class="max-w-full ml-auto"
              size="xs"
              :model-value="store.appSettings.gameEntry"
              :options="gameEntryOptions"
              @update:model-value="store.setGameEntry($event as GameEntryId)"
            />
          </div>
          <div class="py-2.5 pb-0.5 flex flex-col gap-2">
            <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
              <span class="text-[13px] font-medium text-label-primary shrink-0">{{
                t('settings.appearance.homeLabel')
              }}</span>
              <UiSegmentedControl
                class="max-w-full ml-auto"
                size="xs"
                :model-value="store.appSettings.homePage.mode"
                :options="homePageOptions"
                @update:model-value="store.setHomePage({ ...store.appSettings.homePage, mode: $event as HomePageMode })"
              />
            </div>
            <div
              v-if="store.appSettings.homePage.mode === 'custom'"
              class="flex flex-col gap-1.5"
            >
              <input
                type="url"
                class="w-full ui-input rounded-lg px-2.5 py-1.5 text-[12px]"
                :value="store.appSettings.homePage.customUrl"
                :placeholder="homeCustomPlaceholder"
                @change="store.setHomePage({ mode: 'custom', customUrl: ($event.target as HTMLInputElement).value })"
              />
              <p class="text-[11px] text-label-tertiary leading-snug">
                {{ t('settings.appearance.homeCustomHint') }}
              </p>
            </div>
          </div>
        </div>
      </UiCard>

      <div ref="windowBehaviorSectionRef" class="flex flex-col gap-4 scroll-mt-2">
        <WindowBehaviorCard :expand-immersive-trigger="immersiveExpandTrigger" />
        <ExtensionNotificationsCard />
      </div>
    </template>

    <!-- Sub-tab 2: Labs & Add-ons -->
    <template v-else-if="activeSubTab === 'extensions'">
      <div ref="userscriptsSectionRef" class="scroll-mt-2">
        <UserscriptsCard />
      </div>
      <div ref="extensionsSectionRef" class="scroll-mt-2">
        <CustomExtensionsCard />
      </div>

      <!-- Experimental Raid Animation CSS Card -->
      <UiCard>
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

        <p class="text-[12px] text-label-tertiary leading-relaxed">
          {{ t('settings.raidAnim.descriptionPrefix') }}<code class="code-chip">game.granbluefantasy.jp</code> / <code class="code-chip">gbf.game.mbga.jp</code> / <code class="code-chip">steam.granbluefantasy.com</code>{{ t('settings.raidAnim.descriptionMid1') }}<code class="code-chip">cssOrigin: 'user'</code>{{ t('settings.raidAnim.descriptionMid2') }}<code class="code-chip">.cnt-raid .prt-command*</code>{{ t('settings.raidAnim.descriptionSuffix') }}
        </p>

        <UiInsetPanel
          v-if="pendingAnimRiskConfirm && !store.layout.skipRaidAnimCss"
          tone="amber"
          class="flex flex-col gap-2 text-[12px] animate-fade-soft"
        >
          <div class="font-semibold">{{ t('settings.raidAnim.confirmTitle') }}</div>
          <p class="opacity-90 leading-relaxed">
            {{ t('settings.raidAnim.confirmBodyPrefix') }}<code class="code-chip">&lt;style&gt;</code>{{ t('settings.raidAnim.confirmBodyMid') }}<code class="code-chip">getComputedStyle</code>{{ t('settings.raidAnim.confirmBodyMid2') }}<code class="code-chip">transitionend</code>{{ t('settings.raidAnim.confirmBodySuffix') }}
          </p>
          <div class="flex items-center justify-end gap-2">
            <UiButton size="xs" variant="desktop" @click="cancelEnableSkipRaidAnim">{{
              t('settings.raidAnim.confirmCancel')
            }}</UiButton>
            <UiButton size="xs" variant="primary" @click="confirmEnableSkipRaidAnim">{{
              t('settings.raidAnim.confirmEnable')
            }}</UiButton>
          </div>
        </UiInsetPanel>

        <UiInsetPanel
          v-else-if="store.layout.skipRaidAnimCss"
          tone="amber"
          class="text-[12px]"
        >
          {{ t('settings.raidAnim.enabledNote') }}
        </UiInsetPanel>
      </UiCard>

      <!-- GREE Touch Emulation Card -->
      <UiCard v-if="isGreeEntry">
        <UiCardHeader :title="t('settings.greeTouch.title')">
          <template #icon><MousePointerClick class="w-4 h-4 text-sys-blue" /></template>
          <template #badge><UiBadge variant="blue">{{ t('settings.greeTouch.badge') }}</UiBadge></template>
          <template #actions>
            <UiToggleSwitch
              :model-value="store.layout.greeTouchEmulation"
              :aria-label="t('settings.greeTouch.ariaLabel')"
              @update:model-value="onGreeTouchSwitch"
            />
          </template>
        </UiCardHeader>

        <p class="text-[12px] text-label-tertiary leading-relaxed">
          {{ t('settings.greeTouch.description') }}
        </p>

        <UiInsetPanel
          :tone="store.layout.greeTouchEmulation ? 'emerald' : 'amber'"
          class="text-[12px]"
        >
          {{
            t(
              store.layout.greeTouchEmulation
                ? 'settings.greeTouch.enabledNote'
                : 'settings.greeTouch.disabledNote',
            )
          }}
        </UiInsetPanel>
      </UiCard>
    </template>

    <!-- Sub-tab 3: Data & Maintenance -->
    <template v-else>
      <UpdateCard />

      <!-- Onboarding Card -->
      <UiCard>
        <UiCardHeader :title="t('settings.onboarding.title')">
          <template #icon><Sparkles class="w-4 h-4 text-sys-blue" /></template>
          <template #actions>
            <UiButton size="xs" variant="desktop" @click="store.completeOnboarding(false)">
              <template #icon><Sparkles class="w-3.5 h-3.5 text-sys-blue" /></template>
              {{ t('settings.onboarding.reopen') }}
            </UiButton>
          </template>
        </UiCardHeader>
        <p class="text-[12px] text-label-tertiary leading-relaxed">
          {{ t('settings.onboarding.description') }}
        </p>
      </UiCard>

      <DataBackupCard />
    </template>
  </div>
</template>
