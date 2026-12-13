/**
 * 计算核心（纯函数，无副作用、不碰数据库）。
 *
 * 这是整个项目的「正确性来源」，所有页面必须从这里取数，禁止在组件里各自写公式。
 * 四条铁律：
 * 1. 预算剩余 = 预算 - 实际支出（真实消费只扣一次）
 * 2. 计划占用单独减一次，只减未完成的计划
 * 3. 可自由支配 = 预算剩余 - 计划占用
 * 4. 现金余额、储蓄余额与预算完全无关，不能被预算加减影响
 */

import { daysInMonth, diffDays, monthRange, todayKey } from '@/utils/date'
import { percent } from '@/utils/money'
import type {
  BudgetThresholds,
  CategoryBudgetProgress,
  MoneyOverview,
  MonthForecast,
  MonthKey,
  WeekBudgetProgress,
} from '@/types/models'

export type BudgetLevel = 'normal' | 'warning' | 'danger' | 'over'

export const DEFAULT_THRESHOLDS: BudgetThresholds = { normalMax: 69, warnMax: 89, dangerMax: 99 }

/** 按设置阈值判断进度档位，百分比可能大于 100 */
export function classifyUsage(usagePercent: number, thresholds: BudgetThresholds = DEFAULT_THRESHOLDS): BudgetLevel {
  if (usagePercent > 100) return 'over'
  if (usagePercent > thresholds.dangerMax) return 'over'
  if (usagePercent > thresholds.warnMax) return 'danger'
  if (usagePercent > thresholds.normalMax) return 'warning'
  return 'normal'
}

export interface MoneyOverviewInput {
  monthBudgetCents: number
  /** 本月计入预算的实际支出 */
  actualExpenseCents: number
  /** 本月未完成（pending / overdue）的计划占用 */
  pendingPlannedCents: number
  /** 真实可用资金余额，独立于预算 */
  cashBalanceCents: number
  savingsBalanceCents: number
}

export function computeMoneyOverview(input: MoneyOverviewInput): MoneyOverview {
  const budgetRemainingCents = input.monthBudgetCents - input.actualExpenseCents
  const availableToSpendCents = budgetRemainingCents - input.pendingPlannedCents
  return {
    monthBudgetCents: input.monthBudgetCents,
    actualExpenseCents: input.actualExpenseCents,
    budgetRemainingCents,
    plannedPendingCents: input.pendingPlannedCents,
    availableToSpendCents,
    cashBalanceCents: input.cashBalanceCents,
    savingsBalanceCents: input.savingsBalanceCents,
    totalAssetsCents: input.cashBalanceCents + input.savingsBalanceCents,
  }
}

/** 可用资金余额 = 初始资金 + 收入 - 支出 - 储蓄存入 + 储蓄取出 + 资金调整 */
export interface CashBalanceInput {
  initialBalanceCents: number
  incomeCents: number
  expenseCents: number
  savingsDepositCents: number
  savingsWithdrawalCents: number
  adjustmentCents: number
}

export function computeCashBalance(input: CashBalanceInput): number {
  return (
    input.initialBalanceCents +
    input.incomeCents -
    input.expenseCents -
    input.savingsDepositCents +
    input.savingsWithdrawalCents +
    input.adjustmentCents
  )
}

export interface CategoryProgressInput {
  categoryId: string
  budgetCents: number
  spentCents: number
  plannedCents: number
}

export function computeCategoryProgress(
  input: CategoryProgressInput,
  thresholds: BudgetThresholds = DEFAULT_THRESHOLDS,
): CategoryBudgetProgress {
  const remainingCents = input.budgetCents - input.spentCents
  const availableCents = remainingCents - input.plannedCents
  const usagePercent = percent(input.spentCents, input.budgetCents)
  return {
    categoryId: input.categoryId,
    budgetCents: input.budgetCents,
    spentCents: input.spentCents,
    plannedCents: input.plannedCents,
    remainingCents,
    availableCents,
    // 未设置分类预算时不给虚假进度（0 而不是 100%），UI 据此隐藏进度条
    usageRatio: input.budgetCents > 0 ? input.spentCents / input.budgetCents : 0,
    level: classifyUsage(usagePercent, thresholds),
  }
}

export interface WeekProgressInput {
  periodStart: string
  periodEnd: string
  budgetCents: number
  spentCents: number
  plannedCents: number
}

export function computeWeekProgress(input: WeekProgressInput): WeekBudgetProgress {
  const remainingCents = input.budgetCents - input.spentCents
  return {
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    budgetCents: input.budgetCents,
    spentCents: input.spentCents,
    plannedCents: input.plannedCents,
    remainingCents,
    availableToSpendCents: remainingCents - input.plannedCents,
  }
}

export interface ForecastInput {
  month: MonthKey
  monthBudgetCents: number
  actualExpenseCents: number
  /** 未完成计划（pending + overdue），已确认计划已变成真实支出，不重复计入 */
  pendingPlannedCents: number
  today?: string
}

/**
 * 预计月底结余（估算值）：
 *   日均消费   = 实际支出 / 已过天数
 *   预计未来日常消费 = 日均消费 × 剩余天数
 *   预计月底支出 = 实际支出 + 未完成计划 + 预计未来日常消费
 *   预计结余   = 月预算 - 预计月底支出
 */
export function computeForecast(input: ForecastInput): MonthForecast {
  const today = input.today ?? todayKey()
  const { start, days } = monthRange(input.month)
  const isPast = input.month < today.slice(0, 7)
  const isFuture = input.month > today.slice(0, 7)

  let daysPassed: number
  let daysRemaining: number
  if (isPast) {
    daysPassed = days
    daysRemaining = 0
  } else if (isFuture) {
    daysPassed = 0
    daysRemaining = days
  } else {
    daysPassed = Math.min(Math.max(diffDays(start, today) + 1, 1), days)
    daysRemaining = days - daysPassed
  }

  const dailyAverageCents = daysPassed > 0 ? Math.round(input.actualExpenseCents / daysPassed) : 0
  const projectedRemainingDailyCents = isFuture ? 0 : dailyAverageCents * daysRemaining
  const projectedExpenseCents = isFuture
    ? input.pendingPlannedCents
    : Math.round(input.actualExpenseCents + input.pendingPlannedCents + projectedRemainingDailyCents)

  return {
    month: input.month,
    monthBudgetCents: input.monthBudgetCents,
    actualExpenseCents: input.actualExpenseCents,
    pendingPlannedCents: input.pendingPlannedCents,
    dailyAverageCents,
    projectedRemainingDailyCents,
    projectedExpenseCents,
    projectedSurplusCents: input.monthBudgetCents - projectedExpenseCents,
    isEstimate: true,
    daysPassed,
    daysRemaining,
  }
}

/** 月度已过天数（未来月份返回 0） */
export function daysPassedOfMonth(month: MonthKey, today = todayKey()): number {
  const { start, days } = monthRange(month)
  if (month > today.slice(0, 7)) return 0
  if (month < today.slice(0, 7)) return days
  return Math.min(Math.max(diffDays(start, today) + 1, 1), days)
}

export { daysInMonth }
