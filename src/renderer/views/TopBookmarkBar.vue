<script setup lang="ts">
import { computed } from 'vue'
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
  void store.setActiveTab('bookmarks')
}
</script>

<template>
  <TopBookmarkStrip
    :bookmarks="store.bookmarkState.list ?? []"
    :top-bar-order="store.bookmarkState.config?.topBarOrder"
    :language="store.appSettings.language"
    :has-row-below="hasRowBelow"
    :empty-label="t('toolbar.bookmarkBarEmpty')"
    :all-hidden-label="t('toolbar.bookmarkBarAllHidden')"
    :manage-label="t('toolbar.bookmarkBarManage')"
    :more-tip="t('toolbar.bookmarkBarMoreTip')"
    @activate="store.activateBookmarkFromShell($event)"
    @reorder="store.reorderTopBarBookmark($event.fromIndex, $event.toPosition)"
    @popup-folder="store.popupTopBookmarkMenu({ mode: 'folder', ...$event })"
    @popup-context="store.popupTopBookmarkMenu({ mode: 'context', ...$event })"
    @popup-all="store.popupTopBookmarkMenu({ mode: 'all', ...$event })"
    @open-manager="openBookmarkManager"
  />
</template>
