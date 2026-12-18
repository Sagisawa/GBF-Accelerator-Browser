<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  AlertTriangle,
  ExternalLink,
  FolderPlus,
  PanelRightOpen,
  Puzzle,
  RefreshCw,
  Settings,
  Trash2,
} from 'lucide-vue-next'
import type {
  CustomExtensionItem,
  CustomExtensionViewTarget,
  CustomExtensionWarningCode,
} from '@shared/customExtensions'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../../components/ui/UiToggleSwitch.vue'

const store = useShellStore()
const { t } = useI18n()

const pendingRiskConfirm = ref(false)
const confirmRemoveId = ref<string | null>(null)
const busy = ref(false)
const feedback = ref<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null)
const controlsDisabled = computed(() => !store.customExtensionsStatus.masterEnabled || busy.value)

function onMasterSwitch(nextChecked: boolean): void {
  if (nextChecked) {
    pendingRiskConfirm.value = true
    return
  }
  pendingRiskConfirm.value = false
  confirmRemoveId.value = null
  busy.value = true
  void store
    .setCustomExtensionsMasterEnabled(false)
    .then((res) => {
      if (!res.ok) {
        feedback.value = { type: 'err', text: res.error || t('common.unknownError') }
      } else {
        feedback.value = null
      }
    })
    .catch((err: unknown) => {
      feedback.value = {
        type: 'err',
        text: err instanceof Error ? err.message : t('common.unknownError'),
      }
    })
    .finally(() => {
      busy.value = false
    })
}

async function confirmEnableDeveloperMode(): Promise<void> {
  pendingRiskConfirm.value = false
  busy.value = true
  try {
    // Main process refuses to enable without an explicit risk acknowledgement.
    const res = await store.setCustomExtensionsMasterEnabled(true, true)
    if (!res.ok) {
      feedback.value = { type: 'err', text: res.error || t('common.unknownError') }
    } else if (res.status.extensions.some((ext) => ext.enabled)) {
      feedback.value = { type: 'ok', text: t('settings.customExtensions.reloadPageHint') }
    } else {
      feedback.value = null
    }
  } finally {
    busy.value = false
  }
}

function cancelEnableDeveloperMode(): void {
  pendingRiskConfirm.value = false
}

async function handleImportDir(): Promise<void> {
  if (controlsDisabled.value) return
  busy.value = true
  try {
    const res = await store.importCustomExtensionDir()
    if (res.canceled) return
    if (!res.ok) {
      feedback.value = { type: 'err', text: res.error || t('common.unknownError') }
      return
    }
    const name = res.item?.manifest.name ?? ''
    const msg = t('settings.customExtensions.importedMsg', { name })
    feedback.value = {
      type: 'ok',
      text: `${msg} · ${t('settings.customExtensions.reloadPageHint')}`,
    }
  } finally {
    busy.value = false
  }
}

async function handleReloadAll(): Promise<void> {
  if (controlsDisabled.value) return
  busy.value = true
  try {
    const res = await store.reloadAllCustomExtensions()
    if (!res.ok) {
      feedback.value = { type: 'err', text: res.error || t('common.unknownError') }
      return
    }
    feedback.value = {
      type: 'ok',
      text: `${t('settings.customExtensions.reloadedAllMsg')} · ${t('settings.customExtensions.reloadPageHint')}`,
    }
  } finally {
    busy.value = false
  }
}

async function handleToggleItem(id: string, enabled: boolean): Promise<void> {
  if (controlsDisabled.value) return
  busy.value = true
  try {
    const res = await store.setCustomExtensionEnabled(id, enabled)
    if (!res.ok) {
      feedback.value = { type: 'err', text: res.error || t('common.unknownError') }
    } else {
      feedback.value = { type: 'ok', text: t('settings.customExtensions.reloadPageHint') }
    }
  } finally {
    busy.value = false
  }
}

