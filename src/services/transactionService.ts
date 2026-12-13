/**
 * 真实账单的写入与查询（支持支出、收入与账户间转账）。
 *
 * 所有写入都在这里完成，保证：
 * - month 由 date 派生（跨时区/跨月不会算错）
 * - 金额必须是正整数分
 * - 收入/支出与分类类型必须一致；转账无需分类且 budgetImpact 恒为 false
 * - 写入前 toPlain()，避免 Vue Proxy 导致 DataCloneError
 */

import { db } from '@/db/db'
import { newId } from '@/db/ids'
import { DEFAULT_ACCOUNT_ID } from '@/db/seed'
import { monthKeyOf, todayKey } from '@/utils/date'
import { toPlain } from '@/utils/plain'
import { isValidDateKey } from '@/utils/validation'
import type { DateKey, MonthKey, Transaction, TransactionType } from '@/types/models'

export interface TransactionInput {
  type: TransactionType
  amountCents: number
  categoryId?: string | null
  date: DateKey
  time?: string | null
  note?: string
  accountId?: string
  /** 转账目标账户（仅 type='transfer' 必填） */
  toAccountId?: string | null
  /** 仅支出有意义；收入与转账恒为 false */
  budgetImpact?: boolean
  /** 由计划支出确认生成时，指向来源计划 */
  sourcePlanId?: string | null
}

const nowIso = () => new Date().toISOString()

async function resolveAccountId(preferred?: string): Promise<string> {
  if (preferred) {
    const account = await db.accounts.get(preferred)
    if (account) return account.id
  }
  const accounts = await db.accounts.toArray()
  const fallback = accounts.find((a) => a.isDefault) ?? accounts[0]
  return fallback?.id ?? DEFAULT_ACCOUNT_ID
}

async function assertCategoryUsable(categoryId: string, type: 'expense' | 'income'): Promise<void> {
  const category = await db.categories.get(categoryId)
  if (!category) throw new Error('分类不存在')
  if (!category.isActive) throw new Error('该分类已停用，请选择其他分类')
  if (category.type !== type) {
    throw new Error(type === 'expense' ? '请选择支出分类' : '请选择收入分类')
  }
}

function normalizeInput(input: TransactionInput): TransactionInput {
  const amountCents = Math.round(input.amountCents)
  if (!Number.isFinite(amountCents) || amountCents <= 0) throw new Error('金额必须大于 0')
  if (!Number.isInteger(amountCents)) throw new Error('金额最多保留两位小数')
  if (!isValidDateKey(input.date)) throw new Error('请选择有效日期')
  if (input.type !== 'transfer' && !input.categoryId) throw new Error('请选择分类')
  if (input.type === 'transfer' && !input.toAccountId) throw new Error('请选择转入账户')
  if (input.time && !/^\d{2}:\d{2}$/.test(input.time)) throw new Error('时间格式不正确')
  return {
    ...input,
    amountCents,
    categoryId: input.type === 'transfer' ? null : input.categoryId ?? null,
    toAccountId: input.type === 'transfer' ? input.toAccountId ?? null : null,
    note: (input.note ?? '').trim(),
    time: input.time || null,
    budgetImpact: input.type === 'expense' ? input.budgetImpact !== false : false,
  }
}

export async function prepareTransaction(input: TransactionInput): Promise<Transaction> {
  const clean = normalizeInput(input)
  const accountId = await resolveAccountId(clean.accountId)

  if (clean.type === 'transfer') {
    if (!clean.toAccountId) throw new Error('请选择转入账户')
    if (clean.toAccountId === accountId) throw new Error('转出和转入不能是同一个账户')
    const target = await db.accounts.get(clean.toAccountId)
    if (!target) throw new Error('转入账户不存在')
  } else {
    await assertCategoryUsable(clean.categoryId!, clean.type)
  }

  const stamp = nowIso()
  return {
    id: newId(),
    type: clean.type,
    amountCents: clean.amountCents,
    categoryId: clean.categoryId ?? null,
    date: clean.date,
    month: monthKeyOf(clean.date),
    time: clean.time,
    note: clean.note ?? '',
    accountId,
    toAccountId: clean.toAccountId ?? null,
    budgetImpact: Boolean(clean.budgetImpact),
    sourcePlanId: clean.sourcePlanId ?? null,
    createdAt: stamp,
    updatedAt: stamp,
  }
}

export async function createTransaction(input: TransactionInput): Promise<Transaction> {
  const record = await prepareTransaction(input)
  await db.transactions.add(toPlain(record))
  return record
}

export async function updateTransaction(id: string, patch: TransactionInput): Promise<Transaction> {
  const existing = await db.transactions.get(id)
  if (!existing) throw new Error('账单不存在或已被删除')

  const clean = normalizeInput(patch)
  const accountId = clean.accountId ? await resolveAccountId(clean.accountId) : existing.accountId

  if (clean.type === 'transfer') {
    if (!clean.toAccountId) throw new Error('请选择转入账户')
    if (clean.toAccountId === accountId) throw new Error('转出和转入不能是同一个账户')
    const target = await db.accounts.get(clean.toAccountId)
    if (!target) throw new Error('转入账户不存在')
  } else {
    await assertCategoryUsable(clean.categoryId!, clean.type)
  }

  const next: Transaction = {
    ...existing,
    type: clean.type,
    amountCents: clean.amountCents,
    categoryId: clean.categoryId ?? null,
    date: clean.date,
    month: monthKeyOf(clean.date),
    time: clean.time,
    note: clean.note ?? '',
    accountId,
    toAccountId: clean.toAccountId ?? null,
    budgetImpact: Boolean(clean.budgetImpact),
    updatedAt: nowIso(),
  }

  await db.transactions.put(toPlain(next))
  return next
}

export async function deleteTransaction(id: string): Promise<void> {
  const existing = await db.transactions.get(id)
  if (!existing) return

  await db.transaction('rw', [db.transactions, db.plannedTransactions], async () => {
    await db.transactions.delete(id)
    if (!existing.sourcePlanId) return
    const plan = await db.plannedTransactions.get(existing.sourcePlanId)
    if (!plan || plan.confirmedTransactionId !== id) return
    await db.plannedTransactions.put(
      toPlain({
        ...plan,
        status: plan.plannedDate < todayKey() ? 'overdue' : 'pending',
        confirmedTransactionId: null,
        confirmedAt: null,
        updatedAt: nowIso(),
      }),
    )
  })
}

export async function getTransaction(id: string): Promise<Transaction | null> {
  return (await db.transactions.get(id)) ?? null
}

export async function listTransactionsByMonth(month: MonthKey): Promise<Transaction[]> {
  const rows = await db.transactions.where('month').equals(month).toArray()
  return rows.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1
    return a.createdAt < b.createdAt ? 1 : -1
  })
}

export async function listRecentTransactions(limit = 5): Promise<Transaction[]> {
  const rows = await db.transactions.orderBy('date').reverse().limit(limit).toArray()
  return rows
}

export async function isCategoryUsedByTransactions(categoryId: string): Promise<boolean> {
  const count = await db.transactions.where('categoryId').equals(categoryId).count()
  return count > 0
}
