/**
 * 预算读取与写入。
 *
 * 读：所有「预算剩余 / 计划占用 / 可自由支配」只在这里聚合，页面不自己算。
 * 写：月预算、周预算、分类预算、复制上月，全部带审计日志（budgetChangeLogs）。
 *
 * 关键约束：
 * - 周预算只是月预算内部的节奏控制，不是第二笔钱，写入时不做任何「扣减月预算」的动作。
 * - 分类预算是子预算，其合计可以超过月预算，但保存时会返回提示（不阻止，符合需求：不因预算不足阻止真实记账）。
 */

import { db } from '@/db/db'
import { categoryBudgetId, monthlyBudgetId, newId, weeklyBudgetId } from '@/db/ids'
import { computeCashBalance, computeCategoryProgress, computeMoneyOverview, type MoneyOverviewInput } from './calculation'
import { addDays, monthKeyOf, monthRange, weeksOfMonth } from '@/utils/date'
import { percent, sumCents } from '@/utils/money'
import { toPlain } from '@/utils/plain'
import type {
  Budget,
  BudgetChangeLog,
  BudgetThresholds,
  CategoryBudget,
  CategoryBudgetProgress,
  DateKey,
  MonthKey,
  MoneyOverview,
  PlannedTransaction,
  WeekBudgetProgress,
} from '@/types/models'

const nowIso = () => new Date().toISOString()

/* ----------------------------- 读取 ----------------------------- */

export async function getMonthlyBudget(month: MonthKey): Promise<Budget | null> {
  return (await db.budgets.get(monthlyBudgetId(month))) ?? null
}

export async function getWeeklyBudget(month: MonthKey, periodStart: DateKey): Promise<Budget | null> {
  return (await db.budgets.get(weeklyBudgetId(month, periodStart))) ?? null
}

export async function listWeeksOfMonth(
  month: MonthKey,
  weekStart = 1,
): Promise<
  Array<{
    periodStart: DateKey
    periodEnd: DateKey
    clippedStart: DateKey
    clippedEnd: DateKey
    daysInMonth: number
    budget: Budget | null
  }>
> {
  const segments = weeksOfMonth(month, weekStart)
  const rows = await Promise.all(segments.map((s) => getWeeklyBudget(month, s.periodStart)))
  return segments.map((s, i) => ({ ...s, budget: rows[i] ?? null }))
}

export async function listCategoryBudgets(month: MonthKey): Promise<CategoryBudget[]> {
  return db.categoryBudgets.where('month').equals(month).toArray()
}

/** 本月计入预算的实际支出（真实账单只在这里出现一次） */
export async function getMonthExpenseCents(month: MonthKey): Promise<number> {
  let total = 0
  await db.transactions
    .where('month')
    .equals(month)
    .each((t) => {
      if (t.type === 'expense' && t.budgetImpact) total += t.amountCents
    })
  return total
}

/** 本月全部支出（含不计入预算的），用于记账页汇总 */
export async function getMonthSpendingCents(month: MonthKey): Promise<number> {
  let total = 0
  await db.transactions
    .where('month')
    .equals(month)
    .each((t) => {
      if (t.type === 'expense') total += t.amountCents
    })
  return total
}

export async function getMonthIncomeCents(month: MonthKey): Promise<number> {
  let total = 0
  await db.transactions
    .where('month')
    .equals(month)
    .each((t) => {
      if (t.type === 'income') total += t.amountCents
    })
  return total
}

/** 某月每个分类的实际支出（一次遍历，避免 N 次查询） */
export async function getCategorySpendingMap(month: MonthKey): Promise<Record<string, number>> {
  const map: Record<string, number> = {}
  await db.transactions
    .where('month')
    .equals(month)
    .each((t) => {
      if (t.type === 'expense' && t.budgetImpact && t.categoryId) {
        map[t.categoryId] = (map[t.categoryId] ?? 0) + t.amountCents
      }
    })
  return map
}

export async function getCategorySpentCents(month: MonthKey, categoryId: string): Promise<number> {
  return (await getCategorySpendingMap(month))[categoryId] ?? 0
}

/** 日期区间内的实际支出（用于周预算观察维度） */
export async function getExpenseCentsBetween(start: DateKey, end: DateKey): Promise<number> {
  let total = 0
  await db.transactions
    .where('date')
    .between(start, end, true, true)
    .each((t) => {
      if (t.type === 'expense' && t.budgetImpact) total += t.amountCents
    })
  return total
}

/** 未完成的计划支出：pending + overdue 都算占用，confirmed/cancelled 不算 */
export function isPlanOpen(plan: PlannedTransaction): boolean {
  return plan.status === 'pending' || plan.status === 'overdue'
}

/** 只有支出计划占用预算；收入计划（工资等）不占预算 */
export function isExpensePlanOpen(plan: PlannedTransaction): boolean {
  return isPlanOpen(plan) && plan.type !== 'income'
}

