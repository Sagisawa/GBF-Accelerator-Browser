<script setup lang="ts">
import { Bell } from 'lucide-vue-next'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'

const store = useShellStore()
const { t } = useI18n()
</script>

<template>
  <UiCard data-settings-section="notifications" class="scroll-mt-2">
    <UiCardHeader :title="t('settings.notifications.title')">
      <template #icon><Bell class="w-4 h-4 text-sys-blue" /></template>
    </UiCardHeader>

    <div class="flex flex-col text-fs-12">
      <UiSettingRow
        :label="t('settings.notifications.inGameToast')"
        :description="t('settings.notifications.inGameToastHint')"
        :model-value="store.appSettings.extensionInGameToastEnabled"
        @update:model-value="
          store.patchNotificationSettings({ extensionInGameToastEnabled: $event })
        "
      />

      <UiSettingRow
        :label="t('settings.notifications.desktopPopup')"
        :description="t('settings.notifications.desktopPopupHint')"
        :model-value="store.appSettings.extensionDesktopNotificationEnabled"
        @update:model-value="
          store.patchNotificationSettings({ extensionDesktopNotificationEnabled: $event })
        "
      />
    </div>
  </UiCard>
</template>
