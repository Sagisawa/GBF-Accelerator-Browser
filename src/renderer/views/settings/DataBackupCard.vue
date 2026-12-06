<script setup lang="ts">
import { ref } from 'vue'
import { Bug, Database, Download, RotateCcw, Trash2, Upload } from 'lucide-vue-next'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'

const store = useShellStore()
const { t } = useI18n()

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
  <UiCard>
    <UiCardHeader :title="t('settings.dataManagement.title')">
      <template #icon><Database class="w-4 h-4 text-sys-blue" /></template>
      <template #badge><UiBadge variant="neutral">{{ t('settings.dataManagement.badge') }}</UiBadge></template>
    </UiCardHeader>

    <div class="soft-tile rounded-xl p-3 flex flex-col gap-2.5">
      <div class="text-[13px] font-semibold text-label-primary">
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
      <div class="flex flex-wrap items-center gap-2 pt-0.5">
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

    <div class="rounded-xl border border-rose-500/20 bg-rose-500/[0.04] dark:bg-rose-500/[0.07] p-3 flex flex-col gap-2.5">
      <div class="text-[13px] font-semibold text-sys-red">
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

    <div class="hairline-t pt-2.5 flex flex-col">
      <div class="flex items-center gap-1.5 pt-0.5">
        <Bug class="w-3.5 h-3.5 text-sys-blue shrink-0" />
        <span class="text-[12px] font-semibold text-label-secondary">
          {{ t('settings.debugMode.title') }}
        </span>
      </div>
      <UiSettingRow
        class="pb-0.5"
        :label="t('settings.debugMode.label')"
        :description="t('settings.debugMode.description')"
        :model-value="store.appSettings.debugMode"
        @update:model-value="store.setDebugMode($event)"
      />
    </div>
  </UiCard>
</template>
