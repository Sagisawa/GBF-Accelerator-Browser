<script setup lang="ts">
import { ref, watch } from 'vue'
import { useShellStore } from '../../stores/shellStore'

const store = useShellStore()
const announcement = ref('')

watch(
  [() => store.statusMessage, () => store.cacheFeedback?.text ?? null],
  ([statusMsg, cacheMsg]) => {
    announcement.value = (cacheMsg || statusMsg || '').trim()
  },
)
</script>

<template>
  <div
    class="sr-only"
    role="status"
    aria-live="polite"
    aria-atomic="true"
    data-testid="shell-status-live-region"
  >
    {{ announcement }}
  </div>
</template>
