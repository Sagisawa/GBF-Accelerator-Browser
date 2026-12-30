<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, PanelTop, Plus, SlidersHorizontal } from 'lucide-vue-next'
import { sanitizeTopToolbarConfig } from '@shared/toolbar'
import {
  isTopChromeAddressRowVisible,
  isTopChromeBookmarkRowVisible,
  resolveTopChromeToggleTransition,
  sanitizeTopChromeOrder,
  sanitizeTopChromeTier,
  type AddressBarSearchEngine,
  type TopChromeOrder,
  type TopChromeRowKind,
} from '@shared/types'
import {
  getAddressBarShortcutLabel,
  getImmersiveModeShortcutLabel,
} from '@shared/platform'
import { useI18n } from '../../i18n'
import { useShellStore } from '../../stores/shellStore'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiCard from '../../components/ui/UiCard.vue'
import UiCardHeader from '../../components/ui/UiCardHeader.vue'
import UiCollapsibleSection from '../../components/ui/UiCollapsibleSection.vue'
import UiSegmentedControl from '../../components/ui/UiSegmentedControl.vue'
import UiSettingRow from '../../components/ui/UiSettingRow.vue'
import UiToggleSwitch from '../../components/ui/UiToggleSwitch.vue'
import ImmersiveOptionsFields from './ImmersiveOptionsFields.vue'

const props = defineProps<{
  expandOptionsTrigger?: number
  expandImmersiveTrigger?: number
}>()

const emit = defineEmits<{
  'open-top-toolbar-editor': []
}>()

const store = useShellStore()
const { t } = useI18n()

const addressBarOptionsExpanded = ref(false)
const immersiveDetailsExpanded = ref(false)
watch(
  () => props.expandOptionsTrigger,
  (next) => {
    if (next && next > 0) {
      addressBarOptionsExpanded.value = true
    }
  },
  { flush: 'sync' },
)
watch(
  () => props.expandImmersiveTrigger,
  (next) => {
    if (next && next > 0) {
      immersiveDetailsExpanded.value = true
    }
  },
  { flush: 'sync' },
)

const activeTopToolbarCount = computed(
  () =>
    sanitizeTopToolbarConfig(store.appSettings.topToolbar).items.filter(
      (item) => item.visibility !== 'hidden',
    ).length,
)

const addressBarShortcut = computed(() => getAddressBarShortcutLabel(store.appMeta.platform))
const immersiveModeShortcut = computed(() => getImmersiveModeShortcutLabel(store.appMeta.platform))

const addressBarSearchOptions = computed<
  ReadonlyArray<{ value: AddressBarSearchEngine; label: string }>
>(() => [
  { value: 'google', label: t('settings.window.addressBarSearchGoogle') },
  { value: 'bing', label: t('settings.window.addressBarSearchBing') },
  { value: 'none', label: t('settings.window.addressBarSearchNone') },
])
const topChromeOrderOptions = computed<
  ReadonlyArray<{ value: TopChromeOrder; label: string }>
>(() => [
  { value: 'address-first', label: t('settings.window.topChromeOrderAddressFirst') },
  { value: 'bookmarks-first', label: t('settings.window.topChromeOrderBookmarksFirst') },
])
const hasDedicatedAddressBarRow = computed(() =>
  isTopChromeAddressRowVisible(store.appSettings.topChromeTier, store.appSettings.topChromeOrder),
)
const hasBookmarkBarRow = computed(() =>
  isTopChromeBookmarkRowVisible(store.appSettings.topChromeTier, store.appSettings.topChromeOrder),
)
const hasBothTopChromeRows = computed(
  () => hasDedicatedAddressBarRow.value && hasBookmarkBarRow.value,
)
const currentAddressBarSearchLabel = computed(() => {
  const engine = store.appSettings.addressBarSearchEngine
  return (
    addressBarSearchOptions.value.find((opt) => opt.value === engine)?.label ??
    t('settings.window.addressBarSearchGoogle')
  )
})
const addressBarOptionsSummary = computed(() => {
  if (!hasDedicatedAddressBarRow.value && store.appSettings.addressBarVisible) {
    return `${t('settings.window.addressBarInlineShort')} · ${currentAddressBarSearchLabel.value}`
  }
  return currentAddressBarSearchLabel.value
})
const currentImmersiveTriggerLabel = computed(() => {
  const mode = store.appSettings.immersiveToolbarTrigger
  if (mode === 'hover') return t('settings.window.immersiveTriggerHover')
  if (mode === 'shortcut') return t('settings.window.immersiveTriggerShortcut')
  return t('settings.window.immersiveTriggerHandle')
})

