import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { initDomThemeSync } from './utils/theme'
import App from './App.vue'
import './assets/main.css'

initDomThemeSync()

const app = createApp(App)
app.use(createPinia())
app.mount('#app')
