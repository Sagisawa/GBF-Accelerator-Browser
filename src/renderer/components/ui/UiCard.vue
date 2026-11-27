<script setup lang="ts">
defineProps<{
  compact?: boolean
}>()
</script>

<template>
  <section
    class="frosted-card rounded-2xl flex flex-col transition-[border-color,box-shadow] duration-200"
    :class="compact ? 'p-3.5 gap-3' : 'p-4 gap-3.5'"
  >
    <slot />
  </section>
</template>
