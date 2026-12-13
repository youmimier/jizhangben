import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import {
  autoDistributeWeeks,
  copyBudgetFromPreviousMonth,
  getCategoryBudgetTotal,
  getDashboardOverview,
  getMonthExpenseCents,
  getMonthlyBudget,
  getWeekProgress,
  getWeeklyBudget,
  listCategoryBudgets,
  listWeeksOfMonth,
  setCategoryBudget,
  setMonthlyBudget,
  setWeeklyBudget,
} from '@/services/budgetService'
import { createTransaction } from '@/services/transactionService'
import { sumCents } from '@/utils/money'

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('月预算与周预算的关系', () => {
  it('保存月预算后按天数自动分配到各周，合计恰好等于月预算', async () => {
    await setMonthlyBudget('2025-11', 600000)
    const weeks = await listWeeksOfMonth('2025-11', 1)
    expect(weeks.length).toBe(5)
    expect(sumCents(weeks.map((w) => w.budget?.totalAmountCents ?? 0))).toBe(600000)
    expect(weeks.every((w) => w.budget?.mode === 'auto')).toBe(true)

    // 2 天的跨月周拿 2/30，不应拿到整周的钱
    expect(weeks[0].daysInMonth).toBe(2)
    expect(weeks[0].budget?.totalAmountCents).toBe(40000)
  })

  it('修改月预算会重算自动周预算，但保留手动周', async () => {
    await setMonthlyBudget('2025-11', 600000)
    const weeks = await listWeeksOfMonth('2025-11', 1)
    const manualWeek = weeks[1].periodStart
    await setWeeklyBudget('2025-11', manualWeek, 123400)

    await setMonthlyBudget('2025-11', 900000)
    const after = await listWeeksOfMonth('2025-11', 1)
    const manualRow = after.find((w) => w.periodStart === manualWeek)
    expect(manualRow?.budget?.totalAmountCents).toBe(123400)
    expect(manualRow?.budget?.mode).toBe('manual')

    const autoSum = sumCents(
      after.filter((w) => w.periodStart !== manualWeek).map((w) => w.budget?.totalAmountCents ?? 0),
    )
    expect(autoSum).toBe(900000 - 123400)
  })

  it('显式重新分配会覆盖手动周', async () => {
    await setMonthlyBudget('2025-11', 600000)
    const weeks = await listWeeksOfMonth('2025-11', 1)
    await setWeeklyBudget('2025-11', weeks[0].periodStart, 1)
    await autoDistributeWeeks('2025-11', 1)
    const after = await listWeeksOfMonth('2025-11', 1)
    expect(sumCents(after.map((w) => w.budget?.totalAmountCents ?? 0))).toBe(600000)
    expect(after.every((w) => w.budget?.mode === 'auto')).toBe(true)
  })

  it('跨月周由两个月分别承担，互不覆盖', async () => {
    // 2026-11-30 是周一，这一周 1 天在 11 月、6 天在 12 月
    await setMonthlyBudget('2026-11', 600000)
    const novWeeks = await listWeeksOfMonth('2026-11', 1)
    const crossWeek = novWeeks.find((w) => w.periodStart === '2026-11-30')
    expect(crossWeek?.daysInMonth).toBe(1)
    expect(crossWeek?.budget?.totalAmountCents).toBe(20000)
    expect(crossWeek?.budget?.month).toBe('2026-11')

    await setMonthlyBudget('2026-12', 900000)
    // 11 月的承担额没有被 12 月的保存覆盖
    expect((await getWeeklyBudget('2026-11', '2026-11-30'))?.totalAmountCents).toBe(20000)
    const decRow = await getWeeklyBudget('2026-12', '2026-11-30')
    expect(decRow?.month).toBe('2026-12')
    expect(decRow?.totalAmountCents).toBe(Math.round((900000 * 6) / 31))

    // 周卡片把两个月的承担额相加
    const week = await getWeekProgress('2026-11-30', '2026-12-06')
    expect(week.budgetCents).toBe(20000 + Math.round((900000 * 6) / 31))
  })

  it('周预算不会重复扣减月预算', async () => {
    await setMonthlyBudget('2025-11', 600000)
    const weeks = await listWeeksOfMonth('2025-11', 1)
    const week = weeks.find((w) => w.daysInMonth === 7)!
    await createTransaction({
      type: 'expense',
      amountCents: 50000,
      categoryId: 'category-1',
      date: week.clippedStart,
    })
    // 月预算剩余和该周剩余各自反映同一笔支出，但月预算不会被扣两次
    const overview = await getDashboardOverview('2025-11')
    expect(overview.actualExpenseCents).toBe(50000)
    expect(await getMonthExpenseCents('2025-11')).toBe(50000)
    expect((await getMonthlyBudget('2025-11'))?.totalAmountCents).toBe(600000)
    expect((await getWeeklyBudget('2025-11', week.periodStart))?.totalAmountCents).toBeGreaterThan(0)
  })
})

describe('分类预算', () => {
  it('分类预算是子预算，合计不会增加月预算', async () => {
    await setMonthlyBudget('2025-11', 600000)
    await setCategoryBudget('2025-11', 'category-1', 150000)
    await setCategoryBudget('2025-11', 'category-2', 50000)

    expect(await getCategoryBudgetTotal('2025-11')).toBe(200000)
    expect((await getMonthlyBudget('2025-11'))?.totalAmountCents).toBe(600000)
    expect((await listCategoryBudgets('2025-11')).length).toBe(2)

    await setCategoryBudget('2025-11', 'category-2', 0)
    expect(await getCategoryBudgetTotal('2025-11')).toBe(150000)
  })

  it('收入分类不能设置预算', async () => {
    await expect(setCategoryBudget('2025-11', 'category-19', 10000)).rejects.toThrow('收入分类不设置预算')
  })
})

describe('复制上月预算', () => {
  it('复制总额与分类预算，周预算按新月份重新分配', async () => {
    await setMonthlyBudget('2025-10', 500000)
    await setCategoryBudget('2025-10', 'category-1', 120000)

    await copyBudgetFromPreviousMonth('2025-11', '2025-10', 1)
    expect((await getMonthlyBudget('2025-11'))?.totalAmountCents).toBe(500000)
    expect(await getCategoryBudgetTotal('2025-11')).toBe(120000)

    const weeks = await listWeeksOfMonth('2025-11', 1)
    expect(sumCents(weeks.map((w) => w.budget?.totalAmountCents ?? 0))).toBe(500000)
  })

  it('上个月没有预算时给出明确提示', async () => {
    await expect(copyBudgetFromPreviousMonth('2025-11', '2025-10', 1)).rejects.toThrow('上个月还没有预算')
  })
})

describe('预算调整审计', () => {
  it('修改金额会记录前后值', async () => {
    await setMonthlyBudget('2025-11', 600000)
    await setMonthlyBudget('2025-11', 700000)
    const logs = await db.budgetChangeLogs.toArray()
    expect(logs.length).toBe(1)
    expect(logs[0].beforeCents).toBe(600000)
    expect(logs[0].afterCents).toBe(700000)
  })
})
