<script setup lang="ts">
defineProps<{
  compact?: boolean
}>()
</script>

<template>
  <section
    class="frosted-card rounded-2xl flex flex-col transition-[border-color,box-shadow] duration-200"
    :class="compact ? 'p-3 gap-2.5' : 'p-3.5 gap-3'"
  >
    <slot />
  </section>
</template>
