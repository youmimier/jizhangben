import { describe, expect, it } from 'vitest'
import {
  classifyUsage,
  computeCashBalance,
  computeCategoryProgress,
  computeForecast,
  computeMoneyOverview,
  computeWeekProgress,
} from '@/services/calculation'

describe('首页核心资金卡（需求 3.2 示例）', () => {
  it('月预算 6000、实际支出 3200、计划 800 -> 剩余 2800、可自由支配 2000', () => {
    const overview = computeMoneyOverview({
      monthBudgetCents: 600000,
      actualExpenseCents: 320000,
      pendingPlannedCents: 80000,
      cashBalanceCents: 500000,
      savingsBalanceCents: 1200000,
    })
    expect(overview.budgetRemainingCents).toBe(280000)
    expect(overview.availableToSpendCents).toBe(200000)
    expect(overview.totalAssetsCents).toBe(1700000)
  })

  it('超预算时数值为负，不截断为 0', () => {
    const overview = computeMoneyOverview({
      monthBudgetCents: 100000,
      actualExpenseCents: 120000,
      pendingPlannedCents: 0,
      cashBalanceCents: 0,
      savingsBalanceCents: 0,
    })
    expect(overview.budgetRemainingCents).toBe(-20000)
    expect(overview.availableToSpendCents).toBe(-20000)
  })
})

describe('资金余额（与预算无关）', () => {
  it('初始 1000 + 收入 8000 − 支出 3000 − 存 1000 + 取 200 + 调整 0 = 5200', () => {
    expect(
      computeCashBalance({
        initialBalanceCents: 100000,
        incomeCents: 800000,
        expenseCents: 300000,
        savingsDepositCents: 100000,
        savingsWithdrawalCents: 20000,
        adjustmentCents: 0,
      }),
    ).toBe(520000)
  })
})

describe('分类进度与档位', () => {
  it('餐饮预算 1500 已花 680、计划 0 -> 剩余 820，档位 normal', () => {
    const p = computeCategoryProgress({
      categoryId: 'food',
      budgetCents: 150000,
      spentCents: 68000,
      plannedCents: 0,
    })
    expect(p.remainingCents).toBe(82000)
    expect(p.availableCents).toBe(82000)
    expect(p.level).toBe('normal')
  })

  it('计划占用单独扣一次，不重复扣实际支出', () => {
    const p = computeCategoryProgress({
      categoryId: 'fun',
      budgetCents: 100000,
      spentCents: 40000,
      plannedCents: 30000,
    })
    expect(p.remainingCents).toBe(60000)
    expect(p.availableCents).toBe(30000)
  })

  it('阈值：69 正常 / 70 提醒 / 90 接近上限 / 101 超支', () => {
    expect(classifyUsage(69)).toBe('normal')
    expect(classifyUsage(70)).toBe('warning')
    expect(classifyUsage(89)).toBe('warning')
    expect(classifyUsage(90)).toBe('danger')
    expect(classifyUsage(99)).toBe('danger')
    expect(classifyUsage(100)).toBe('over')
    expect(classifyUsage(120)).toBe('over')
  })

  it('阈值可在设置中调整', () => {
    expect(classifyUsage(60, { normalMax: 49, warnMax: 79, dangerMax: 99 })).toBe('warning')
  })
})

describe('周预算只是观察维度', () => {
  it('周可自由支配 = 周预算 − 本周实际支出 − 本周计划占用', () => {
    const w = computeWeekProgress({
      periodStart: '2025-11-17',
      periodEnd: '2025-11-23',
      budgetCents: 150000,
      spentCents: 60000,
      plannedCents: 20000,
    })
    expect(w.remainingCents).toBe(90000)
    expect(w.availableToSpendCents).toBe(70000)
  })
})

describe('预计月底结余（需求 3.5）', () => {
  it('已过 10 天花了 2000，月预算 6000，计划 800，剩余 20 天', () => {
    const forecast = computeForecast({
      month: '2025-11',
      monthBudgetCents: 600000,
      actualExpenseCents: 200000,
      pendingPlannedCents: 80000,
      today: '2025-11-10',
    })
    expect(forecast.daysPassed).toBe(10)
    expect(forecast.daysRemaining).toBe(20)
    expect(forecast.dailyAverageCents).toBe(20000)
    expect(forecast.projectedRemainingDailyCents).toBe(400000)
    expect(forecast.projectedExpenseCents).toBe(680000)
    expect(forecast.projectedSurplusCents).toBe(-80000)
    expect(forecast.isEstimate).toBe(true)
  })

  it('已确认的计划已变成真实支出，不再作为计划占用重复计入', () => {
    // 实际支出已包含确认后的 800，计划占用为 0
    const forecast = computeForecast({
      month: '2025-11',
      monthBudgetCents: 600000,
      actualExpenseCents: 320000,
      pendingPlannedCents: 0,
      today: '2025-11-30',
    })
    expect(forecast.daysRemaining).toBe(0)
    expect(forecast.projectedExpenseCents).toBe(320000)
    expect(forecast.projectedSurplusCents).toBe(280000)
  })

  it('过去月份按整月实际支出结算，未来月份不做日均外推', () => {
    const past = computeForecast({
      month: '2025-10',
      monthBudgetCents: 500000,
      actualExpenseCents: 450000,
      pendingPlannedCents: 30000,
      today: '2025-11-10',
    })
    expect(past.projectedExpenseCents).toBe(480000)
    expect(past.daysRemaining).toBe(0)

    const future = computeForecast({
      month: '2025-12',
      monthBudgetCents: 500000,
      actualExpenseCents: 0,
      pendingPlannedCents: 120000,
      today: '2025-11-10',
    })
    expect(future.projectedRemainingDailyCents).toBe(0)
    expect(future.projectedExpenseCents).toBe(120000)
  })
})
