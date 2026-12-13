/**
 * 统计聚合：只读，不改任何数据。
 * 所有数字都来自真实账单 / 储蓄流水，自动总结只陈述事实，不做主观评价。
 */

import { db } from '@/db/db'
import { addMonths, daysInMonth, weeksOfMonth } from '@/utils/date'
import { formatCents, percent, sumCents } from '@/utils/money'
import { isExpensePlanOpen } from './budgetService'
import type { CategoryGroup, MonthKey } from '@/types/models'

export interface PeriodSummary {
  incomeCents: number
  expenseCents: number
  savingsDepositCents: number
  savingsWithdrawalCents: number
  /** 收入 − 支出（储蓄转移不影响现金流口径，单独展示） */
  netCashFlowCents: number
}

export async function getPeriodSummary(month: MonthKey): Promise<PeriodSummary> {
  const [transactions, savings] = await Promise.all([
    db.transactions.where('month').equals(month).toArray(),
    db.savingsRecords.where('month').equals(month).toArray(),
  ])
  const incomeCents = sumCents(transactions.filter((t) => t.type === 'income').map((t) => t.amountCents))
  const expenseCents = sumCents(transactions.filter((t) => t.type === 'expense').map((t) => t.amountCents))
  return {
    incomeCents,
    expenseCents,
    savingsDepositCents: sumCents(savings.filter((r) => r.type === 'deposit').map((r) => r.amountCents)),
    savingsWithdrawalCents: sumCents(savings.filter((r) => r.type === 'withdrawal').map((r) => r.amountCents)),
    netCashFlowCents: incomeCents - expenseCents,
  }
}

export interface CategoryStat {
  categoryId: string
  name: string
  color: string
  icon: string
  group: CategoryGroup
  totalCents: number
  count: number
  averageCents: number
  budgetCents: number
  /** 预算 − 支出（未设预算时为 0） */
  remainingCents: number
}

export async function getCategoryStats(
  month: MonthKey,
  type: 'expense' | 'income' = 'expense',
): Promise<CategoryStat[]> {
  const [transactions, categories, budgets] = await Promise.all([
    db.transactions.where('month').equals(month).toArray(),
    db.categories.toArray(),
    type === 'expense' ? db.categoryBudgets.where('month').equals(month).toArray() : Promise.resolve([]),
  ])
  const categoryMap = new Map(categories.map((c) => [c.id, c]))
  const budgetMap = new Map(budgets.map((b) => [b.categoryId, b.amountCents]))
  const stats = new Map<string, { total: number; count: number }>()

  for (const tx of transactions) {
    if (tx.type !== type || !tx.categoryId) continue
    const row = stats.get(tx.categoryId) ?? { total: 0, count: 0 }
    row.total += tx.amountCents
    row.count += 1
    stats.set(tx.categoryId, row)
  }

  return [...stats.entries()]
    .map(([categoryId, row]) => {
      const category = categoryMap.get(categoryId)
      const budgetCents = type === 'expense' ? budgetMap.get(categoryId) ?? 0 : 0
      return {
        categoryId,
        name: category?.name ?? '未分类',
        color: category?.color ?? '#9AA39D',
        icon: category?.icon ?? 'dots',
        group: category?.group ?? 'other',
        totalCents: row.total,
        count: row.count,
        averageCents: row.count ? Math.round(row.total / row.count) : 0,
        budgetCents,
        remainingCents: budgetCents > 0 ? budgetCents - row.total : 0,
      }
    })
    .sort((a, b) => b.totalCents - a.totalCents)
}

export interface TopExpenseItem {
  id: string
  categoryId: string | null
  categoryName: string
  icon: string
  color: string
  amountCents: number
  date: string
  note: string
}

