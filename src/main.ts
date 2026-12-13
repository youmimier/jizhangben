import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
import { useSettingsStore } from './stores/settingsStore'
import { useUiStore } from './stores/uiStore'
import './styles/main.css'

function registerServiceWorker(pinia: ReturnType<typeof createPinia>): void {
  const uiStore = useUiStore(pinia)
  const hadController = Boolean(navigator.serviceWorker.controller)
  let refreshing = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // 仅在已有旧版 SW 且发生真实版本切换时刷新，首次安装 clients.claim() 不刷新页面
    if (!hadController || refreshing) return
    refreshing = true
    window.location.reload()
  })

  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js`)
    .then((registration) => {
      if (registration.waiting) {
        uiStore.markUpdateAvailable(registration.waiting)
      }
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing
        if (!installing) return
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            uiStore.markUpdateAvailable(registration.waiting ?? installing)
          }
        })
      })
    })
    .catch((error) => {
      console.warn('Service Worker 注册失败', error)
    })
}

async function bootstrap(): Promise<void> {
  const app = createApp(App)
  const pinia = createPinia()
  app.use(pinia)
  app.use(router)

  // 先完成数据库初始化（建表 + 默认分类 + 默认设置）再挂载，
  // 避免首屏渲染时设置还没加载导致货币符号/主题闪烁。
  const settings = useSettingsStore(pinia)
  await settings.init()

  app.mount('#app')

  // PWA：仅生产环境注册，兼容 bootstrap 完成时 load 事件已触发的场景
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    if (document.readyState === 'complete') registerServiceWorker(pinia)
    else window.addEventListener('load', () => registerServiceWorker(pinia), { once: true })
  }
}

void bootstrap()
