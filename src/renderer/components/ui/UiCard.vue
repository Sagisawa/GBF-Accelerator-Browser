<script setup lang="ts">
defineProps<{
  compact?: boolean
}>()
</script>

<template>
  <section
    class="frosted-card rounded-[20px] flex flex-col transition-[border-color,box-shadow] duration-200"
    :class="compact ? 'p-3.5 gap-3' : 'p-4 min-[460px]:p-4.5 gap-3.5'"
  >
    <slot />
  </section>
</template>