let topChromeToggleInFlight: Promise<void> | null = null
const pendingTopChromeOps: Array<() => Promise<void>> = []

function enqueueTopChromeUpdate(work: () => Promise<void>): Promise<void> {
  if (!topChromeToggleInFlight) {
    const run = (async () => {
      try {
        await work()
      } finally {
        while (pendingTopChromeOps.length > 0) {
          const next = pendingTopChromeOps.shift()!
          try {
            await next()
          } catch {
            // Keep draining queued updates even if an IPC call rejects
          }
        }
        topChromeToggleInFlight = null
      }
    })()
    topChromeToggleInFlight = run
    return run
  }
  pendingTopChromeOps.push(work)
  return topChromeToggleInFlight
}

function toggleTopChromeRow(row: TopChromeRowKind): Promise<void> {
  return enqueueTopChromeUpdate(async () => {
    const currentTier = sanitizeTopChromeTier(store.appSettings.topChromeTier)
    const currentOrder = sanitizeTopChromeOrder(store.appSettings.topChromeOrder)
    const { nextTier, nextOrder } = resolveTopChromeToggleTransition(
      currentTier,
      currentOrder,
      row,
    )
    if (nextOrder !== currentOrder || nextTier !== currentTier) {
      await store.patchTopBarSettings({
        ...(nextOrder !== currentOrder ? { topChromeOrder: nextOrder } : {}),
        ...(nextTier !== currentTier ? { topChromeTier: nextTier } : {}),
      })
    }
  })
}

function updateTopChromeOrder(order: TopChromeOrder): Promise<void> {
  return enqueueTopChromeUpdate(async () => {
    await store.patchTopBarSettings({ topChromeOrder: order })
  })
}
</script>

