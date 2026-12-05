<script setup lang="ts">
import { computed } from 'vue'
import { ArrowLeftRight } from 'lucide-vue-next'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiSegmentedControl from '../../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import type { TrackpadSwipeBackDirection } from '@shared/types'

const store = useShellStore()
const { t } = useI18n()

const enabled = computed(() => store.appSettings.trackpadSwipeEnabled)

const directionOptions = computed(() => [
  { value: 'left', label: t('settings.trackpadSwipe.leftBack') },
  { value: 'right', label: t('settings.trackpadSwipe.rightBack') },
])
</script>

<template>
  <UiCard>
    <UiCardHeader :title="t('settings.trackpadSwipe.title')">
      <template #icon><ArrowLeftRight class="w-4 h-4 text-sys-blue" /></template>
    </UiCardHeader>

    <div class="flex flex-col gap-3 text-[12px]">
      <UiSettingRow
        :label="t('settings.trackpadSwipe.enable')"
        :description="t('settings.trackpadSwipe.enableHint')"
        :model-value="enabled"
        @update:model-value="store.setTrackpadSwipeEnabled($event)"
      />

      <div
        class="flex items-center justify-between gap-3 py-2.5 hairline-b last:border-b-0"
        :class="enabled ? '' : 'opacity-60'"
      >
        <div class="space-y-0.5 min-w-0 pr-1">
          <div class="text-[13px] font-medium text-label-primary leading-snug">
            {{ t('settings.trackpadSwipe.direction') }}
          </div>
          <div class="text-[12px] text-label-tertiary leading-relaxed">
            {{ t('settings.trackpadSwipe.directionHint') }}
          </div>
        </div>
        <UiSegmentedControl
          class="max-w-full ml-auto shrink-0"
          size="xs"
          :model-value="store.appSettings.trackpadSwipeBackDirection"
          :options="directionOptions"
          :disabled="!enabled"
          @update:model-value="
            store.setTrackpadSwipeBackDirection($event as TrackpadSwipeBackDirection)
          "
        />
      </div>
    </div>
  </UiCard>
</template>
