import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import {
  buildAnalysisLines,
  getCategoryStats,
  getDailySeries,
  getMonthComparison,
  getMonthlySeries,
  getPeriodSummary,
  getTopExpenses,
  getWeeklySeries,
} from '@/services/analyticsService'
import { setMonthlyBudget, setCategoryBudget } from '@/services/budgetService'
import { createTransaction } from '@/services/transactionService'
import { createSavingsGoal, depositToGoal } from '@/services/savingsService'
import { sumCents } from '@/utils/money'

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

async function seedData(): Promise<void> {
  await createTransaction({ type: 'income', amountCents: 800000, categoryId: 'category-19', date: '2026-11-10' })
  await createTransaction({ type: 'expense', amountCents: 30000, categoryId: 'category-1', date: '2026-11-05' })
  await createTransaction({ type: 'expense', amountCents: 20000, categoryId: 'category-1', date: '2026-11-20' })
  await createTransaction({ type: 'expense', amountCents: 10000, categoryId: 'category-7', date: '2026-11-21' })
  await setMonthlyBudget('2026-11', 600000)
  await setCategoryBudget('2026-11', 'category-1', 150000)
}

describe('收支汇总', () => {
  it('收入、支出、净现金流与储蓄分开统计', async () => {
    await seedData()
    const goal = await createSavingsGoal({ name: '旅行基金', targetAmountCents: 1000000 })
    await depositToGoal(goal.id, 100000, { date: '2026-11-12' })

    const summary = await getPeriodSummary('2026-11')
    expect(summary.incomeCents).toBe(800000)
    expect(summary.expenseCents).toBe(60000)
    expect(summary.savingsDepositCents).toBe(100000)
    expect(summary.netCashFlowCents).toBe(740000)
  })
})

describe('分类统计', () => {
  it('按金额倒序，并给出笔数、均值与预算剩余', async () => {
    await seedData()
    const stats = await getCategoryStats('2026-11')
    expect(stats[0].categoryId).toBe('category-1')
    expect(stats[0].totalCents).toBe(50000)
    expect(stats[0].count).toBe(2)
    expect(stats[0].averageCents).toBe(25000)
    expect(stats[0].budgetCents).toBe(150000)
    expect(stats[0].remainingCents).toBe(100000)
    expect(stats[1].categoryId).toBe('category-7')
  })

  it('支持按收入分类聚合与大额支出 TOP 排行', async () => {
    await seedData()
    const incomeStats = await getCategoryStats('2026-11', 'income')
    expect(incomeStats).toHaveLength(1)
    expect(incomeStats[0].categoryId).toBe('category-19')
    expect(incomeStats[0].totalCents).toBe(800000)

    const top = await getTopExpenses('2026-11', 2)
    expect(top).toHaveLength(2)
    expect(top[0].amountCents).toBe(30000)
    expect(top[1].amountCents).toBe(20000)
  })
})

describe('趋势', () => {
  it('每日序列按天归集', async () => {
    await seedData()
    const daily = await getDailySeries('2026-11')
    expect(daily).toHaveLength(30)
    expect(daily[4].expenseCents).toBe(30000) // 11月5日
    expect(daily[19].expenseCents).toBe(20000) // 11月20日
    expect(daily[9].incomeCents).toBe(800000)
  })

  it('每周序列合计等于本月支出', async () => {
    await seedData()
    const weekly = await getWeeklySeries('2026-11', 1)
    expect(sumCents(weekly.map((p) => p.expenseCents))).toBe(60000)
  })

  it('近 6 个月序列长度与顺序正确', async () => {
    await seedData()
    const series = await getMonthlySeries('2026-11', 6)
    expect(series.map((s) => s.label)).toEqual(['6月', '7月', '8月', '9月', '10月', '11月'])
    expect(series[5].expenseCents).toBe(60000)
  })
})

describe('月度对比与自动分析', () => {
  it('对比本月与上月收支和预算执行率', async () => {
    await seedData()
    await createTransaction({ type: 'expense', amountCents: 100000, categoryId: 'category-1', date: '2026-10-10' })
    const comparison = await getMonthComparison('2026-11')
    expect(comparison.current.expenseCents).toBe(60000)
    expect(comparison.previous.expenseCents).toBe(100000)
    expect(comparison.current.budgetUsagePercent).toBe(10)
    expect(comparison.current.livingCents).toBe(50000)
  })

  it('自动总结只陈述真实数据', async () => {
    await seedData()
    await createTransaction({
      type: 'expense',
      amountCents: 100000,
      categoryId: 'category-1',
      date: '2026-10-10',
    })
    const lines = await buildAnalysisLines('2026-11', '¥')
    const text = lines.join('\n')
    expect(text).toContain('餐饮')
    expect(text).toContain('¥500.00') // 本月餐饮 300 + 200 元
    expect(text).toContain('预算')
    expect(text).toContain('较上月')
    // 没有支出时给明确提示
    const empty = await buildAnalysisLines('2026-09', '¥')
    expect(empty[0]).toContain('还没有支出记录')
  })
})
