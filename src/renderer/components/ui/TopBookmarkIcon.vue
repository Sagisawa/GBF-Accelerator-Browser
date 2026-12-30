<script setup lang="ts">
import { computed, type Component } from 'vue'
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Bell,
  Bookmark,
  Compass,
  DoorOpen,
  Droplet,
  FastForward,
  Flag,
  Flame,
  Folder,
  Gift,
  Globe,
  Handshake,
  Hash,
  Heart,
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
  Star,
  Swords,
  Target,
  User,
  Wrench,
  Zap,
} from 'lucide-vue-next'
import { isExternalBrowsingUrl, lookupQuickSiteFavicon } from '@shared/addressBar'
import type { QuickSiteFaviconMap } from '@shared/types'
import {
  getBookmarkIconSvgShapes,
  resolveBookmarkSemanticIconKind,
  type BookmarkSemanticIconKind,
} from '../../lib/bookmarkIconSvg'
import VectorShapeSvg from './VectorShapeSvg.vue'

const props = withDefaults(
  defineProps<{
    url: string
    hasChildren?: boolean
    icon?: BookmarkSemanticIconKind
    favicons?: QuickSiteFaviconMap
    size?: 'sm' | 'md'
  }>(),
  {
    hasChildren: false,
    icon: undefined,
    favicons: undefined,
    size: 'md',
  },
)

const sizeClass = computed(() => (props.size === 'sm' ? 'w-3 h-3' : 'w-3.5 h-3.5'))

const isExternal = computed(() => isExternalBrowsingUrl(props.url))

const safeFaviconUrl = computed(() => {
  if (!isExternal.value) return ''
  return lookupQuickSiteFavicon(props.favicons, props.url)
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
  star: Star,
  flame: Flame,
  zap: Zap,
  heart: Heart,
  bell: Bell,
  target: Target,
}

const TRIAL_ICON_SHAPES = getBookmarkIconSvgShapes('trial')

const semanticIcon = computed<{ kind: BookmarkSemanticIconKind; component: Component }>(() => {
  const kind = resolveBookmarkSemanticIconKind(props.url, props.hasChildren, props.icon)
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
  <VectorShapeSvg
    v-else-if="semanticIcon.kind === 'trial'"
    :shapes="TRIAL_ICON_SHAPES"
    stroke-width="1.8"
    data-testid="top-bookmark-semantic-icon"
    data-icon-kind="trial"
    class="shrink-0 opacity-75"
    :class="sizeClass"
  />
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
