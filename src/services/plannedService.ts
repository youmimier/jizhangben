/**
 * 提前计划支出。
 *
 * 铁律：
 * - 计划支出只占用预算，不改变任何真实资金（资金余额公式根本不读这张表）。
 * - 确认 = 在同一个 IndexedDB 事务里「写一笔真实账单 + 把计划标记为已确认」；
 *   重复确认会直接返回已生成的账单（幂等），不会出现两笔支出。
 * - 取消只是改状态，占用随状态派生自动释放，不需要补偿写入。
 * - 已确认的计划不能再改金额，要改就改那笔真实账单。
 */

import { db } from '@/db/db'
import { newId } from '@/db/ids'
import { monthKeyOf, todayKey } from '@/utils/date'
import { toPlain } from '@/utils/plain'
import { isValidDateKey } from '@/utils/validation'
import { prepareTransaction } from './transactionService'
import type { DateKey, MonthKey, PlannedStatus, PlannedTransaction, Transaction } from '@/types/models'

const nowIso = () => new Date().toISOString()

export interface PlannedInput {
  /** 默认支出；收入计划不占用预算 */
  type?: 'expense' | 'income'
  amountCents: number
  categoryId: string
  plannedDate: DateKey
  note?: string
  recurrenceId?: string | null
}

function normalize(input: PlannedInput): PlannedInput {
  // 注意：服务层入参已经是「分」，不要再经过面向输入框的元->分转换
  const amount = Math.round(input.amountCents)
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('金额必须大于 0')
  if (!Number.isInteger(amount)) throw new Error('金额最多两位小数')
  if (!isValidDateKey(input.plannedDate)) throw new Error('请选择有效的计划日期')
  if (!input.categoryId) throw new Error('请选择分类')
  return { ...input, type: input.type ?? 'expense', amountCents: amount, note: (input.note ?? '').trim() }
}

async function assertCategory(categoryId: string, type: 'expense' | 'income'): Promise<void> {
  const category = await db.categories.get(categoryId)
  if (!category) throw new Error('分类不存在')
  if (!category.isActive) throw new Error('该分类已停用，请选择其他分类')
  if (category.type !== type) {
    throw new Error(type === 'income' ? '计划收入只能使用收入分类' : '计划支出只能使用支出分类')
  }
}

export async function createPlanned(input: PlannedInput): Promise<PlannedTransaction> {
  const clean = normalize(input)
  await assertCategory(clean.categoryId, clean.type ?? 'expense')

  const stamp = nowIso()
  const record: PlannedTransaction = {
    id: newId(),
    type: clean.type ?? 'expense',
    amountCents: clean.amountCents,
    categoryId: clean.categoryId,
    plannedDate: clean.plannedDate,
    month: monthKeyOf(clean.plannedDate),
    note: clean.note ?? '',
    status: clean.plannedDate < todayKey() ? 'overdue' : 'pending',
    recurrenceId: clean.recurrenceId ?? null,
    confirmedTransactionId: null,
    confirmedAt: null,
    createdAt: stamp,
    updatedAt: stamp,
  }
  await db.plannedTransactions.add(toPlain(record))
  return record
}

export async function updatePlanned(id: string, input: PlannedInput): Promise<PlannedTransaction> {
  const existing = await db.plannedTransactions.get(id)
  if (!existing) throw new Error('计划支出不存在')
  if (existing.status === 'confirmed') throw new Error('已确认的计划不能在计划里修改，请编辑对应账单')
  if (existing.status === 'cancelled') throw new Error('已取消的计划不能修改')

  const clean = normalize(input)
  await assertCategory(clean.categoryId, clean.type ?? existing.type ?? 'expense')

  const next: PlannedTransaction = {
    ...existing,
    type: clean.type ?? existing.type ?? 'expense',
    amountCents: clean.amountCents,
    categoryId: clean.categoryId,
    plannedDate: clean.plannedDate,
    month: monthKeyOf(clean.plannedDate),
    note: clean.note ?? '',
    status: clean.plannedDate < todayKey() ? 'overdue' : 'pending',
    updatedAt: nowIso(),
  }
  await db.plannedTransactions.put(toPlain(next))
  return next
}