/** 本月单笔大额支出排行（按金额倒序） */
export async function getTopExpenses(month: MonthKey, limit = 5): Promise<TopExpenseItem[]> {
  const [transactions, categories] = await Promise.all([
    db.transactions.where('month').equals(month).toArray(),
    db.categories.toArray(),
  ])
  const categoryMap = new Map(categories.map((c) => [c.id, c]))
  return transactions
    .filter((tx) => tx.type === 'expense')
    .sort((a, b) => b.amountCents - a.amountCents || (a.date < b.date ? 1 : -1))
    .slice(0, limit)
    .map((tx) => {
      const cat = tx.categoryId ? categoryMap.get(tx.categoryId) : undefined
      return {
        id: tx.id,
        categoryId: tx.categoryId,
        categoryName: cat?.name ?? '未分类',
        icon: cat?.icon ?? 'dots',
        color: cat?.color ?? '#9AA39D',
        amountCents: tx.amountCents,
        date: tx.date,
        note: tx.note,
      }
    })
}

export interface TrendPoint {
  label: string
  expenseCents: number
  incomeCents: number
}

/** 本月每日收支 */
export async function getDailySeries(month: MonthKey): Promise<TrendPoint[]> {
  const transactions = await db.transactions.where('month').equals(month).toArray()
  const days = daysInMonth(month)
  const points: TrendPoint[] = Array.from({ length: days }, (_, i) => ({
    label: `${i + 1}日`,
    expenseCents: 0,
    incomeCents: 0,
  }))
  for (const tx of transactions) {
    const day = Number(tx.date.slice(8, 10))
    if (day < 1 || day > days) continue
    if (tx.type === 'expense') points[day - 1].expenseCents += tx.amountCents
    else if (tx.type === 'income') points[day - 1].incomeCents += tx.amountCents
  }
  return points
}

/** 本月按周收支（周一为默认起点） */
export async function getWeeklySeries(month: MonthKey, weekStart = 1): Promise<TrendPoint[]> {
  const transactions = await db.transactions.where('month').equals(month).toArray()
  const segments = weeksOfMonth(month, weekStart)
  return segments.map((segment) => {
    const rows = transactions.filter((tx) => tx.date >= segment.clippedStart && tx.date <= segment.clippedEnd)
    return {
      label: `${segment.clippedStart.slice(5).replace('-', '/')}`,
      expenseCents: sumCents(rows.filter((t) => t.type === 'expense').map((t) => t.amountCents)),
      incomeCents: sumCents(rows.filter((t) => t.type === 'income').map((t) => t.amountCents)),
    }
  })
}

/** 最近 N 个月的收支趋势 */
export async function getMonthlySeries(endMonth: MonthKey, count = 6): Promise<TrendPoint[]> {
  const months: MonthKey[] = []
  for (let i = count - 1; i >= 0; i -= 1) months.push(addMonths(endMonth, -i))
  const rows = await Promise.all(
    months.map((month) => db.transactions.where('month').equals(month).toArray()),
  )
  return months.map((month, index) => ({
    label: `${Number(month.slice(5, 7))}月`,
    expenseCents: sumCents(rows[index].filter((t) => t.type === 'expense').map((t) => t.amountCents)),
    incomeCents: sumCents(rows[index].filter((t) => t.type === 'income').map((t) => t.amountCents)),
  }))
}

export interface ComparisonSide {
  incomeCents: number
  expenseCents: number
  livingCents: number
  entertainmentCents: number
  savingsDepositCents: number
  budgetCents: number
  /** 预算执行率百分比，未设预算为 0 */
  budgetUsagePercent: number
}

export interface MonthComparison {
  current: ComparisonSide
  previous: ComparisonSide
}

async function getComparisonSide(month: MonthKey): Promise<ComparisonSide> {
  const [summary, stats, savings, budget] = await Promise.all([
    getPeriodSummary(month),
    getCategoryStats(month),
    db.savingsRecords.where('month').equals(month).toArray(),
    db.budgets.get(`budget-month-${month}`),
  ])
  const budgetCents = budget?.totalAmountCents ?? 0
  return {
    incomeCents: summary.incomeCents,
    expenseCents: summary.expenseCents,
    livingCents: sumCents(stats.filter((s) => s.group === 'living').map((s) => s.totalCents)),
    entertainmentCents: sumCents(stats.filter((s) => s.group === 'entertainment').map((s) => s.totalCents)),
    savingsDepositCents: sumCents(savings.filter((r) => r.type === 'deposit').map((r) => r.amountCents)),
    budgetCents,
    budgetUsagePercent: budgetCents > 0 ? percent(summary.expenseCents, budgetCents) : 0,
  }
}

