<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import {
  AlertTriangle,
  Bug,
  Check,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileCode2,
  FlaskConical,
  FolderOpen,
  Github,
  Keyboard,
  Minus,
  Monitor,
  Package,
  PackageOpen,
  Palette,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-vue-next'
import {
  clampGameZoomFactor,
  DEFAULT_GAME_ZOOM_FACTOR,
  getGameEntryUrl,
  type AppLanguage,
  type AppTheme,
  type GameEntryId,
  type HomePageMode,
  type WindowDockSide,
} from '@shared/types'
import { formatByteSize } from '@shared/releaseNotes'
import {
  canDownloadInApp,
  isDownloadCancellable,
  resolveAvailableHintKey,
} from '../utils/updateUi'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import BrandLogo from '../components/ui/BrandLogo.vue'
import ReleaseNotesView from '../components/ReleaseNotesView.vue'
import UiBadge from '../components/ui/UiBadge.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCard from '../components/ui/UiCard.vue'
import UiCardHeader from '../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../components/ui/UiToggleSwitch.vue'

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

// Placeholder follows the currently selected game entry (Web vs Steam).
const homeCustomPlaceholder = computed(() =>
  getGameEntryUrl(store.appSettings.gameEntry, '#mypage'),
)

const themeOptions = computed<ReadonlyArray<{ value: AppTheme; label: string }>>(() => [
  { value: 'dark', label: t('settings.appearance.themeDark') },
  { value: 'light', label: t('settings.appearance.themeLight') },
])

const dockSideOptions = computed<ReadonlyArray<{ value: WindowDockSide; label: string }>>(() => [
  { value: 'none', label: t('settings.window.dockFree') },
  { value: 'left', label: t('settings.window.dockLeft') },
  { value: 'right', label: t('settings.window.dockRight') },
])

const gameEntryOptions = computed<ReadonlyArray<{ value: GameEntryId; label: string }>>(() => [
  { value: 'web', label: t('settings.window.gameEntryShortWeb') },
  { value: 'steam', label: t('settings.window.gameEntryShortSteam') },
])

const zoomPercent = computed(() => Math.round((store.layout.gameZoomFactor ?? 1) * 100))
const updateBusy = computed(
  () => store.updateState.phase === 'checking' || store.updateState.phase === 'downloading',
)
const updateProgressPercent = computed(() =>
  Math.max(0, Math.min(100, Math.round(store.updateState.progress?.percent ?? 0))),
)
const isMac = computed(() => store.appMeta.platform === 'darwin')
const copiedUpdateUrl = ref(false)
let copiedUpdateUrlTimer: ReturnType<typeof setTimeout> | null = null

const canDownloadUpdateInApp = computed(() => canDownloadInApp(store.updateState))
const canCancelUpdateDownload = computed(() => isDownloadCancellable(store.updateState))

async function copySelectedUpdateUrl(): Promise<void> {
  const res = await store.copyUpdateDownloadUrl()
  if (!res.ok) return
  copiedUpdateUrl.value = true
  if (copiedUpdateUrlTimer) {
    clearTimeout(copiedUpdateUrlTimer)
  }
  copiedUpdateUrlTimer = setTimeout(() => {
    copiedUpdateUrl.value = false
    copiedUpdateUrlTimer = null
  }, 1600)
}

onBeforeUnmount(() => {
  if (copiedUpdateUrlTimer) {
    clearTimeout(copiedUpdateUrlTimer)
    copiedUpdateUrlTimer = null
  }
})
const recordingBossKey = ref(false)
const bossKeyHint = ref<string | null>(null)
const BOSS_KEY_PRESETS = computed(() =>
  isMac.value ? ['Option+Q', 'Command+Shift+H', 'F9'] : ['Alt+Q', 'Ctrl+Shift+H', 'F9'],
)

function formatBossKeyLabel(acc: string): string {
  return isMac.value ? acc.replace(/\bAlt\b/g, 'Option') : acc
}

function eventToAccelerator(e: KeyboardEvent): string | null {
  const modifierCodes = new Set([
    'ControlLeft',
    'ControlRight',
    'AltLeft',
    'AltRight',
    'ShiftLeft',
    'ShiftRight',
    'MetaLeft',
    'MetaRight',
  ])
  if (modifierCodes.has(e.code)) return null

  const mods: string[] = []
  if (e.ctrlKey) mods.push('Ctrl')
  if (e.altKey) mods.push(isMac.value ? 'Option' : 'Alt')
  if (e.shiftKey) mods.push('Shift')
  if (e.metaKey) mods.push(isMac.value ? 'Command' : 'Super')

  let mainKey = ''
  if (/^Key([A-Z])$/.test(e.code)) {
    mainKey = e.code.slice(3)
  } else if (/^Digit([0-9])$/.test(e.code)) {
    mainKey = e.code.slice(5)
  } else if (/^F([1-9]|1[0-2])$/.test(e.code)) {
    mainKey = e.code
  } else {
    const map: Record<string, string> = {
      Space: 'Space',
      Tab: 'Tab',
      Enter: 'Return',
      Backspace: 'Backspace',
      Delete: 'Delete',
      Insert: 'Insert',
      Home: 'Home',
      End: 'End',
      PageUp: 'PageUp',
      PageDown: 'PageDown',
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right',
      Backquote: '`',
      Minus: '-',
      Equal: '=',
      BracketLeft: '[',
      BracketRight: ']',
      Backslash: '\\',
      Semicolon: ';',
      Quote: "'",
      Comma: ',',
      Period: '.',
      Slash: '/',
    }
    mainKey = map[e.code] ?? ''
  }

  if (!mainKey) return null
  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(mainKey)
  if (!isFunctionKey && mods.length === 0) {
    bossKeyHint.value = t(
      isMac.value ? 'settings.bossKey.hintNeedModifierMac' : 'settings.bossKey.hintNeedModifier',
    )
    return null
  }
  return [...mods, mainKey].join('+')
}

function onBossKeyRecordKeydown(e: KeyboardEvent): void {
  if (!recordingBossKey.value) return
  e.preventDefault()
  e.stopPropagation()
  if (e.code === 'Escape') {
    recordingBossKey.value = false
    bossKeyHint.value = null
    return
  }
  const acc = eventToAccelerator(e)
  if (!acc) return
  recordingBossKey.value = false
  bossKeyHint.value = null
  void store.updateBossKey({ accelerator: acc })
}

function applyBossKeyPreset(acc: string): void {
  recordingBossKey.value = false
  bossKeyHint.value = null
  void store.updateBossKey({ accelerator: acc })
}

const pendingAnimRiskConfirm = ref(false)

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

const pendingUserscriptRiskConfirm = ref(false)
const userscriptBusy = ref(false)
const userscriptUrlBusy = ref(false)
const userscriptUrlInput = ref('')
const userscriptFeedback = ref<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null)
const userscriptsLocked = computed(() => !store.userscriptStatus.masterEnabled)
const userscriptControlsDisabled = computed(() => userscriptsLocked.value || userscriptBusy.value)
const COMMUNITY_EXAMPLE_SCRIPT_URL = 'https://blhx.danmu9.com/blhxfy/extension.user.js'