async function handleReloadItem(id: string, name: string): Promise<void> {
  if (controlsDisabled.value) return
  busy.value = true
  try {
    const res = await store.reloadCustomExtension(id)
    if (!res.ok) {
      feedback.value = { type: 'err', text: res.error || t('common.unknownError') }
      return
    }
    feedback.value = {
      type: 'ok',
      text: `${t('settings.customExtensions.reloadedMsg', { name })} · ${t('settings.customExtensions.reloadPageHint')}`,
    }
  } finally {
    busy.value = false
  }
}

async function handleRemoveItem(id: string): Promise<void> {
  if (controlsDisabled.value) return
  if (confirmRemoveId.value !== id) {
    confirmRemoveId.value = id
    return
  }
  confirmRemoveId.value = null
  busy.value = true
  try {
    const res = await store.removeCustomExtension(id)
    if (!res.ok) {
      feedback.value = { type: 'err', text: res.error || t('common.unknownError') }
    }
  } catch (err) {
    feedback.value = {
      type: 'err',
      text: err instanceof Error ? err.message : t('common.unknownError'),
    }
  } finally {
    busy.value = false
  }
}

async function handleTriggerAction(id: string): Promise<void> {
  if (controlsDisabled.value) return
  const res = await store.triggerCustomExtensionAction(id)
  if (!res.ok) {
    feedback.value = { type: 'err', text: res.error || t('common.unknownError') }
  }
}

async function handleOpenView(id: string, target: CustomExtensionViewTarget): Promise<void> {
  if (controlsDisabled.value) return
  const res = await store.openCustomExtensionView(id, target)
  if (!res.ok) {
    feedback.value = { type: 'err', text: res.error || t('common.unknownError') }
  }
}

function formatPermissionsSummary(ext: CustomExtensionItem): string {
  const perms = [...ext.manifest.permissions, ...ext.manifest.hostPermissions]
  return perms.length > 0 ? perms.join(', ') : t('settings.customExtensions.noPermissions')
}

function formatWarning(code: CustomExtensionWarningCode): string {
  if (code === 'mv2Deprecated') return t('settings.customExtensions.warnMv2Deprecated')
  if (code === 'unsupportedPermissions') return t('settings.customExtensions.warnUnsupportedPermissions')
  if (code === 'capabilityGaps') return t('settings.customExtensions.warnCapabilityGaps')
  return code
}
</script>

