import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { reactive, isProxy } from 'vue'
import { db, resetDatabase } from '@/db/db'
import { toPlain } from '@/utils/plain'
import type { AppSettings } from '@/types/models'

describe('落库前的 Proxy 转换（回归：DataCloneError）', () => {
  it('响应式对象直接写入 IndexedDB 会失败', async () => {
    await resetDatabase()
    const state = reactive({
      id: 'app',
      thresholds: { normalMax: 69, warnMax: 89, dangerMax: 99 },
    })
    await expect(db.settings.put(state as unknown as AppSettings)).rejects.toThrow()
  })

  it('toPlain 之后可以正常写入并读回', async () => {
    await resetDatabase()
    const state = reactive<AppSettings>({
      id: 'app',
      currency: 'CNY',
      currencySymbol: '¥',
      weekStart: 1,
      thresholds: { normalMax: 69, warnMax: 89, dangerMax: 99 },
      theme: 'dark',
      defaultBudgetMode: 'auto',
      monthlySavingsDay: 1,
      remindersEnabled: true,
      updatedAt: '2025-11-30T00:00:00.000Z',
    })

    const plain = toPlain(state)
    expect(isProxy(plain)).toBe(false)
    expect(isProxy(plain.thresholds)).toBe(false)

    await db.settings.put(plain)
    const stored = await db.settings.get('app')
    expect(stored?.theme).toBe('dark')
    expect(stored?.thresholds.warnMax).toBe(89)
  })
})
