<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  AlertTriangle,
  Download,
  Eraser,
  FileCode2,
  RefreshCw,
  RotateCw,
  Trash2,
  Upload,
} from 'lucide-vue-next'
import type { UserscriptItem } from '@shared/userscripts'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiCheckbox from '../../components/ui/UiCheckbox.vue'
import UiConfirmAction from '../../components/ui/UiConfirmAction.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../../components/ui/UiToggleSwitch.vue'

const store = useShellStore()
const { t } = useI18n()

const pendingUserscriptRiskConfirm = ref(false)
const confirmRemoveScriptId = ref<string | null>(null)
const userscriptBusy = ref(false)
const userscriptUrlBusy = ref(false)
const userscriptUrlInput = ref('')
const userscriptFeedback = ref<{
  type: 'ok' | 'warn' | 'err'
  text: string
  showReloadGame?: boolean
} | null>(null)
const userscriptControlsDisabled = computed(
  () => !store.userscriptStatus.masterEnabled || userscriptBusy.value,
)
const hasReloadableScripts = computed(() =>
  store.userscriptStatus.scripts.some((s) => Boolean(s.sourcePath || s.sourceUrl)),
)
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
  const wasLoaded = store.userscriptStatus.loaded
  pendingUserscriptRiskConfirm.value = false
  userscriptBusy.value = true
  void store
    .setUserscriptsMasterEnabled(false)
    .then((res) => {
      if (!res.ok) {
        userscriptFeedback.value = { type: 'err', text: res.error || t('common.unknownError') }
      } else if (wasLoaded) {
        userscriptFeedback.value = {
          type: 'warn',
          text: t('settings.userscripts.reloadPageHint'),
          showReloadGame: true,
        }
      } else {
        userscriptFeedback.value = null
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
    const res = await store.setUserscriptsMasterEnabled(true, true)
    if (!res.ok) {
      userscriptFeedback.value = { type: 'err', text: res.error || t('common.unknownError') }
    } else if (res.status.scripts.some((s) => s.enabled)) {
      userscriptFeedback.value = {
        type: 'ok',
        text: t('settings.userscripts.reloadPageHint'),
        showReloadGame: true,
      }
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
      showReloadGame: store.userscriptStatus.masterEnabled,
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
      showReloadGame: store.userscriptStatus.masterEnabled,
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
      userscriptFeedback.value = {
        type: 'ok',
        text: t('settings.userscripts.reloadPageHint'),
        showReloadGame: true,
      }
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
        showReloadGame: store.userscriptStatus.masterEnabled,
      }
    }
  } finally {
    userscriptBusy.value = false
  }
}

async function handleReloadAllUserscripts(): Promise<void> {
  if (userscriptControlsDisabled.value) return
  userscriptBusy.value = true
  try {
    const res = await store.reloadAllUserscripts()
    if (!res.ok) {
      userscriptFeedback.value = { type: 'err', text: res.error || t('common.unknownError') }
      return
    }
    const msg = t('settings.userscripts.reloadedAllMsg')
    userscriptFeedback.value = {
      type: 'ok',
      text: store.userscriptStatus.masterEnabled
        ? `${msg} · ${t('settings.userscripts.reloadPageHint')}`
        : msg,
      showReloadGame: store.userscriptStatus.masterEnabled,
    }
  } finally {
    userscriptBusy.value = false
  }
}

async function handleClearUserscriptStorage(scriptId: string, name: string): Promise<void> {
  if (userscriptControlsDisabled.value) return
  userscriptBusy.value = true
  try {
    const res = await store.clearUserscriptStorage(scriptId)
    if (!res.ok) {
      userscriptFeedback.value = { type: 'err', text: res.error || t('common.unknownError') }
      return
    }
    const msg = t('settings.userscripts.clearedStorageMsg', { name })
    userscriptFeedback.value = {
      type: 'ok',
      text: store.userscriptStatus.masterEnabled
        ? `${msg} · ${t('settings.userscripts.reloadPageHint')}`
        : msg,
      showReloadGame: store.userscriptStatus.masterEnabled,
    }
  } finally {
    userscriptBusy.value = false
  }
}

function requestRemoveUserscriptItem(scriptId: string): void {
  if (userscriptControlsDisabled.value) return
  confirmRemoveScriptId.value = confirmRemoveScriptId.value === scriptId ? null : scriptId
}

async function confirmRemoveUserscriptItem(scriptId: string): Promise<void> {
  if (userscriptControlsDisabled.value) return
  confirmRemoveScriptId.value = null
  userscriptBusy.value = true
  try {
    const res = await store.removeUserscript(scriptId)
    if (!res.ok) {
      userscriptFeedback.value = { type: 'err', text: res.error || t('common.unknownError') }
    } else if (store.userscriptStatus.masterEnabled) {
      userscriptFeedback.value = {
        type: 'warn',
        text: t('settings.userscripts.reloadPageHint'),
        showReloadGame: true,
      }
    }
  } finally {
    userscriptBusy.value = false
  }
}

