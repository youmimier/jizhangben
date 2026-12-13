/**
 * 演示数据：明确标记、可一键清除。
 *
 * 约束（需求允许演示数据，但要求可识别、可清空）：
 * - 所有演示记录 id 以 `demo-` 开头，备注带「演示」前缀；
 * - meta 里记录 demoLoadedAt，首页会显示提示条；
 * - 只写入账单、计划支出、储蓄目标与流水，**不碰预算**（预算 id 是确定性月份 id，
 *   写入会覆盖用户真实预算，风险不值得）；
 * - 清除只删 `demo-` 前缀记录，真实数据一条不动。
 */

import { db } from '@/db/db'
import { META_DEMO_LOADED } from '@/db/seed'
import { addMonths, addDays, currentMonthKey, monthRange, todayKey } from '@/utils/date'
import { toPlain } from '@/utils/plain'
import type {
  MetaRecord,
  MonthKey,
  PlannedTransaction,
  SavingsGoal,
  SavingsRecord,
  Transaction,
} from '@/types/models'

const nowIso = () => new Date().toISOString()

function dateInMonth(month: MonthKey, day: number): string {
  const { days } = monthRange(month)
  const safeDay = Math.min(Math.max(day, 1), days)
  return `${month}-${String(safeDay).padStart(2, '0')}`
}

function buildTransactions(): Transaction[] {
  const month = currentMonthKey()
  const prevMonth = addMonths(month, -1)
  const stamp = nowIso()
  let index = 0
  const rows: Array<Omit<Transaction, 'id' | 'sourcePlanId' | 'createdAt' | 'updatedAt' | 'accountId' | 'budgetImpact'>> = [
    { type: 'income', amountCents: 800000, categoryId: 'category-19', date: dateInMonth(month, 5), month, note: '演示 · 本月工资' },
    { type: 'expense', amountCents: 3250, categoryId: 'category-1', date: dateInMonth(month, 6), month, note: '演示 · 午饭', time: '12:20' },
    { type: 'expense', amountCents: 12900, categoryId: 'category-12', date: dateInMonth(month, 9), month, note: '演示 · 日用品', time: null },
    { type: 'expense', amountCents: 6800, categoryId: 'category-1', date: dateInMonth(month, 12), month, note: '演示 · 朋友聚餐', time: null },
    { type: 'expense', amountCents: 2500, categoryId: 'category-8', date: dateInMonth(month, 15), month, note: '演示 · 电影票', time: null },
    { type: 'expense', amountCents: 8000, categoryId: 'category-2', date: dateInMonth(month, 18), month, note: '演示 · 打车', time: null },
    { type: 'expense', amountCents: 19900, categoryId: 'category-15', date: dateInMonth(month, 21), month, note: '演示 · 耳机', time: null },
    { type: 'income', amountCents: 800000, categoryId: 'category-19', date: dateInMonth(prevMonth, 5), month: prevMonth, note: '演示 · 上月工资' },
    { type: 'expense', amountCents: 120000, categoryId: 'category-1', date: dateInMonth(prevMonth, 8), month: prevMonth, note: '演示 · 上月餐饮' },
    { type: 'expense', amountCents: 50000, categoryId: 'category-12', date: dateInMonth(prevMonth, 14), month: prevMonth, note: '演示 · 上月购物' },
  ]

  return rows.map((row) => {
    index += 1
    return {
      ...row,
      id: `demo-tx-${index}`,
      type: row.type,
      budgetImpact: row.type === 'expense',
      accountId: 'account-default',
      sourcePlanId: null,
      createdAt: stamp,
      updatedAt: stamp,
    }
  })
}

export async function isDemoLoaded(): Promise<boolean> {
  return Boolean(await db.meta.get(META_DEMO_LOADED))
}

export async function loadDemoData(): Promise<void> {
  if (await isDemoLoaded()) return

  const stamp = nowIso()
  const transactions = buildTransactions()

  const plan: PlannedTransaction = {
    id: 'demo-plan-1',
    type: 'expense',
    amountCents: 30000,
    categoryId: 'category-13',
    plannedDate: todayKey(),
    month: todayKey().slice(0, 7),
    note: '演示 · 计划买外套',
    status: 'pending',
    recurrenceId: null,
    confirmedTransactionId: null,
    confirmedAt: null,
    createdAt: stamp,
    updatedAt: stamp,
  }

  const goalId = 'demo-goal-1'
  const goal: SavingsGoal = {
    id: goalId,
    name: '旅行基金（演示）',
    targetAmountCents: 1000000,
    currentAmountCents: 100000,
    targetDate: null,
    description: '演示用目标，可在设置中一键清除',
    status: 'active',
    color: '#729B83',
    createdAt: stamp,
    updatedAt: stamp,
  }

  const deposit: SavingsRecord = {
    id: 'demo-savings-1',
    goalId,
    type: 'deposit',
    amountCents: 100000,
    date: addDays(todayKey(), -3),
    month: addDays(todayKey(), -3).slice(0, 7),
    note: '演示 · 旅行基金存入',
    sourcePlanId: null,
    monthClosingId: null,
    createdAt: stamp,
  }

  await db.transaction(
    'rw',
    [db.transactions, db.plannedTransactions, db.savingsGoals, db.savingsRecords, db.meta],
    async () => {
      await db.transactions.bulkPut(toPlain(transactions))
      await db.plannedTransactions.put(toPlain(plan))
      await db.savingsGoals.put(toPlain(goal))
      await db.savingsRecords.put(toPlain(deposit))
      const meta: MetaRecord = { key: META_DEMO_LOADED, value: stamp, updatedAt: stamp }
      await db.meta.put(meta)
    },
  )
}

export async function clearDemoData(): Promise<void> {
  await db.transaction(
    'rw',
    [db.transactions, db.plannedTransactions, db.savingsGoals, db.savingsRecords, db.savingsPending, db.meta],
    async () => {
      const demoTransactions = await db.transactions.toArray()
      await db.transactions.bulkDelete(demoTransactions.filter((t) => t.id.startsWith('demo-')).map((t) => t.id))

      const demoPlans = await db.plannedTransactions.toArray()
      await db.plannedTransactions.bulkDelete(demoPlans.filter((p) => p.id.startsWith('demo-')).map((p) => p.id))

      const demoGoals = await db.savingsGoals.toArray()
      await db.savingsGoals.bulkDelete(demoGoals.filter((g) => g.id.startsWith('demo-')).map((g) => g.id))

      const demoRecords = await db.savingsRecords.toArray()
      await db.savingsRecords.bulkDelete(demoRecords.filter((r) => r.id.startsWith('demo-')).map((r) => r.id))

      const demoPending = await db.savingsPending.toArray()
      await db.savingsPending.bulkDelete(demoPending.filter((p) => p.id.startsWith('demo-')).map((p) => p.id))

      await db.meta.delete(META_DEMO_LOADED)
    },
  )
}
