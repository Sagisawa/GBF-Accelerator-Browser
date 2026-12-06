import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { resolveInitialPlatform } from '@shared/platform'
import { initDomThemeSync } from './utils/theme'
import { initDomLanguageSync } from './utils/language'
import ToolPanelApp from './ToolPanelApp.vue'
import './assets/main.css'
import 'virtual:platform-fonts'

if (typeof document !== 'undefined') {
  const platform = resolveInitialPlatform()
  if (platform === 'darwin') document.documentElement.classList.add('platform-mac')
  else if (platform === 'win32') document.documentElement.classList.add('platform-win')
}

initDomThemeSync()
initDomLanguageSync()

const app = createApp(ToolPanelApp)
app.use(createPinia())
app.mount('#app')