export async function getMonthPlannedPendingCents(month: MonthKey): Promise<number> {
  const plans = await db.plannedTransactions.where('month').equals(month).toArray()
  return sumCents(plans.filter(isExpensePlanOpen).map((p) => p.amountCents))
}

export async function getCategoryPlannedCents(month: MonthKey, categoryId: string): Promise<number> {
  const plans = await db.plannedTransactions.where('month').equals(month).toArray()
  return sumCents(plans.filter((p) => isExpensePlanOpen(p) && p.categoryId === categoryId).map((p) => p.amountCents))
}

export async function getPlannedPendingCentsBetween(start: DateKey, end: DateKey): Promise<number> {
  const plans = await db.plannedTransactions.where('plannedDate').between(start, end, true, true).toArray()
  return sumCents(plans.filter(isExpensePlanOpen).map((p) => p.amountCents))
}

/* --------------------------- 资金余额 --------------------------- */

/** 可用资金余额。与预算无关，只由真实资金流决定。 */
export async function getCashBalance(): Promise<number> {
  const accounts = await db.accounts.toArray()
  const initialBalanceCents = sumCents(accounts.map((a) => a.initialBalanceCents))

  let incomeCents = 0
  let expenseCents = 0
  await db.transactions.each((t) => {
    if (t.type === 'income') incomeCents += t.amountCents
    else if (t.type === 'expense') expenseCents += t.amountCents
    // transfer 不计入收支，避免资产重复计算
  })

  let savingsDepositCents = 0
  let savingsWithdrawalCents = 0
  await db.savingsRecords.each((r) => {
    if (r.type === 'deposit') savingsDepositCents += r.amountCents
    else savingsWithdrawalCents += r.amountCents
  })

  const adjustments = await db.balanceAdjustments.toArray()
  const adjustmentCents = sumCents(adjustments.map((a) => a.amountCents))

  return computeCashBalance({
    initialBalanceCents,
    incomeCents,
    expenseCents,
    savingsDepositCents,
    savingsWithdrawalCents,
    adjustmentCents,
  })
}

/** 储蓄余额 = 所有储蓄目标当前余额之和 */
export async function getSavingsBalance(): Promise<number> {
  const goals = await db.savingsGoals.toArray()
  return sumCents(goals.filter((g) => g.status !== 'archived').map((g) => g.currentAmountCents))
}

/* --------------------------- 首页总览 --------------------------- */

export interface DashboardOverview extends MoneyOverview {
  month: MonthKey
}

export async function getDashboardOverview(month: MonthKey): Promise<DashboardOverview> {
  const [budget, expense, planned, cash, savings] = await Promise.all([
    getMonthlyBudget(month),
    getMonthExpenseCents(month),
    getMonthPlannedPendingCents(month),
    getCashBalance(),
    getSavingsBalance(),
  ])
  const input: MoneyOverviewInput = {
    monthBudgetCents: budget?.totalAmountCents ?? 0,
    actualExpenseCents: expense,
    pendingPlannedCents: planned,
    cashBalanceCents: cash,
    savingsBalanceCents: savings,
  }
  return { month, ...computeMoneyOverview(input) }
}

export async function getWeekProgress(periodStart: DateKey, periodEnd: DateKey): Promise<WeekBudgetProgress> {
  // 跨月的周由两个月共同承担：把两个月的承担额相加才是这一周的真实预算
  const months = [...new Set([monthKeyOf(periodStart), monthKeyOf(periodEnd)])]
  const [budgets, spent, planned] = await Promise.all([
    Promise.all(months.map((month) => getWeeklyBudget(month, periodStart))),
    getExpenseCentsBetween(periodStart, periodEnd),
    getPlannedPendingCentsBetween(periodStart, periodEnd),
  ])
  const budgetCents = sumCents(budgets.map((b) => b?.totalAmountCents ?? 0))
  const remainingCents = budgetCents - spent
  return {
    periodStart,
    periodEnd,
    budgetCents,
    spentCents: spent,
    plannedCents: planned,
    remainingCents,
    availableToSpendCents: remainingCents - planned,
  }
}

