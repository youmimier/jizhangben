import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import {
  cancelPlanned,
  confirmPlanned,
  createPlanned,
  listPlannedByMonth,
  refreshOverduePlans,
  updatePlanned,
} from '@/services/plannedService'
import { setMonthlyBudget, getDashboardOverview, getMonthPlannedPendingCents } from '@/services/budgetService'
import { getMonthForecast } from '@/services/forecastService'
import { createTransaction } from '@/services/transactionService'

const CATEGORY = 'category-1'

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('计划支出只占预算、不动资金', () => {
  it('新增计划后：资金余额不变，可自由支配减少', async () => {
    await setMonthlyBudget('2026-11', 600000)
    await createPlanned({ amountCents: 80000, categoryId: CATEGORY, plannedDate: '2026-11-20', note: '聚餐' })

    const overview = await getDashboardOverview('2026-11')
    expect(overview.monthBudgetCents).toBe(600000)
    expect(overview.actualExpenseCents).toBe(0)
    expect(overview.plannedPendingCents).toBe(80000)
    expect(overview.budgetRemainingCents).toBe(600000)
    expect(overview.availableToSpendCents).toBe(520000)
    expect(overview.cashBalanceCents).toBe(0)
  })

  it('取消计划后立即释放占用', async () => {
    const plan = await createPlanned({
      amountCents: 30000,
      categoryId: CATEGORY,
      plannedDate: '2026-11-20',
    })
    expect(await getMonthPlannedPendingCents('2026-11')).toBe(30000)
    await cancelPlanned(plan.id)
    expect(await getMonthPlannedPendingCents('2026-11')).toBe(0)
    expect(await db.transactions.count()).toBe(0)
  })

  it('过期未处理的计划仍然占用预算，并被标记为 overdue', async () => {
    await db.plannedTransactions.put({
      id: 'old-plan',
      type: 'expense',
      amountCents: 20000,
      categoryId: CATEGORY,
      plannedDate: '2026-11-01',
      month: '2026-11',
      note: '',
      status: 'pending',
      recurrenceId: null,
      confirmedTransactionId: null,
      confirmedAt: null,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    })
    expect(await refreshOverduePlans('2026-11-10')).toBe(1)
    expect((await db.plannedTransactions.get('old-plan'))?.status).toBe('overdue')
    expect(await getMonthPlannedPendingCents('2026-11')).toBe(20000)
  })
})

describe('确认计划支出', () => {
  it('确认后生成一笔真实账单，释放占用，资金只扣一次', async () => {
    await setMonthlyBudget('2026-11', 600000)
    const plan = await createPlanned({
      amountCents: 80000,
      categoryId: CATEGORY,
      plannedDate: '2026-11-20',
      note: '聚餐',
    })

    const tx = await confirmPlanned(plan.id)
    expect(tx.amountCents).toBe(80000)
    expect(tx.sourcePlanId).toBe(plan.id)
    expect(await db.transactions.count()).toBe(1)

    const overview = await getDashboardOverview('2026-11')
    expect(overview.actualExpenseCents).toBe(80000)
    expect(overview.plannedPendingCents).toBe(0)
    expect(overview.budgetRemainingCents).toBe(520000)
    expect(overview.availableToSpendCents).toBe(520000)
    expect(overview.cashBalanceCents).toBe(-80000)
  })

  it('重复确认不会产生第二笔账单（幂等）', async () => {
    const plan = await createPlanned({
      amountCents: 5000,
      categoryId: CATEGORY,
      plannedDate: '2026-11-20',
    })
    const first = await confirmPlanned(plan.id)
    const second = await confirmPlanned(plan.id)
    expect(second.id).toBe(first.id)
    expect(await db.transactions.count()).toBe(1)
    expect((await db.plannedTransactions.get(plan.id))?.status).toBe('confirmed')
  })

  it('确认时可以修改实际金额，差额不会重复占用', async () => {
    await setMonthlyBudget('2026-11', 600000)
    const plan = await createPlanned({
      amountCents: 30000,
      categoryId: CATEGORY,
      plannedDate: '2026-11-20',
    })
    await confirmPlanned(plan.id, { amountCents: 26500 })
    const overview = await getDashboardOverview('2026-11')
    expect(overview.actualExpenseCents).toBe(26500)
    expect(overview.plannedPendingCents).toBe(0)
    expect(overview.availableToSpendCents).toBe(600000 - 26500)
  })

  it('已取消的计划不能确认，已确认的计划不能再改', async () => {
    const plan = await createPlanned({
      amountCents: 1000,
      categoryId: CATEGORY,
      plannedDate: '2026-11-20',
    })
    await cancelPlanned(plan.id)
    await expect(confirmPlanned(plan.id)).rejects.toThrow('已取消的计划不能确认')

    const other = await createPlanned({ amountCents: 2000, categoryId: CATEGORY, plannedDate: '2026-11-21' })
    await confirmPlanned(other.id)
    await expect(
      updatePlanned(other.id, { amountCents: 3000, categoryId: CATEGORY, plannedDate: '2026-11-22' }),
    ).rejects.toThrow('已确认的计划不能在计划里修改')
  })
})

describe('预测把未完成计划算进去，且不重复计算', () => {
  it('实际支出 + 未完成计划 + 日均 × 剩余天数', async () => {
    await setMonthlyBudget('2026-11', 600000)
    await createTransaction({
      type: 'expense',
      amountCents: 200000,
      categoryId: CATEGORY,
      date: '2026-11-05',
    })
    await createPlanned({ amountCents: 80000, categoryId: CATEGORY, plannedDate: '2026-11-25' })

    const forecast = await getMonthForecast('2026-11', '2026-11-10')
    expect(forecast.daysPassed).toBe(10)
    expect(forecast.daysRemaining).toBe(20)
    expect(forecast.dailyAverageCents).toBe(20000)
    expect(forecast.pendingPlannedCents).toBe(80000)
    expect(forecast.projectedExpenseCents).toBe(200000 + 80000 + 400000)
    expect(forecast.projectedSurplusCents).toBe(600000 - 680000)
  })

  it('确认后的计划变成实际支出，不再作为计划占用重复计算', async () => {
    await setMonthlyBudget('2026-11', 600000)
    const plan = await createPlanned({
      amountCents: 80000,
      categoryId: CATEGORY,
      plannedDate: '2026-11-05',
    })
    await confirmPlanned(plan.id)
    const forecast = await getMonthForecast('2026-11', '2026-11-30')
    expect(forecast.pendingPlannedCents).toBe(0)
    expect(forecast.actualExpenseCents).toBe(80000)
    expect(forecast.projectedExpenseCents).toBe(80000)
  })
})

describe('计划列表', () => {
  it('按月查询按计划日期正序', async () => {
    await createPlanned({ amountCents: 100, categoryId: CATEGORY, plannedDate: '2026-11-20' })
    await createPlanned({ amountCents: 200, categoryId: CATEGORY, plannedDate: '2026-11-05' })
    const rows = await listPlannedByMonth('2026-11')
    expect(rows.map((r) => r.plannedDate)).toEqual(['2026-11-05', '2026-11-20'])
  })
})
