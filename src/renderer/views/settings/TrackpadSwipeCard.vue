<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue'
import { AlertTriangle, ArrowLeftRight } from 'lucide-vue-next'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiSegmentedControl from '../../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import type { TrackpadSwipeBackDirection } from '@shared/types'

const store = useShellStore()
const { t } = useI18n()

const enabled = computed(() => store.appSettings.trackpadSwipeEnabled)
const showSystemWarning = computed(
  () => enabled.value && store.trackpadSwipeSystemEnabled === false,
)

const directionOptions = computed(() => [
  { value: 'left', label: t('settings.trackpadSwipe.leftBack') },
  { value: 'right', label: t('settings.trackpadSwipe.rightBack') },
])

function refreshSystemStatus(): void {
  void store.refreshTrackpadSwipeSystemStatus()
}

onMounted(() => {
  refreshSystemStatus()
  window.addEventListener('focus', refreshSystemStatus)
})

onUnmounted(() => {
  window.removeEventListener('focus', refreshSystemStatus)
})

watch(enabled, (next) => {
  if (next) {
    refreshSystemStatus()
  }
})
</script>

<template>
  <UiCard>
    <UiCardHeader :title="t('settings.trackpadSwipe.title')">
      <template #icon><ArrowLeftRight class="w-4 h-4 text-sys-blue" /></template>
    </UiCardHeader>

    <div class="flex flex-col gap-3 text-fs-12">
      <UiSettingRow
        :label="t('settings.trackpadSwipe.enable')"
        :description="t('settings.trackpadSwipe.enableHint')"
        :model-value="enabled"
        @update:model-value="store.patchInputSettings({ trackpadSwipeEnabled: $event })"
      />

      <UiInsetPanel
        v-if="showSystemWarning"
        tone="amber"
        class="flex flex-col gap-1 text-fs-12"
        data-testid="trackpad-system-warning"
      >
        <div class="flex items-center gap-1.5 font-semibold">
          <AlertTriangle class="w-3.5 h-3.5 shrink-0" />
          <span>{{ t('settings.trackpadSwipe.systemDisabledTitle') }}</span>
        </div>
        <p class="opacity-90 leading-relaxed">
          {{ t('settings.trackpadSwipe.systemDisabledBody') }}
        </p>
      </UiInsetPanel>

      <div
        class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5 hairline-b last:border-b-0"
        :class="enabled ? '' : 'opacity-60'"
      >
        <div class="space-y-0.5 flex-1 min-w-[160px] pr-1">
          <div class="text-fs-13 font-medium text-label-primary leading-snug">
            {{ t('settings.trackpadSwipe.direction') }}
          </div>
          <div class="text-fs-12 text-label-tertiary leading-relaxed">
            {{ t('settings.trackpadSwipe.directionHint') }}
          </div>
        </div>
        <UiSegmentedControl
          class="max-w-full ml-auto"
          size="xs"
          :model-value="store.appSettings.trackpadSwipeBackDirection"
          :options="directionOptions"
          :disabled="!enabled"
          @update:model-value="
            store.patchInputSettings({
              trackpadSwipeBackDirection: $event as TrackpadSwipeBackDirection,
            })
          "
        />
      </div>
    </div>
  </UiCard>
</template>
