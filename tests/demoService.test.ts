import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded, META_DEMO_LOADED } from '@/db/seed'
import { clearDemoData, isDemoLoaded, loadDemoData } from '@/services/demoService'
import { createTransaction } from '@/services/transactionService'
import { setMonthlyBudget } from '@/services/budgetService'

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('演示数据', () => {
  it('导入后写入带 demo- 前缀的账单、计划和储蓄目标', async () => {
    await loadDemoData()
    expect(await isDemoLoaded()).toBe(true)

    const transactions = await db.transactions.toArray()
    expect(transactions.length).toBe(10)
    expect(transactions.every((t) => t.id.startsWith('demo-'))).toBe(true)
    expect(transactions.every((t) => t.note.startsWith('演示 · '))).toBe(true)

    expect(await db.plannedTransactions.count()).toBe(1)
    const goals = await db.savingsGoals.toArray()
    expect(goals.length).toBe(1)
    expect(goals[0].name).toContain('演示')
    expect(await db.savingsRecords.count()).toBe(1)
    expect(await db.meta.get(META_DEMO_LOADED)).toBeTruthy()
  })

  it('重复导入不会重复写入', async () => {
    await loadDemoData()
    await loadDemoData()
    expect(await db.transactions.count()).toBe(10)
    expect(await db.savingsGoals.count()).toBe(1)
  })

  it('只清除演示数据，真实数据和预算不受影响', async () => {
    await createTransaction({
      type: 'expense',
      amountCents: 1234,
      categoryId: 'category-1',
      date: '2026-11-10',
      note: '真实账单',
    })
    await setMonthlyBudget('2026-11', 600000)
    await loadDemoData()

    await clearDemoData()

    const remaining = await db.transactions.toArray()
    expect(remaining.length).toBe(1)
    expect(remaining[0].note).toBe('真实账单')
    expect(await db.plannedTransactions.count()).toBe(0)
    expect(await db.savingsGoals.count()).toBe(0)
    expect(await db.savingsRecords.count()).toBe(0)
    expect(await isDemoLoaded()).toBe(false)
    expect((await db.budgets.get('budget-month-2026-11'))?.totalAmountCents).toBe(600000)
  })

  it('演示数据不写入预算，避免覆盖真实预算', async () => {
    await setMonthlyBudget('2026-11', 600000)
    const before = await db.budgets.count()

    await loadDemoData()

    expect(await db.budgets.count()).toBe(before)
    expect((await db.budgets.get('budget-month-2026-11'))?.totalAmountCents).toBe(600000)
  })
})
