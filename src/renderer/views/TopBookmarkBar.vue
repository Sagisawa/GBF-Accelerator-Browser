<script setup lang="ts">
import { computed, watch } from 'vue'
import {
  isExternalBrowsingUrl,
  lookupQuickSiteFavicon,
  resolveQuickSiteFaviconKey,
} from '@shared/addressBar'
import { resolveTopBarBookmarks, resolveTopBarOverflowMode } from '@shared/bookmarks'
import { sanitizeTopChromeOrder } from '@shared/types'
import { useI18n } from '../i18n'
import { useShellStore } from '../stores/shellStore'
import TopBookmarkStrip from '../components/ui/TopBookmarkStrip.vue'

const props = withDefaults(
  defineProps<{
    hasRowBelow?: boolean
  }>(),
  {
    hasRowBelow: undefined,
  },
)

const store = useShellStore()
const { t } = useI18n()

const hasRowBelow = computed(
  () =>
    props.hasRowBelow ??
    (sanitizeTopChromeOrder(store.layout.topChromeOrder ?? store.appSettings.topChromeOrder) ===
      'bookmarks-first' &&
      (store.layout.topChromeTier ?? 0) >= 2),
)

function openBookmarkManager(): void {
  void store.openBookmarkManager('top-bar')
}

const externalTopBarOrigins = computed(() => {
  const entries = resolveTopBarBookmarks(
    store.bookmarkState.list ?? [],
    store.bookmarkState.config?.topBarOrder,
  )
  const origins = new Set<string>()
  for (const entry of entries) {
    if (!isExternalBrowsingUrl(entry.item.url)) continue
    const key = resolveQuickSiteFaviconKey(entry.item.url)
    if (key) origins.add(key)
  }
  return Array.from(origins).sort()
})

let lastLoadedOriginsKey = ''
watch(
  externalTopBarOrigins,
  (origins) => {
    if (origins.length === 0) return
    const key = origins.join('|')
    const hasUncached = origins.some(
      (origin) => !lookupQuickSiteFavicon(store.quickSiteFavicons, origin),
    )
    if (key !== lastLoadedOriginsKey || hasUncached) {
      lastLoadedOriginsKey = key
      void store.loadQuickSiteFavicons()
    }
  },
  { immediate: true },
)
</script>

<template>
  <TopBookmarkStrip
    :bookmarks="store.bookmarkState.list ?? []"
    :top-bar-order="store.bookmarkState.config?.topBarOrder"
    :overflow-mode="resolveTopBarOverflowMode(store.bookmarkState.config)"
    :favicons="store.quickSiteFavicons"
    :language="store.appSettings.language"
    :has-row-below="hasRowBelow"
    :empty-label="t('toolbar.bookmarkBarEmpty')"
    :all-hidden-label="t('toolbar.bookmarkBarAllHidden')"
    :manage-label="t('toolbar.bookmarkBarManage')"
    :more-tip="t('toolbar.bookmarkBarMoreTip')"
    @activate="store.activateBookmarkFromShell($event)"
    @open-in-companion="store.openBookmarkInCompanionFromShell($event)"
    @reorder="store.reorderTopBarBookmark($event.fromIndex, $event.toPosition)"
    @popup-folder="store.popupTopBookmarkMenu({ mode: 'folder', ...$event })"
    @popup-context="store.popupTopBookmarkMenu({ mode: 'context', ...$event })"
    @popup-overflow="
      store.popupTopBookmarkMenu({
        mode: 'overflow',
        anchorX: $event.anchorX,
        overflowBookmarkIndices: $event.bookmarkIndices,
      })
    "
    @popup-bar="store.popupTopBookmarkMenu({ mode: 'bar', ...$event })"
    @popup-all="store.popupTopBookmarkMenu({ mode: 'all', ...$event })"
    @prewarm-overflow="store.prewarmBookmarkOverflow()"
    @overflow-change="store.syncBookmarkOverflow($event)"
    @open-manager="openBookmarkManager"
  />
</template>