function handleReloadGamePage(): void {
  store.reloadGame()
  userscriptFeedback.value = null
}

function formatPermissionsSummary(script: UserscriptItem): string {
  const grants = script.meta.grants.filter((g) => g !== 'none')
  const parts: string[] = [
    grants.length > 0 ? grants.join(', ') : t('settings.userscripts.noPermissions'),
  ]
  if (script.meta.connects.length > 0) {
    parts.push(`@connect: ${script.meta.connects.join(', ')}`)
  }
  parts.push(`run-at: ${script.meta.runAt}`)
  if (script.cachedRequires && script.cachedRequires.length > 0) {
    parts.push(
      t('settings.userscripts.requiresCachedLabel', { count: script.cachedRequires.length }),
    )
  }
  return parts.join(' · ')
}

function formatUserscriptWarning(code: string): string {
  if (code === 'broadScopeRestricted') return t('settings.userscripts.warnBroadScope')
  if (code === 'remoteRequireIgnored') return t('settings.userscripts.warnRemoteRequire')
  if (code === 'remoteRequireFailed') return t('settings.userscripts.warnRemoteRequireFailed')
  if (code === 'broadConnect') return t('settings.userscripts.warnBroadConnect')
  if (code === 'noConnectWhitelist') return t('settings.userscripts.warnNoConnect')
  return code
}
</script>

