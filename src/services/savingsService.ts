/**
 * 储蓄：目标、存取、固定储蓄计划、月底结余转存。
 *
 * 铁律：
 * - 储蓄是资金在「可用资金」和「储蓄目标」之间的转移，不是消费也不是收入。
 *   所有统计只读 transactions，自然就不会把储蓄算成消费/收入。
 * - 存入前必须检查可用资金，取出金额不能超过目标余额。
 * - 固定储蓄计划 / 月底结余只生成「待确认」，用户确认后才写流水并更新余额。
 * - 同一个月的结余只能转存一次（monthClosings.status = confirmed）。
 */

import { db } from '@/db/db'
import { monthClosingId, newId } from '@/db/ids'
import { addMonthClamped, monthKeyOf, todayKey } from '@/utils/date'
import { sumCents } from '@/utils/money'
import { toPlain } from '@/utils/plain'
import { isValidDateKey } from '@/utils/validation'
import { getCashBalance, getMonthExpenseCents, getMonthlyBudget } from './budgetService'
import type {
  DateKey,
  MonthClosing,
  MonthClosingAllocation,
  MonthKey,
  SavingsGoal,
  SavingsPendingDeposit,
  SavingsPlan,
  SavingsRecord,
} from '@/types/models'

const nowIso = () => new Date().toISOString()

function positiveCents(value: number): number {
  const amount = Math.round(value)
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('金额必须大于 0')
  if (!Number.isInteger(amount)) throw new Error('金额最多两位小数')
  return amount
}

/* ----------------------------- 目标 ----------------------------- */

export interface SavingsGoalInput {
  name: string
  targetAmountCents: number
  targetDate?: DateKey | null
  description?: string
  color?: string
}

