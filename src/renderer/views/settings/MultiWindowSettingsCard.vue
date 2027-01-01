<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Columns2, MapPin } from 'lucide-vue-next'
import {
  sanitizeCompanionStartPageUrl,
  type CompanionAudioMode,
  type CompanionStartPageMode,
} from '@shared/types'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiCollapsibleSection from '../../components/ui/UiCollapsibleSection.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'

const props = defineProps<{
  expandCompanionTrigger?: number
}>()

const store = useShellStore()
const { t } = useI18n()

const companionDetailsExpanded = ref(false)
watch(
  () => props.expandCompanionTrigger,
  (next) => {
    if (next && next > 0) {
      companionDetailsExpanded.value = true
    }
  },
  { flush: 'sync' },
)
watch(
  () => store.appSettings.companionStartPage.mode,
  (mode) => {
    if (mode === 'custom') {
      companionDetailsExpanded.value = true
    }
  },
  { immediate: true },
)

const companionAudioModeOptions = computed<
  ReadonlyArray<{ value: CompanionAudioMode; label: string }>
>(() => [
  { value: 'follow-main', label: t('settings.window.companionAudioModeFollowMain') },
  { value: 'muted', label: t('settings.window.companionAudioModeMuted') },
  { value: 'unmuted', label: t('settings.window.companionAudioModeUnmuted') },
])
const companionStartSummary = computed(() => {
  const mode = store.appSettings.companionStartPage.mode
  if (mode === 'mypage') return t('settings.window.companionStartMypage')
  if (mode === 'custom') return t('settings.window.companionStartCustom')
  return t('settings.window.companionStartCurrent')
})
const companionStartOptions = computed<
  ReadonlyArray<{ value: CompanionStartPageMode; label: string }>
>(() => [
  { value: 'current', label: t('settings.window.companionStartCurrent') },
  { value: 'mypage', label: t('settings.window.companionStartMypage') },
  { value: 'custom', label: t('settings.window.companionStartCustom') },
])
const companionCustomUrlDraft = ref('')
watch(
  [
    () => store.appSettings.companionStartPage.mode,
    () => store.appSettings.companionStartPage.customUrl,
  ],
  ([, nextUrl]) => {
    companionCustomUrlDraft.value = nextUrl ?? ''
  },
  { immediate: true },
)
const isCompanionCustomUrlInvalid = computed(() => {
  const trimmed = companionCustomUrlDraft.value.trim()
  return trimmed.length > 0 && !sanitizeCompanionStartPageUrl(trimmed)
})
const isCompanionCustomUrlDirty = computed(() => {
  const trimmed = companionCustomUrlDraft.value.trim()
  const saved = store.appSettings.companionStartPage.customUrl
  if (!trimmed) {
    return saved !== ''
  }
  const cleaned = sanitizeCompanionStartPageUrl(trimmed)
  return Boolean(cleaned) && cleaned !== saved
})
const isCompanionCustomUrlSaved = computed(
  () =>
    !isCompanionCustomUrlDirty.value &&
    !isCompanionCustomUrlInvalid.value &&
    Boolean(store.appSettings.companionStartPage.customUrl),
)
const currentCompanionCandidate = computed(() =>
  sanitizeCompanionStartPageUrl(store.layout.currentUrl),
)
const canUseCurrentUrlForCompanion = computed(() => Boolean(currentCompanionCandidate.value))

function commitCompanionCustomUrl(): void {
  const trimmed = companionCustomUrlDraft.value.trim()
  if (!trimmed) {
    companionCustomUrlDraft.value = ''
    void store.patchNavigationSettings({
      companionStartPage: {
        mode: store.appSettings.companionStartPage.mode,
        customUrl: '',
      },
    })
    return
  }
  const cleaned = sanitizeCompanionStartPageUrl(trimmed)
  if (!cleaned) return
  companionCustomUrlDraft.value = cleaned
  void store.patchNavigationSettings({
    companionStartPage: {
      mode: store.appSettings.companionStartPage.mode,
      customUrl: cleaned,
    },
  })
}

function useCurrentUrlForCompanion(): void {
  const current = currentCompanionCandidate.value
  if (!current) return
  companionCustomUrlDraft.value = current
  void store.patchNavigationSettings({
    companionStartPage: {
      mode: store.appSettings.companionStartPage.mode,
      customUrl: current,
    },
  })
}
</script>