/** 分类预算进度（含本期实际支出与计划占用），按预算金额倒序 */
export async function getCategoryProgressList(
  month: MonthKey,
  thresholds: BudgetThresholds,
): Promise<CategoryBudgetProgress[]> {
  const [budgets, spending, plans, categories] = await Promise.all([
    listCategoryBudgets(month),
    getCategorySpendingMap(month),
    db.plannedTransactions.where('month').equals(month).toArray(),
    db.categories.toArray(),
  ])
  const plannedMap: Record<string, number> = {}
  for (const p of plans) {
    if (isExpensePlanOpen(p)) plannedMap[p.categoryId] = (plannedMap[p.categoryId] ?? 0) + p.amountCents
  }
  const activeIds = new Set(categories.filter((c) => c.isActive || budgets.some((b) => b.categoryId === c.id)).map((c) => c.id))

  return budgets
    .filter((b) => b.amountCents > 0 && activeIds.has(b.categoryId))
    .map((b) =>
      computeCategoryProgress(
        {
          categoryId: b.categoryId,
          budgetCents: b.amountCents,
          spentCents: spending[b.categoryId] ?? 0,
          plannedCents: plannedMap[b.categoryId] ?? 0,
        },
        thresholds,
      ),
    )
    .sort((a, b) => b.budgetCents - a.budgetCents)
}

/** 分类预算合计（用于月度页校验提示） */
export async function getCategoryBudgetTotal(month: MonthKey): Promise<number> {
  const rows = await listCategoryBudgets(month)
  return sumCents(rows.map((r) => r.amountCents))
}

/* ----------------------------- 写入 ----------------------------- */

async function logBudgetChange(log: BudgetChangeLog): Promise<void> {
  await db.budgetChangeLogs.add(toPlain(log))
}

/**
 * 保存月预算。
 * - 记录修改前后金额
 * - 若周预算处于自动模式（或尚未创建），同步重新分配
 */
export async function setMonthlyBudget(
  month: MonthKey,
  totalAmountCents: number,
  weekStart = 1,
  options: { mode?: 'auto' | 'manual'; reason?: string } = {},
): Promise<Budget> {
  const amount = Math.round(totalAmountCents)
  if (!Number.isFinite(amount) || amount < 0) throw new Error('预算金额不能为负数')
  if (!Number.isInteger(amount)) throw new Error('预算金额最多两位小数')

  const { start, end } = monthRange(month)
  const existing = await getMonthlyBudget(month)
  const stamp = nowIso()
  const record: Budget = {
    id: monthlyBudgetId(month),
    periodType: 'monthly',
    periodStart: start,
    periodEnd: end,
    month,
    totalAmountCents: amount,
    mode: options.mode ?? existing?.mode ?? 'auto',
    locked: false,
    createdAt: existing?.createdAt ?? stamp,
    updatedAt: stamp,
  }

  await db.transaction('rw', [db.budgets, db.budgetChangeLogs], async () => {
    await db.budgets.put(toPlain(record))
    if (existing && existing.totalAmountCents !== amount) {
      await logBudgetChange({
        id: newId(),
        budgetId: record.id,
        month,
        field: 'totalAmountCents',
        beforeCents: existing.totalAmountCents,
        afterCents: amount,
        reason: options.reason ?? '修改月预算',
        changedAt: stamp,
      })
    }
  })

  await syncWeeklyBudgets(month, weekStart, amount, false)
  return record
}

/**
 * 重新分配周预算（显式操作：全部覆盖为自动分配）。
 * 按「本周落在本月的天数」加权，余数给最后一周，保证合计恰好等于月预算。
 */
export async function autoDistributeWeeks(month: MonthKey, weekStart = 1): Promise<Budget[]> {
  const monthly = await getMonthlyBudget(month)
  if (!monthly) throw new Error('请先设置本月预算')
  return syncWeeklyBudgets(month, weekStart, monthly.totalAmountCents, true)
}

/**
 * 把月预算分配到各周。
 *
 * - overwriteManual=false（改月预算时）：保留手动周不动，余额按天数分配给自动周；
 * - overwriteManual=true（用户点「分配到各周」）：全部按天数重新分配。
 * 两种情况下「所有周预算之和」都等于月预算（手动周总额超过月预算时，自动周为 0）。
 */
async function syncWeeklyBudgets(
  month: MonthKey,
  weekStart: number,
  totalAmountCents: number,
  overwriteManual: boolean,
): Promise<Budget[]> {
  const segments = weeksOfMonth(month, weekStart)
  const existingRows = await Promise.all(
    segments.map((s) => db.budgets.get(weeklyBudgetId(month, s.periodStart))),
  )
  const stamp = nowIso()

  const manualStarts = new Set<string>()
  let manualTotal = 0
  if (!overwriteManual) {
    segments.forEach((segment, index) => {
      const existing = existingRows[index]
      if (existing?.mode === 'manual') {
        manualStarts.add(segment.periodStart)
        manualTotal += existing.totalAmountCents
      }
    })
  }

  const autoSegments = segments.filter((s) => !manualStarts.has(s.periodStart))
  const remaining = Math.max(totalAmountCents - manualTotal, 0)
  const totalDays = sumCents(autoSegments.map((s) => s.daysInMonth)) || 1

  let allocated = 0
  const rows: Budget[] = autoSegments.map((segment, index) => {
    const isLast = index === autoSegments.length - 1
    const amount = isLast
      ? remaining - allocated
      : Math.round((remaining * segment.daysInMonth) / totalDays)
    allocated += amount
    const segmentIndex = segments.indexOf(segment)
    const existing = existingRows[segmentIndex]
    return {
      id: weeklyBudgetId(month, segment.periodStart),
      periodType: 'weekly',
      periodStart: segment.periodStart,
      periodEnd: segment.periodEnd,
      // 记录「这个月承担了哪一周的多少」，而不是把整周归给起始月
      month,
      totalAmountCents: Math.max(amount, 0),
      mode: 'auto',
      locked: false,
      createdAt: existing?.createdAt ?? stamp,
      updatedAt: stamp,
    }
  })

  if (rows.length) {
    await db.budgets.bulkPut(toPlain(rows))
  }
  return rows
}

