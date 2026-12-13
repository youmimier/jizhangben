/**
 * 数据自检：只读检查 + 两类确定性修复。
 *
 * 检查项对应「数据一致性」约定：
 * - 账单 month 必须等于 date 的前 7 位
 * - 计划确认必须和真实账单双向对上（sourcePlanId / confirmedTransactionId）
 * - 储蓄目标余额必须等于流水聚合
 * - 已确认的待存入必须有对应流水
 * - 分类预算 / 账单引用的分类必须存在
 * - 结余报告的 retained = 结余 − 转存合计
 *
 * 修复只做「能由数据本身唯一确定」的事：月份字段重算、储蓄余额重算。
 */

import { db } from '@/db/db'
import { monthKeyOf } from '@/utils/date'
import { sumCents } from '@/utils/money'
import { toPlain } from '@/utils/plain'
import type { SavingsGoal } from '@/types/models'

export interface ConsistencyIssue {
  code: string
  level: 'error' | 'warn'
  title: string
  detail: string
  count: number
  fixable: boolean
}

export async function runConsistencyCheck(): Promise<ConsistencyIssue[]> {
  const [transactions, plans, goals, records, pendings, categories, categoryBudgets, budgets, closings] =
    await Promise.all([
      db.transactions.toArray(),
      db.plannedTransactions.toArray(),
      db.savingsGoals.toArray(),
      db.savingsRecords.toArray(),
      db.savingsPending.toArray(),
      db.categories.toArray(),
      db.categoryBudgets.toArray(),
      db.budgets.toArray(),
      db.monthClosings.toArray(),
    ])

  const issues: ConsistencyIssue[] = []
  const categoryIds = new Set(categories.map((c) => c.id))
  const transactionMap = new Map(transactions.map((t) => [t.id, t]))
  const planMap = new Map(plans.map((p) => [p.id, p]))
  const recordIds = new Set(records.map((r) => r.id))

  /* 账单月份与日期不一致 */
  const badMonth = transactions.filter((t) => t.month !== monthKeyOf(t.date))
  if (badMonth.length) {
    issues.push({
      code: 'transaction_month',
      level: 'error',
      title: '账单月份与日期不一致',
      detail: `有 ${badMonth.length} 笔账单的 month 字段和日期对不上，会导致按月统计错位。`,
      count: badMonth.length,
      fixable: true,
    })
  }

  /* 金额非法 */
  const badAmount = transactions.filter((t) => !Number.isInteger(t.amountCents) || t.amountCents <= 0)
  if (badAmount.length) {
    issues.push({
      code: 'transaction_amount',
      level: 'error',
      title: '账单金额异常',
      detail: `有 ${badAmount.length} 笔账单金额不是正整数分，需要人工核对。`,
      count: badAmount.length,
      fixable: false,
    })
  }

  /* 分类引用缺失 */
  const orphanTx = transactions.filter((t) => t.categoryId && !categoryIds.has(t.categoryId))
  const orphanPlan = plans.filter((p) => !categoryIds.has(p.categoryId))
  const orphanBudget = categoryBudgets.filter((b) => !categoryIds.has(b.categoryId))
  if (orphanTx.length + orphanPlan.length + orphanBudget.length > 0) {
    issues.push({
      code: 'category_ref',
      level: 'warn',
      title: '存在引用了已不存在分类的记录',
      detail: `账单 ${orphanTx.length} 笔、计划 ${orphanPlan.length} 条、分类预算 ${orphanBudget.length} 条。通常来自导入了不完整的备份。`,
      count: orphanTx.length + orphanPlan.length + orphanBudget.length,
      fixable: false,
    })
  }

  /* 计划与账单的确认关系 */
  const brokenConfirmedPlans = plans.filter((p) => {
    if (p.status !== 'confirmed') return false
    if (!p.confirmedTransactionId) return true
    const tx = transactionMap.get(p.confirmedTransactionId)
    return !tx || tx.sourcePlanId !== p.id
  })
  if (brokenConfirmedPlans.length) {
    issues.push({
      code: 'plan_link',
      level: 'error',
      title: '已确认计划与账单对不上',
      detail: `有 ${brokenConfirmedPlans.length} 条已确认计划找不到对应账单，或账单没有回指该计划。`,
      count: brokenConfirmedPlans.length,
      fixable: false,
    })
  }

  const orphanSourceTx = transactions.filter((t) => {
    if (!t.sourcePlanId) return false
    const plan = planMap.get(t.sourcePlanId)
    return !plan || plan.status !== 'confirmed' || plan.confirmedTransactionId !== t.id
  })
  if (orphanSourceTx.length) {
    issues.push({
      code: 'transaction_source',
      level: 'error',
      title: '账单引用的计划状态不一致',
      detail: `有 ${orphanSourceTx.length} 笔账单标记为来自计划支出，但对应计划不是已确认状态。`,
      count: orphanSourceTx.length,
      fixable: false,
    })
  }

  /* 储蓄目标余额与流水 */
  const deposits = new Map<string, number>()
  for (const record of records) {
    const delta = record.type === 'deposit' ? record.amountCents : -record.amountCents
    deposits.set(record.goalId, (deposits.get(record.goalId) ?? 0) + delta)
  }
  const badGoals = goals.filter((g) => (deposits.get(g.id) ?? 0) !== g.currentAmountCents)
  if (badGoals.length) {
    issues.push({
      code: 'savings_balance',
      level: 'error',
      title: '储蓄目标余额与流水不一致',
      detail: `有 ${badGoals.length} 个目标的余额不等于其存取流水合计，可能是导入中断或历史版本遗留。`,
      count: badGoals.length,
      fixable: true,
    })
  }

  /* 已确认的待存入缺流水 */
  const badPending = pendings.filter(
    (p) => p.status === 'confirmed' && (!p.recordId || !recordIds.has(p.recordId)),
  )
  if (badPending.length) {
    issues.push({
      code: 'savings_pending',
      level: 'error',
      title: '已确认存钱计划缺少流水',
      detail: `有 ${badPending.length} 条已确认存入找不到对应储蓄流水。`,
      count: badPending.length,
      fixable: false,
    })
  }

  /* 分类预算超过月预算（提示，不算错误） */
  const monthlyByMonth = new Map(budgets.filter((b) => b.periodType === 'monthly').map((b) => [b.month, b.totalAmountCents]))
  const categoryTotals = new Map<string, number>()
  for (const row of categoryBudgets) {
    categoryTotals.set(row.month, (categoryTotals.get(row.month) ?? 0) + row.amountCents)
  }
  const oversubscribed = [...categoryTotals.entries()].filter(
    ([month, total]) => total > (monthlyByMonth.get(month) ?? 0) && (monthlyByMonth.get(month) ?? 0) > 0,
  )
  if (oversubscribed.length) {
    issues.push({
      code: 'category_over',
      level: 'warn',
      title: '分类预算合计超过月预算',
      detail: `${oversubscribed.map(([m]) => m).join('、')} 的分类预算合计大于月预算。这是允许的，但建议核对。`,
      count: oversubscribed.length,
      fixable: false,
    })
  }

  /* 结余报告金额自洽 */
  const badClosings = closings.filter((c) => {
    const allocated = sumCents(c.allocations.map((a) => a.amountCents))
    return c.retainedCents !== c.surplusCents - allocated
  })
  if (badClosings.length) {
    issues.push({
      code: 'closing_amount',
      level: 'error',
      title: '结余报告金额不自洽',
      detail: `有 ${badClosings.length} 份报告的「保留金额」不等于结余减转存合计。`,
      count: badClosings.length,
      fixable: false,
    })
  }

  return issues
}