<template>
  <UiCard
    data-settings-section="companion"
    data-testid="settings-multi-window-card"
    class="scroll-mt-2"
  >
    <UiCardHeader :title="t('settings.window.multiWindowCardTitle')">
      <template #icon><Columns2 class="w-4 h-4 text-sys-blue" /></template>
    </UiCardHeader>

    <div class="flex flex-col text-fs-12">
      <UiSettingRow
        class="pt-0.5"
        data-testid="window-auto-snap-row"
        :label="t('settings.window.windowAutoSnapEnabled')"
        :description="t('settings.window.windowAutoSnapEnabledHint')"
        :model-value="store.appSettings.windowAutoSnapEnabled"
        @update:model-value="store.patchWindowSettings({ windowAutoSnapEnabled: $event })"
      />

      <div class="pt-2.5 pb-0.5 flex flex-col gap-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
            t('settings.window.companionWindows')
          }}</span>
          <UiButton
            size="xs"
            variant="desktop"
            class="ml-auto"
            :title="t('settings.window.closeAllCompanionsTip')"
            @click="store.closeAllCompanions()"
          >
            {{ t('settings.window.closeAllCompanions') }}
          </UiButton>
        </div>

        <div class="flex flex-col gap-1.5" data-testid="companion-audio-mode-row">
          <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <span class="text-label-secondary font-medium shrink-0">{{
              t('settings.window.companionAudioModeLabel')
            }}</span>
            <UiSegmentedControl
              class="max-w-full ml-auto"
              size="xs"
              :model-value="store.appSettings.companionAudioMode"
              :options="companionAudioModeOptions"
              @update:model-value="
                store.patchWindowSettings({
                  companionAudioMode: $event as CompanionAudioMode,
                })
              "
            />
          </div>
          <p class="text-fs-11 text-label-tertiary leading-snug">
            {{ t('settings.window.companionAudioModeHint') }}
          </p>
        </div>

        <UiCollapsibleSection
          v-model="companionDetailsExpanded"
          :title="t('settings.window.companionStartPageLabel')"
          :summary="companionStartSummary"
          data-testid="companion-details-section"
        >
          <div class="flex flex-wrap items-center justify-end pt-1">
            <UiSegmentedControl
              class="max-w-full"
              size="xs"
              :model-value="store.appSettings.companionStartPage.mode"
              :options="companionStartOptions"
              @update:model-value="
                store.patchNavigationSettings({
                  companionStartPage: {
                    mode: $event as CompanionStartPageMode,
                    customUrl: store.appSettings.companionStartPage.customUrl,
                  },
                })
              "
            />
          </div>

          <UiInsetPanel
            v-if="store.appSettings.companionStartPage.mode === 'custom'"
            class="p-2.5 flex flex-col gap-2"
          >
            <input
              v-model="companionCustomUrlDraft"
              type="text"
              data-testid="companion-start-custom-url"
              placeholder="#quest/assist / https://gbf.wiki/"
              class="w-full ui-input rounded-lg px-2.5 py-1.5 font-mono text-fs-12"
              :class="isCompanionCustomUrlInvalid ? '!border-rose-500/70' : ''"
              @blur="commitCompanionCustomUrl"
              @keydown.enter="commitCompanionCustomUrl"
            />
            <p v-if="isCompanionCustomUrlInvalid" class="text-fs-11 text-sys-red leading-snug">
              {{ t('settings.window.companionStartInvalidUrl') }}
            </p>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <UiButton
                size="xs"
                variant="desktop"
                data-testid="companion-start-use-current"
                :disabled="!canUseCurrentUrlForCompanion"
                :title="
                  t('settings.window.companionStartUseCurrentTip', {
                    url: store.layout.currentUrl,
                  })
                "
                @click="useCurrentUrlForCompanion"
              >
                <template #icon><MapPin class="w-3 h-3 text-sys-blue" /></template>
                {{ t('settings.window.companionStartUseCurrent') }}
              </UiButton>
              <UiButton
                size="xs"
                :variant="isCompanionCustomUrlDirty ? 'primary' : 'desktop'"
                data-testid="companion-start-save"
                :disabled="!isCompanionCustomUrlDirty"
                @mousedown.prevent
                @click="commitCompanionCustomUrl"
              >
                {{
                  isCompanionCustomUrlSaved
                    ? t('settings.window.companionStartSaved')
                    : t('settings.window.companionStartSave')
                }}
              </UiButton>
            </div>
            <p class="text-fs-11 text-label-tertiary leading-snug">
              {{ t('settings.window.companionStartCustomHint') }}
            </p>
          </UiInsetPanel>
        </UiCollapsibleSection>
      </div>
    </div>
  </UiCard>
</template>
