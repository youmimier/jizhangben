/**
 * 智能周期消费总结引擎（今日 / 本周 / 本月）
 * 只基于真实 IndexedDB 账单与账户数据计算，提供清晰、简洁、可验证的洞察结论。
 */

import { db } from '@/db/db'
import { listAccountsWithBalances } from '@/services/accountService'
import { addDays, addMonths, currentMonthKey, daysInMonth, monthKeyOf, todayKey, weekRangeOf } from '@/utils/date'
import { formatCents, percent, sumCents } from '@/utils/money'
import type { DateKey, Transaction } from '@/types/models'

export type SummaryPeriod = 'today' | 'week' | 'month'

export interface PeriodInsight {
  period: SummaryPeriod
  label: string
  rangeLabel: string
  txCount: number
  expenseCents: number
  incomeCents: number
  netCents: number
  /** 相比上期（昨日/上周/上月）支出变化百分比，上期为 0 时为 null */
  expenseDeltaPercent: number | null
  expenseDeltaCents: number
  topCategory: { name: string; color: string; amountCents: number; sharePercent: number } | null
  topAccount: { name: string; color: string; amountCents: number; sharePercent: number } | null
  largestExpense: { title: string; amountCents: number; date: DateKey } | null
  /** 简明一句话总结（供首页卡片直接展示） */
  headline: string
  /** 2~3 条精准摘要要点 */
  bullets: string[]
}

function rangeForPeriod(
  period: SummaryPeriod,
  today: DateKey,
  weekStart: number,
): { start: DateKey; end: DateKey; prevStart: DateKey; prevEnd: DateKey; label: string; rangeLabel: string } {
  if (period === 'today') {
    const yesterday = addDays(today, -1)
    return {
      start: today,
      end: today,
      prevStart: yesterday,
      prevEnd: yesterday,
      label: '今日',
      rangeLabel: today.slice(5).replace('-', '/'),
    }
  }
  if (period === 'week') {
    const cur = weekRangeOf(today, weekStart)
    const prevEnd = addDays(cur.periodStart, -1)
    const prevStart = addDays(cur.periodStart, -7)
    return {
      start: cur.periodStart,
      end: cur.periodEnd,
      prevStart,
      prevEnd,
      label: '本周',
      rangeLabel: `${cur.periodStart.slice(5).replace('-', '/')} – ${cur.periodEnd.slice(5).replace('-', '/')}`,
    }
  }
  const month = monthKeyOf(today) || currentMonthKey()
  const prevMonth = addMonths(month, -1)
  return {
    start: `${month}-01`,
    end: `${month}-31`,
    prevStart: `${prevMonth}-01`,
    prevEnd: `${prevMonth}-31`,
    label: '本月',
    rangeLabel: `${Number(month.slice(5, 7))}月`,
  }
}

