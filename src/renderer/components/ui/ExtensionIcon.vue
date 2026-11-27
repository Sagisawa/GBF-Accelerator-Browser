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
      d="M4.1 5.2h3.9a2.6 2.6 0 1 1 5.2 0h3.9A1.6 1.6 0 0 1 18.7 6.8v3.9a2.6 2.6 0 1 1 0 5.2v3.9a1.6 1.6 0 0 1-1.6 1.6h-13a1.6 1.6 0 0 1-1.6-1.6v-3.9a2.6 2.6 0 1 0 0-5.2V6.8a1.6 1.6 0 0 1 1.6-1.6Z"
    />
  </svg>
</template>
