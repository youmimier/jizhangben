/**
 * 数据层冒烟测试：用 fake-indexeddb 在 Node 里验证
 * 「建库 → 默认数据 → 写入账单 → 首页口径聚合」确实能跑通。
 */
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded, DEFAULT_ACCOUNT_ID } from '@/db/seed'
import { monthlyBudgetId } from '@/db/ids'
import { getCashBalance, getDashboardOverview, getMonthPlannedPendingCents } from '@/services/budgetService'
import type { PlannedTransaction, Transaction } from '@/types/models'

const STAMP = '2025-11-01T00:00:00.000Z'

function expense(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: crypto.randomUUID(),
    type: 'expense',
    amountCents: 320000,
    categoryId: 'category-1',
    date: '2025-11-15',
    month: '2025-11',
    note: '',
    accountId: DEFAULT_ACCOUNT_ID,
    budgetImpact: true,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...overrides,
  }
}

function plan(overrides: Partial<PlannedTransaction> = {}): PlannedTransaction {
  return {
    id: crypto.randomUUID(),
    type: 'expense',
    amountCents: 80000,
    categoryId: 'category-1',
    plannedDate: '2025-11-20',
    month: '2025-11',
    note: '',
    status: 'pending',
    createdAt: STAMP,
    updatedAt: STAMP,
    ...overrides,
  }
}

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('初始化数据', () => {
  it('首次启动写入默认分类、账户、设置', async () => {
    expect(await db.categories.count()).toBe(23)
    expect(await db.categories.where('type').equals('expense').count()).toBe(18)
    expect(await db.accounts.count()).toBe(1)
    expect((await db.settings.get('app'))?.weekStart).toBe(1)
  })

  it('重复初始化不会覆盖或重复写入', async () => {
    await db.categories.update('category-1', { name: '吃饭' })
    await ensureSeeded()
    expect(await db.categories.count()).toBe(23)
    expect((await db.categories.get('category-1'))?.name).toBe('吃饭')
  })
})

describe('首页口径（真实数据端到端）', () => {
  it('预算 6000、支出 3200、计划 800 -> 剩余 2800、可自由支配 2000', async () => {
    await db.budgets.put({
      id: monthlyBudgetId('2025-11'),
      periodType: 'monthly',
      periodStart: '2025-11-01',
      periodEnd: '2025-11-30',
      month: '2025-11',
      totalAmountCents: 600000,
      mode: 'manual',
      locked: false,
      createdAt: STAMP,
      updatedAt: STAMP,
    })
    await db.transactions.put(expense())
    await db.plannedTransactions.put(plan())

    const overview = await getDashboardOverview('2025-11')
    expect(overview.monthBudgetCents).toBe(600000)
    expect(overview.actualExpenseCents).toBe(320000)
    expect(overview.plannedPendingCents).toBe(80000)
    expect(overview.budgetRemainingCents).toBe(280000)
    expect(overview.availableToSpendCents).toBe(200000)
  })

  it('已确认/已取消的计划不再占用预算', async () => {
    await db.plannedTransactions.bulkPut([
      plan({ amountCents: 50000 }),
      plan({ amountCents: 20000, status: 'confirmed' }),
      plan({ amountCents: 30000, status: 'cancelled' }),
      plan({ amountCents: 10000, status: 'overdue' }),
    ])
    expect(await getMonthPlannedPendingCents('2025-11')).toBe(60000)
  })

  it('收入进资金、支出只扣一次；储蓄存入从可用资金转出', async () => {
    await db.transactions.bulkPut([
      expense({ amountCents: 100000 }),
      expense({ amountCents: 50000, budgetImpact: false }), // 不计预算，但仍扣资金
      expense({ type: 'income', amountCents: 800000, categoryId: 'category-19', budgetImpact: false }),
    ])
    await db.savingsGoals.put({
      id: 'goal-1',
      name: '旅行基金',
      targetAmountCents: 1000000,
      currentAmountCents: 100000,
      description: '',
      status: 'active',
      color: '#729B83',
      createdAt: STAMP,
      updatedAt: STAMP,
    })
    await db.savingsRecords.put({
      id: 'sr-1',
      goalId: 'goal-1',
      type: 'deposit',
      amountCents: 100000,
      date: '2025-11-10',
      month: '2025-11',
      note: '',
      createdAt: STAMP,
    })

    // 8000 - 1000 - 500 - 1000(存) = 5500
    expect(await getCashBalance()).toBe(550000)
    // 预算口径只算 budgetImpact 的 1000
    expect((await getDashboardOverview('2025-11')).actualExpenseCents).toBe(100000)
  })
})