export async function listGoals(includeArchived = false): Promise<SavingsGoal[]> {
  const rows = await db.savingsGoals.toArray()
  return rows
    .filter((g) => includeArchived || g.status !== 'archived')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export async function createSavingsGoal(input: SavingsGoalInput): Promise<SavingsGoal> {
  const name = input.name.trim()
  if (!name) throw new Error('请填写目标名称')
  if (name.length > 16) throw new Error('目标名称最多 16 个字')
  const target = positiveCents(input.targetAmountCents)
  if (input.targetDate && !isValidDateKey(input.targetDate)) throw new Error('目标日期不正确')

  const stamp = nowIso()
  const record: SavingsGoal = {
    id: newId(),
    name,
    targetAmountCents: target,
    currentAmountCents: 0,
    targetDate: input.targetDate ?? null,
    description: (input.description ?? '').trim(),
    status: 'active',
    color: input.color ?? '#729B83',
    createdAt: stamp,
    updatedAt: stamp,
  }
  await db.savingsGoals.add(toPlain(record))
  return record
}

export async function updateSavingsGoal(id: string, input: SavingsGoalInput): Promise<SavingsGoal> {
  const existing = await db.savingsGoals.get(id)
  if (!existing) throw new Error('储蓄目标不存在')
  const name = input.name.trim()
  if (!name) throw new Error('请填写目标名称')
  const target = positiveCents(input.targetAmountCents)

  const next: SavingsGoal = {
    ...existing,
    name,
    targetAmountCents: target,
    targetDate: input.targetDate ?? null,
    description: (input.description ?? '').trim(),
    color: input.color ?? existing.color,
    status:
      existing.status === 'archived'
        ? 'archived'
        : existing.currentAmountCents >= target
          ? 'achieved'
          : 'active',
    updatedAt: nowIso(),
  }
  await db.savingsGoals.put(toPlain(next))
  return next
}

export async function archiveSavingsGoal(id: string): Promise<void> {
  const existing = await db.savingsGoals.get(id)
  if (!existing) throw new Error('储蓄目标不存在')
  if (existing.currentAmountCents > 0) throw new Error('目标里还有余额，请先取出后再归档')
  await db.savingsGoals.put(toPlain({ ...existing, status: 'archived', updatedAt: nowIso() }))
}

/* ----------------------------- 存取 ----------------------------- */

function buildRecord(params: {
  goalId: string
  type: 'deposit' | 'withdrawal'
  amountCents: number
  date: DateKey
  note: string
  sourcePlanId?: string | null
  monthClosingId?: string | null
}): SavingsRecord {
  return {
    id: newId(),
    goalId: params.goalId,
    type: params.type,
    amountCents: params.amountCents,
    date: params.date,
    month: monthKeyOf(params.date),
    note: params.note,
    sourcePlanId: params.sourcePlanId ?? null,
    monthClosingId: params.monthClosingId ?? null,
    createdAt: nowIso(),
  }
}

function nextGoalAmount(goal: SavingsGoal, delta: number): { currentAmountCents: number; status: SavingsGoal['status'] } {
  const current = Math.max(goal.currentAmountCents + delta, 0)
  return {
    currentAmountCents: current,
    status: goal.status === 'archived' ? 'archived' : current >= goal.targetAmountCents ? 'achieved' : 'active',
  }
}

export interface DepositOptions {
  note?: string
  date?: DateKey
  sourcePlanId?: string | null
  monthClosingId?: string | null
}

export async function depositToGoal(goalId: string, amountCents: number, options: DepositOptions = {}): Promise<SavingsRecord> {
  const amount = positiveCents(amountCents)
  const goal = await db.savingsGoals.get(goalId)
  if (!goal) throw new Error('储蓄目标不存在')
  if (goal.status === 'archived') throw new Error('已归档的目标不能再存入')
  const date = options.date ?? todayKey()
  if (!isValidDateKey(date)) throw new Error('日期不正确')

  const cash = await getCashBalance()
  if (cash < amount) {
    throw new Error(`可用资金不足：当前可用 ${(cash / 100).toFixed(2)} 元，无法存入 ${(amount / 100).toFixed(2)} 元`)
  }

  const record = buildRecord({
    goalId,
    type: 'deposit',
    amountCents: amount,
    date,
    note: (options.note ?? '').trim(),
    sourcePlanId: options.sourcePlanId ?? null,
    monthClosingId: options.monthClosingId ?? null,
  })
  const next = nextGoalAmount(goal, amount)

  await db.transaction('rw', [db.savingsRecords, db.savingsGoals], async () => {
    await db.savingsRecords.add(toPlain(record))
    await db.savingsGoals.put(
      toPlain({ ...goal, ...next, updatedAt: nowIso() }),
    )
  })
  return record
}

export async function withdrawFromGoal(goalId: string, amountCents: number, note: string): Promise<SavingsRecord> {
  const amount = positiveCents(amountCents)
  const reason = note.trim()
  if (!reason) throw new Error('取出资金需要填写原因')
  const goal = await db.savingsGoals.get(goalId)
  if (!goal) throw new Error('储蓄目标不存在')
  if (goal.status === 'archived') throw new Error('已归档的目标不能取出')
  if (amount > goal.currentAmountCents) throw new Error('取出金额超过该目标当前余额')

  const record = buildRecord({
    goalId,
    type: 'withdrawal',
    amountCents: amount,
    date: todayKey(),
    note: reason,
  })
  const next = nextGoalAmount(goal, -amount)

  await db.transaction('rw', [db.savingsRecords, db.savingsGoals], async () => {
    await db.savingsRecords.add(toPlain(record))
    await db.savingsGoals.put(toPlain({ ...goal, ...next, updatedAt: nowIso() }))
  })
  return record
}

export async function listSavingsRecords(params: { goalId?: string; month?: MonthKey; limit?: number } = {}): Promise<SavingsRecord[]> {
  let rows: SavingsRecord[]
  if (params.goalId) rows = await db.savingsRecords.where('goalId').equals(params.goalId).toArray()
  else if (params.month) rows = await db.savingsRecords.where('month').equals(params.month).toArray()
  else rows = await db.savingsRecords.toArray()
  rows.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1
    return a.createdAt < b.createdAt ? 1 : -1
  })
  return params.limit ? rows.slice(0, params.limit) : rows
}

/* ----------------------------- 总览 ----------------------------- */

export interface SavingsOverview {
  totalCents: number
  monthDepositCents: number
  monthWithdrawCents: number
  goalCount: number
  achievedCount: number
  /** 0~1 */
  completionRate: number
  pendingDepositCount: number
}

export async function getSavingsOverview(month: MonthKey): Promise<SavingsOverview> {
  const [goals, records, pending] = await Promise.all([
    db.savingsGoals.toArray(),
    db.savingsRecords.where('month').equals(month).toArray(),
    db.savingsPending.where('status').equals('pending').count(),
  ])
  const active = goals.filter((g) => g.status !== 'archived')
  const totalCents = sumCents(active.map((g) => g.currentAmountCents))
  const targetCents = sumCents(active.map((g) => g.targetAmountCents))
  return {
    totalCents,
    monthDepositCents: sumCents(records.filter((r) => r.type === 'deposit').map((r) => r.amountCents)),
    monthWithdrawCents: sumCents(records.filter((r) => r.type === 'withdrawal').map((r) => r.amountCents)),
    goalCount: active.length,
    achievedCount: active.filter((g) => g.currentAmountCents >= g.targetAmountCents).length,
    completionRate: targetCents > 0 ? Math.min(totalCents / targetCents, 1) : 0,
    pendingDepositCount: pending,
  }
}

