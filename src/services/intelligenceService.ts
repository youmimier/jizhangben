/**
 * 智能财务诊断引擎（纯本地、零延迟、100% 基于真实账单与账户数据）：
 * 1. 财务健康评分（0~100）：预算节奏 + 净结余率 + 现金安全垫 + 资产覆盖
 * 2. 异常大额雷达：自动识别高于同分类常规均值 2.2 倍以上的单笔异常支出
 * 3. 隐形订阅 / 周期消费自动发现：扫描近 90 天跨月重复消费商户，支持一键转为周期账单
 * 4. 工作日 vs 周末消费习惯对比 + 多账户支出分布
 */

import { db } from '@/db/db'
import { listAccountsWithBalances } from '@/services/accountService'
import { getCashBalance } from '@/services/budgetService'
import { addDays, currentMonthKey, daysInMonth, monthKeyOf, todayKey, weekdayOf } from '@/utils/date'
import { percent, sumCents } from '@/utils/money'
import type { DateKey, MonthKey, Transaction } from '@/types/models'

export interface HealthScoreReport {
  score: number
  grade: '优秀' | '良好' | '注意' | '待改善'
  tone: 'normal' | 'warning' | 'danger'
  savingsRatePercent: number
  /** 现有可用资金按近 30 天日均支出估算可支撑天数（无支出时为 null） */
  runwayDays: number | null
  summary: string
}

export interface AnomalyExpense {
  transactionId: string
  title: string
  categoryName: string
  amountCents: number
  categoryAvgCents: number
  ratio: number
  date: DateKey
}

export interface DetectedSubscription {
  key: string
  name: string
  categoryId: string
  categoryName: string
  amountCents: number
  monthsCount: number
  typicalDay: number
  lastDate: DateKey
}

export interface WeekdayVsWeekend {
  weekdayAvgCents: number
  weekendAvgCents: number
  weekdayTotalCents: number
  weekendTotalCents: number
  higherLabel: '周末' | '工作日' | '持平'
  ratioText: string
}

export interface AccountSpendShare {
  accountId: string
  name: string
  color: string
  amountCents: number
  sharePercent: number
}

export interface FinancialDiagnostics {
  month: MonthKey
  health: HealthScoreReport
  anomalies: AnomalyExpense[]
  subscriptions: DetectedSubscription[]
  rhythm: WeekdayVsWeekend
  accountShares: AccountSpendShare[]
}

