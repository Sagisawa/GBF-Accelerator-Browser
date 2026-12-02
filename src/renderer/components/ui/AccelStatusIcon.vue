<script setup lang="ts">
import { useId } from 'vue'
import NightcapLayer from './NightcapLayer.vue'

defineProps<{
  connected: boolean
}>()

const uid = useId()
const darkEmeraldBgId = `gbf-accel-status-ebg-${uid}`
const darkSlateBgId = `gbf-accel-status-sbg-${uid}`
const darkBoltId = `gbf-accel-status-dbolt-${uid}`
const darkRimId = `gbf-accel-status-drim-${uid}`
const darkGlowId = `gbf-accel-status-dglow-${uid}`

const ZAP_PATH =
  'M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z'
</script>

<template>
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 512 512"
    class="block select-none transition-[filter] duration-[480ms]"
    :class="
      connected
        ? 'drop-shadow-[0_4px_10px_rgba(16,185,129,0.4)] dark:drop-shadow-[0_4px_12px_rgba(52,211,153,0.32)]'
        : 'drop-shadow-[0_2px_6px_rgba(15,23,42,0.18)] dark:drop-shadow-[0_4px_10px_rgba(15,23,42,0.45)]'
    "
    aria-hidden="true"
  >
    <defs>
      <radialGradient :id="darkEmeraldBgId" cx="24%" cy="18%" r="90%">
        <stop offset="0%" stop-color="#114d42" />
        <stop offset="55%" stop-color="#092924" />
        <stop offset="100%" stop-color="#041412" />
      </radialGradient>
      <radialGradient :id="darkSlateBgId" cx="24%" cy="18%" r="90%">
        <stop offset="0%" stop-color="#273449" />
        <stop offset="100%" stop-color="#0f172a" />
      </radialGradient>
      <linearGradient :id="darkBoltId" x1="70%" y1="0%" x2="25%" y2="100%">
        <stop offset="0%" stop-color="#a7f3d0" />
        <stop offset="48%" stop-color="#34d399" />
        <stop offset="100%" stop-color="#38bdf8" />
      </linearGradient>
      <linearGradient :id="darkRimId" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="rgba(110,231,183,0.65)" />
        <stop offset="50%" stop-color="rgba(56,189,248,0.28)" />
        <stop offset="100%" stop-color="rgba(16,185,129,0.52)" />
      </linearGradient>
      <filter :id="darkGlowId" x="-60%" y="-60%" width="220%" height="220%">
        <feDropShadow dx="0" dy="0" stdDeviation="2.2" flood-color="#34d399" flood-opacity="0.55" />
      </filter>
    </defs>

    <!-- Shared squircle stage synced with BrandLogo light/dark transitions -->
    <g class="brand-disc-stage">
      <g class="brand-light-layer">
        <rect
          x="24"
          y="24"
          width="464"
          height="464"
          rx="148"
          class="transition-[fill] duration-200"
          :fill="connected ? '#059669' : '#475569'"
        />
        <rect
          x="27.5"
          y="27.5"
          width="457"
          height="457"
          rx="144.5"
          fill="none"
          :stroke="connected ? 'rgba(255,255,255,0.26)' : 'rgba(255,255,255,0.12)'"
          stroke-width="7"
        />
        <g transform="translate(152.9, 152.9) scale(8.59)">
          <path :d="ZAP_PATH" :fill="connected ? '#ffffff' : '#e2e8f0'" />
        </g>
      </g>

      <g class="brand-dark-layer">
        <rect
          x="24"
          y="24"
          width="464"
          height="464"
          rx="148"
          :fill="connected ? `url(#${darkEmeraldBgId})` : `url(#${darkSlateBgId})`"
        />
        <rect
          x="27.5"
          y="27.5"
          width="457"
          height="457"
          rx="144.5"
          fill="none"
          :stroke="connected ? `url(#${darkRimId})` : 'rgba(148,163,184,0.32)'"
          stroke-width="7"
        />
        <g transform="translate(152.9, 152.9) scale(8.59)">
          <path
            :d="ZAP_PATH"
            :fill="connected ? `url(#${darkBoltId})` : '#94a3b8'"
            :filter="connected ? `url(#${darkGlowId})` : undefined"
          />
        </g>
      </g>
    </g>

    <NightcapLayer />
  </svg>
</template>
