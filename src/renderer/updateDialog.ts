import { createApp } from 'vue'
import { resolveInitialPlatform } from '@shared/platform'
import UpdateDialogApp from './views/UpdateDialogApp.vue'
import './assets/main.css'
import 'virtual:platform-fonts'

if (typeof document !== 'undefined') {
  const platform = resolveInitialPlatform()
  if (platform === 'darwin') document.documentElement.classList.add('platform-mac')
  else if (platform === 'win32') document.documentElement.classList.add('platform-win')
}

createApp(UpdateDialogApp).mount('#app')