export async function getFinancialDiagnostics(
  month: MonthKey = currentMonthKey(),
  today: DateKey = todayKey(),
): Promise<FinancialDiagnostics> {
  const ninetyDaysAgo = addDays(today, -90)
  const thirtyDaysAgo = addDays(today, -30)

  const [monthTx, recent90Tx, categories, accounts, budget, recurrences, cashCents] = await Promise.all([
    db.transactions.where('month').equals(month).toArray(),
    db.transactions.where('date').between(ninetyDaysAgo, today, true, true).toArray(),
    db.categories.toArray(),
    listAccountsWithBalances(),
    db.budgets.get(`budget-month-${month}`),
    db.recurrences.toArray(),
    getCashBalance(),
  ])

  const catMap = new Map(categories.map((c) => [c.id, c]))
  const accMap = new Map(accounts.map((a) => [a.id, a]))

  const monthExpenses = monthTx.filter((t) => t.type === 'expense')
  const monthIncomes = monthTx.filter((t) => t.type === 'income')
  const expenseCents = sumCents(monthExpenses.map((t) => t.amountCents))
  const incomeCents = sumCents(monthIncomes.map((t) => t.amountCents))

  /* ------------------------ 1. 财务健康评分 ------------------------ */
  const savingsRatePercent =
    incomeCents > 0 ? Math.round(((incomeCents - expenseCents) / incomeCents) * 100) : 0

  const last30Expenses = recent90Tx.filter((t) => t.type === 'expense' && t.date >= thirtyDaysAgo)
  const burn30Cents = sumCents(last30Expenses.map((t) => t.amountCents))
  const dailyBurnCents = burn30Cents > 0 ? Math.round(burn30Cents / 30) : 0
  const runwayDays = dailyBurnCents > 0 && cashCents > 0 ? Math.round(cashCents / dailyBurnCents) : null

  // 预算节奏分 (0~35)
  let budgetScore = 26
  const totalBudget = budget?.totalAmountCents ?? 0
  if (totalBudget > 0) {
    const usedRatio = expenseCents / totalBudget
    const totalDays = daysInMonth(month)
    const passed = month === monthKeyOf(today) ? Math.min(totalDays, Number(today.slice(8, 10)) || 1) : totalDays
    const timeRatio = passed / totalDays
    if (usedRatio > 1) budgetScore = Math.max(4, Math.round(18 - (usedRatio - 1) * 35))
    else if (usedRatio <= timeRatio + 0.08) budgetScore = 35
    else budgetScore = Math.max(12, Math.round(35 - (usedRatio - timeRatio) * 45))
  }

  // 净结余率分 (0~35)
  let savingsScore = 22
  if (incomeCents > 0) {
    if (savingsRatePercent >= 30) savingsScore = 35
    else if (savingsRatePercent >= 15) savingsScore = 28
    else if (savingsRatePercent >= 0) savingsScore = 20
    else savingsScore = Math.max(5, 18 + Math.round(savingsRatePercent / 5))
  } else if (expenseCents === 0) {
    savingsScore = 25
  }

  // 现金安全垫分 (0~30)
  let runwayScore = 18
  if (cashCents < 0) {
    runwayScore = 4
  } else if (runwayDays !== null) {
    if (runwayDays >= 90) runwayScore = 30
    else if (runwayDays >= 30) runwayScore = 24
    else if (runwayDays >= 14) runwayScore = 16
    else runwayScore = 10
  } else if (cashCents > 0) {
    runwayScore = 26
  }

  const score = Math.min(100, Math.max(10, budgetScore + savingsScore + runwayScore))
  const grade: HealthScoreReport['grade'] =
    score >= 82 ? '优秀' : score >= 65 ? '良好' : score >= 45 ? '注意' : '待改善'
  const tone: HealthScoreReport['tone'] =
    score >= 70 ? 'normal' : score >= 48 ? 'warning' : 'danger'

  const summaryParts: string[] = []
  if (incomeCents > 0) summaryParts.push(`本月结余率 ${savingsRatePercent}%`)
  if (runwayDays !== null) summaryParts.push(`可用资金约可覆盖 ${runwayDays} 天日常消费`)
  if (totalBudget > 0) summaryParts.push(`预算已用 ${percent(expenseCents, totalBudget)}%`)
  const summary = summaryParts.length ? summaryParts.join(' · ') : '继续记录收支，系统将自动生成财务健康诊断'

  /* ------------------------ 2. 异常大额消费雷达 ------------------------ */
  const catHistory = new Map<string, number[]>()
  for (const tx of recent90Tx) {
    if (tx.type !== 'expense' || !tx.categoryId) continue
    const arr = catHistory.get(tx.categoryId) ?? []
    arr.push(tx.amountCents)
    catHistory.set(tx.categoryId, arr)
  }

  const anomalies: AnomalyExpense[] = []
  for (const tx of monthExpenses) {
    if (!tx.categoryId || tx.amountCents < 10000) continue // 低于 100 元不报异常，减少打扰
    const hist = catHistory.get(tx.categoryId) ?? []
    if (hist.length < 3) continue
    const others = hist.filter((v) => v !== tx.amountCents)
    const pool = others.length >= 2 ? others : hist
    const avg = Math.round(sumCents(pool) / pool.length)
    if (avg > 0 && tx.amountCents >= avg * 2.2) {
      const cat = catMap.get(tx.categoryId)
      anomalies.push({
        transactionId: tx.id,
        title: tx.note || cat?.name || '大额消费',
        categoryName: cat?.name ?? '未分类',
        amountCents: tx.amountCents,
        categoryAvgCents: avg,
        ratio: Math.round((tx.amountCents / avg) * 10) / 10,
        date: tx.date,
      })
    }
  }
  anomalies.sort((a, b) => b.amountCents - a.amountCents)

  /* ------------------------ 3. 隐形订阅 / 重复消费发现 ------------------------ */
  const existingRecNotes = new Set(
    recurrences
      .filter((r) => r.enabled)
      .flatMap((r) => [r.note.trim().toLowerCase(), r.name.trim().toLowerCase()])
      .filter(Boolean),
  )
  const merchantGroups = new Map<string, Transaction[]>()
  for (const tx of recent90Tx) {
    if (tx.type !== 'expense' || !tx.categoryId) continue
    const clean = tx.note.trim().toLowerCase()
    if (clean.length < 2 || clean.startsWith('演示')) continue
    if (existingRecNotes.has(clean)) continue
    const list = merchantGroups.get(clean) ?? []
    list.push(tx)
    merchantGroups.set(clean, list)
  }

  const subscriptions: DetectedSubscription[] = []
  for (const [key, txs] of merchantGroups.entries()) {
    const distinctMonths = new Set(txs.map((t) => t.month))
    if (distinctMonths.size < 2) continue
    // 检查金额是否近似固定（最大与最小差值在 25% 以内，符合订阅/房租/话费特征）
    const amounts = txs.map((t) => t.amountCents)
    const minAmt = Math.min(...amounts)
    const maxAmt = Math.max(...amounts)
    if (minAmt <= 0 || maxAmt > minAmt * 1.25) continue

    const sortedByDate = [...txs].sort((a, b) => (a.date < b.date ? 1 : -1))
    const latest = sortedByDate[0]
    const avgAmount = Math.round(sumCents(amounts) / amounts.length)
    const avgDay = Math.max(
      1,
      Math.min(28, Math.round(txs.reduce((s, t) => s + (Number(t.date.slice(8, 10)) || 1), 0) / txs.length)),
    )
    subscriptions.push({
      key,
      name: latest.note.trim(),
      categoryId: latest.categoryId!,
      categoryName: catMap.get(latest.categoryId!)?.name ?? '未分类',
      amountCents: avgAmount,
      monthsCount: distinctMonths.size,
      typicalDay: avgDay,
      lastDate: latest.date,
    })
  }
  subscriptions.sort((a, b) => b.amountCents - a.amountCents)

  /* ------------------------ 4. 工作日 vs 周末消费节奏 ------------------------ */
  const weekdayDays = new Set<string>()
  const weekendDays = new Set<string>()
  let weekdayTotalCents = 0
  let weekendTotalCents = 0

  for (const tx of monthExpenses) {
    const wd = weekdayOf(tx.date)
    if (wd >= 6) {
      weekendTotalCents += tx.amountCents
      weekendDays.add(tx.date)
    } else {
      weekdayTotalCents += tx.amountCents
      weekdayDays.add(tx.date)
    }
  }
  const weekdayAvgCents = weekdayDays.size > 0 ? Math.round(weekdayTotalCents / weekdayDays.size) : 0
  const weekendAvgCents = weekendDays.size > 0 ? Math.round(weekendTotalCents / weekendDays.size) : 0

  let higherLabel: WeekdayVsWeekend['higherLabel'] = '持平'
  let ratioText = '数据积累中'
  if (weekdayAvgCents > 0 && weekendAvgCents > 0) {
    if (weekendAvgCents > weekdayAvgCents * 1.1) {
      higherLabel = '周末'
      ratioText = `周末日均是工作日的 ${(weekendAvgCents / weekdayAvgCents).toFixed(1)} 倍`
    } else if (weekdayAvgCents > weekendAvgCents * 1.1) {
      higherLabel = '工作日'
      ratioText = `工作日日均是周末的 ${(weekdayAvgCents / weekendAvgCents).toFixed(1)} 倍`
    } else {
      higherLabel = '持平'
      ratioText = '工作日与周末日均消费基本持平'
    }
  } else if (weekendAvgCents > 0) {
    higherLabel = '周末'
    ratioText = '本月支出集中在周末'
  } else if (weekdayAvgCents > 0) {
    higherLabel = '工作日'
    ratioText = '本月支出集中在工作日'
  }

  /* ------------------------ 5. 多账户支出分布 ------------------------ */
  const byAcc = new Map<string, number>()
  for (const tx of monthExpenses) {
    const id = tx.accountId || 'account-default'
    byAcc.set(id, (byAcc.get(id) ?? 0) + tx.amountCents)
  }
  const accountShares: AccountSpendShare[] = [...byAcc.entries()]
    .map(([accountId, amountCents]) => {
      const acc = accMap.get(accountId)
      return {
        accountId,
        name: acc?.name ?? '默认账户',
        color: acc?.color ?? '#00A86B',
        amountCents,
        sharePercent: percent(amountCents, expenseCents),
      }
    })
    .sort((a, b) => b.amountCents - a.amountCents)

  return {
    month,
    health: {
      score,
      grade,
      tone,
      savingsRatePercent,
      runwayDays,
      summary,
    },
    anomalies: anomalies.slice(0, 3),
    subscriptions: subscriptions.slice(0, 4),
    rhythm: {
      weekdayAvgCents,
      weekendAvgCents,
      weekdayTotalCents,
      weekendTotalCents,
      higherLabel,
      ratioText,
    },
    accountShares,
  }
}
