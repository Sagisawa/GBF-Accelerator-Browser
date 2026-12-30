<script setup lang="ts">
import { computed, ref } from 'vue'
import { Keyboard } from 'lucide-vue-next'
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

const isMac = computed(() => store.appMeta.platform === 'darwin')
const recordingBossKey = ref(false)
const bossKeyHint = ref<string | null>(null)
const bossKeyDetailsExpanded = ref(false)
const showBossKeyDetails = computed(
  () =>
    store.appSettings.bossKey.enabled ||
    Boolean(store.appSettings.bossKeyError) ||
    bossKeyDetailsExpanded.value,
)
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
  <UiCard
    data-settings-section="interaction"
    data-testid="settings-interaction-card"
    class="scroll-mt-2"
  >
    <UiCardHeader :title="t('settings.interaction.title')">
      <template #icon><Keyboard class="w-4 h-4 text-sys-blue" /></template>
    </UiCardHeader>

    <div class="flex flex-col text-fs-12">
      <UiSettingRow
        class="pt-0.5"
        :label="t('settings.gameInput.raidAutoPaste')"
        :description="t('settings.gameInput.raidAutoPasteHint')"
        :model-value="store.appSettings.raidIdAutoPasteEnabled"
        @update:model-value="store.patchInputSettings({ raidIdAutoPasteEnabled: $event })"
      />

      <div class="pt-2.5 pb-0.5 flex flex-col gap-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-fs-13 font-medium text-label-primary leading-snug">
              {{ t('settings.bossKey.title') }}
            </span>
            <UiBadge
              v-if="
                !store.appSettings.bossKeyError &&
                store.appSettings.bossKey.enabled &&
                store.appSettings.bossKeyRegistered
              "
              variant="green"
              dot
              mono
            >
              {{ formatBossKeyLabel(store.appSettings.bossKey.accelerator) }}
            </UiBadge>
            <UiBadge
              v-else-if="!store.appSettings.bossKey.enabled && store.appSettings.bossKey.accelerator"
              variant="neutral"
              mono
            >
              {{ formatBossKeyLabel(store.appSettings.bossKey.accelerator) }}
            </UiBadge>
          </div>
          <div class="flex items-center gap-1.5 shrink-0 ml-auto">
            <UiButton
              v-if="!store.appSettings.bossKey.enabled && !store.appSettings.bossKeyError"
              size="xs"
              variant="ghost"
              data-testid="boss-key-details-toggle"
              :aria-expanded="bossKeyDetailsExpanded"
              @click="bossKeyDetailsExpanded = !bossKeyDetailsExpanded"
            >
              {{
                t(
                  bossKeyDetailsExpanded
                    ? 'settings.bossKey.collapseBtn'
                    : 'settings.bossKey.configureBtn',
                )
              }}
            </UiButton>
            <UiToggleSwitch
              :model-value="store.appSettings.bossKey.enabled"
              :aria-label="t('settings.bossKey.ariaLabel')"
              @update:model-value="store.updateBossKey({ enabled: $event })"
            />
          </div>
        </div>

        <div
          v-if="showBossKeyDetails"
          class="rounded-xl inset-panel p-2.5 flex flex-col gap-2.5 animate-fade-soft"
        >
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              class="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg border font-mono tnum text-left truncate transition-all cursor-pointer"
              :class="
                recordingBossKey
                  ? 'bg-sys-blueBg border-sky-500 text-sys-blue'
                  : 'ui-input hover:border-sky-500/40'
              "
              @click="recordingBossKey = !recordingBossKey; bossKeyHint = null"
              @keydown="onBossKeyRecordKeydown"
              @blur="recordingBossKey = false; bossKeyHint = null"
            >
              {{
                recordingBossKey
                  ? t('settings.bossKey.pressCombo')
                  : store.appSettings.bossKey.accelerator
                    ? formatBossKeyLabel(store.appSettings.bossKey.accelerator)
                    : t('settings.bossKey.unset')
              }}
            </button>
            <div class="flex flex-wrap items-center gap-1.5">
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
          </div>

          <div v-if="bossKeyHint" class="text-fs-115 text-sys-amber">
            {{ bossKeyHint }}
          </div>
          <UiInsetPanel v-if="store.appSettings.bossKeyError" tone="rose" class="text-fs-12">
            {{ t('settings.bossKey.conflictPrefix', { error: store.appSettings.bossKeyError }) }}
          </UiInsetPanel>

          <UiSettingRow
            class="pb-0.5 pt-1"
            :label="t('settings.bossKey.muteOnHide')"
            :model-value="store.appSettings.bossKey.muteOnHide"
            @update:model-value="store.updateBossKey({ muteOnHide: $event })"
          />
        </div>
      </div>
    </div>
  </UiCard>
</template>