export interface RepairResult {
  transactionMonths: number
  savingsGoals: number
}

/** 修复能由数据唯一确定的问题：账单月份重算、储蓄余额按流水重算 */
export async function repairConsistency(): Promise<RepairResult> {
  const [transactions, goals, records] = await Promise.all([
    db.transactions.toArray(),
    db.savingsGoals.toArray(),
    db.savingsRecords.toArray(),
  ])

  const badMonths = transactions.filter((t) => t.month !== monthKeyOf(t.date))
  if (badMonths.length) {
    await db.transactions.bulkPut(
      toPlain(badMonths.map((t) => ({ ...t, month: monthKeyOf(t.date), updatedAt: new Date().toISOString() }))),
    )
  }

  const totals = new Map<string, number>()
  for (const record of records) {
    const delta = record.type === 'deposit' ? record.amountCents : -record.amountCents
    totals.set(record.goalId, (totals.get(record.goalId) ?? 0) + delta)
  }
  const stamp = new Date().toISOString()
  const fixedGoals: SavingsGoal[] = goals
    .map((goal): SavingsGoal | null => {
      const expected = Math.max(totals.get(goal.id) ?? 0, 0)
      if (expected === goal.currentAmountCents) return null
      return {
        ...goal,
        currentAmountCents: expected,
        status:
          goal.status === 'archived'
            ? 'archived'
            : expected >= goal.targetAmountCents
              ? 'achieved'
              : 'active',
        updatedAt: stamp,
      }
    })
    .filter((goal): goal is SavingsGoal => goal !== null)

  if (fixedGoals.length) {
    await db.savingsGoals.bulkPut(toPlain(fixedGoals))
  }

  return { transactionMonths: badMonths.length, savingsGoals: fixedGoals.length }
}