<template>
  <UiCard>
    <UiCardHeader :title="t('settings.customExtensions.title')">
      <template #icon><Puzzle class="w-4 h-4 text-sys-amber" /></template>
      <template #badge><UiBadge variant="amber">{{ t('settings.customExtensions.badge') }}</UiBadge></template>
      <template #actions>
        <UiToggleSwitch
          :model-value="store.customExtensionsStatus.masterEnabled"
          :aria-label="t('settings.customExtensions.ariaLabel')"
          :disabled="busy"
          @update:model-value="onMasterSwitch"
        />
      </template>
    </UiCardHeader>

    <p class="text-[12px] text-label-tertiary leading-relaxed">
      {{ t('settings.customExtensions.description') }}
    </p>

    <UiInsetPanel
      v-if="pendingRiskConfirm && !store.customExtensionsStatus.masterEnabled"
      tone="amber"
      class="flex flex-col gap-2 text-[12px] animate-fade-soft"
    >
      <div class="flex items-center gap-1.5 font-semibold">
        <AlertTriangle class="w-3.5 h-3.5 shrink-0" />
        <span>{{ t('settings.customExtensions.confirmTitle') }}</span>
      </div>
      <p class="opacity-90 leading-relaxed">
        {{ t('settings.customExtensions.confirmBody') }}
      </p>
      <div class="flex items-center justify-end gap-2">
        <UiButton size="xs" variant="desktop" @click="cancelEnableDeveloperMode">{{
          t('settings.customExtensions.confirmCancel')
        }}</UiButton>
        <UiButton size="xs" variant="primary" :disabled="busy" @click="confirmEnableDeveloperMode">{{
          t('settings.customExtensions.confirmEnable')
        }}</UiButton>
      </div>
    </UiInsetPanel>

    <UiInsetPanel
      v-else-if="store.customExtensionsStatus.masterEnabled"
      tone="amber"
      class="text-[12px]"
    >
      {{ t('settings.customExtensions.enabledNote') }}
    </UiInsetPanel>

    <UiInsetPanel v-if="store.customExtensionsStatus.error" tone="rose" class="text-[12px]">
      {{ store.customExtensionsStatus.error }}
    </UiInsetPanel>

    <div
      v-if="store.customExtensionsStatus.masterEnabled"
      class="flex flex-col gap-3 animate-fade-soft"
    >
      <div class="flex items-center gap-2 flex-wrap">
        <UiButton
          size="xs"
          variant="desktop"
          :disabled="controlsDisabled"
          @click="handleImportDir"
        >
          <template #icon><FolderPlus class="w-3.5 h-3.5 text-sys-blue" /></template>
          {{ t('settings.customExtensions.importBtn') }}
        </UiButton>
        <UiButton
          v-if="store.customExtensionsStatus.extensions.length > 0"
          size="xs"
          variant="desktop"
          :disabled="controlsDisabled"
          @click="handleReloadAll"
        >
          <template #icon><RefreshCw class="w-3.5 h-3.5" /></template>
          {{ t('settings.customExtensions.reloadAllBtn') }}
        </UiButton>
      </div>

      <UiInsetPanel
        v-if="store.customExtensionsStatus.extensions.length === 0"
        borderless
        class="text-[11.5px] text-label-tertiary px-3 py-2"
      >
        {{ t('settings.customExtensions.emptyList') }}
      </UiInsetPanel>

      <div v-else class="flex flex-col gap-2">
        <UiInsetPanel
          v-for="ext in store.customExtensionsStatus.extensions"
          :key="ext.id"
          borderless
          class="flex flex-col gap-2 px-3 py-2.5 text-[11.5px]"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0 flex items-center gap-2">
              <img
                v-if="ext.iconDataUrl"
                :src="ext.iconDataUrl"
                :alt="ext.manifest.name"
                class="w-5 h-5 rounded object-contain shrink-0"
              />
              <Puzzle v-else class="w-4 h-4 text-sys-blue shrink-0" />
              <span class="font-semibold text-label-primary truncate">{{ ext.manifest.name }}</span>
              <UiBadge variant="neutral" mono>v{{ ext.manifest.version }}</UiBadge>
              <UiBadge v-if="ext.manifest.manifestVersion === 2" variant="amber" mono>
                {{ t('settings.customExtensions.mv2Badge') }}
              </UiBadge>
              <UiBadge v-else variant="neutral" mono>
                {{ t('settings.customExtensions.mv3Badge') }}
              </UiBadge>
              <UiBadge
                :variant="ext.error ? 'red' : ext.loaded ? 'green' : 'neutral'"
                dot
              >
                {{
                  ext.error
                    ? t('settings.customExtensions.errorBadge')
                    : ext.loaded
                      ? t('settings.customExtensions.enabledBadge')
                      : t('settings.customExtensions.disabledBadge')
                }}
              </UiBadge>
              <UiBadge v-if="ext.badgeText" variant="blue" mono>{{ ext.badgeText }}</UiBadge>
            </div>

            <div class="flex items-center gap-1 shrink-0">
              <button
                type="button"
                class="w-6 h-6 rounded-lg ui-control flex items-center justify-center cursor-pointer"
                :title="t('settings.customExtensions.reloadTip')"
                :disabled="controlsDisabled"
                @click="handleReloadItem(ext.id, ext.manifest.name)"
              >
                <RefreshCw class="w-3 h-3" />
              </button>
              <template v-if="confirmRemoveId === ext.id">
                <UiButton
                  size="xs"
                  variant="danger"
                  data-testid="custom-ext-delete-confirm"
                  :disabled="controlsDisabled"
                  @click="handleRemoveItem(ext.id)"
                >
                  {{ t('settings.customExtensions.confirmDeleteBtn') }}
                </UiButton>
                <UiButton
                  size="xs"
                  variant="desktop"
                  data-testid="custom-ext-delete-cancel"
                  @click="confirmRemoveId = null"
                >
                  {{ t('common.cancel') }}
                </UiButton>
              </template>
              <button
                v-else
                type="button"
                data-testid="custom-ext-delete-btn"
                class="w-6 h-6 rounded-lg ui-control flex items-center justify-center text-sys-red cursor-pointer"
                :title="t('settings.customExtensions.deleteTip')"
                :aria-label="t('settings.customExtensions.deleteTip')"
                :disabled="controlsDisabled"
                @click="handleRemoveItem(ext.id)"
              >
                <Trash2 class="w-3 h-3" />
              </button>
              <UiToggleSwitch
                :model-value="ext.enabled"
                :aria-label="ext.manifest.name"
                :disabled="controlsDisabled"
                @update:model-value="handleToggleItem(ext.id, $event)"
              />
            </div>
          </div>

          <div v-if="ext.manifest.description" class="text-label-tertiary leading-snug">
            {{ ext.manifest.description }}
          </div>

          <div v-if="ext.error" class="text-[11px] text-sys-red break-all">
            {{ ext.error }}
          </div>

          <div class="text-[11px] text-label-tertiary font-mono truncate" :title="ext.sourceDir">
            {{ t('settings.customExtensions.sourceDirPrefix') }}{{ ext.sourceDir }}
          </div>

          <div
            class="text-[11px] text-label-tertiary font-mono truncate"
            :title="formatPermissionsSummary(ext)"
          >
            {{ t('settings.customExtensions.permissionsPrefix') }}{{ formatPermissionsSummary(ext) }}
          </div>

          <div v-if="ext.loaded" class="flex items-center gap-1.5 flex-wrap pt-0.5">
            <UiButton
              v-if="ext.manifest.actionPopupPath"
              size="xs"
              variant="desktop"
              :disabled="controlsDisabled"
              @click="handleOpenView(ext.id, 'popup')"
            >
              <template #icon><ExternalLink class="w-3 h-3" /></template>
              {{ t('settings.customExtensions.popupBtn') }}
            </UiButton>
            <UiButton
              v-else-if="ext.manifest.hasServiceWorker"
              size="xs"
              variant="desktop"
              :disabled="controlsDisabled"
              @click="handleTriggerAction(ext.id)"
            >
              <template #icon><ExternalLink class="w-3 h-3" /></template>
              {{ t('settings.customExtensions.actionBtn') }}
            </UiButton>
            <UiButton
              v-if="ext.resolvedSidePanelPath ?? ext.manifest.sidePanelPath"
              size="xs"
              variant="desktop"
              :disabled="controlsDisabled"
              @click="handleOpenView(ext.id, 'sidePanel')"
            >
              <template #icon><PanelRightOpen class="w-3 h-3" /></template>
              {{ t('settings.customExtensions.sidePanelBtn') }}
            </UiButton>
            <UiButton
              v-if="ext.manifest.optionsPath"
              size="xs"
              variant="desktop"
              :disabled="controlsDisabled"
              @click="handleOpenView(ext.id, 'options')"
            >
              <template #icon><Settings class="w-3 h-3" /></template>
              {{ t('settings.customExtensions.optionsBtn') }}
            </UiButton>
          </div>

          <div
            v-for="warn in ext.warnings"
            :key="warn"
            class="flex items-center gap-1 text-[11px] text-sys-amber"
          >
            <AlertTriangle class="w-3 h-3 shrink-0" />
            <span>{{ formatWarning(warn) }}</span>
          </div>
        </UiInsetPanel>
      </div>

      <div class="hairline-t pt-1">
        <UiSettingRow
          :label="t('settings.customExtensions.toolbarButton')"
          :description="t('settings.customExtensions.toolbarButtonHint')"
          :model-value="store.appSettings.customExtensionsToolbarButtonEnabled"
          :disabled="controlsDisabled"
          :aria-label="t('settings.customExtensions.toolbarButton')"
          @update:model-value="store.setCustomExtensionsToolbarButtonEnabled($event)"
        />
      </div>
    </div>

    <UiInsetPanel
      v-if="feedback"
      :tone="feedback.type === 'err' ? 'rose' : feedback.type === 'warn' ? 'amber' : 'sky'"
      class="text-[11.5px] animate-fade-soft break-all"
    >
      {{ feedback.text }}
    </UiInsetPanel>
  </UiCard>
</template>