<template>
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

    <p class="text-fs-12 text-label-tertiary leading-relaxed">
      {{ t('settings.userscripts.description') }}
    </p>

    <UiInsetPanel
      v-if="pendingUserscriptRiskConfirm && !store.userscriptStatus.masterEnabled"
      tone="amber"
      class="flex flex-col gap-2 text-fs-12 animate-fade-soft"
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
      class="text-fs-12"
    >
      {{ t('settings.userscripts.enabledNote') }}
    </UiInsetPanel>

    <UiInsetPanel v-if="store.userscriptStatus.error" tone="rose" class="text-fs-12">
      {{ store.userscriptStatus.error }}
    </UiInsetPanel>

    <div
      v-if="store.userscriptStatus.masterEnabled"
      class="flex flex-col gap-3 animate-fade-soft"
    >
      <div class="flex flex-col gap-2">
        <div class="flex items-center gap-1.5">
          <input
            v-model="userscriptUrlInput"
            type="url"
            class="flex-1 min-w-0 min-h-7 py-1 px-2.5 rounded-lg ui-input text-fs-115 font-mono"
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

        <UiInsetPanel borderless class="flex flex-col gap-1.5 px-3 py-2 text-fs-115">
          <div class="font-medium text-label-secondary">
            {{ t('settings.userscripts.exampleSectionTitle') }}
          </div>
          <p class="text-fs-11 text-label-tertiary leading-snug">
            {{ t('settings.userscripts.exampleSectionDesc') }}
          </p>
          <div class="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div class="min-w-0">
              <div class="text-label-primary font-medium truncate">
                {{ t('settings.userscripts.exampleBlhxfyName') }}
              </div>
              <div class="text-fs-105 text-label-tertiary font-mono truncate">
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

      <div class="flex items-center gap-2 flex-wrap">
        <UiButton
          size="xs"
          variant="desktop"
          :disabled="userscriptControlsDisabled"
          @click="handleImportUserscript"
        >
          <template #icon><Upload class="w-3.5 h-3.5 text-sys-blue" /></template>
          {{ t('settings.userscripts.importBtn') }}
        </UiButton>
        <UiButton
          v-if="hasReloadableScripts"
          size="xs"
          variant="desktop"
          :disabled="userscriptControlsDisabled"
          @click="handleReloadAllUserscripts"
        >
          <template #icon><RefreshCw class="w-3.5 h-3.5" /></template>
          {{ t('settings.userscripts.reloadAllBtn') }}
        </UiButton>
      </div>

      <UiInsetPanel
        v-if="store.userscriptStatus.scripts.length === 0"
        borderless
        class="text-fs-115 text-label-tertiary px-3 py-2"
      >
        {{ t('settings.userscripts.emptyList') }}
      </UiInsetPanel>

      <div v-else class="flex flex-col gap-2">
        <UiInsetPanel
          v-for="script in store.userscriptStatus.scripts"
          :key="script.id"
          borderless
          class="flex flex-col gap-1.5 px-3 py-2 text-fs-115"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0 flex items-center gap-1.5 flex-wrap">
              <span class="font-semibold text-label-primary truncate">{{ script.meta.name }}</span>
              <UiBadge variant="neutral" mono>v{{ script.meta.version }}</UiBadge>
              <UiBadge
                :variant="
                  store.userscriptStatus.error && script.enabled
                    ? 'red'
                    : script.enabled && store.userscriptStatus.loaded
                      ? 'green'
                      : script.enabled
                        ? 'amber'
                        : 'neutral'
                "
                dot
              >
                {{
                  store.userscriptStatus.error && script.enabled
                    ? t('settings.userscripts.errorBadge')
                    : script.enabled && store.userscriptStatus.loaded
                      ? t('settings.userscripts.enabledBadge')
                      : script.enabled
                        ? t('settings.userscripts.pendingBadge')
                        : t('settings.userscripts.disabledBadge')
                }}
              </UiBadge>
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
                class="w-6 h-6 rounded-lg ui-control flex items-center justify-center cursor-pointer"
                :title="t('settings.userscripts.clearStorageTip')"
                :disabled="userscriptControlsDisabled"
                @click="handleClearUserscriptStorage(script.id, script.meta.name)"
              >
                <Eraser class="w-3 h-3" />
              </button>
              <button
                type="button"
                data-testid="userscript-delete-btn"
                class="w-6 h-6 rounded-lg ui-control flex items-center justify-center text-sys-red cursor-pointer"
                :title="t('settings.userscripts.deleteTip')"
                :aria-label="t('settings.userscripts.deleteTip')"
                :disabled="userscriptControlsDisabled"
                @click="requestRemoveUserscriptItem(script.id)"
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

          <UiConfirmAction
            :open="confirmRemoveScriptId === script.id"
            tone="rose"
            :description="t('settings.userscripts.deleteConfirmDesc', { name: script.meta.name })"
            :confirm-label="t('settings.userscripts.confirmDeleteBtn')"
            confirm-testid="userscript-delete-confirm"
            confirm-variant="danger"
            :disabled="userscriptControlsDisabled"
            @cancel="confirmRemoveScriptId = null"
            @confirm="confirmRemoveUserscriptItem(script.id)"
          />

          <div v-if="script.meta.description" class="text-label-tertiary leading-snug">
            {{ script.meta.description }}
          </div>

          <div
            class="text-fs-11 text-label-tertiary font-mono truncate"
            :title="script.effectiveMatches.join(', ')"
          >
            {{ t('settings.userscripts.scopePrefix') }}{{ script.effectiveMatches.join(', ') }}
          </div>
          <div
            v-if="script.sourceUrl || script.sourcePath"
            class="text-fs-11 text-label-tertiary font-mono truncate"
            :title="script.sourceUrl || script.sourcePath || undefined"
          >
            {{ t('settings.userscripts.sourcePrefix') }}{{ script.sourceUrl || script.sourcePath }}
          </div>
          <div
            class="text-fs-11 text-label-tertiary font-mono truncate"
            :title="formatPermissionsSummary(script)"
          >
            {{ t('settings.userscripts.permissionsPrefix') }}{{ formatPermissionsSummary(script) }}
          </div>

          <div
            v-for="warn in script.warnings"
            :key="warn"
            class="flex items-center gap-1 text-fs-11 text-sys-amber"
          >
            <AlertTriangle class="w-3 h-3 shrink-0" />
            <span>{{ formatUserscriptWarning(warn) }}</span>
          </div>
        </UiInsetPanel>
      </div>

      <div class="hairline-t pt-1">
        <UiSettingRow
          :label="t('settings.userscripts.toolbarButton')"
          :description="t('settings.userscripts.toolbarButtonHint')"
          :model-value="store.appSettings.userscriptsToolbarButtonEnabled"
          :disabled="userscriptControlsDisabled"
          :aria-label="t('settings.userscripts.toolbarButton')"
          @update:model-value="
            store.patchTopBarSettings({ userscriptsToolbarButtonEnabled: $event })
          "
        />
      </div>

      <UiCheckbox
        tone="amber"
        class="text-fs-115 text-label-tertiary pt-0.5"
        :model-value="store.userscriptStatus.clipboardReadEnabled"
        :disabled="userscriptControlsDisabled"
        :title="t('settings.userscripts.clipboardReadDesc')"
        @update:model-value="handleToggleUserscriptClipboardRead"
      >
        {{ t('settings.userscripts.clipboardReadLabel') }}
      </UiCheckbox>
    </div>

    <UiInsetPanel
      v-if="userscriptFeedback"
      :tone="userscriptFeedback.type === 'err' ? 'rose' : userscriptFeedback.type === 'warn' ? 'amber' : 'sky'"
      class="flex flex-wrap items-center justify-between gap-2 text-fs-115 animate-fade-soft break-all"
    >
      <span>{{ userscriptFeedback.text }}</span>
      <UiButton
        v-if="userscriptFeedback.showReloadGame"
        size="xs"
        variant="desktop"
        class="shrink-0"
        @click="handleReloadGamePage"
      >
        <template #icon><RotateCw class="w-3 h-3" /></template>
        {{ t('settings.userscripts.reloadGameNowBtn') }}
      </UiButton>
    </UiInsetPanel>
  </UiCard>
</template>
