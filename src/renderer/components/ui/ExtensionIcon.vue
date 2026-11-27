<script setup lang="ts">
withDefaults(
  defineProps<{
    strokeWidth?: number | string
  }>(),
  {
    strokeWidth: 2,
  },
)
</script>

<template>
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path
      d="M5.5 6h3.3a2.2 2.2 0 1 1 4.4 0h3.3A1.5 1.5 0 0 1 18 7.5v3.3a2.2 2.2 0 1 1 0 4.4v3.3A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-3.3a2.2 2.2 0 1 0 0-4.4V7.5A1.5 1.5 0 0 1 5.5 6Z"
    />
  </svg>
</template>