/* ----------------------------- 固定储蓄计划 ----------------------------- */

export interface SavingsPlanInput {
  goalId: string
  monthlyAmountCents: number
  dayOfMonth: number
  startDate: DateKey
  endDate?: DateKey | null
}

function normalizePlan(input: SavingsPlanInput): SavingsPlanInput {
  const amount = positiveCents(input.monthlyAmountCents)
  if (!isValidDateKey(input.startDate)) throw new Error('开始日期不正确')
  if (input.endDate && (!isValidDateKey(input.endDate) || input.endDate < input.startDate)) {
    throw new Error('结束日期不正确')
  }
  const day = Math.min(Math.max(Math.round(input.dayOfMonth), 1), 31)
  return { ...input, monthlyAmountCents: amount, dayOfMonth: day }
}

/** 计算 >= startDate 的第一次存入日期 */
function firstDueDate(startDate: DateKey, dayOfMonth: number): DateKey {
  const thisMonth = clampDay(startDate, dayOfMonth)
  return thisMonth >= startDate ? thisMonth : clampDay(addMonthClamped(startDate, 1), dayOfMonth)
}

function clampDay(date: DateKey, dayOfMonth: number): DateKey {
  const month = monthKeyOf(date)
  const [y, m] = month.split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  return `${month}-${String(Math.min(dayOfMonth, last)).padStart(2, '0')}`
}

export async function createSavingsPlan(input: SavingsPlanInput): Promise<SavingsPlan> {
  const clean = normalizePlan(input)
  const goal = await db.savingsGoals.get(clean.goalId)
  if (!goal) throw new Error('储蓄目标不存在')
  if (goal.status === 'archived') throw new Error('已归档的目标不能设置储蓄计划')

  const stamp = nowIso()
  const record: SavingsPlan = {
    id: newId(),
    goalId: clean.goalId,
    monthlyAmountCents: clean.monthlyAmountCents,
    dayOfMonth: clean.dayOfMonth,
    startDate: clean.startDate,
    endDate: clean.endDate ?? null,
    enabled: true,
    nextDate: firstDueDate(clean.startDate, clean.dayOfMonth),
    createdAt: stamp,
    updatedAt: stamp,
  }
  await db.savingsPlans.add(toPlain(record))
  return record
}

export async function updateSavingsPlan(id: string, input: SavingsPlanInput): Promise<SavingsPlan> {
  const existing = await db.savingsPlans.get(id)
  if (!existing) throw new Error('储蓄计划不存在')
  const clean = normalizePlan(input)
  const goal = await db.savingsGoals.get(clean.goalId)
  if (!goal) throw new Error('储蓄目标不存在')

  const next: SavingsPlan = {
    ...existing,
    goalId: clean.goalId,
    monthlyAmountCents: clean.monthlyAmountCents,
    dayOfMonth: clean.dayOfMonth,
    startDate: clean.startDate,
    endDate: clean.endDate ?? null,
    nextDate: existing.nextDate < todayKey() ? todayKey() : existing.nextDate,
    updatedAt: nowIso(),
  }
  await db.savingsPlans.put(toPlain(next))
  return next
}

export async function setSavingsPlanEnabled(id: string, enabled: boolean): Promise<void> {
  const existing = await db.savingsPlans.get(id)
  if (!existing) throw new Error('储蓄计划不存在')
  await db.savingsPlans.put(toPlain({ ...existing, enabled, updatedAt: nowIso() }))
}

export async function deleteSavingsPlan(id: string): Promise<void> {
  await db.transaction('rw', [db.savingsPlans, db.savingsPending], async () => {
    const pendings = await db.savingsPending.where('planId').equals(id).toArray()
    if (pendings.length) {
      await db.savingsPending.bulkPut(
        toPlain(pendings.map((p) => ({ ...p, planId: null }))),
      )
    }
    await db.savingsPlans.delete(id)
  })
}

