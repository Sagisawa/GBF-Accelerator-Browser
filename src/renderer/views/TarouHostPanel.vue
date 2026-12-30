<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  AlertTriangle,
  ArrowLeft,
  ExternalLink,
  FileCode2,
  FolderOpen,
  PanelLeft,
  RefreshCw,
} from 'lucide-vue-next'
import type { WindowDockSide } from '@shared/types'
import { capabilityGapMessageKey, capabilityGapUpgradeKey } from '@shared/extensionCapability'
import { describeExtensionLoadFailure } from '@shared/extensionLoadFailure'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import TarouDogIcon from '../components/ui/TarouDogIcon.vue'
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

const dockModeOptions = computed<ReadonlyArray<{ value: WindowDockSide; label: string }>>(() => [
  { value: 'none', label: t('tarou.dockFree') },
  { value: 'left', label: t('tarou.dockLeft') },
  { value: 'right', label: t('tarou.dockRight') },
])

const defaultTarouPathExample = computed(() =>
  store.appMeta.platform === 'darwin' ? '~/Chrome-Extension-Tarou' : 'D:\\Chrome-Extension-Tarou',
)

const scanSourceLabel = computed(() => {
  const src = store.tarouStatus.sourceSource
  if (!src || src === 'not-found') return t('tarou.srcNotFound')
  if (src === 'saved-config') return t('tarou.srcSaved')
  if (src === 'env:TAROU_EXTENSION_DIR') return t('tarou.srcEnv')
  if (src === 'default-drive-d') return t('tarou.srcDefaultD')
  if (src === 'default-mac-home') return '~/Chrome-Extension-Tarou'
  if (src === 'mac-app-support') return '~/Library/Application Support/.../tarou'
  if (src === 'bundled-extensions') return t('tarou.srcBundled')
  if (src.startsWith('scan:')) return `${src.slice(5)}:\\Chrome-Extension-Tarou`
  return src
})

const dirFound = computed(() => Boolean(store.tarouStatus.sourceDir))

// Three distinct outcomes used to collapse into one misleading "directory not
// found" banner: disabled, directory truly absent, directory found but the
// extension failed to load. Keep them apart so the title names the real blocker.
const bannerTitle = computed(() => {
  if (!store.tarouStatus.enabled) return t('tarou.disabledTitle')
  return dirFound.value ? t('tarou.loadFailedTitle') : t('tarou.notDetectedTitle')
})

const loadFailure = computed(() => store.tarouStatus.loadFailure ?? null)

// The generic loader already attributed the failure; this panel only renders it.
// Code → wording lives in `describeExtensionLoadFailure` (shared, extension-agnostic).
const loadFailureText = computed(() => {
  const failure = loadFailure.value
  if (!failure) return null
  const message = describeExtensionLoadFailure(failure)
  return t(message.key, message.params)
})

const missingResources = computed(() => loadFailure.value?.missingResources ?? [])
// Re-extracting only helps when a declared resource is genuinely absent; for an
// unattributed failure the honest advice is to open the details instead.
const showRepackHint = computed(() => {
  const code = loadFailure.value?.code
  return Boolean(code) && code !== 'UNKNOWN'
})
const rawErrorOpen = ref(false)
</script>

