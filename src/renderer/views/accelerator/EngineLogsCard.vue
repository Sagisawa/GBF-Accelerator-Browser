<script setup lang="ts">
import { computed } from 'vue'
import { Terminal } from 'lucide-vue-next'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiInsetPanel from '../../components/ui/UiInsetPanel.vue'

const store = useShellStore()
const { t } = useI18n()

// Cache the 50-row window instead of slicing inside the template: a new array identity per
// render forces every row to re-render whenever a single log line arrives.
const visibleLogs = computed(() => store.logs.slice(-50))
</script>

<template>
  <UiCard class="min-h-[180px] flex-1">
    <UiCardHeader :title="t('accelerator.logsTitle')">
      <template #icon><Terminal class="w-4 h-4 text-label-secondary" /></template>
      <template #badge>
        <div class="flex items-center gap-1">
          <UiButton
            size="xs"
            variant="ghost"
            :disabled="store.logs.length === 0"
            @click="store.clearLogView()"
          >
            {{ t('accelerator.clearLogs') }}
          </UiButton>
          <UiBadge variant="blue" mono>SSE</UiBadge>
        </div>
      </template>
    </UiCardHeader>

    <UiInsetPanel borderless class="flex-1 min-h-[116px] overflow-y-auto font-mono text-[11px] leading-relaxed space-y-1.5 px-3 py-2.5">
      <div v-if="store.logs.length === 0" class="text-label-tertiary py-3 text-center text-[12px] font-sans">
        {{ t('accelerator.noLogs') }}
      </div>
      <div
        v-for="(item, idx) in visibleLogs"
        :key="item._seq ?? idx"
        class="break-all flex items-start gap-2"
      >
        <span v-if="item.time" class="text-label-tertiary tnum shrink-0">[{{ item.time }}]</span>
        <span
          v-if="item.level"
          class="px-1.5 py-0.5 rounded text-[10px] leading-none font-semibold shrink-0 mt-0.5"
          :class="
            item.level === 'ERROR'
              ? 'bg-sys-redBg text-sys-red'
              : item.level === 'WARN'
                ? 'bg-sys-amberBg text-sys-amber'
                : 'bg-sys-blueBg text-sys-blue'
          "
        >
          {{ item.level }}
        </span>
        <span
          :class="
            item.level === 'ERROR'
              ? 'text-sys-red'
              : item.level === 'WARN'
                ? 'text-sys-amber'
                : 'text-label-secondary'
          "
        >
          {{ item.msg || item.message || item.raw || JSON.stringify(item) }}
        </span>
      </div>
    </UiInsetPanel>
  </UiCard>
</template>