export async function getMonthComparison(month: MonthKey): Promise<MonthComparison> {
  const previousMonth = addMonths(month, -1)
  const [current, previous] = await Promise.all([
    getComparisonSide(month),
    getComparisonSide(previousMonth),
  ])
  return { current, previous }
}

/**
 * 基于真实数据的自动总结。只陈述可验证的事实（金额、占比、与上月的差值），
 * 不做「花得太多/太少」这类主观评价。
 */
export async function buildAnalysisLines(month: MonthKey, symbol = '¥'): Promise<string[]> {
  const [summary, stats, comparison, plans] = await Promise.all([
    getPeriodSummary(month),
    getCategoryStats(month),
    getMonthComparison(month),
    db.plannedTransactions.where('month').equals(month).toArray(),
  ])

  const lines: string[] = []
  const prevStats = await getCategoryStats(addMonths(month, -1))
  const prevMap = new Map(prevStats.map((s) => [s.categoryId, s.totalCents]))

  if (summary.expenseCents === 0) {
    lines.push('本月还没有支出记录，先记一笔再来看分析。')
  } else if (stats.length) {
    const top = stats[0]
    const share = percent(top.totalCents, summary.expenseCents)
    const prev = prevMap.get(top.categoryId) ?? 0
    const diff = top.totalCents - prev
    const changeText =
      prev === 0
        ? '，上月没有这项支出'
        : diff === 0
          ? '，与上月持平'
          : `，较上月${diff > 0 ? '增加' : '减少'} ${formatCents(Math.abs(diff), { symbol })}`
    lines.push(
      `本月${top.name}支出 ${formatCents(top.totalCents, { symbol })}，占总支出的 ${share}%${changeText}。`,
    )
  }

  const budget = await db.budgets.get(`budget-month-${month}`)
  if (budget && budget.totalAmountCents > 0) {
    const remaining = budget.totalAmountCents - summary.expenseCents
    lines.push(
      remaining >= 0
        ? `本月预算 ${formatCents(budget.totalAmountCents, { symbol })}，已使用 ${percent(summary.expenseCents, budget.totalAmountCents)}%，剩余 ${formatCents(remaining, { symbol })}。`
        : `本月预算 ${formatCents(budget.totalAmountCents, { symbol })}，已超出 ${formatCents(-remaining, { symbol })}。`,
    )
  }

  const savingsDeposit = summary.savingsDepositCents
  if (savingsDeposit > 0) {
    lines.push(`本月储蓄存入 ${formatCents(savingsDeposit, { symbol })}，属于资金转移，不计入消费。`)
  }

  const pending = sumCents(plans.filter(isExpensePlanOpen).map((p) => p.amountCents))
  if (pending > 0) {
    lines.push(`还有 ${formatCents(pending, { symbol })} 计划支出未确认，正在占用预算。`)
  }

  const income = summary.incomeCents
  if (income > 0) {
    lines.push(
      `本月收入 ${formatCents(income, { symbol })}，支出 ${formatCents(summary.expenseCents, { symbol })}，收支差额 ${formatCents(income - summary.expenseCents, { symbol })}。`,
    )
  }

  if (comparison.previous.expenseCents > 0) {
    const diff = comparison.current.expenseCents - comparison.previous.expenseCents
    lines.push(
      `与上月相比，总支出${diff === 0 ? '持平' : diff > 0 ? `增加 ${formatCents(diff, { symbol })}` : `减少 ${formatCents(-diff, { symbol })}`}。`,
    )
  }

  return lines
}

