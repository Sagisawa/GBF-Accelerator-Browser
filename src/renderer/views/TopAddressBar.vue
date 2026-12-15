<script setup lang="ts">
import { computed, ref } from 'vue'
import { isExternalBrowsingUrl } from '@shared/addressBar'
import { sanitizeTopChromeOrder } from '@shared/types'
import { useShellStore } from '../stores/shellStore'
import ToolbarAddressBar from '../components/ui/ToolbarAddressBar.vue'

const props = withDefaults(
  defineProps<{
    hasBookmarkBarBelow?: boolean
  }>(),
  {
    hasBookmarkBarBelow: undefined,
  },
)

const store = useShellStore()
const addressBarRef = ref<InstanceType<typeof ToolbarAddressBar> | null>(null)

const hasBookmarkBarBelow = computed(
  () =>
    props.hasBookmarkBarBelow ??
    (sanitizeTopChromeOrder(store.layout.topChromeOrder ?? store.appSettings.topChromeOrder) ===
      'address-first' &&
      (store.layout.topChromeTier ?? 0) >= 2),
)

function handleNavigate(url: string): void {
  window.gbfShell?.setAddressBarFocused?.(false)
  if (isExternalBrowsingUrl(url)) {
    void store.openCompanionUrl({ url })
    return
  }
  window.gbfShell?.navigate?.(url)
  window.gbfShell?.focusGameView?.()
}

function handleOpenInCompanion(url: string): void {
  window.gbfShell?.setAddressBarFocused?.(false)
  void store.openCompanionUrl({ url })
  if (!isExternalBrowsingUrl(url)) {
    window.gbfShell?.focusGameView?.()
  }
}

function handleCancel(): void {
  window.gbfShell?.setAddressBarFocused?.(false)
  window.gbfShell?.focusGameView?.()
}

function handleFocusChange(focused: boolean): void {
  window.gbfShell?.setAddressBarFocused?.(focused)
}

function focusAndSelect(): void {
  addressBarRef.value?.focusAndSelect()
}

defineExpose({ focusAndSelect })
</script>

<template>
  <div
    data-testid="top-address-bar"
    class="relative h-[34px] w-full shrink-0 top-chrome-bar titlebar-no-drag flex items-center px-2 select-none"
    :class="hasBookmarkBarBelow ? '!border-b-0' : ''"
  >
    <ToolbarAddressBar
      ref="addressBarRef"
      mode="inline"
      :current-url="store.layout.currentUrl"
      :game-entry="store.layout.gameEntry"
      :search-engine="store.appSettings.addressBarSearchEngine"
      :language="store.appSettings.language"
      :platform="store.appMeta.platform"
      allow-open-in-companion
      show-quick-sites-trigger
      @navigate="handleNavigate"
      @open-in-companion="handleOpenInCompanion"
      @open-quick-sites="store.popupQuickSitesMenu($event)"
      @cancel="handleCancel"
      @focus-change="handleFocusChange"
    />
  </div>
</template>
