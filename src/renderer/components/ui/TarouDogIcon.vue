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
    <!-- Clean minimal Shiba silhouette -->
    <path
      d="M4 12.2 4.3 5.7c.1-1.4 1.4-1.8 2.4-.8L8.6 6.8a9.8 9.8 0 0 1 6.8 0l1.9-1.9c1-1 2.3-.6 2.4.8L20 12.2c0 4.6-3.4 7.8-8 7.8s-8-3.2-8-7.8Z"
    />
  </svg>
</template>
