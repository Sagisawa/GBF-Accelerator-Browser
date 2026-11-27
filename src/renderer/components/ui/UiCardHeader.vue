<script setup lang="ts">
defineProps<{
  title: string
}>()
</script>

<template>
  <div class="flex items-center justify-between gap-2 pb-2.5 hairline-b">
    <div class="flex items-center gap-2 flex-1 min-w-0">
      <span v-if="$slots.icon" class="shrink-0 text-label-secondary flex items-center">
        <slot name="icon" />
      </span>
      <h2
        class="text-[14px] font-semibold text-label-primary tracking-[-0.01em] leading-snug truncate"
        :title="title"
      >
        {{ title }}
      </h2>
    </div>
    <div v-if="$slots.badge || $slots.actions" class="flex items-center gap-1.5 shrink-0">
      <slot name="badge" />
      <slot name="actions" />
    </div>
  </div>
</template>
