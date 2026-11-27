import { computed } from 'vue'
import { translate } from '@shared/i18n'
import type { AppLanguage } from '@shared/types'
import { useShellStore } from '../stores/shellStore'

export function useI18n() {
  const store = useShellStore()
  const language = computed<AppLanguage>(() => store.appSettings.language)

  function t(keyPath: string, params?: Record<string, string | number>): string {
    return translate(language.value, keyPath, params)
  }

  function setLanguage(next: AppLanguage): Promise<unknown> {
    return store.setLanguage(next)
  }

  return {
    language,
    t,
    setLanguage,
  }
}
