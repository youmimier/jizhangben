import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { db } from '@/db/db'
import { DEFAULT_SETTINGS, ensureSeeded } from '@/db/seed'
import { toPlain } from '@/utils/plain'
import { syncAndroidSystemBars } from '@/services/androidBridge'
import type { AppSettings, Category, ThemeMode } from '@/types/models'

function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'system') {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return mode
}

/** 全局设置与分类缓存。分类是低频变更数据，全量加载即可。 */
export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS })
  const categories = ref<Category[]>([])
  const ready = ref(false)
  const error = ref<string | null>(null)

  const expenseCategories = computed(() =>
    categories.value.filter((c) => c.type === 'expense' && c.isActive).sort((a, b) => a.sortOrder - b.sortOrder),
  )
  const incomeCategories = computed(() =>
    categories.value.filter((c) => c.type === 'income' && c.isActive).sort((a, b) => a.sortOrder - b.sortOrder),
  )
  const currencySymbol = computed(() => settings.value.currencySymbol || '¥')

  function applyTheme(): void {
    const resolved = resolveTheme(settings.value.theme)
    document.documentElement.dataset.theme = resolved
    syncAndroidSystemBars(resolved === 'dark')
  }

  async function reload(): Promise<void> {
    const [storedSettings, storedCategories] = await Promise.all([
      db.settings.get('app'),
      db.categories.orderBy('sortOrder').toArray(),
    ])
    settings.value = storedSettings ?? { ...DEFAULT_SETTINGS }
    categories.value = storedCategories
    applyTheme()
  }

  async function init(): Promise<void> {
    try {
      await ensureSeeded()
      await reload()
      ready.value = true
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e)
      ready.value = true
    }
  }

  async function updateSettings(patch: Partial<Omit<AppSettings, 'id'>>): Promise<void> {
    // toPlain：settings.value 是响应式 Proxy，不转换会 DataCloneError
    const next = toPlain<AppSettings>({
      ...settings.value,
      ...patch,
      id: 'app',
      updatedAt: new Date().toISOString(),
    })
    await db.settings.put(next)
    settings.value = next
    applyTheme()
  }

  return {
    settings,
    categories,
    expenseCategories,
    incomeCategories,
    currencySymbol,
    ready,
    error,
    init,
    reload,
    updateSettings,
    applyTheme,
  }
})