export async function getPeriodInsight(
  period: SummaryPeriod,
  options: { today?: DateKey; weekStart?: number; symbol?: string } = {},
): Promise<PeriodInsight> {
  const today = options.today ?? todayKey()
  const weekStart = options.weekStart ?? 1
  const symbol = options.symbol ?? '¥'
  const { start, end, prevStart, prevEnd, label, rangeLabel } = rangeForPeriod(period, today, weekStart)

  const [allInRange, categories, accounts, monthBudget] = await Promise.all([
    db.transactions.where('date').between(prevStart, end, true, true).toArray(),
    db.categories.toArray(),
    listAccountsWithBalances(),
    period === 'month' ? db.budgets.get(`budget-month-${monthKeyOf(today) || currentMonthKey()}`) : Promise.resolve(undefined),
  ])

  const curTx: Transaction[] = []
  const prevTx: Transaction[] = []
  for (const tx of allInRange) {
    if (tx.date >= start && tx.date <= end) curTx.push(tx)
    else if (tx.date >= prevStart && tx.date <= prevEnd) prevTx.push(tx)
  }

  const curExpenses = curTx.filter((t) => t.type === 'expense')
  const curIncomes = curTx.filter((t) => t.type === 'income')
  const expenseCents = sumCents(curExpenses.map((t) => t.amountCents))
  const incomeCents = sumCents(curIncomes.map((t) => t.amountCents))
  const prevExpenseCents = sumCents(prevTx.filter((t) => t.type === 'expense').map((t) => t.amountCents))

  const expenseDeltaCents = expenseCents - prevExpenseCents
  const expenseDeltaPercent =
    prevExpenseCents > 0 ? Math.round((expenseDeltaCents / prevExpenseCents) * 100) : null

  const catMap = new Map(categories.map((c) => [c.id, c]))
  const accMap = new Map(accounts.map((a) => [a.id, a]))

  // 主力分类与笔数
  const byCat = new Map<string, { total: number; count: number }>()
  const byAcc = new Map<string, number>()
  let maxTx: Transaction | null = null

  for (const tx of curExpenses) {
    if (tx.categoryId) {
      const prev = byCat.get(tx.categoryId) ?? { total: 0, count: 0 }
      prev.total += tx.amountCents
      prev.count += 1
      byCat.set(tx.categoryId, prev)
    }
    if (tx.accountId) byAcc.set(tx.accountId, (byAcc.get(tx.accountId) ?? 0) + tx.amountCents)
    if (!maxTx || tx.amountCents > maxTx.amountCents) maxTx = tx
  }

  const topCatEntry = [...byCat.entries()].sort((a, b) => b[1].total - a[1].total)[0]
  const topCategory = topCatEntry
    ? {
        name: catMap.get(topCatEntry[0])?.name ?? '未分类',
        color: catMap.get(topCatEntry[0])?.color ?? '#00A86B',
        amountCents: topCatEntry[1].total,
        sharePercent: percent(topCatEntry[1].total, expenseCents),
      }
    : null
  const topCatCount = topCatEntry?.[1].count ?? 0

  const topAccEntry = [...byAcc.entries()].sort((a, b) => b[1] - a[1])[0]
  const topAccount = topAccEntry
    ? {
        name: accMap.get(topAccEntry[0])?.name ?? '默认账户',
        color: accMap.get(topAccEntry[0])?.color ?? '#2F80ED',
        amountCents: topAccEntry[1],
        sharePercent: percent(topAccEntry[1], expenseCents),
      }
    : null

  const largestExpense = maxTx
    ? {
        title: maxTx.note || (maxTx.categoryId ? catMap.get(maxTx.categoryId)?.name : '') || '支出',
        amountCents: maxTx.amountCents,
        date: maxTx.date,
      }
    : null

  const prevLabel = period === 'today' ? '昨日' : period === 'week' ? '上周' : '上月'
  const bullets: string[] = []
  let headline = `${label}暂无支出记录`

  if (expenseCents > 0) {
    const expStr = formatCents(expenseCents, { symbol })
    headline = `${label}共消费 ${curExpenses.length} 笔，合计 ${expStr}`
    if (topCategory) {
      const avgPart =
        topCatCount >= 2 ? `，${topCatCount} 笔均价 ${formatCents(Math.round(topCategory.amountCents / topCatCount), { symbol })}` : ''
      bullets.push(`花得最多：${topCategory.name} ${formatCents(topCategory.amountCents, { symbol })}（占 ${topCategory.sharePercent}%${avgPart}）`)
    }
    if (period === 'month' && monthBudget && monthBudget.totalAmountCents > 0) {
      const month = monthKeyOf(today) || currentMonthKey()
      const totalDays = daysInMonth(month)
      const passedDays = Math.min(totalDays, Number(today.slice(8, 10)) || 1)
      const daysLeft = Math.max(0, totalDays - passedDays)
      const remaining = monthBudget.totalAmountCents - expenseCents
      const usedPct = percent(expenseCents, monthBudget.totalAmountCents)
      const timePct = percent(passedDays, totalDays)
      if (remaining < 0) {
        bullets.push(`预算预警：已超出本月预算 ${formatCents(-remaining, { symbol })}`)
      } else if (daysLeft > 0) {
        const dailyAllow = Math.floor(remaining / daysLeft)
        if (usedPct > timePct + 15) {
          bullets.push(`节奏偏快（已用 ${usedPct}%）：余下 ${daysLeft} 天建议日均 ≤ ${formatCents(dailyAllow, { symbol })}`)
        } else {
          bullets.push(`预算健康（已用 ${usedPct}%）：余下 ${daysLeft} 天日均可花 ${formatCents(dailyAllow, { symbol })}`)
        }
      }
    }
    if (topAccount && accounts.length > 1) {
      bullets.push(`主力账户：${topAccount.name} 支出 ${formatCents(topAccount.amountCents, { symbol })}（占 ${topAccount.sharePercent}%）`)
    }
    if (largestExpense && curExpenses.length > 1) {
      bullets.push(`最大单笔：${largestExpense.title} ${formatCents(largestExpense.amountCents, { symbol })}`)
    }
    if (expenseDeltaPercent !== null) {
      const dir = expenseDeltaCents === 0 ? '持平' : expenseDeltaCents > 0 ? `增加 ${expenseDeltaPercent}%` : `减少 ${Math.abs(expenseDeltaPercent)}%`
      bullets.push(`较${prevLabel}支出${dir}`)
    }
  } else if (incomeCents > 0) {
    headline = `${label}暂无支出，入账 ${formatCents(incomeCents, { symbol })}`
  }

  return {
    period,
    label,
    rangeLabel,
    txCount: curExpenses.length + curIncomes.length,
    expenseCents,
    incomeCents,
    netCents: incomeCents - expenseCents,
    expenseDeltaPercent,
    expenseDeltaCents,
    topCategory,
    topAccount,
    largestExpense,
    headline,
    bullets: bullets.slice(0, 4),
  }
}