function fillCommunityExampleUrl(): void {
  if (userscriptControlsDisabled.value) return
  userscriptUrlInput.value = COMMUNITY_EXAMPLE_SCRIPT_URL
  userscriptFeedback.value = { type: 'ok', text: t('settings.userscripts.exampleFilledHint') }
}

function onUserscriptMasterSwitch(nextChecked: boolean): void {
  if (nextChecked) {
    pendingUserscriptRiskConfirm.value = true
    return
  }
  pendingUserscriptRiskConfirm.value = false
  userscriptBusy.value = true
  void store
    .setUserscriptsMasterEnabled(false)
    .then((res) => {
      if (!res.ok) {
        userscriptFeedback.value = { type: 'err', text: res.error || t('common.unknownError') }
      } else {
        userscriptFeedback.value = { type: 'warn', text: t('settings.userscripts.reloadPageHint') }
      }
    })
    .finally(() => {
      userscriptBusy.value = false
    })
}

async function confirmEnableUserscripts(): Promise<void> {
  pendingUserscriptRiskConfirm.value = false
  userscriptBusy.value = true
  try {
    const res = await store.setUserscriptsMasterEnabled(true)
    if (!res.ok) {
      userscriptFeedback.value = { type: 'err', text: res.error || t('common.unknownError') }
    } else if (res.status.scripts.some((s) => s.enabled)) {
      userscriptFeedback.value = { type: 'ok', text: t('settings.userscripts.reloadPageHint') }
    } else {
      userscriptFeedback.value = null
    }
  } finally {
    userscriptBusy.value = false
  }
}

function cancelEnableUserscripts(): void {
  pendingUserscriptRiskConfirm.value = false
}

async function handleToggleUserscriptClipboardRead(enabled: boolean): Promise<void> {
  if (userscriptControlsDisabled.value) return
  userscriptBusy.value = true
  try {
    const res = await store.setUserscriptsClipboardReadEnabled(enabled)
    if (!res.ok) {
      userscriptFeedback.value = { type: 'err', text: res.error || t('common.unknownError') }
    } else {
      userscriptFeedback.value = {
        type: enabled ? 'warn' : 'ok',
        text: enabled
          ? t('settings.userscripts.clipboardReadEnabledMsg')
          : t('settings.userscripts.clipboardReadDisabledMsg'),
      }
    }
  } finally {
    userscriptBusy.value = false
  }
}

async function handleImportUserscript(): Promise<void> {
  if (userscriptControlsDisabled.value) return
  userscriptBusy.value = true
  try {
    const res = await store.importUserscriptFile()
    if (res.canceled) return
    if (!res.ok) {
      userscriptFeedback.value = { type: 'err', text: res.error || t('common.unknownError') }
      return
    }
    const msg = t('settings.userscripts.importedMsg', { name: res.item?.meta.name ?? '' })
    userscriptFeedback.value = {
      type: 'ok',
      text: store.userscriptStatus.masterEnabled
        ? `${msg} · ${t('settings.userscripts.reloadPageHint')}`
        : msg,
    }
  } finally {
    userscriptBusy.value = false
  }
}

async function handleImportUserscriptUrl(): Promise<void> {
  const url = userscriptUrlInput.value.trim()
  if (!url || userscriptControlsDisabled.value) return
  userscriptBusy.value = true
  userscriptUrlBusy.value = true
  try {
    const res = await store.importUserscriptUrl(url)
    if (!res.ok) {
      userscriptFeedback.value = { type: 'err', text: res.error || t('common.unknownError') }
      return
    }
    userscriptUrlInput.value = ''
    const msg = t('settings.userscripts.importedMsg', { name: res.item?.meta.name ?? '' })
    userscriptFeedback.value = {
      type: 'ok',
      text: store.userscriptStatus.masterEnabled
        ? `${msg} · ${t('settings.userscripts.reloadPageHint')}`
        : msg,
    }
  } finally {
    userscriptUrlBusy.value = false
    userscriptBusy.value = false
  }
}

async function handleToggleUserscriptItem(scriptId: string, enabled: boolean): Promise<void> {
  if (userscriptControlsDisabled.value) return
  userscriptBusy.value = true
  try {
    const res = await store.setUserscriptEnabled(scriptId, enabled)
    if (!res.ok) {
      userscriptFeedback.value = { type: 'err', text: res.error || t('common.unknownError') }
    } else if (store.userscriptStatus.masterEnabled) {
      userscriptFeedback.value = { type: 'ok', text: t('settings.userscripts.reloadPageHint') }
    }
  } finally {
    userscriptBusy.value = false
  }
}

