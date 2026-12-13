/**
 * 月底结余预测。
 * 结果永远是估算值，UI 必须标注；计算逻辑全部复用 calculation.computeForecast。
 */

import { computeForecast } from './calculation'
import { getMonthExpenseCents, getMonthPlannedPendingCents, getMonthlyBudget } from './budgetService'
import type { MonthForecast, MonthKey } from '@/types/models'

export async function getMonthForecast(month: MonthKey, today?: string): Promise<MonthForecast> {
  const [budget, actual, pending] = await Promise.all([
    getMonthlyBudget(month),
    getMonthExpenseCents(month),
    getMonthPlannedPendingCents(month),
  ])
  return computeForecast({
    month,
    monthBudgetCents: budget?.totalAmountCents ?? 0,
    actualExpenseCents: actual,
    pendingPlannedCents: pending,
    today,
  })
}
