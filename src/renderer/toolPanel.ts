import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { resolveInitialPlatform } from '@shared/platform'
import { initDomThemeSync } from './utils/theme'
import { initDomLanguageSync } from './utils/language'
import ToolPanelApp from './ToolPanelApp.vue'
import './assets/main.css'

if (typeof document !== 'undefined' && resolveInitialPlatform() === 'darwin') {
  document.documentElement.classList.add('platform-mac')
}

initDomThemeSync()
initDomLanguageSync()

const app = createApp(ToolPanelApp)
app.use(createPinia())
app.mount('#app')