<template>
  <UiCard
    data-settings-section="top-bar"
    data-testid="settings-top-bar-card"
    class="scroll-mt-2"
  >
    <UiCardHeader :title="t('settings.window.topBarCardTitle')">
      <template #icon><PanelTop class="w-4 h-4 text-sys-blue" /></template>
    </UiCardHeader>

    <div class="flex flex-col text-fs-12">
      <div data-testid="top-chrome-tier-row" class="py-2.5 pt-0.5 hairline-b space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span class="text-fs-13 font-medium text-label-primary shrink-0">{{
            t('settings.window.topChromeTierLabel')
          }}</span>
          <div class="inline-flex items-center gap-1.5 max-w-full ml-auto">
            <button
              type="button"
              data-testid="top-chrome-toggle-address"
              :aria-pressed="hasDedicatedAddressBarRow"
              class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-fs-11 border transition-colors cursor-pointer whitespace-nowrap select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50"
              :class="
                hasDedicatedAddressBarRow
                  ? 'bg-sky-500/15 border-sky-500/50 text-sky-600 dark:text-sky-300 font-semibold'
                  : 'ui-control text-label-secondary hover:text-label-primary font-medium'
              "
              @click="toggleTopChromeRow('address')"
            >
              <Check v-if="hasDedicatedAddressBarRow" class="w-3 h-3 shrink-0" :stroke-width="2.2" />
              <Plus v-else class="w-3 h-3 shrink-0 opacity-70" :stroke-width="2" />
              <span>{{ t('settings.window.topChromeRowAddress') }}</span>
            </button>
            <button
              type="button"
              data-testid="top-chrome-toggle-bookmarks"
              :aria-pressed="hasBookmarkBarRow"
              class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-fs-11 border transition-colors cursor-pointer whitespace-nowrap select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50"
              :class="
                hasBookmarkBarRow
                  ? 'bg-sky-500/15 border-sky-500/50 text-sky-600 dark:text-sky-300 font-semibold'
                  : 'ui-control text-label-secondary hover:text-label-primary font-medium'
              "
              @click="toggleTopChromeRow('bookmarks')"
            >
              <Check v-if="hasBookmarkBarRow" class="w-3 h-3 shrink-0" :stroke-width="2.2" />
              <Plus v-else class="w-3 h-3 shrink-0 opacity-70" :stroke-width="2" />
              <span>{{ t('settings.window.topChromeRowBookmarks') }}</span>
            </button>
          </div>
        </div>

        <div data-testid="address-bar-visible-row" class="space-y-2">
          <p class="text-fs-11 text-label-tertiary leading-snug">
            {{ t('settings.window.topChromeTierHint', { shortcut: addressBarShortcut }) }}
          </p>

          <div
            v-if="hasBothTopChromeRows"
            data-testid="top-chrome-order-row"
            class="rounded-xl inset-panel px-2.5 py-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 animate-fade-soft"
          >
            <span class="text-label-secondary font-medium shrink-0">{{
              t('settings.window.topChromeOrderLabel')
            }}</span>
            <UiSegmentedControl
              class="max-w-full ml-auto"
              size="xs"
              :model-value="sanitizeTopChromeOrder(store.appSettings.topChromeOrder)"
              :options="topChromeOrderOptions"
              @update:model-value="updateTopChromeOrder($event as TopChromeOrder)"
            />
          </div>

          <UiCollapsibleSection
            v-model="addressBarOptionsExpanded"
            :title="t('settings.window.addressBarOptionsTitle')"
            :summary="addressBarOptionsSummary"
            data-testid="address-bar-options-section"
          >
            <div
              v-if="!hasDedicatedAddressBarRow"
              data-testid="inline-address-bar-row"
              class="pt-1.5 flex items-center justify-between gap-3"
            >
              <div
                class="min-w-0 pr-1 cursor-pointer select-none"
                @click="
                  store.patchTopBarSettings({
                    addressBarVisible: !store.appSettings.addressBarVisible,
                  })
                "
              >
                <div class="text-label-secondary font-medium leading-snug">
                  {{ t('settings.window.addressBarVisibleLabel') }}
                </div>
                <div class="text-fs-11 text-label-tertiary leading-snug mt-0.5">
                  {{ t('settings.window.addressBarVisibleHint') }}
                </div>
              </div>
              <UiToggleSwitch
                :model-value="store.appSettings.addressBarVisible"
                :aria-label="t('settings.window.addressBarVisibleLabel')"
                @update:model-value="store.patchTopBarSettings({ addressBarVisible: $event })"
              />
            </div>

            <div
              class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
              :class="!hasDedicatedAddressBarRow ? 'hairline-t pt-2.5' : 'pt-1.5'"
            >
              <span class="text-label-secondary font-medium shrink-0">{{
                t('settings.window.addressBarSearchLabel')
              }}</span>
              <UiSegmentedControl
                class="max-w-full ml-auto"
                size="xs"
                :model-value="store.appSettings.addressBarSearchEngine"
                :options="addressBarSearchOptions"
                @update:model-value="
                  store.patchTopBarSettings({
                    addressBarSearchEngine: $event as AddressBarSearchEngine,
                  })
                "
              />
            </div>
          </UiCollapsibleSection>
        </div>
      </div>

      <div
        data-settings-section="topToolbar"
        data-testid="top-toolbar-curation-row"
        class="py-2.5 hairline-b flex items-center justify-between gap-3 scroll-mt-2"
      >
        <div class="min-w-0">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="text-fs-13 font-medium text-label-primary">
              {{ t('settings.window.topToolbarTitle') }}
            </span>
            <UiBadge variant="neutral">
              {{ t('settings.window.topToolbarCountBadge', { count: activeTopToolbarCount }) }}
            </UiBadge>
          </div>
          <p class="text-fs-11 text-label-tertiary leading-snug mt-0.5">
            {{ t('settings.window.topToolbarSummaryHint') }}
          </p>
        </div>
        <UiButton
          size="xs"
          variant="desktop"
          class="shrink-0"
          data-testid="top-toolbar-open-editor-btn"
          @click="emit('open-top-toolbar-editor')"
        >
          <template #icon><SlidersHorizontal class="w-3.5 h-3.5 text-sys-blue" /></template>
          {{ t('settings.window.topToolbarEditBtn') }}
        </UiButton>
      </div>

      <div
        data-settings-section="immersive"
        class="-mx-1.5 px-1.5 flex flex-col scroll-mt-2"
      >
        <UiSettingRow
          class="pb-0.5 !border-b-0"
          :label="t('settings.window.immersiveModeLabel', { shortcut: immersiveModeShortcut })"
          :title="t('settings.window.immersiveModeHint')"
          :model-value="Boolean(store.layout.immersiveMode)"
          @update:model-value="store.toggleImmersiveMode()"
        >
          <UiCollapsibleSection
            v-if="!store.layout.immersiveMode"
            v-model="immersiveDetailsExpanded"
            :title="t('settings.window.immersiveDetailsTitle')"
            :summary="currentImmersiveTriggerLabel"
            :keep-mounted="false"
            trigger-test-id="immersive-details-toggle"
            data-testid="immersive-details-section"
          >
            <div class="pt-1.5">
              <ImmersiveOptionsFields />
            </div>
          </UiCollapsibleSection>

          <div
            v-else
            class="rounded-xl inset-panel p-2.5 animate-fade-soft"
          >
            <ImmersiveOptionsFields />
          </div>
        </UiSettingRow>
      </div>
    </div>
  </UiCard>
</template>
