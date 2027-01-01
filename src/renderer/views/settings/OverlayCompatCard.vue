<script setup lang="ts">
import { computed, ref } from 'vue'
import { Layers } from 'lucide-vue-next'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'
import UiToggleSwitch from '../../components/ui/UiToggleSwitch.vue'

const store = useShellStore()
const { t } = useI18n()

const directCompositionNeedsRestart = computed(
  () =>
    typeof store.appMeta.directCompositionDisabled === 'boolean' &&
    store.appSettings.disableDirectComposition !== store.appMeta.directCompositionDisabled,
)
const directCompositionForcedByCli = computed(
  () =>
    directCompositionNeedsRestart.value &&
    Boolean(store.appMeta.directCompositionDisabledByCli) &&
    !store.appSettings.disableDirectComposition,
)
const restarting = ref(false)

async function onRestartClick(): Promise<void> {
  if (restarting.value) return
  restarting.value = true
  try {
    await store.restartApp()
  } catch {
    restarting.value = false
  }
}
</script>

<template>
  <UiCard data-testid="overlay-compat-card">
    <UiCardHeader :title="t('settings.overlayCompat.title')">
      <template #icon><Layers class="w-4 h-4 text-sys-blue" /></template>
      <template #badge>
        <UiBadge variant="blue">{{ t('settings.overlayCompat.badge') }}</UiBadge>
      </template>
      <template #actions>
        <UiToggleSwitch
          data-testid="disable-direct-composition-toggle"
          :model-value="store.appSettings.disableDirectComposition"
          :aria-label="t('settings.overlayCompat.ariaLabel')"
          @update:model-value="
            store.patchWindowSettings({ disableDirectComposition: $event })
          "
        />
      </template>
    </UiCardHeader>

    <p class="text-fs-12 text-label-tertiary leading-relaxed">
      {{ t('settings.overlayCompat.description') }}
    </p>

    <UiInsetPanel
      v-if="directCompositionForcedByCli"
      data-testid="disable-direct-composition-cli-notice"
      class="text-fs-11 leading-snug text-label-secondary animate-fade-soft"
    >
      {{ t('settings.overlayCompat.cliNotice') }}
    </UiInsetPanel>
    <UiInsetPanel
      v-else-if="directCompositionNeedsRestart"
      data-testid="disable-direct-composition-restart-notice"
      tone="amber"
      class="flex items-center justify-between gap-2 text-fs-11 leading-snug animate-fade-soft"
    >
      <span>{{ t('settings.overlayCompat.restartNotice') }}</span>
      <UiButton
        data-testid="disable-direct-composition-restart-btn"
        size="xs"
        class="shrink-0"
        :loading="restarting"
        :disabled="restarting"
        @click="onRestartClick"
      >
        {{ t('settings.overlayCompat.restartBtn') }}
      </UiButton>
    </UiInsetPanel>
  </UiCard>
</template>
