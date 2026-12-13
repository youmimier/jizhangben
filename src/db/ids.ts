/**
 * 确定性 ID：让「同一个月/同一周/同一分类」天然只有一条记录，
 * 避免重复点击、并发写入产生重复预算或重复分类预算。
 *
 * 其余实体（账单、计划、储蓄流水）使用 crypto.randomUUID()，保持可重复创建。
 */

import type { DateKey, MonthKey } from '@/types/models'

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export const monthlyBudgetId = (month: MonthKey) => `budget-month-${month}`

/**
 * 周预算按「月份 + 周一日期」定位。
 * 跨月的自然周（如 11/30–12/6）会在 11 月和 12 月各有一条承担记录，
 * 用同一个 id 会被后保存的月份覆盖，周卡片则把两个月的承担额相加。
 */
export const weeklyBudgetId = (month: MonthKey, periodStart: DateKey) => `budget-week-${month}-${periodStart}`

export const categoryBudgetId = (month: MonthKey, categoryId: string) => `cbudget-${month}-${categoryId}`

export const monthlyPlanId = (month: MonthKey) => month

export const monthClosingId = (month: MonthKey) => `closing-${month}`
