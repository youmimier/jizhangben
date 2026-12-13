import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import {
  createTransaction,
  deleteTransaction,
  listRecentTransactions,
  listTransactionsByMonth,
  updateTransaction,
} from '@/services/transactionService'
import { getCashBalance, getDashboardOverview } from '@/services/budgetService'

const EXPENSE_CATEGORY = 'category-1' // 餐饮
const INCOME_CATEGORY = 'category-19' // 工资

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('新增账单', () => {
  it('写入后 month 由日期派生，预算口径只算一次', async () => {
    const record = await createTransaction({
      type: 'expense',
      amountCents: 1234,
      categoryId: EXPENSE_CATEGORY,
      date: '2025-11-15',
      note: '午饭',
    })
    expect(record.month).toBe('2025-11')
    expect(record.budgetImpact).toBe(true)

    const overview = await getDashboardOverview('2025-11')
    expect(overview.actualExpenseCents).toBe(1234)
    expect(await getCashBalance()).toBe(-1234)
  })

  it('不计入预算的支出仍然扣减真实资金', async () => {
    await createTransaction({
      type: 'expense',
      amountCents: 5000,
      categoryId: EXPENSE_CATEGORY,
      date: '2025-11-15',
      budgetImpact: false,
    })
    expect((await getDashboardOverview('2025-11')).actualExpenseCents).toBe(0)
    expect(await getCashBalance()).toBe(-5000)
  })

  it('收入只影响资金，不影响预算', async () => {
    await createTransaction({
      type: 'income',
      amountCents: 800000,
      categoryId: INCOME_CATEGORY,
      date: '2025-11-10',
    })
    const overview = await getDashboardOverview('2025-11')
    expect(overview.actualExpenseCents).toBe(0)
    expect(overview.cashBalanceCents).toBe(800000)
  })

  it('金额必须大于 0，分类类型必须匹配', async () => {
    await expect(
      createTransaction({ type: 'expense', amountCents: 0, categoryId: EXPENSE_CATEGORY, date: '2025-11-15' }),
    ).rejects.toThrow('金额必须大于 0')

    await expect(
      createTransaction({ type: 'expense', amountCents: 100, categoryId: INCOME_CATEGORY, date: '2025-11-15' }),
    ).rejects.toThrow('请选择支出分类')
  })
})

describe('修改与删除', () => {
  it('修改日期会同时迁移月份', async () => {
    const record = await createTransaction({
      type: 'expense',
      amountCents: 10000,
      categoryId: EXPENSE_CATEGORY,
      date: '2025-11-30',
    })
    const updated = await updateTransaction(record.id, {
      type: 'expense',
      amountCents: 12000,
      categoryId: EXPENSE_CATEGORY,
      date: '2025-12-01',
    })
    expect(updated.month).toBe('2025-12')
    expect((await getDashboardOverview('2025-11')).actualExpenseCents).toBe(0)
    expect((await getDashboardOverview('2025-12')).actualExpenseCents).toBe(12000)
  })

  it('删除后统计归零，不留残余', async () => {
    const record = await createTransaction({
      type: 'expense',
      amountCents: 6600,
      categoryId: EXPENSE_CATEGORY,
      date: '2025-11-05',
    })
    await deleteTransaction(record.id)
    expect((await getDashboardOverview('2025-11')).actualExpenseCents).toBe(0)
    expect(await getCashBalance()).toBe(0)
    expect(await db.transactions.count()).toBe(0)
  })
})

describe('查询', () => {
  it('按月查询按日期倒序，最近账单最多 5 条', async () => {
    for (const day of ['2025-11-01', '2025-11-20', '2025-11-10']) {
      await createTransaction({
        type: 'expense',
        amountCents: 100,
        categoryId: EXPENSE_CATEGORY,
        date: day,
      })
    }
    const rows = await listTransactionsByMonth('2025-11')
    expect(rows.map((r) => r.date)).toEqual(['2025-11-20', '2025-11-10', '2025-11-01'])

    for (let i = 0; i < 4; i += 1) {
      await createTransaction({
        type: 'expense',
        amountCents: 100,
        categoryId: EXPENSE_CATEGORY,
        date: `2025-12-0${i + 1}`,
      })
    }
    expect((await listRecentTransactions(5)).length).toBe(5)
  })
})
