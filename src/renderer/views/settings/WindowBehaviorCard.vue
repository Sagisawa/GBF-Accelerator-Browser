<script setup lang="ts">
import { computed, ref } from 'vue'
import { Keyboard, Minus, Monitor, Pin, Plus } from 'lucide-vue-next'
import {
  clampGameZoomFactor,
  DEFAULT_GAME_ZOOM_FACTOR,
  type GameEntryId,
  type ToolPanelAttachmentMode,
  type WindowDockSide,
} from '@shared/types'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../../components/ui/UiToggleSwitch.vue'

const store = useShellStore()
const { t } = useI18n()

const dockSideOptions = computed<ReadonlyArray<{ value: WindowDockSide; label: string }>>(() => [
  { value: 'none', label: t('settings.window.dockFree') },
  { value: 'left', label: t('settings.window.dockLeft') },
  { value: 'right', label: t('settings.window.dockRight') },
])

const toolPanelAttachmentOptions = computed<
  ReadonlyArray<{ value: ToolPanelAttachmentMode; label: string }>
>(() => [
  { value: 'detached', label: t('settings.window.attachmentDetached') },
  { value: 'inline', label: t('settings.window.attachmentInline') },
])

const gameEntryOptions = computed<ReadonlyArray<{ value: GameEntryId; label: string }>>(() => [
  { value: 'web', label: t('settings.window.gameEntryShortWeb') },
  { value: 'steam', label: t('settings.window.gameEntryShortSteam') },
])

const zoomPercent = computed(() => Math.round((store.layout.gameZoomFactor ?? 1) * 100))
const isMac = computed(() => store.appMeta.platform === 'darwin')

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
</script>

<template>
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

      <UiSettingRow
        :label="t('settings.window.autoFitZoom')"
        :description="t('settings.window.autoFitZoomHint')"
        :model-value="store.appSettings.autoFitZoomForHeight"
        @update:model-value="store.setAutoFitZoomForHeight($event)"
      />

      <UiSettingRow
        :label="t('settings.window.immersiveModeLabel')"
        :description="t('settings.window.immersiveModeHint')"
        :model-value="Boolean(store.layout.immersiveMode)"
        @update:model-value="store.toggleImmersiveMode()"
      />

      <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 pt-0.5">
        <span class="text-label-secondary font-medium shrink-0">{{
          t('settings.window.workspacePresetsLabel')
        }}</span>
        <div class="flex flex-wrap items-center gap-1 ml-auto">
          <UiButton size="xs" variant="desktop" @click="store.applyWorkspacePreset('standard')">
            {{ t('settings.window.presetStandard') }}
          </UiButton>
          <UiButton size="xs" variant="desktop" @click="store.applyWorkspacePreset('dualBox')">
            {{ t('settings.window.presetDualBox') }}
          </UiButton>
          <UiButton size="xs" variant="desktop" @click="store.applyWorkspacePreset('mainPlusTarou')">
            {{ t('settings.window.presetMainPlusTarou') }}
          </UiButton>
        </div>
      </div>

      <div class="flex flex-col gap-1.5 pt-0.5">
        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span class="text-label-secondary font-medium shrink-0">{{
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
        <p class="text-[11px] text-label-tertiary leading-snug">
          {{ t('settings.window.attachmentHint') }}
        </p>
      </div>

      <div
        v-if="store.appSettings.toolPanelAttachment !== 'inline'"
        class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 pt-0.5"
      >
        <span class="text-label-secondary font-medium shrink-0">{{
          t('settings.window.toolPanelDock')
        }}</span>
        <UiSegmentedControl
          class="max-w-full ml-auto"
          size="xs"
          :model-value="store.dockState.toolPanelMode"
          :options="dockSideOptions"
          @update:model-value="store.setToolPanelDockMode($event as WindowDockSide)"
        />
      </div>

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
</template>
