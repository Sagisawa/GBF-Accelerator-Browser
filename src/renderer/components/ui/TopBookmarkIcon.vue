<script setup lang="ts">
import { computed, type Component } from 'vue'
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Bookmark,
  Compass,
  DoorOpen,
  Droplet,
  FastForward,
  Flag,
  Folder,
  Gift,
  Globe,
  Handshake,
  Hash,
  History,
  Home,
  Hourglass,
  Inbox,
  Package,
  RotateCw,
  Settings,
  Shield,
  ShoppingBag,
  Sparkles,
  Swords,
  User,
  Wrench,
} from 'lucide-vue-next'
import { isExternalBrowsingUrl, resolveQuickSiteFaviconKey } from '@shared/addressBar'
import type { QuickSiteFaviconMap } from '@shared/types'
import {
  resolveBookmarkSemanticIconKind,
  type BookmarkSemanticIconKind,
} from '../../lib/bookmarkIconSvg'

const props = withDefaults(
  defineProps<{
    url: string
    hasChildren?: boolean
    favicons?: QuickSiteFaviconMap
    size?: 'sm' | 'md'
  }>(),
  {
    hasChildren: false,
    favicons: undefined,
    size: 'md',
  },
)

const sizeClass = computed(() => (props.size === 'sm' ? 'w-3 h-3' : 'w-3.5 h-3.5'))

const isExternal = computed(() => isExternalBrowsingUrl(props.url))

const safeFaviconUrl = computed(() => {
  if (!isExternal.value || !props.favicons) return ''
  const key = resolveQuickSiteFaviconKey(props.url)
  if (!key) return ''
  const raw = props.favicons[key]
  return typeof raw === 'string' && raw.startsWith('data:image/') ? raw : ''
})

const ICON_COMPONENT_MAP: Record<BookmarkSemanticIconKind, Component> = {
  globe: Globe,
  reload: RotateCw,
  back: ArrowLeft,
  forward: ArrowRight,
  'back-forward': ArrowLeftRight,
  folder: Folder,
  home: Home,
  unclaimed: Inbox,
  history: History,
  'raid-id': Hash,
  trial: Bookmark,
  coop: Handshake,
  'coop-room': DoorOpen,
  party: Shield,
  sandbox: Hourglass,
  arcarum: Compass,
  drops: Droplet,
  shop: ShoppingBag,
  gacha: Sparkles,
  present: Gift,
  inventory: Package,
  upgrade: Wrench,
  guild: Flag,
  settings: Settings,
  result: FastForward,
  profile: User,
  quest: Swords,
  bookmark: Bookmark,
}

const semanticIcon = computed<{ kind: BookmarkSemanticIconKind; component: Component }>(() => {
  const kind = resolveBookmarkSemanticIconKind(props.url, props.hasChildren)
  return { kind, component: ICON_COMPONENT_MAP[kind] ?? Bookmark }
})
</script>

<template>
  <img
    v-if="safeFaviconUrl"
    :src="safeFaviconUrl"
    alt=""
    draggable="false"
    data-testid="top-bookmark-favicon"
    class="shrink-0 rounded-[3px] object-contain"
    :class="sizeClass"
  />
  <Globe
    v-else-if="isExternal"
    data-testid="top-bookmark-external-icon"
    class="shrink-0 opacity-75"
    :class="sizeClass"
    :stroke-width="1.8"
  />
  <svg
    v-else-if="semanticIcon.kind === 'trial'"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    data-testid="top-bookmark-semantic-icon"
    data-icon-kind="trial"
    class="shrink-0 opacity-75"
    :class="sizeClass"
  >
    <circle cx="12" cy="5.2" r="2.2" />
    <path d="M12 7.4V9.8" />
    <rect x="9" y="9.8" width="6" height="6.8" rx="1.2" />
    <path d="M4.5 12H9M15 12h4.5M12 16.6V21M8 21h8" />
  </svg>
  <component
    :is="semanticIcon.component"
    v-else
    data-testid="top-bookmark-semantic-icon"
    :data-icon-kind="semanticIcon.kind"
    class="shrink-0 opacity-75"
    :class="sizeClass"
    :stroke-width="1.8"
  />
</template>
