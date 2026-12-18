import { NextResponse } from 'next/server'
import dayjs from 'dayjs'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { loadCycleSnapshot, serializeCycle } from '@/lib/dashboardData'
import { utcDateToDateKey } from '@/lib/cycle'
import { toNumberCents } from '@/lib/money'

/**
 * Pocket 1.0 分析页接口（PRD 第 4.3 & 5.5 节）：
 * 1. 每日消费趋势（所选工资周期内每天）
 * 2. 分类消费占比
 * 3. 分类预算使用率
 * 4. 工资周期消费对比（最近 6 个周期）
 * 5. 储蓄变化趋势（按周期实际存入与累计储蓄）
 */
export async function GET(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { searchParams } = new URL(request.url)
  const cycleId = searchParams.get('cycleId')

  const snapshot = await loadCycleSnapshot(user.id, cycleId)

  // 1. 每日消费趋势 + 累计支出燃尽曲线（覆盖当前工资周期每一天）
  const start = dayjs(snapshot.cycle.startDate)
  const end = dayjs(snapshot.cycle.endDate)
  const totalBudgetYuan = Number((snapshot.summary.totalPlannedBudgetCents / 100).toFixed(2))
  const totalCycleDays = Math.max(1, end.diff(start, 'day') + 1)
  const dailyTrend: Array<{
    date: string
    label: string
    expenseYuan: number
    expenseCents: number
    cumulativeYuan: number
    paceBudgetYuan: number
  }> = []
  let cursor = start
  let runningExpenseCents = 0
  let dayIndex = 0
  while (!cursor.isAfter(end)) {
    dayIndex += 1
    const key = cursor.format('YYYY-MM-DD')
    const cents = snapshot.cycleDailyExpenses[key] ?? 0
    runningExpenseCents += cents
    dailyTrend.push({
      date: key,
      label: `${cursor.month() + 1}/${cursor.date()}`,
      expenseCents: cents,
      expenseYuan: Number((cents / 100).toFixed(2)),
      cumulativeYuan: Number((runningExpenseCents / 100).toFixed(2)),
      paceBudgetYuan: Number(((totalBudgetYuan * dayIndex) / totalCycleDays).toFixed(2)),
    })
    cursor = cursor.add(1, 'day')
  }

  // 2. 分类消费占比
  const totalSpent = snapshot.summary.actualExpenseCents
  const categoryBreakdown = snapshot.summary.categoryProgress
    .filter((c) => c.actualSpentCents > 0)
    .sort((a, b) => b.actualSpentCents - a.actualSpentCents)
    .map((c) => ({
      categoryId: c.categoryId,
      name: c.categoryName,
      color: c.categoryColor,
      spentCents: c.actualSpentCents,
      spentYuan: Number((c.actualSpentCents / 100).toFixed(2)),
      sharePercent: totalSpent > 0 ? Math.round((c.actualSpentCents / totalSpent) * 1000) / 10 : 0,
    }))

  // 3. 分类预算使用率
  const budgetUsage = snapshot.summary.categoryProgress.map((c) => ({
    categoryId: c.categoryId,
    name: c.categoryName,
    color: c.categoryColor,
    plannedCents: c.plannedAmountCents,
    plannedYuan: Number((c.plannedAmountCents / 100).toFixed(2)),
    spentCents: c.actualSpentCents,
    spentYuan: Number((c.actualSpentCents / 100).toFixed(2)),
    remainingCents: c.remainingCents,
    usagePercent: Math.round(c.usageRatio * 1000) / 10,
    warnLevel: c.warnLevel,
  }))

  // 4 & 5. 工资周期对比 & 储蓄变化趋势（最多近 6 个周期，按时间正序）
  const recentCycles = await prisma.budgetCycle.findMany({
    where: { userId: user.id },
    orderBy: { startDate: 'desc' },
    take: 6,
  })
  const orderedCycles = [...recentCycles].reverse()
  const cycleIds = orderedCycles.map((c) => c.id)

  const [txsAcross, savingsAcross] = await Promise.all([
    prisma.transaction.findMany({
      where: { userId: user.id, cycleId: { in: cycleIds } },
      select: { cycleId: true, type: true, amountCents: true },
    }),
    prisma.savingsRecord.findMany({
      where: { userId: user.id, cycleId: { in: cycleIds } },
      select: { cycleId: true, amountCents: true },
    }),
  ])

  let runningCumulativeSavings = 0
  const cycleComparison = orderedCycles.map((c) => {
    let income = 0
    let expense = 0
    let refund = 0
    for (const t of txsAcross) {
      if (t.cycleId !== c.id) continue
      const amt = toNumberCents(t.amountCents)
      if (t.type === 'INCOME') income += amt
      else if (t.type === 'EXPENSE') expense += amt
      else if (t.type === 'REFUND') refund += amt
    }
    const netExpense = Math.max(0, expense - refund)
    const saved = savingsAcross
      .filter((s) => s.cycleId === c.id)
      .reduce((acc, s) => acc + toNumberCents(s.amountCents), 0)
    runningCumulativeSavings += saved

    const startStr = utcDateToDateKey(c.startDate)
    const d = dayjs(startStr)
    const surplusCents = income - netExpense - saved
    return {
      cycleId: c.id,
      label: `${d.month() + 1}月周期`,
      rangeLabel: serializeCycle(c).displayRange,
      incomeCents: income,
      incomeYuan: Number((income / 100).toFixed(2)),
      expenseCents: netExpense,
      expenseYuan: Number((netExpense / 100).toFixed(2)),
      savingsCents: saved,
      savingsYuan: Number((saved / 100).toFixed(2)),
      surplusCents,
      surplusYuan: Number((surplusCents / 100).toFixed(2)),
      cumulativeSavingsCents: runningCumulativeSavings,
      cumulativeSavingsYuan: Number((runningCumulativeSavings / 100).toFixed(2)),
      plannedSavingsYuan: Number((toNumberCents(c.plannedSavingsCents) / 100).toFixed(2)),
    }
  })

  // 6. 较上一工资周期分类消费同比（MoM）
  const prevCycleRow = await prisma.budgetCycle.findFirst({
    where: {
      userId: user.id,
      startDate: { lt: new Date(`${snapshot.cycle.startDate}T00:00:00Z`) },
    },
    orderBy: { startDate: 'desc' },
  })
  const prevCategorySpent = new Map<string, number>()
  if (prevCycleRow) {
    const prevTxs = await prisma.transaction.findMany({
      where: { userId: user.id, cycleId: prevCycleRow.id },
      select: { type: true, amountCents: true, categoryId: true },
    })
    for (const pt of prevTxs) {
      if (!pt.categoryId) continue
      const amt = toNumberCents(pt.amountCents)
      if (pt.type === 'EXPENSE') {
        prevCategorySpent.set(pt.categoryId, (prevCategorySpent.get(pt.categoryId) ?? 0) + amt)
      } else if (pt.type === 'REFUND') {
        prevCategorySpent.set(pt.categoryId, Math.max(0, (prevCategorySpent.get(pt.categoryId) ?? 0) - amt))
      }
    }
  }

  const categoryMoM = prevCycleRow
    ? snapshot.summary.categoryProgress
        .map((c) => {
          const prevCents = prevCategorySpent.get(c.categoryId) ?? 0
          const deltaCents = c.actualSpentCents - prevCents
          const deltaPercent =
            prevCents > 0 ? Math.round((deltaCents / prevCents) * 100) : c.actualSpentCents > 0 ? 100 : 0
          return {
            categoryId: c.categoryId,
            name: c.categoryName,
            color: c.categoryColor,
            currentCents: c.actualSpentCents,
            prevCents,
            deltaCents,
            deltaPercent,
          }
        })
        .filter((x) => x.currentCents > 0 || x.prevCents > 0)
        .sort((a, b) => Math.abs(b.deltaCents) - Math.abs(a.deltaCents))
    : []

  return NextResponse.json({
    cycle: snapshot.cycle,
    cycles: recentCycles.map(serializeCycle),
    summary: snapshot.summary,
    dailyTrend,
    categoryBreakdown,
    budgetUsage,
    cycleComparison,
    prevCycleLabel: prevCycleRow ? serializeCycle(prevCycleRow).displayRange : null,
    categoryMoM,
  })
}
