<script setup lang="ts">
import InteractionShortcutsCard from './InteractionShortcutsCard.vue'
import MainWindowCard from './MainWindowCard.vue'
import MultiWindowSettingsCard from './MultiWindowSettingsCard.vue'
import TopBarSettingsCard from './TopBarSettingsCard.vue'

defineProps<{
  expandTopBarOptionsTrigger?: number
  expandImmersiveTrigger?: number
  expandCompanionTrigger?: number
}>()

const emit = defineEmits<{
  'open-top-toolbar-editor': []
}>()
</script>

<template>
  <MainWindowCard />
  <TopBarSettingsCard
    :expand-options-trigger="expandTopBarOptionsTrigger"
    :expand-immersive-trigger="expandImmersiveTrigger"
    @open-top-toolbar-editor="emit('open-top-toolbar-editor')"
  />
  <MultiWindowSettingsCard :expand-companion-trigger="expandCompanionTrigger" />
  <InteractionShortcutsCard />
</template>
