<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { FlaskConical, Github, MousePointerClick, Palette, Sparkles } from 'lucide-vue-next'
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
import TrackpadSwipeCard from './settings/TrackpadSwipeCard.vue'

const store = useShellStore()
const { t } = useI18n()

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
  <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-[12.5px]">
    <!-- Brand Hero -->
    <div class="flex items-center gap-3 pt-1 pb-1.5">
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
        </div>
        <p class="text-[11.5px] text-label-tertiary mt-0.5 truncate" :title="t('settings.about.tagline')">
          {{ t('settings.about.tagline') }}
        </p>
      </div>
    </div>

    <UpdateCard />

    <!-- Appearance Theme & Language Card -->
    <UiCard>
      <UiCardHeader :title="t('settings.appearance.title')">
        <template #icon><Palette class="w-4 h-4 text-sys-blue" /></template>
      </UiCardHeader>

      <div class="flex flex-col gap-3 text-[12px]">
        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span class="text-label-secondary shrink-0">{{ t('settings.appearance.themeLabel') }}</span>
          <UiSegmentedControl
            class="max-w-full ml-auto"
            size="xs"
            :model-value="store.appSettings.theme"
            :options="themeOptions"
            @update:model-value="(val, ev) => store.setTheme(val as AppTheme, ev)"
          />
        </div>
        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span class="text-label-secondary shrink-0">{{ t('settings.appearance.languageLabel') }}</span>
          <UiSegmentedControl
            class="max-w-full ml-auto"
            size="xs"
            :model-value="store.appSettings.language"
            :options="LANGUAGE_OPTIONS"
            @update:model-value="store.setLanguage($event as AppLanguage)"
          />
        </div>
        <div
          class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
          :title="t('settings.window.attachmentHint')"
        >
          <span class="text-label-secondary shrink-0">{{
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
          class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
          :title="t('settings.window.gameEntryHint')"
        >
          <span class="text-label-secondary shrink-0">{{ t('settings.window.gameEntry') }}</span>
          <UiSegmentedControl
            class="max-w-full ml-auto"
            size="xs"
            :model-value="store.appSettings.gameEntry"
            :options="gameEntryOptions"
            @update:model-value="store.setGameEntry($event as GameEntryId)"
          />
        </div>
        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span class="text-label-secondary shrink-0">{{ t('settings.appearance.homeLabel') }}</span>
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
            class="w-full ui-input px-2.5 py-1.5 text-[12px]"
            :value="store.appSettings.homePage.customUrl"
            :placeholder="homeCustomPlaceholder"
            @change="store.setHomePage({ mode: 'custom', customUrl: ($event.target as HTMLInputElement).value })"
          />
          <p class="text-[11px] text-label-tertiary leading-snug">
            {{ t('settings.appearance.homeCustomHint') }}
          </p>
        </div>
      </div>
    </UiCard>

    <div ref="windowBehaviorSectionRef" class="flex flex-col gap-4 scroll-mt-2">
      <WindowBehaviorCard />
      <ExtensionNotificationsCard />
      <!-- macOS-only: the gesture source is a native NSEvent monitor. -->
      <TrackpadSwipeCard v-if="store.appMeta.platform === 'darwin'" />
    </div>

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

    <div ref="userscriptsSectionRef" class="scroll-mt-2">
      <UserscriptsCard />
    </div>
    <div ref="extensionsSectionRef" class="scroll-mt-2">
      <CustomExtensionsCard />
    </div>
    <DataBackupCard />
  </div>
</template>