export interface YearMonthRow {
  month: MonthKey
  label: string
  incomeCents: number
  expenseCents: number
  netCents: number
}

export interface YearlyOverview {
  year: number
  incomeCents: number
  expenseCents: number
  savingsDepositCents: number
  savingsWithdrawalCents: number
  netCashFlowCents: number
  /** 年度结余率（(收入-支出)/收入 * 100），收入为 0 时为 0 */
  savingsRatePercent: number
  activeMonths: number
  avgMonthlyExpenseCents: number
  months: YearMonthRow[]
  categories: CategoryStat[]
}

/** 年度收支全景聚合（1~12月 + 全年分类汇总） */
export async function getYearlyOverview(year: number): Promise<YearlyOverview> {
  const prefix = `${year}-`
  const [allTx, allSavings, categories] = await Promise.all([
    db.transactions.where('month').between(`${year}-01`, `${year}-12`, true, true).toArray(),
    db.savingsRecords.where('month').between(`${year}-01`, `${year}-12`, true, true).toArray(),
    db.categories.toArray(),
  ])

  const months: YearMonthRow[] = Array.from({ length: 12 }, (_, idx) => {
    const m = `${prefix}${String(idx + 1).padStart(2, '0')}`
    return { month: m, label: `${idx + 1}月`, incomeCents: 0, expenseCents: 0, netCents: 0 }
  })

  const catMap = new Map(categories.map((c) => [c.id, c]))
  const catStats = new Map<string, { total: number; count: number }>()

  let incomeCents = 0
  let expenseCents = 0

  for (const tx of allTx) {
    const mIdx = Number(tx.month.slice(5, 7)) - 1
    if (mIdx < 0 || mIdx > 11) continue
    if (tx.type === 'income') {
      months[mIdx].incomeCents += tx.amountCents
      incomeCents += tx.amountCents
    } else if (tx.type === 'expense') {
      months[mIdx].expenseCents += tx.amountCents
      expenseCents += tx.amountCents
      if (tx.categoryId) {
        const cur = catStats.get(tx.categoryId) ?? { total: 0, count: 0 }
        cur.total += tx.amountCents
        cur.count += 1
        catStats.set(tx.categoryId, cur)
      }
    }
  }

  let activeMonths = 0
  for (const row of months) {
    row.netCents = row.incomeCents - row.expenseCents
    if (row.incomeCents > 0 || row.expenseCents > 0) activeMonths += 1
  }

  const savingsDepositCents = sumCents(allSavings.filter((r) => r.type === 'deposit').map((r) => r.amountCents))
  const savingsWithdrawalCents = sumCents(allSavings.filter((r) => r.type === 'withdrawal').map((r) => r.amountCents))
  const netCashFlowCents = incomeCents - expenseCents
  const savingsRatePercent =
    incomeCents > 0 ? Math.round((netCashFlowCents / incomeCents) * 1000) / 10 : 0
  const avgMonthlyExpenseCents = activeMonths > 0 ? Math.round(expenseCents / activeMonths) : 0

  const topCategories: CategoryStat[] = [...catStats.entries()]
    .map(([categoryId, row]) => {
      const cat = catMap.get(categoryId)
      return {
        categoryId,
        name: cat?.name ?? '未分类',
        color: cat?.color ?? '#9AA39D',
        icon: cat?.icon ?? 'dots',
        group: cat?.group ?? 'other',
        totalCents: row.total,
        count: row.count,
        averageCents: row.count ? Math.round(row.total / row.count) : 0,
        budgetCents: 0,
        remainingCents: 0,
      }
    })
    .sort((a, b) => b.totalCents - a.totalCents)

  return {
    year,
    incomeCents,
    expenseCents,
    savingsDepositCents,
    savingsWithdrawalCents,
    netCashFlowCents,
    savingsRatePercent,
    activeMonths,
    avgMonthlyExpenseCents,
    months,
    categories: topCategories,
  }
}

