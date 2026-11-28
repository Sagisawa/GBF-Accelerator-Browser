import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { initDomThemeSync } from './utils/theme'
import { initDomLanguageSync } from './utils/language'
import { resolveInitialPlatform } from '@shared/platform'
import App from './App.vue'
import './assets/main.css'

if (typeof document !== 'undefined' && resolveInitialPlatform() === 'darwin') {
  document.documentElement.classList.add('platform-mac')
}

initDomThemeSync()
initDomLanguageSync()

const app = createApp(App)
app.use(createPinia())
app.mount('#app')
