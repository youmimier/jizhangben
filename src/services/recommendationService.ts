/**
 * 智能预算推荐。
 *
 * 规则（对应需求 4.1）：
 * 1. 优先保证用户填写的固定支出；
 * 2. 其次保留储蓄目标；
 * 3. 剩下的钱按 生活/娱乐/消费/其他 四组给建议，比例只是起点，用户可改；
 * 4. 总分配不能超过可分配收入；
 * 5. 保存前校验；系统不会擅自改动已确认的预算，只有用户点保存才写入。
 */

import { db } from '@/db/db'
import { monthlyPlanId } from '@/db/ids'
import { splitCents, sumCents } from '@/utils/money'
import { toPlain } from '@/utils/plain'
import { setCategoryBudget, setMonthlyBudget } from './budgetService'
import type { CategoryGroup, MonthKey, MonthlyPlan } from '@/types/models'

export const GROUP_LABELS: Record<CategoryGroup, string> = {
  living: '生活',
  entertainment: '娱乐',
  shopping: '消费',
  other: '其他',
}

/** 默认建议比例（仅作起点，不做硬性约束） */
export const DEFAULT_GROUP_WEIGHTS: Record<CategoryGroup, number> = {
  living: 50,
  entertainment: 15,
  shopping: 25,
  other: 10,
}

export interface RecommendationInput {
  expectedIncomeCents: number
  fixedExpenseCents: number
  fixedCategoryId: string | null
  savingsTargetCents: number
  emergencyFundCents: number
}

export interface GroupSuggestion {
  group: CategoryGroup
  amountCents: number
}

export interface Recommendation {
  expectedIncomeCents: number
  fixedExpenseCents: number
  fixedCategoryId: string | null
  savingsTargetCents: number
  emergencyFundCents: number
  /** 收入 − 固定支出 − 储蓄 − 备用金 */
  discretionaryCents: number
  groups: GroupSuggestion[]
  /** 固定支出 + 四组之和 = 建议月预算 */
  monthBudgetCents: number
  /** 收入 − 月预算 − 储蓄 − 备用金，正常应为 0 */
  unallocatedCents: number
  issues: string[]
}

function nonNegative(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${field}不能为负数`)
  return Math.round(value)
}

/** 按默认比例给四组建议，余数给「其他」，保证合计等于可分配金额 */
export function suggestGroups(discretionaryCents: number): GroupSuggestion[] {
  const groups: CategoryGroup[] = ['living', 'entertainment', 'shopping', 'other']
  const totalWeight = sumCents(groups.map((g) => DEFAULT_GROUP_WEIGHTS[g]))
  let allocated = 0
  return groups.map((group, index) => {
    const isLast = index === groups.length - 1
    const amount = isLast
      ? Math.max(discretionaryCents - allocated, 0)
      : Math.round((discretionaryCents * DEFAULT_GROUP_WEIGHTS[group]) / totalWeight)
    allocated += amount
    return { group, amountCents: amount }
  })
}

export function recommendBudget(input: RecommendationInput): Recommendation {
  const expectedIncomeCents = nonNegative(input.expectedIncomeCents, '收入')
  const fixedExpenseCents = nonNegative(input.fixedExpenseCents, '固定支出')
  const savingsTargetCents = nonNegative(input.savingsTargetCents, '储蓄目标')
  const emergencyFundCents = nonNegative(input.emergencyFundCents, '备用金')

  const discretionaryCents = Math.max(
    expectedIncomeCents - fixedExpenseCents - savingsTargetCents - emergencyFundCents,
    0,
  )
  const groups = suggestGroups(discretionaryCents)
  const monthBudgetCents = fixedExpenseCents + sumCents(groups.map((g) => g.amountCents))
  const unallocatedCents =
    expectedIncomeCents - monthBudgetCents - savingsTargetCents - emergencyFundCents

  const issues: string[] = []
  if (expectedIncomeCents <= 0) issues.push('请先填写本月预计收入')
  if (fixedExpenseCents + savingsTargetCents + emergencyFundCents > expectedIncomeCents) {
    issues.push('固定支出 + 储蓄 + 备用金已超过收入，请调整')
  }
  if (unallocatedCents < 0) issues.push('分配总额超过可分配收入')

  return {
    expectedIncomeCents,
    fixedExpenseCents,
    fixedCategoryId: input.fixedCategoryId,
    savingsTargetCents,
    emergencyFundCents,
    discretionaryCents,
    groups,
    monthBudgetCents,
    unallocatedCents,
    issues,
  }
}

export interface SaveRecommendationInput {
  month: MonthKey
  expectedIncomeCents: number
  fixedExpenseCents: number
  fixedCategoryId: string | null
  savingsTargetCents: number
  emergencyFundCents: number
  /** 用户最终确认的四组金额 */
  groups: GroupSuggestion[]
}

/**
 * 保存推荐方案：写月预算 + 分类预算 + 方案快照。
 * 固定支出记到用户指定的分类；四组金额平均分给组内「计入预算」的分类。
 */
export async function saveRecommendation(input: SaveRecommendationInput): Promise<void> {
  const total = input.fixedExpenseCents + sumCents(input.groups.map((g) => g.amountCents))
  const available =
    input.expectedIncomeCents - input.savingsTargetCents - input.emergencyFundCents
  if (total > available) {
    throw new Error('分配总额超过可分配收入，请调整后再保存')
  }

  if (input.fixedExpenseCents > 0 && !input.fixedCategoryId) {
    throw new Error('请选择固定支出所属的分类')
  }

  const settings = await db.settings.get('app')
  await setMonthlyBudget(input.month, total, settings?.weekStart ?? 1, { reason: '智能推荐方案' })

  const categories = (await db.categories.toArray()).filter(
    (c) => c.isActive && c.type === 'expense' && c.includeInBudget,
  )

  const allocations: Record<string, number> = {}

  if (input.fixedCategoryId && input.fixedExpenseCents > 0) {
    allocations[input.fixedCategoryId] = input.fixedExpenseCents
  }

  for (const suggestion of input.groups) {
    const groupCategories = categories.filter(
      (c) => c.group === suggestion.group && c.id !== input.fixedCategoryId,
    )
    if (!groupCategories.length || suggestion.amountCents <= 0) continue
    const shares = splitCents(suggestion.amountCents, groupCategories.length)
    groupCategories.forEach((category, index) => {
      allocations[category.id] = (allocations[category.id] ?? 0) + shares[index]
    })
  }

  for (const [categoryId, amountCents] of Object.entries(allocations)) {
    await setCategoryBudget(input.month, categoryId, amountCents)
  }

  const plan: MonthlyPlan = {
    id: monthlyPlanId(input.month),
    expectedIncomeCents: input.expectedIncomeCents,
    fixedExpenseCents: input.fixedExpenseCents,
    savingsTargetCents: input.savingsTargetCents,
    allocations,
    emergencyFundCents: input.emergencyFundCents,
    confirmed: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  const existing = await db.monthlyPlans.get(plan.id)
  await db.monthlyPlans.put(toPlain({ ...plan, createdAt: existing?.createdAt ?? plan.createdAt }))
}

export async function getMonthlyPlan(month: MonthKey): Promise<MonthlyPlan | null> {
  return (await db.monthlyPlans.get(monthlyPlanId(month))) ?? null
}