export async function listSavingsPlans(): Promise<SavingsPlan[]> {
  const rows = await db.savingsPlans.toArray()
  return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

/**
 * 生成到期的待确认存入。同一计划同一天只生成一条，重复调用不会重复。
 */
export async function generateDueSavingsDeposits(today = todayKey()): Promise<number> {
  const plans = (await db.savingsPlans.toArray()).filter((p) => p.enabled)
  let created = 0

  for (const plan of plans) {
    const existingRows = await db.savingsPending.where('planId').equals(plan.id).toArray()
    const existingDates = new Set(existingRows.map((p) => p.dueDate))
    const rows: SavingsPendingDeposit[] = []
    let cursor = plan.nextDate
    let guard = 0

    while (cursor <= today && guard < 36) {
      if (plan.endDate && cursor > plan.endDate) break
      if (!existingDates.has(cursor)) {
        rows.push({
          id: newId(),
          planId: plan.id,
          goalId: plan.goalId,
          amountCents: plan.monthlyAmountCents,
          dueDate: cursor,
          month: monthKeyOf(cursor),
          status: 'pending',
          recordId: null,
          note: '固定储蓄计划',
          createdAt: nowIso(),
          confirmedAt: null,
        })
      }
      cursor = clampDay(addMonthClamped(cursor, 1), plan.dayOfMonth)
      guard += 1
    }

    const expired = Boolean(plan.endDate && cursor > plan.endDate)
    if (rows.length || cursor !== plan.nextDate || expired) {
      await db.transaction('rw', [db.savingsPending, db.savingsPlans], async () => {
        if (rows.length) await db.savingsPending.bulkPut(toPlain(rows))
        await db.savingsPlans.put(
          toPlain({ ...plan, nextDate: cursor, enabled: expired ? false : plan.enabled, updatedAt: nowIso() }),
        )
      })
      created += rows.length
    }
  }

  return created
}

export async function listPendingDeposits(): Promise<SavingsPendingDeposit[]> {
  const rows = await db.savingsPending.where('status').equals('pending').toArray()
  return rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate))
}

/** 确认存入：幂等；资金不足时拒绝 */
export async function confirmPendingDeposit(id: string, options: { amountCents?: number; date?: DateKey } = {}): Promise<SavingsRecord> {
  const pending = await db.savingsPending.get(id)
  if (!pending) throw new Error('待确认存入不存在')
  if (pending.status === 'confirmed' && pending.recordId) {
    const existing = await db.savingsRecords.get(pending.recordId)
    if (existing) return existing
  }
  if (pending.status === 'skipped') throw new Error('已跳过的存入不能确认')

  const amount = positiveCents(options.amountCents ?? pending.amountCents)
  const goal = await db.savingsGoals.get(pending.goalId)
  if (!goal) throw new Error('储蓄目标不存在')
  if (goal.status === 'archived') throw new Error('已归档的目标不能再存入')

  const date = options.date ?? todayKey()
  if (!isValidDateKey(date)) throw new Error('日期不正确')

  const cash = await getCashBalance()
  if (cash < amount) {
    throw new Error(`可用资金不足：当前可用 ${(cash / 100).toFixed(2)} 元，无法存入 ${(amount / 100).toFixed(2)} 元`)
  }

  const record = buildRecord({
    goalId: goal.id,
    type: 'deposit',
    amountCents: amount,
    date,
    note: pending.note,
    sourcePlanId: pending.planId,
  })
  const next = nextGoalAmount(goal, amount)

  return db.transaction('rw', [db.savingsRecords, db.savingsGoals, db.savingsPending], async () => {
    await db.savingsRecords.add(toPlain(record))
    await db.savingsGoals.put(toPlain({ ...goal, ...next, updatedAt: nowIso() }))
    await db.savingsPending.put(
      toPlain({
        ...pending,
        status: 'confirmed' as const,
        recordId: record.id,
        amountCents: amount,
        confirmedAt: nowIso(),
      }),
    )
    return record
  })
}

export async function skipPendingDeposit(id: string): Promise<void> {
  const pending = await db.savingsPending.get(id)
  if (!pending) throw new Error('待确认存入不存在')
  if (pending.status === 'confirmed') throw new Error('已确认的存入不能跳过')
  await db.savingsPending.put(toPlain({ ...pending, status: 'skipped' as const }))
}

/* ----------------------------- 月底结余 ----------------------------- */

export interface MonthClosingDraft {
  month: MonthKey
  totalBudgetCents: number
  actualExpenseCents: number
  surplusCents: number
  suggested: MonthClosingAllocation[]
  existing: MonthClosing | null
}