<template>
  <div class="panel-scroll h-full flex flex-col gap-4 px-3.5 pb-4 overflow-y-auto text-fs-125">
    <UiCard>
      <UiCardHeader :title="t('tarou.title')">
        <template #icon><TarouDogIcon class="w-4 h-4 text-sys-blue" /></template>
        <template #badge>
          <UiBadge :variant="store.tarouStatus.loaded ? 'green' : 'amber'" dot>
            {{
              store.tarouStatus.loaded
                ? t('tarou.loadedBadge', { version: store.tarouStatus.version ?? '?' })
                : store.tarouStatus.enabled
                  ? t('tarou.notLoadedBadge')
                  : t('tarou.disabledBadge')
            }}
          </UiBadge>
        </template>
        <template #actions>
          <UiToggleSwitch
            :model-value="store.tarouStatus.enabled"
            :aria-label="t('tarou.enableAria')"
            @update:model-value="store.setTarouEnabled($event)"
          />
        </template>
      </UiCardHeader>

      <!-- Rich Missing-Tarou Guidance Card -->
      <UiInsetPanel
        v-if="!store.tarouStatus.loaded"
        tone="amber"
        class="flex flex-col gap-2.5"
      >
        <div class="flex items-start gap-2">
          <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5" />
          <div class="flex flex-col gap-0.5 min-w-0">
            <div class="text-fs-13 font-semibold">
              {{ bannerTitle }}
            </div>
            <div class="text-fs-12 opacity-85">
              {{ t('tarou.probeSource') }}<span class="font-mono">{{ scanSourceLabel }}</span>
            </div>
            <div v-if="dirFound && store.tarouStatus.enabled" class="text-fs-12 opacity-85">
              {{ t('tarou.loadFailedDirOk') }}
            </div>
          </div>
        </div>

        <UiInsetPanel
          v-if="!dirFound"
          borderless
          class="flex flex-col gap-1.5 text-fs-12 text-label-secondary px-3 py-2.5"
        >
          <div class="flex items-center gap-1.5 font-semibold text-label-primary">
            <FileCode2 class="w-3.5 h-3.5 text-sys-blue shrink-0" />
            <span>{{ t('tarou.dirReqTitle') }}</span>
          </div>
          <ul class="list-disc list-inside text-label-tertiary space-y-1 pl-0.5 leading-relaxed">
            <li>
              {{ t('tarou.dirReq1Prefix') }}<code class="code-chip">manifest.json</code>{{ t('tarou.dirReq1Mid') }}<code class="code-chip">background.js</code>
            </li>
            <li>{{ t('tarou.dirReq2Prefix') }}<code class="code-chip">.zip</code>{{ t('tarou.dirReq2Suffix') }}</li>
            <li>{{ t('tarou.dirReq3Prefix') }}<code class="code-chip">{{ defaultTarouPathExample }}</code></li>
          </ul>
        </UiInsetPanel>
      </UiInsetPanel>

      <UiInsetPanel v-if="loadFailureText" tone="rose" class="flex flex-col gap-2 text-fs-12">
        <div class="flex items-start gap-2">
          <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5" />
          <div class="flex flex-col gap-1 min-w-0">
            <div class="font-semibold">{{ loadFailureText }}</div>
            <div v-if="loadFailure?.file" class="font-mono text-fs-11 opacity-85 break-all">
              {{ loadFailure.file }}
            </div>
            <div v-if="missingResources.length" class="opacity-85 break-all">
              {{ t('extensionHost.missingListTitle') }}<span class="font-mono">{{ missingResources.join('  ·  ') }}</span>
            </div>
            <div v-if="showRepackHint" class="opacity-85">{{ t('extensionHost.fixHintRepack') }}</div>
          </div>
        </div>
        <button
          type="button"
          class="self-start text-fs-11 underline underline-offset-2 opacity-75 hover:opacity-100"
          @click="rawErrorOpen = !rawErrorOpen"
        >
          {{ rawErrorOpen ? t('tarou.hideRawError') : t('tarou.viewRawError') }}
        </button>
        <pre
          v-if="rawErrorOpen"
          class="font-mono text-fs-11 whitespace-pre-wrap break-all opacity-85"
        >{{ store.tarouStatus.error }}</pre>
      </UiInsetPanel>

      <UiInsetPanel v-else-if="store.tarouStatus.error" tone="rose" class="text-fs-12">
        {{ store.tarouStatus.error }}
      </UiInsetPanel>

      <UiInsetPanel
        v-if="store.tarouStatus.loaded && store.tarouStatus.capabilityGaps.length > 0"
        tone="amber"
        class="flex flex-col gap-1.5 text-fs-12"
      >
        <div class="flex items-start gap-2">
          <AlertTriangle class="w-4 h-4 shrink-0 mt-0.5" />
          <div class="flex flex-col gap-1 min-w-0">
            <div class="font-semibold">{{ t('extensionHost.capabilityGapTitle') }}</div>
            <div
              v-for="gap in store.tarouStatus.capabilityGaps"
              :key="gap.permission"
              class="flex flex-col gap-0.5"
            >
              <div class="opacity-90 leading-relaxed">{{ t(capabilityGapMessageKey(gap)) }}</div>
              <div class="font-medium leading-relaxed">{{ t(capabilityGapUpgradeKey(gap)) }}</div>
            </div>
          </div>
        </div>
      </UiInsetPanel>

      <UiInsetPanel borderless class="font-mono text-fs-12 text-label-primary break-all px-3 py-2">
        {{ store.tarouStatus.sourceDir || t('tarou.notDetectedDir') }}
      </UiInsetPanel>

      <div class="flex flex-wrap items-center gap-2">
        <UiButton
          class="flex-1 min-w-[120px]"
          :variant="store.tarouStatus.loaded ? 'desktop' : 'primary'"
          @click="store.selectTarouDir()"
        >
          <template #icon><FolderOpen class="w-3.5 h-3.5" /></template>
          {{ store.tarouStatus.loaded ? t('tarou.switchDir') : t('tarou.selectDir') }}
        </UiButton>
        <UiButton variant="desktop" class="shrink-0 whitespace-nowrap" @click="store.reloadTarou()">
          <template #icon><RefreshCw class="w-3.5 h-3.5" /></template>
          {{ t('tarou.reload') }}
        </UiButton>
      </div>

      <div v-if="store.tarouStatus.loaded" class="flex flex-wrap gap-2 pt-0.5 [&>*]:flex-1 [&>*]:min-w-[92px]">
        <UiButton size="xs" variant="desktop" @click="store.openTarouView('WindowPanel')">
          <template #icon><ExternalLink class="w-3 h-3" /></template>
          {{ t('tarou.windowPanel') }}
        </UiButton>
        <UiButton size="xs" variant="desktop" @click="store.openTarouView('ArtifactBox')">
          <template #icon><ExternalLink class="w-3 h-3" /></template>
          {{ t('tarou.artifactBox') }}
        </UiButton>
        <UiButton size="xs" variant="desktop" @click="store.openTarouView('options')">
          <template #icon><ExternalLink class="w-3 h-3" /></template>
          {{ t('tarou.extOptions') }}
        </UiButton>
      </div>

      <!-- WindowPanel Dock Mode Selector when loaded -->
      <div
        v-if="store.tarouStatus.loaded"
        class="hairline-t pt-3 flex flex-col gap-2"
      >
        <div class="flex items-center gap-1.5 text-fs-12 text-label-primary font-medium">
          <PanelLeft class="w-3.5 h-3.5 text-sys-blue" />
          <span>{{ t('tarou.windowPanelDock') }}</span>
        </div>
        <UiSegmentedControl
          size="xs"
          :model-value="store.dockState.tarouPopupMode"
          :options="dockModeOptions"
          @update:model-value="store.setTarouPopupDockMode($event as WindowDockSide)"
        />
      </div>

      <!-- Toolbar shortcut for the standalone WindowPanel -->
      <div v-if="store.tarouStatus.loaded" class="hairline-t pt-1">
        <UiSettingRow
          :label="t('tarou.toolbarButton')"
          :description="t('tarou.toolbarButtonHint')"
          :model-value="store.appSettings.tarouToolbarButtonEnabled"
          :aria-label="t('tarou.toolbarButton')"
          @update:model-value="
            store.patchTopBarSettings({ tarouToolbarButtonEnabled: $event })
          "
        />
      </div>

      <!-- Optional width-based auto-scaling for sidePanel & WindowPanel (> 360px) -->
      <div v-if="store.tarouStatus.loaded" class="hairline-t pt-1">
        <UiSettingRow
          :label="t('tarou.autoScale')"
          :description="t('tarou.autoScaleHint')"
          :model-value="Boolean(store.tarouStatus.autoScaleEnabled)"
          :aria-label="t('tarou.autoScale')"
          @update:model-value="store.setTarouAutoScaleEnabled($event)"
        />
      </div>

      <UiButton
        v-if="store.tarouStatus.loaded && store.layout.tarouManageOpen"
        variant="primary"
        size="md"
        class="mt-1 w-full"
        @click="store.setTarouManageOpen(false)"
      >
        <template #icon><ArrowLeft class="w-3.5 h-3.5" /></template>
        {{ t('tarou.backToPanel') }}
      </UiButton>
    </UiCard>
  </div>
</template>
