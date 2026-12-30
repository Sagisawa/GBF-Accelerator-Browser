<script setup lang="ts">
import type { BookmarkIconSvgShape } from '@shared/bookmarkIcons'

withDefaults(
  defineProps<{
    shapes: readonly BookmarkIconSvgShape[]
    strokeWidth?: number | string
  }>(),
  {
    strokeWidth: 1.9,
  },
)
</script>

<template>
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <template v-for="(shape, idx) in shapes" :key="idx">
      <path v-if="shape[0] === 'path'" :d="shape[1]" />
      <circle v-else-if="shape[0] === 'circle'" :cx="shape[1]" :cy="shape[2]" :r="shape[3]" />
      <rect
        v-else-if="shape[0] === 'rect'"
        :x="shape[1]"
        :y="shape[2]"
        :width="shape[3]"
        :height="shape[4]"
        :rx="shape[5]"
      />
    </template>
  </svg>
</template>