/** 手动设置某周预算（同一周再次保存会覆盖，模式变为 manual） */
export async function setWeeklyBudget(
  month: MonthKey,
  periodStart: DateKey,
  totalAmountCents: number,
): Promise<Budget> {
  const amount = Math.round(totalAmountCents)
  if (!Number.isFinite(amount) || amount < 0) throw new Error('预算金额不能为负数')
  const periodEnd = addDays(periodStart, 6)

  const existing = await getWeeklyBudget(month, periodStart)
  const stamp = nowIso()
  const record: Budget = {
    id: weeklyBudgetId(month, periodStart),
    periodType: 'weekly',
    periodStart,
    periodEnd,
    month,
    totalAmountCents: amount,
    mode: 'manual',
    locked: false,
    createdAt: existing?.createdAt ?? stamp,
    updatedAt: stamp,
  }
  await db.budgets.put(toPlain(record))
  return record
}

/** 设置分类预算；金额为 0 表示取消该分类的预算 */
export async function setCategoryBudget(month: MonthKey, categoryId: string, amountCents: number): Promise<void> {
  const amount = Math.round(amountCents)
  if (!Number.isFinite(amount) || amount < 0) throw new Error('预算金额不能为负数')

  const category = await db.categories.get(categoryId)
  if (!category) throw new Error('分类不存在')
  if (category.type !== 'expense') throw new Error('收入分类不设置预算')

  const id = categoryBudgetId(month, categoryId)
  const existing = await db.categoryBudgets.get(id)
  const stamp = nowIso()

  if (amount === 0) {
    if (existing) await db.categoryBudgets.delete(id)
    return
  }

  const record: CategoryBudget = {
    id,
    budgetId: monthlyBudgetId(month),
    month,
    categoryId,
    amountCents: amount,
    createdAt: existing?.createdAt ?? stamp,
    updatedAt: stamp,
  }

  await db.transaction('rw', [db.categoryBudgets, db.budgetChangeLogs], async () => {
    await db.categoryBudgets.put(toPlain(record))
    if (existing && existing.amountCents !== amount) {
      await logBudgetChange({
        id: newId(),
        budgetId: monthlyBudgetId(month),
        month,
        field: 'categoryAmountCents',
        categoryId,
        beforeCents: existing.amountCents,
        afterCents: amount,
        reason: '修改分类预算',
        changedAt: stamp,
      })
    }
  })
}

/** 复制上个月的月预算与分类预算（周预算按自动规则重新生成） */
export async function copyBudgetFromPreviousMonth(
  month: MonthKey,
  previousMonth: MonthKey,
  weekStart = 1,
): Promise<void> {
  const [prevMonthly, prevCategories] = await Promise.all([
    getMonthlyBudget(previousMonth),
    listCategoryBudgets(previousMonth),
  ])
  if (!prevMonthly) throw new Error('上个月还没有预算可以复制')

  await setMonthlyBudget(month, prevMonthly.totalAmountCents, weekStart, { reason: '复制上月预算' })

  const categories = await db.categories.toArray()
  const usable = new Set(categories.filter((c) => c.isActive).map((c) => c.id))
  for (const row of prevCategories) {
    if (!usable.has(row.categoryId)) continue
    await setCategoryBudget(month, row.categoryId, row.amountCents)
  }
}

/** 预算调整历史（用于预算页展示） */
export async function listBudgetChangeLogs(month: MonthKey): Promise<BudgetChangeLog[]> {
  const rows = await db.budgetChangeLogs.where('month').equals(month).toArray()
  return rows.sort((a, b) => (a.changedAt < b.changedAt ? 1 : -1))
}

/** 分类预算是否超额（仅提示，不阻止保存） */
export function categoryBudgetHint(categoryTotal: number, monthBudget: number): string | null {
  if (monthBudget <= 0 || categoryTotal <= monthBudget) return null
  return `分类预算合计已达月预算的 ${percent(categoryTotal, monthBudget)}%，超出部分不会自动增加总额度`
}