async function handleReloadUserscriptItem(scriptId: string, name: string): Promise<void> {
  if (userscriptControlsDisabled.value) return
  userscriptBusy.value = true
  try {
    const res = await store.reloadUserscript(scriptId)
    if (!res.ok) {
      userscriptFeedback.value = { type: 'err', text: res.error || t('common.unknownError') }
    } else {
      const msg = t('settings.userscripts.reloadedMsg', { name })
      userscriptFeedback.value = {
        type: 'ok',
        text: store.userscriptStatus.masterEnabled
          ? `${msg} · ${t('settings.userscripts.reloadPageHint')}`
          : msg,
      }
    }
  } finally {
    userscriptBusy.value = false
  }
}

async function handleRemoveUserscriptItem(scriptId: string): Promise<void> {
  if (userscriptControlsDisabled.value) return
  userscriptBusy.value = true
  try {
    const res = await store.removeUserscript(scriptId)
    if (!res.ok) {
      userscriptFeedback.value = { type: 'err', text: res.error || t('common.unknownError') }
    } else if (store.userscriptStatus.masterEnabled) {
      userscriptFeedback.value = { type: 'warn', text: t('settings.userscripts.reloadPageHint') }
    }
  } finally {
    userscriptBusy.value = false
  }
}

function formatUserscriptWarning(code: string): string {
  if (code === 'broadScopeRestricted') return t('settings.userscripts.warnBroadScope')
  if (code === 'remoteRequireIgnored') return t('settings.userscripts.warnRemoteRequire')
  if (code === 'broadConnect') return t('settings.userscripts.warnBroadConnect')
  if (code === 'noConnectWhitelist') return t('settings.userscripts.warnNoConnect')
  return code
}

const dataActionBusy = ref(false)
const includeAccountsInBackup = ref(true)
const confirmResetBrowser = ref(false)
const confirmClearAllData = ref(false)
const clearEngineDiskCache = ref(false)
const resetTarouHostOnClear = ref(true)
const dataFeedback = ref<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null)

function setDataFeedback(type: 'ok' | 'warn' | 'err', text: string): void {
  dataFeedback.value = { type, text }
}

async function runDataAction(fn: () => Promise<void>): Promise<void> {
  if (dataActionBusy.value) return
  dataActionBusy.value = true
  try {
    await fn()
  } finally {
    dataActionBusy.value = false
  }
}

async function handleExportBrowserConfig(): Promise<void> {
  await runDataAction(async () => {
    const res = await store.exportBrowserConfig({
      includeAccounts: includeAccountsInBackup.value,
    })
    if (res.canceled) return
    if (!res.ok) {
      setDataFeedback('err', t('settings.dataManagement.errOperationFailed', { error: res.error || t('common.unknownError') }))
      return
    }
    setDataFeedback('ok', t('settings.dataManagement.browserExportedMsg', { path: res.filePath || '' }))
  })
}

async function handleImportBrowserConfig(): Promise<void> {
  await runDataAction(async () => {
    const res = await store.importBrowserConfig({
      includeAccounts: includeAccountsInBackup.value,
    })
    if (res.canceled) return
    if (!res.ok) {
      setDataFeedback('err', t('settings.dataManagement.errOperationFailed', { error: res.error || t('common.unknownError') }))
      return
    }
    const baseMsg =
      res.accountsAdded !== undefined || res.accountsUpdated !== undefined
        ? t('settings.dataManagement.browserImportedWithAccountsMsg', {
            added: res.accountsAdded ?? 0,
            updated: res.accountsUpdated ?? 0,
          })
        : t('settings.dataManagement.browserImportedMsg')
    if (res.warnings && res.warnings.length > 0) {
      setDataFeedback('warn', `${baseMsg} (${res.warnings[0]})`)
      return
    }
    setDataFeedback('ok', baseMsg)
  })
}

async function handleConfirmResetBrowserSettings(): Promise<void> {
  await runDataAction(async () => {
    confirmResetBrowser.value = false
    const res = await store.resetBrowserSettings()
    if (!res.ok) {
      setDataFeedback('err', t('settings.dataManagement.errOperationFailed', { error: res.error || t('common.unknownError') }))
      return
    }
    setDataFeedback('ok', t('settings.dataManagement.browserResetMsg'))
  })
}

async function handleConfirmClearAllData(): Promise<void> {
  await runDataAction(async () => {
    confirmClearAllData.value = false
    const res = await store.clearAllData({
      clearEngineDiskCache: clearEngineDiskCache.value,
      resetTarouHost: resetTarouHostOnClear.value,
    })
    if (!res.ok) {
      setDataFeedback('err', t('settings.dataManagement.errOperationFailed', { error: res.error || t('common.unknownError') }))
      return
    }
    if (res.warnings && res.warnings.length > 0) {
      setDataFeedback('warn', `${t('settings.dataManagement.clearedAllMsg')} (${res.warnings[0]})`)
      return
    }
    setDataFeedback('ok', t('settings.dataManagement.clearedAllMsg'))
  })
}
</script>

