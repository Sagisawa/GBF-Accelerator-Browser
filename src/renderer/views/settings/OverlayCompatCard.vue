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

type CompatNoticeKind = 'cli-forced-on' | 'cli-other' | 'restart' | null

const noticeKind = computed<CompatNoticeKind>(() => {
  const effective = store.appMeta.angleOpenGLEnabled
  if (typeof effective !== 'boolean') return null
  if (store.appSettings.useAngleOpenGL === effective) return null
  if (store.appMeta.angleOpenGLOverriddenByCli) {
    return effective ? 'cli-forced-on' : 'cli-other'
  }
  return 'restart'
})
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
          data-testid="use-angle-opengl-toggle"
          :model-value="store.appSettings.useAngleOpenGL"
          :aria-label="t('settings.overlayCompat.ariaLabel')"
          @update:model-value="store.patchWindowSettings({ useAngleOpenGL: $event })"
        />
      </template>
    </UiCardHeader>

    <p class="text-fs-12 text-label-tertiary leading-relaxed">
      {{ t('settings.overlayCompat.description') }}
    </p>

    <UiInsetPanel
      v-if="noticeKind === 'cli-forced-on'"
      data-testid="use-angle-opengl-cli-notice"
      class="text-fs-11 leading-snug text-label-secondary animate-fade-soft"
    >
      {{ t('settings.overlayCompat.cliForcedOnNotice') }}
    </UiInsetPanel>
    <UiInsetPanel
      v-else-if="noticeKind === 'cli-other'"
      data-testid="use-angle-opengl-cli-notice"
      class="text-fs-11 leading-snug text-label-secondary animate-fade-soft"
    >
      {{
        t('settings.overlayCompat.cliOtherNotice', {
          flag: store.appMeta.angleCliFlag ?? '--use-angle',
        })
      }}
    </UiInsetPanel>
    <UiInsetPanel
      v-else-if="noticeKind === 'restart'"
      data-testid="overlay-compat-restart-notice"
      tone="amber"
      class="flex items-center justify-between gap-2 text-fs-11 leading-snug animate-fade-soft"
    >
      <span>{{ t('settings.overlayCompat.restartNotice') }}</span>
      <UiButton
        data-testid="overlay-compat-restart-btn"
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
