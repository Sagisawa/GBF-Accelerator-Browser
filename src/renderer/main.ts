import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { initDomThemeSync } from './utils/theme'
import { initDomLanguageSync } from './utils/language'
import App from './App.vue'
import './assets/main.css'

initDomThemeSync()
initDomLanguageSync()

const app = createApp(App)
app.use(createPinia())
app.mount('#app')