<template>
  <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pt-2 pb-4 overflow-y-auto text-[12.5px]">
    <!-- Brand Hero (transparent over canvas, aligned with card column) -->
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

    <!-- Software Updates Card -->
    <UiCard>
      <UiCardHeader :title="t('settings.update.title')">
        <template #icon><RefreshCw class="w-4 h-4 text-sys-blue" /></template>
        <template #badge>
          <UiBadge v-if="store.updateState.phase === 'available'" variant="blue">
            {{ t('settings.update.badgeAvailable') }}
          </UiBadge>
          <UiBadge v-else-if="store.updateState.phase === 'downloading'" variant="blue" mono>
            {{ t('settings.update.badgeDownloading') }} {{ updateProgressPercent }}%
          </UiBadge>
          <UiBadge v-else-if="store.updateState.phase === 'downloaded'" variant="green">
            {{
              store.updateState.installMode === 'download-only'
                ? t('settings.update.badgeReadyOpen')
                : t('settings.update.badgeReady')
            }}
          </UiBadge>
          <UiBadge v-else-if="store.updateState.phase === 'not-available'" variant="neutral">
            {{ t('settings.update.badgeUpToDate') }}
          </UiBadge>
        </template>
        <template #actions>
          <div class="flex items-center gap-1.5">
            <UiButton
              v-if="
                store.updateState.phase === 'available' ||
                store.updateState.phase === 'downloading' ||
                store.updateState.phase === 'downloaded' ||
                store.updateState.phase === 'error'
              "
              size="xs"
              variant="ghost"
              @click="store.openUpdateDialog()"
            >
              <template #icon><ExternalLink class="w-3 h-3" /></template>
              {{ t('settings.update.openDialogBtn') }}
            </UiButton>
            <UiButton
              size="xs"
              variant="desktop"
              :disabled="updateBusy"
              @click="store.checkForUpdates()"
            >
              <template #icon>
                <RefreshCw
                  class="w-3 h-3 text-sys-blue"
                  :class="store.updateState.phase === 'checking' ? 'animate-spin' : ''"
                />
              </template>
              {{
                store.updateState.phase === 'checking'
                  ? t('settings.update.checkingBtn')
                  : t('settings.update.checkBtn')
              }}
            </UiButton>
          </div>
        </template>
      </UiCardHeader>

      <div class="flex flex-col gap-2.5 text-[12px]">
        <UiSettingRow
          :label="t('settings.update.autoCheckLabel')"
          :model-value="store.appSettings.autoCheckUpdates"
          @update:model-value="store.setAutoCheckUpdates($event)"
        />
        <p class="text-[11px] text-label-tertiary leading-snug">
          {{ t('settings.update.autoCheckHint') }}
        </p>

        <div
          v-if="store.appSettings.ignoredUpdateVersion"
          class="text-[11px] text-label-tertiary truncate"
        >
          {{
            t('settings.update.skippedNote', {
              version: store.appSettings.ignoredUpdateVersion,
            })
          }}
        </div>

        <UiInsetPanel
          v-if="store.updateState.phase !== 'idle'"
          :tone="
            store.updateState.phase === 'error'
              ? 'rose'
              : store.updateState.phase === 'downloaded'
                ? 'emerald'
                : store.updateState.phase === 'available' ||
                    store.updateState.phase === 'downloading'
                  ? 'sky'
                  : 'neutral'
          "
          class="flex flex-col gap-2 text-[12px]"
        >
          <div class="font-medium leading-snug">
            <template v-if="store.updateState.phase === 'checking'">
              {{ t('settings.update.statusChecking') }}
            </template>
            <template v-else-if="store.updateState.phase === 'not-available'">
              {{ t('settings.update.statusUpToDate') }}
            </template>
            <template v-else-if="store.updateState.phase === 'available'">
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

          <div
            v-if="
              store.updateState.selectedAsset &&
              (store.updateState.phase === 'available' || store.updateState.phase === 'error')
            "
            class="flex items-center justify-between gap-2 rounded-lg px-2 py-1 bg-surface-active/80 border border-hairline"
          >
            <div class="flex items-center gap-1.5 min-w-0 flex-1">
              <Package class="w-3.5 h-3.5 text-sys-blue shrink-0" />
              <span
                class="font-mono text-[11px] truncate"
                :title="store.updateState.selectedAsset.name"
              >
                {{ store.updateState.selectedAsset.name }}
              </span>
              <span
                v-if="store.updateState.selectedAsset.size > 0"
                class="text-[10.5px] opacity-75 font-mono tnum shrink-0"
              >
                {{ formatByteSize(store.updateState.selectedAsset.size) }}
              </span>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button
                type="button"
                class="w-6 h-6 rounded-md ui-control flex items-center justify-center cursor-pointer active:scale-95"
                :title="
                  copiedUpdateUrl
                    ? t('settings.update.copiedLinkBtn')
                    : t('settings.update.copyLinkBtn')
                "
                @click="copySelectedUpdateUrl()"
              >
                <Check v-if="copiedUpdateUrl" class="w-3 h-3 text-sys-green" />
                <Copy v-else class="w-3 h-3" />
              </button>
              <button
                type="button"
                class="w-6 h-6 rounded-md ui-control flex items-center justify-center cursor-pointer active:scale-95"
                :title="t('settings.update.browserDownloadBtn')"
                @click="store.openUpdateAssetUrl()"
              >
                <ExternalLink class="w-3 h-3" />
              </button>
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

          <div
            v-if="
              store.updateState.phase === 'downloading' &&
              canCancelUpdateDownload &&
              store.updateState.stageNote !== 'extracting'
            "
            class="flex justify-end"
          >
            <UiButton size="xs" variant="desktop" @click="store.cancelUpdateDownload()">
              {{ t('settings.update.cancelDownloadBtn') }}
            </UiButton>
          </div>

          <div
            v-if="
              (store.updateState.phase === 'available' ||
                store.updateState.phase === 'downloaded') &&
              store.updateState.releaseNotes
            "
            class="max-h-36 overflow-y-auto pr-1"
          >
            <ReleaseNotesView :notes="store.updateState.releaseNotes" />
          </div>

          <p
            v-if="store.updateState.phase === 'available'"
            class="text-[11px] opacity-85 leading-snug"
          >
            {{ t(resolveAvailableHintKey(store.updateState)) }}
          </p>

          <p
            v-if="
              store.updateState.phase === 'downloaded' &&
              store.updateState.installMode === 'download-only' &&
              store.updateState.downloadedFilePath
            "
            class="text-[10.5px] font-mono opacity-80 truncate"
            :title="store.updateState.downloadedFilePath"
          >
            {{ t('settings.update.savedToLabel', { path: store.updateState.downloadedFilePath }) }}
          </p>

          <div
            v-if="store.updateState.phase === 'available'"
            class="flex flex-wrap items-center justify-end gap-1.5 pt-0.5"
          >
            <UiButton
              size="xs"
              variant="desktop"
              @click="store.skipUpdateVersion(store.updateState.availableVersion)"
            >
              {{ t('settings.update.skipVersionBtn') }}
            </UiButton>
            <UiButton size="xs" variant="desktop" @click="store.dismissUpdate()">
              {{ t('settings.update.notNowBtn') }}
            </UiButton>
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
          </div>

          <div
            v-else-if="store.updateState.phase === 'downloaded'"
            class="flex flex-wrap items-center justify-end gap-1.5 pt-0.5"
          >
            <template v-if="store.updateState.installMode === 'download-only'">
              <UiButton size="xs" variant="desktop" @click="store.revealDownloadedUpdate()">
                <template #icon><FolderOpen class="w-3 h-3" /></template>
                {{ isMac ? t('settings.update.revealInFinderBtn') : t('settings.update.revealInFolderBtn') }}
              </UiButton>
              <UiButton size="xs" variant="primary" @click="store.openDownloadedUpdate()">
                <template #icon><PackageOpen class="w-3 h-3" /></template>
                {{ t('settings.update.openPackageBtn') }}
              </UiButton>
            </template>
            <template v-else>
              <UiButton size="xs" variant="desktop" @click="store.dismissUpdate()">
                {{ t('settings.update.notNowBtn') }}
              </UiButton>
              <UiButton size="xs" variant="primary" @click="store.installUpdate()">
                <template #icon><RotateCcw class="w-3 h-3" /></template>
                {{
                  store.updateState.installMode === 'portable'
                    ? t('settings.update.restartAndUpdateBtn')
                    : t('settings.update.installNowBtn')
                }}
              </UiButton>
            </template>
          </div>
        </UiInsetPanel>
      </div>
    </UiCard>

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

    <!-- Window Card -->
    <UiCard>
      <UiCardHeader :title="t('settings.window.title')">
        <template #icon><Monitor class="w-4 h-4 text-sys-blue" /></template>
      </UiCardHeader>

      <div class="flex flex-col gap-3 text-[12px]">
        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span class="text-label-secondary font-medium tnum">{{
            t('settings.window.gameZoom', { percent: zoomPercent })
          }}</span>
          <div class="ui-field inline-flex items-center gap-0.5 rounded-xl p-0.5 ml-auto">
            <button
              type="button"
              class="w-6 h-6 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95"
              @click="store.setGameZoom(clampGameZoomFactor((store.layout.gameZoomFactor ?? 1) - 0.1))"
            >
              <Minus class="w-3 h-3" />
            </button>
            <button
              type="button"
              class="px-2.5 h-6 rounded-lg text-label-primary hover:bg-slate-500/10 font-mono tnum font-semibold cursor-pointer"
              :title="t('settings.window.gameZoomResetTip', { percent: zoomPercent })"
              @click="store.setGameZoom(DEFAULT_GAME_ZOOM_FACTOR)"
            >
              {{ zoomPercent }}%
            </button>
            <button
              type="button"
              class="w-6 h-6 rounded-lg ui-control flex items-center justify-center cursor-pointer active:scale-95"
              @click="store.setGameZoom(clampGameZoomFactor((store.layout.gameZoomFactor ?? 1) + 0.1))"
            >
              <Plus class="w-3 h-3" />
            </button>
          </div>
        </div>

        <UiSettingRow
          :label="t('settings.window.alwaysOnTop')"
          :model-value="store.layout.alwaysOnTop"
          @update:model-value="store.toggleAlwaysOnTop()"
        >
          <template #meta><Pin class="w-3.5 h-3.5 text-sys-blue" /></template>
        </UiSettingRow>

        <UiSettingRow
          :label="t('settings.window.keepRunningInBackground')"
          :description="t('settings.window.keepRunningInBackgroundHint')"
          :model-value="store.appSettings.keepRunningInBackground"
          @update:model-value="store.setKeepRunningInBackground($event)"
        />

        <UiSettingRow
          :label="t('settings.window.overlayPersistentWhenUnfocused')"
          :description="t('settings.window.overlayPersistentWhenUnfocusedHint')"
          :model-value="store.appSettings.overlayPersistentWhenUnfocused"
          @update:model-value="store.setOverlayPersistentWhenUnfocused($event)"
        />

        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 pt-0.5">
          <span class="text-label-secondary font-medium shrink-0">{{
            t('settings.window.companionDock')
          }}</span>
          <div class="flex flex-wrap items-center gap-1.5 ml-auto max-w-full">
            <UiSegmentedControl
              class="max-w-full"
              size="xs"
              :model-value="store.dockState.companionMode"
              :options="dockSideOptions"
              @update:model-value="store.setCompanionDockMode($event as WindowDockSide)"
            />
            <UiButton
              size="xs"
              variant="desktop"
              :title="t('settings.window.closeAllCompanionsTip')"
              @click="store.closeAllCompanions()"
            >
              {{ t('settings.window.closeAllCompanions') }}
            </UiButton>
          </div>
        </div>

        <div class="hairline-t pt-2.5 flex flex-col gap-1.5">
          <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <span class="text-label-secondary font-medium shrink-0">{{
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
          <p class="text-[11px] text-label-tertiary leading-snug">
            {{ t('settings.window.gameEntryHint') }}
          </p>
        </div>
      </div>
    </UiCard>

    <!-- Game Input Card -->
    <UiCard>
      <UiCardHeader :title="t('settings.gameInput.title')">
        <template #icon><Keyboard class="w-4 h-4 text-sys-blue" /></template>
      </UiCardHeader>

      <div class="flex flex-col gap-3 text-[12px]">
        <UiSettingRow
          :label="t('settings.gameInput.raidAutoPaste')"
          :description="t('settings.gameInput.raidAutoPasteHint')"
          :model-value="store.appSettings.raidIdAutoPasteEnabled"
          @update:model-value="store.setRaidIdAutoPasteEnabled($event)"
        />
      </div>
    </UiCard>

    <!-- Boss Key Card -->
    <UiCard>
      <UiCardHeader :title="t('settings.bossKey.title')">
        <template #icon><Keyboard class="w-4 h-4 text-sys-blue" /></template>
        <template #badge>
          <UiBadge
            v-if="!store.appSettings.bossKeyError && store.appSettings.bossKey.enabled && store.appSettings.bossKeyRegistered"
            variant="green"
            dot
            mono
          >
            {{ formatBossKeyLabel(store.appSettings.bossKey.accelerator) }}
          </UiBadge>
        </template>
        <template #actions>
          <UiToggleSwitch
            :model-value="store.appSettings.bossKey.enabled"
            :aria-label="t('settings.bossKey.ariaLabel')"
            @update:model-value="store.updateBossKey({ enabled: $event })"
          />
        </template>
      </UiCardHeader>

      <div class="flex flex-col gap-2.5 text-[12px]">
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="flex-1 px-2.5 py-1.5 rounded-lg border font-mono tnum text-left transition-all cursor-pointer"
            :class="
              recordingBossKey
                ? 'bg-sys-blueBg border-sky-500 text-sys-blue'
                : 'ui-input hover:border-sky-500/40'
            "
            @click="recordingBossKey = !recordingBossKey; bossKeyHint = null"
            @keydown="onBossKeyRecordKeydown"
          >
            {{
              recordingBossKey
                ? t('settings.bossKey.pressCombo')
                : store.appSettings.bossKey.accelerator
                  ? formatBossKeyLabel(store.appSettings.bossKey.accelerator)
                  : t('settings.bossKey.unset')
            }}
          </button>
          <UiButton
            v-for="preset in BOSS_KEY_PRESETS"
            :key="preset"
            size="xs"
            variant="desktop"
            class="font-mono"
            @click="applyBossKeyPreset(preset)"
          >
            {{ preset }}
          </UiButton>
        </div>

        <div v-if="bossKeyHint" class="text-[11.5px] text-sys-amber">
          {{ bossKeyHint }}
        </div>
        <UiInsetPanel v-if="store.appSettings.bossKeyError" tone="rose" class="text-[12px]">
          {{ t('settings.bossKey.conflictPrefix', { error: store.appSettings.bossKeyError }) }}
        </UiInsetPanel>

        <UiSettingRow
          :label="t('settings.bossKey.muteOnHide')"
          :model-value="store.appSettings.bossKey.muteOnHide"
          @update:model-value="store.updateBossKey({ muteOnHide: $event })"
        />
      </div>
    </UiCard>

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

    <!-- Experimental Local Userscripts Card -->
    <UiCard>
      <UiCardHeader :title="t('settings.userscripts.title')">
        <template #icon><FileCode2 class="w-4 h-4 text-sys-amber" /></template>
        <template #badge><UiBadge variant="amber">{{ t('settings.userscripts.badge') }}</UiBadge></template>
        <template #actions>
          <UiToggleSwitch
            :model-value="store.userscriptStatus.masterEnabled"
            :aria-label="t('settings.userscripts.ariaLabel')"
            :disabled="userscriptBusy"
            @update:model-value="onUserscriptMasterSwitch"
          />
        </template>
      </UiCardHeader>

      <p class="text-[12px] text-label-tertiary leading-relaxed">
        {{ t('settings.userscripts.description') }}
      </p>

      <UiInsetPanel
        v-if="pendingUserscriptRiskConfirm && !store.userscriptStatus.masterEnabled"
        tone="amber"
        class="flex flex-col gap-2 text-[12px] animate-fade-soft"
      >
        <div class="flex items-center gap-1.5 font-semibold">
          <AlertTriangle class="w-3.5 h-3.5 shrink-0" />
          <span>{{ t('settings.userscripts.confirmTitle') }}</span>
        </div>
        <p class="opacity-90 leading-relaxed">
          {{ t('settings.userscripts.confirmBody') }}
        </p>
        <div class="flex items-center justify-end gap-2">
          <UiButton size="xs" variant="desktop" @click="cancelEnableUserscripts">{{
            t('settings.userscripts.confirmCancel')
          }}</UiButton>
          <UiButton size="xs" variant="primary" :disabled="userscriptBusy" @click="confirmEnableUserscripts">{{
            t('settings.userscripts.confirmEnable')
          }}</UiButton>
        </div>
      </UiInsetPanel>

      <UiInsetPanel
        v-else-if="store.userscriptStatus.masterEnabled"
        tone="amber"
        class="text-[12px]"
      >
        {{ t('settings.userscripts.enabledNote') }}
      </UiInsetPanel>

      <UiInsetPanel v-if="store.userscriptStatus.error" tone="rose" class="text-[12px]">
        {{ store.userscriptStatus.error }}
      </UiInsetPanel>

      <div
        class="flex flex-col gap-3 transition-all duration-150"
        :class="userscriptsLocked ? 'opacity-45 grayscale pointer-events-none select-none' : ''"
        :aria-disabled="userscriptsLocked ? 'true' : undefined"
      >
        <div class="flex flex-col gap-2">
          <div class="flex items-center gap-1.5">
            <input
              v-model="userscriptUrlInput"
              type="url"
              class="flex-1 min-w-0 h-7 px-2.5 rounded-lg ui-input text-[11.5px] font-mono"
              :placeholder="t('settings.userscripts.urlPlaceholder')"
              :disabled="userscriptControlsDisabled"
              @keydown.enter.prevent="handleImportUserscriptUrl"
            />
            <UiButton
              size="xs"
              variant="desktop"
              class="shrink-0"
              :disabled="userscriptControlsDisabled || !userscriptUrlInput.trim()"
              @click="handleImportUserscriptUrl"
            >
              <template #icon><Download class="w-3.5 h-3.5 text-sys-blue" /></template>
              {{
                userscriptUrlBusy
                  ? t('settings.userscripts.importingUrlBtn')
                  : t('settings.userscripts.importUrlBtn')
              }}
            </UiButton>
          </div>

          <UiInsetPanel borderless class="flex flex-col gap-1.5 px-3 py-2 text-[11.5px]">
            <div class="font-medium text-label-secondary">
              {{ t('settings.userscripts.exampleSectionTitle') }}
            </div>
            <p class="text-[11px] text-label-tertiary leading-snug">
              {{ t('settings.userscripts.exampleSectionDesc') }}
            </p>
            <div class="flex items-center justify-between gap-2 pt-0.5">
              <div class="min-w-0">
                <div class="text-label-primary font-medium truncate">
                  {{ t('settings.userscripts.exampleBlhxfyName') }}
                </div>
                <div class="text-[10.5px] text-label-tertiary font-mono truncate">
                  {{ COMMUNITY_EXAMPLE_SCRIPT_URL }}
                </div>
              </div>
              <UiButton
                size="xs"
                variant="desktop"
                class="shrink-0"
                :disabled="userscriptControlsDisabled"
                @click="fillCommunityExampleUrl"
              >
                {{ t('settings.userscripts.exampleFillBtn') }}
              </UiButton>
            </div>
          </UiInsetPanel>
        </div>

        <div class="flex items-center gap-2">
          <UiButton
            size="xs"
            variant="desktop"
            :disabled="userscriptControlsDisabled"
            @click="handleImportUserscript"
          >
            <template #icon><Upload class="w-3.5 h-3.5 text-sys-blue" /></template>
            {{ t('settings.userscripts.importBtn') }}
          </UiButton>
        </div>

        <UiInsetPanel
          v-if="store.userscriptStatus.scripts.length === 0"
          borderless
          class="text-[11.5px] text-label-tertiary px-3 py-2"
        >
          {{ t('settings.userscripts.emptyList') }}
        </UiInsetPanel>

        <div v-else class="flex flex-col gap-2">
          <UiInsetPanel
            v-for="script in store.userscriptStatus.scripts"
            :key="script.id"
            borderless
            class="flex flex-col gap-1.5 px-3 py-2 text-[11.5px]"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0 flex items-center gap-1.5">
                <span class="font-semibold text-label-primary truncate">{{ script.meta.name }}</span>
                <UiBadge variant="neutral" mono>v{{ script.meta.version }}</UiBadge>
              </div>
              <div class="flex items-center gap-1 shrink-0">
                <button
                  v-if="script.sourcePath || script.sourceUrl"
                  type="button"
                  class="w-6 h-6 rounded-lg ui-control flex items-center justify-center cursor-pointer"
                  :title="t('settings.userscripts.reloadTip')"
                  :disabled="userscriptControlsDisabled"
                  @click="handleReloadUserscriptItem(script.id, script.meta.name)"
                >
                  <RefreshCw class="w-3 h-3" />
                </button>
                <button
                  type="button"
                  class="w-6 h-6 rounded-lg ui-control flex items-center justify-center text-sys-red cursor-pointer"
                  :title="t('settings.userscripts.deleteTip')"
                  :disabled="userscriptControlsDisabled"
                  @click="handleRemoveUserscriptItem(script.id)"
                >
                  <Trash2 class="w-3 h-3" />
                </button>
                <UiToggleSwitch
                  :model-value="script.enabled"
                  :aria-label="script.meta.name"
                  :disabled="userscriptControlsDisabled"
                  @update:model-value="handleToggleUserscriptItem(script.id, $event)"
                />
              </div>
            </div>

            <div v-if="script.meta.description" class="text-label-tertiary leading-snug">
              {{ script.meta.description }}
            </div>

            <div class="text-[11px] text-label-tertiary font-mono truncate">
              {{ t('settings.userscripts.scopePrefix') }}{{ script.effectiveMatches.join(', ') }}
            </div>
            <div v-if="script.sourceUrl" class="text-[11px] text-label-tertiary font-mono truncate">
              {{ script.sourceUrl }}
            </div>

            <div
              v-for="warn in script.warnings"
              :key="warn"
              class="flex items-center gap-1 text-[11px] text-sys-amber"
            >
              <AlertTriangle class="w-3 h-3 shrink-0" />
              <span>{{ formatUserscriptWarning(warn) }}</span>
            </div>
          </UiInsetPanel>
        </div>

        <label
          class="flex items-start gap-2 text-[11.5px] text-label-tertiary select-none pt-0.5"
          :class="userscriptControlsDisabled ? 'cursor-not-allowed' : 'cursor-pointer'"
          :title="t('settings.userscripts.clipboardReadDesc')"
        >
          <input
            type="checkbox"
            class="mt-0.5 accent-amber-500 cursor-pointer"
            :checked="store.userscriptStatus.clipboardReadEnabled"
            :disabled="userscriptControlsDisabled"
            @change="handleToggleUserscriptClipboardRead(($event.target as HTMLInputElement).checked)"
          />
          <span>{{ t('settings.userscripts.clipboardReadLabel') }}</span>
        </label>
      </div>

      <UiInsetPanel
        v-if="userscriptFeedback"
        :tone="userscriptFeedback.type === 'err' ? 'rose' : userscriptFeedback.type === 'warn' ? 'amber' : 'sky'"
        class="text-[11.5px] animate-fade-soft break-all"
      >
        {{ userscriptFeedback.text }}
      </UiInsetPanel>
    </UiCard>

    <!-- Data & Config Management Card -->
    <UiCard>
      <UiCardHeader :title="t('settings.dataManagement.title')">
        <template #icon><Database class="w-4 h-4 text-sys-blue" /></template>
        <template #badge><UiBadge variant="neutral">{{ t('settings.dataManagement.badge') }}</UiBadge></template>
      </UiCardHeader>

      <!-- Unified Config Export / Import / Reset -->
      <div class="flex flex-col gap-2">
        <div class="text-[12px] font-semibold text-label-primary">
          {{ t('settings.dataManagement.configSectionTitle') }}
        </div>
        <p class="text-[11.5px] text-label-tertiary leading-relaxed">
          {{ t('settings.dataManagement.configSectionDesc') }}
        </p>
        <label class="flex items-start gap-2 text-[11.5px] text-label-secondary cursor-pointer select-none">
          <input
            v-model="includeAccountsInBackup"
            type="checkbox"
            class="mt-0.5 accent-sky-500 cursor-pointer"
          />
          <span>{{ t('settings.dataManagement.includeAccountsOption') }}</span>
        </label>
        <div class="flex flex-wrap items-center gap-2">
          <UiButton
            size="xs"
            variant="desktop"
            :disabled="dataActionBusy"
            @click="handleExportBrowserConfig"
          >
            <template #icon><Download class="w-3.5 h-3.5 text-sys-blue" /></template>
            {{ t('settings.dataManagement.exportBrowserBtn') }}
          </UiButton>
          <UiButton
            size="xs"
            variant="desktop"
            :disabled="dataActionBusy"
            @click="handleImportBrowserConfig"
          >
            <template #icon><Upload class="w-3.5 h-3.5 text-sys-blue" /></template>
            {{ t('settings.dataManagement.importBrowserBtn') }}
          </UiButton>
          <UiButton
            size="xs"
            variant="desktop"
            :disabled="dataActionBusy"
            @click="confirmResetBrowser = !confirmResetBrowser; confirmClearAllData = false"
          >
            <template #icon><RotateCcw class="w-3.5 h-3.5 text-sys-amber" /></template>
            {{ t('settings.dataManagement.resetBrowserBtn') }}
          </UiButton>
        </div>

        <UiInsetPanel
          v-if="confirmResetBrowser"
          tone="amber"
          class="flex flex-col gap-2 text-[11.5px] animate-fade-soft"
        >
          <div class="font-semibold">{{ t('settings.dataManagement.resetBrowserConfirmTitle') }}</div>
          <p class="opacity-90 leading-snug">
            {{ t('settings.dataManagement.resetBrowserConfirmDesc') }}
          </p>
          <div class="flex items-center justify-end gap-2">
            <UiButton size="xs" variant="desktop" @click="confirmResetBrowser = false">
              {{ t('common.cancel') }}
            </UiButton>
            <UiButton
              size="xs"
              variant="primary"
              :disabled="dataActionBusy"
              @click="handleConfirmResetBrowserSettings"
            >
              {{ t('settings.dataManagement.resetBrowserConfirmBtn') }}
            </UiButton>
          </div>
        </UiInsetPanel>
      </div>

      <!-- Danger Zone: Clear All Data -->
      <div class="hairline-t pt-3 flex flex-col gap-2">
        <div class="text-[12px] font-semibold text-sys-red">
          {{ t('settings.dataManagement.dangerSectionTitle') }}
        </div>
        <p class="text-[11.5px] text-label-tertiary leading-relaxed">
          {{ t('settings.dataManagement.dangerSectionDesc') }}
        </p>
        <label class="flex items-start gap-2 text-[11.5px] text-label-secondary cursor-pointer select-none">
          <input
            v-model="resetTarouHostOnClear"
            type="checkbox"
            class="mt-0.5 accent-rose-500 cursor-pointer"
          />
          <span>{{ t('settings.dataManagement.resetTarouOption') }}</span>
        </label>
        <label class="flex items-start gap-2 text-[11.5px] text-label-secondary cursor-pointer select-none">
          <input
            v-model="clearEngineDiskCache"
            type="checkbox"
            class="mt-0.5 accent-rose-500 cursor-pointer"
          />
          <span>{{ t('settings.dataManagement.clearEngineCacheOption') }}</span>
        </label>
        <div class="pt-0.5">
          <UiButton
            size="xs"
            variant="danger"
            :disabled="dataActionBusy"
            @click="confirmClearAllData = !confirmClearAllData; confirmResetBrowser = false"
          >
            <template #icon><Trash2 class="w-3.5 h-3.5" /></template>
            {{ t('settings.dataManagement.clearAllBtn') }}
          </UiButton>
        </div>

        <UiInsetPanel
          v-if="confirmClearAllData"
          tone="rose"
          class="flex flex-col gap-2 text-[11.5px] animate-fade-soft"
        >
          <div class="font-semibold">{{ t('settings.dataManagement.clearAllConfirmTitle') }}</div>
          <p class="opacity-90 leading-snug">
            {{ t('settings.dataManagement.clearAllConfirmDesc') }}
          </p>
          <div class="flex items-center justify-end gap-2">
            <UiButton size="xs" variant="desktop" @click="confirmClearAllData = false">
              {{ t('common.cancel') }}
            </UiButton>
            <UiButton
              size="xs"
              variant="danger"
              :disabled="dataActionBusy"
              @click="handleConfirmClearAllData"
            >
              {{ t('settings.dataManagement.clearAllConfirmBtn') }}
            </UiButton>
          </div>
        </UiInsetPanel>
      </div>

      <UiInsetPanel
        v-if="dataFeedback"
        :tone="dataFeedback.type === 'err' ? 'rose' : dataFeedback.type === 'warn' ? 'amber' : 'sky'"
        class="text-[12px] animate-fade-soft break-all"
      >
        {{ dataFeedback.text }}
      </UiInsetPanel>
    </UiCard>

    <!-- Diagnostics Card -->
    <UiCard>
      <UiCardHeader :title="t('settings.debugMode.title')">
        <template #icon><Bug class="w-4 h-4 text-sys-blue" /></template>
      </UiCardHeader>
      <UiSettingRow
        :label="t('settings.debugMode.label')"
        :description="t('settings.debugMode.description')"
        :model-value="store.appSettings.debugMode"
        @update:model-value="store.setDebugMode($event)"
      />
    </UiCard>
  </div>
</template>
