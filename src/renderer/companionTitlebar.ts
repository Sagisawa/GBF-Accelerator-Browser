import { createApp } from 'vue'
import { getHtmlLangForLanguage, normalizeAppLanguage } from '@shared/i18n'
import { resolveInitialPlatform } from '@shared/platform'
import CompanionTitlebarApp from './CompanionTitlebarApp.vue'
import './assets/main.css'
import 'virtual:platform-fonts'

if (typeof document !== 'undefined') {
  const platform = window.companionTitlebar?.platform ?? resolveInitialPlatform()
  if (platform === 'darwin') document.documentElement.classList.add('platform-mac')
  else if (platform === 'win32') document.documentElement.classList.add('platform-win')

  const params =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
  const initialTheme = params?.get('theme') === 'dark' ? 'dark' : 'light'
  const initialLang = normalizeAppLanguage(params?.get('lang'))
  document.documentElement.classList.toggle('dark', initialTheme === 'dark')
  document.documentElement.lang = getHtmlLangForLanguage(initialLang)
}

createApp(CompanionTitlebarApp).mount('#app')