export async function getMonthClosingDraft(month: MonthKey): Promise<MonthClosingDraft> {
  const [budget, actual, existing, goals] = await Promise.all([
    getMonthlyBudget(month),
    getMonthExpenseCents(month),
    db.monthClosings.get(monthClosingId(month)),
    listGoals(false),
  ])
  const totalBudgetCents = budget?.totalAmountCents ?? 0
  const surplusCents = totalBudgetCents - actual
  const remaining = goals
    .map((g) => ({ goalId: g.id, remaining: Math.max(g.targetAmountCents - g.currentAmountCents, 0) }))
    .filter((g) => g.remaining > 0)
  const totalRemaining = sumCents(remaining.map((g) => g.remaining))
  const distributable = Math.min(Math.max(surplusCents, 0), totalRemaining)

  let allocated = 0
  const suggested: MonthClosingAllocation[] = remaining.map((g, index) => {
    const isLast = index === remaining.length - 1
    const amount = isLast
      ? distributable - allocated
      : Math.round((distributable * g.remaining) / (totalRemaining || 1))
    allocated += amount
    return { goalId: g.goalId, amountCents: Math.max(amount, 0) }
  })

  return {
    month,
    totalBudgetCents,
    actualExpenseCents: actual,
    surplusCents,
    suggested: suggested.filter((s) => s.amountCents > 0),
    existing: existing ?? null,
  }
}

export async function getMonthClosing(month: MonthKey): Promise<MonthClosing | null> {
  return (await db.monthClosings.get(monthClosingId(month))) ?? null
}

export async function listMonthClosings(): Promise<MonthClosing[]> {
  const rows = await db.monthClosings.toArray()
  return rows.sort((a, b) => b.month.localeCompare(a.month))
}

/**
 * 确认结余转存：写储蓄流水 + 更新目标余额 + 落地结余报告，同一事务完成。
 * 同月重复确认会被拒绝；转存总额不能超过结余，也不能超过当前可用资金。
 */
export async function confirmMonthClosing(
  month: MonthKey,
  allocations: MonthClosingAllocation[],
): Promise<MonthClosing> {
  const existing = await getMonthClosing(month)
  if (existing?.status === 'confirmed') throw new Error('本月结余已经转存过，不能重复转存')

  const draft = await getMonthClosingDraft(month)
  if (draft.surplusCents <= 0) throw new Error('本月没有可转存的结余')

  const cleaned = allocations
    .map((a) => ({ goalId: a.goalId, amountCents: Math.round(a.amountCents) }))
    .filter((a) => a.amountCents > 0)

  if (cleaned.some((a) => !Number.isInteger(a.amountCents) || a.amountCents < 0)) {
    throw new Error('分配金额不正确')
  }
  const total = sumCents(cleaned.map((a) => a.amountCents))
  if (total > draft.surplusCents) throw new Error('转存总额不能超过本月结余')

  const cash = await getCashBalance()
  if (total > cash) throw new Error('可用资金不足，无法完成这次转存')

  const goals = await db.savingsGoals.bulkGet(cleaned.map((a) => a.goalId))
  const goalMap = new Map<string, SavingsGoal>()
  for (const goal of goals) {
    if (goal) goalMap.set(goal.id, goal)
  }
  for (const item of cleaned) {
    const goal = goalMap.get(item.goalId)
    if (!goal) throw new Error('储蓄目标不存在')
    if (goal.status === 'archived') throw new Error(`目标「${goal.name}」已归档`)
  }

  const id = monthClosingId(month)
  const stamp = nowIso()
  const records: SavingsRecord[] = []
  const updatedGoals: SavingsGoal[] = []

  for (const item of cleaned) {
    const goal = goalMap.get(item.goalId)!
    records.push(
      buildRecord({
        goalId: goal.id,
        type: 'deposit',
        amountCents: item.amountCents,
        date: todayKey(),
        note: `${month} 结余转存`,
        monthClosingId: id,
      }),
    )
    const next = nextGoalAmount(goal, item.amountCents)
    updatedGoals.push({ ...goal, ...next, updatedAt: stamp })
  }

  const closing: MonthClosing = {
    id,
    month,
    totalBudgetCents: draft.totalBudgetCents,
    actualExpenseCents: draft.actualExpenseCents,
    surplusCents: draft.surplusCents,
    allocations: cleaned,
    retainedCents: draft.surplusCents - total,
    status: 'confirmed',
    createdAt: existing?.createdAt ?? stamp,
    confirmedAt: stamp,
  }

  return db.transaction('rw', [db.monthClosings, db.savingsRecords, db.savingsGoals], async () => {
    if (records.length) await db.savingsRecords.bulkPut(toPlain(records))
    if (updatedGoals.length) await db.savingsGoals.bulkPut(toPlain(updatedGoals))
    await db.monthClosings.put(toPlain(closing))
    return closing
  })
}