export async function cancelPlanned(id: string): Promise<void> {
  const plan = await db.plannedTransactions.get(id)
  if (!plan) throw new Error('计划支出不存在')
  if (plan.status === 'confirmed') throw new Error('已确认的计划不能取消，请删除或编辑对应账单')
  if (plan.status === 'cancelled') return
  await db.plannedTransactions.put(
    toPlain({ ...plan, status: 'cancelled' as PlannedStatus, updatedAt: nowIso() }),
  )
}

export interface ConfirmOptions {
  amountCents?: number
  date?: DateKey
  categoryId?: string
  note?: string
  /** 确认时是否计入预算，默认 true */
  budgetImpact?: boolean
}

/**
 * 确认计划支出：写真实账单 + 更新计划状态，同一事务完成。
 * 重复点击返回同一笔账单，不会重复扣款。
 */
export async function confirmPlanned(id: string, options: ConfirmOptions = {}): Promise<Transaction> {
  return db.transaction(
    'rw',
    [db.plannedTransactions, db.transactions, db.categories, db.accounts],
    async () => {
      const plan = await db.plannedTransactions.get(id)
      if (!plan) throw new Error('计划支出不存在')

      if (plan.status === 'confirmed' && plan.confirmedTransactionId) {
        const existing = await db.transactions.get(plan.confirmedTransactionId)
        if (!existing) throw new Error('计划已确认，但对应账单丢失，请检查数据')
        return existing
      }
      if (plan.status === 'cancelled') throw new Error('已取消的计划不能确认')

      const planType = plan.type ?? 'expense'
      const record = await prepareTransaction({
        type: planType,
        amountCents: options.amountCents ?? plan.amountCents,
        categoryId: options.categoryId ?? plan.categoryId,
        date: options.date ?? plan.plannedDate,
        note: options.note ?? plan.note,
        // 收入计划不参与预算
        budgetImpact: planType === 'expense' ? options.budgetImpact !== false : false,
        sourcePlanId: plan.id,
      })

      await db.transactions.add(toPlain(record))
      await db.plannedTransactions.put(
        toPlain({
          ...plan,
          status: 'confirmed' as PlannedStatus,
          confirmedTransactionId: record.id,
          confirmedAt: nowIso(),
          updatedAt: nowIso(),
        }),
      )
      return record
    },
  )
}

/** 把已过期但未处理的计划标为 overdue（打开应用、切换月份时调用） */
export async function refreshOverduePlans(today = todayKey()): Promise<number> {
  const rows = await db.plannedTransactions.where('status').equals('pending').toArray()
  const overdue = rows.filter((p) => p.plannedDate < today)
  if (!overdue.length) return 0
  const stamp = nowIso()
  await db.plannedTransactions.bulkPut(
    toPlain(overdue.map((p) => ({ ...p, status: 'overdue' as PlannedStatus, updatedAt: stamp }))),
  )
  return overdue.length
}

export async function listPlannedByMonth(month: MonthKey): Promise<PlannedTransaction[]> {
  const rows = await db.plannedTransactions.where('month').equals(month).toArray()
  return rows.sort((a, b) => {
    if (a.plannedDate !== b.plannedDate) return a.plannedDate < b.plannedDate ? -1 : 1
    return a.createdAt < b.createdAt ? -1 : 1
  })
}

export function openPlans(rows: PlannedTransaction[]): PlannedTransaction[] {
  return rows.filter((p) => p.status === 'pending' || p.status === 'overdue')
}

/** 首页用：最近需要处理的计划（按日期正序） */
export async function listUpcomingPlans(limit = 5, today = todayKey()): Promise<PlannedTransaction[]> {
  const months = [...new Set([today.slice(0, 7), nextMonthOf(today)])]
  const rows = await Promise.all(months.map((m) => db.plannedTransactions.where('month').equals(m).toArray()))
  return openPlans(rows.flat())
    .sort((a, b) => (a.plannedDate < b.plannedDate ? -1 : 1))
    .slice(0, limit)
}

function nextMonthOf(date: DateKey): MonthKey {
  const [y, m] = date.split('-').map(Number)
  const next = new Date(y, m, 1)
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`
}

export async function getPlanned(id: string): Promise<PlannedTransaction | null> {
  return (await db.plannedTransactions.get(id)) ?? null
}
