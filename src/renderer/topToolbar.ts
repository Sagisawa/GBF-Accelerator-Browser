import { createApp } from 'vue'
import { initDomThemeSync } from './utils/theme'
import TopToolbar from './views/TopToolbar.vue'
import './assets/main.css'

initDomThemeSync()

createApp(TopToolbar).mount('#app')
