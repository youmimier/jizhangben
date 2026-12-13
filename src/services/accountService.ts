/**
 * Wallet 风格多账户管理与余额计算服务
 *
 * 原则：
 * - 支持多账户（现金 / 银行卡 / 电子钱包 / 信用卡）与账户间转账
 * - 转账只改变转出/转入账户各自余额，总资产净变化为 0，绝不计入消费或收入
 * - 余额校准记入独立 balanceAdjustments 表，不污染预算与统计
 */

import { db } from '@/db/db'
import { newId } from '@/db/ids'
import { DEFAULT_ACCOUNT_ID } from '@/db/seed'
import { getCashBalance } from './budgetService'
import { monthKeyOf, todayKey } from '@/utils/date'
import { MAX_AMOUNT_CENTS } from '@/utils/money'
import { toPlain } from '@/utils/plain'
import type { Account, AccountType, BalanceAdjustment } from '@/types/models'

export interface AccountWithBalance extends Account {
  type: AccountType
  color: string
  balanceCents: number
}

export const ACCOUNT_PRESET_COLORS = [
  '#00A86B', // Wallet 翡翠绿
  '#2F80ED', // 银行蓝
  '#00A3C4', // 支付宝青
  '#7B61FF', // 信用卡紫
  '#F2994A', // 暖橙
  '#E5484D', // 珊瑚红
] as const

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  cash: '现金',
  bank: '银行卡',
  ewallet: '电子钱包',
  credit: '信用卡',
}

export async function getDefaultAccount(): Promise<Account | undefined> {
  return (await db.accounts.get(DEFAULT_ACCOUNT_ID)) ?? (await db.accounts.toCollection().first())
}

/** 列出全部活跃账户并实时聚合每个账户的当前精确余额（整数分） */
export async function listAccountsWithBalances(): Promise<AccountWithBalance[]> {
  const [accounts, transactions, savings, adjustments] = await Promise.all([
    db.accounts.toArray(),
    db.transactions.toArray(),
    db.savingsRecords.toArray(),
    db.balanceAdjustments.toArray(),
  ])

  const defaultId = accounts.find((a) => a.isDefault)?.id ?? DEFAULT_ACCOUNT_ID
  const deltaMap = new Map<string, number>()
  const addDelta = (id: string, delta: number) => {
    deltaMap.set(id, (deltaMap.get(id) ?? 0) + delta)
  }

  for (const tx of transactions) {
    const accId = tx.accountId || defaultId
    if (tx.type === 'income') {
      addDelta(accId, tx.amountCents)
    } else if (tx.type === 'expense') {
      addDelta(accId, -tx.amountCents)
    } else if (tx.type === 'transfer' && tx.toAccountId) {
      addDelta(accId, -tx.amountCents)
      addDelta(tx.toAccountId, tx.amountCents)
    }
  }

  // 储蓄转入/取出与余额校准归属默认主账户，保证 sum(accounts) === getCashBalance()
  for (const r of savings) {
    addDelta(defaultId, r.type === 'deposit' ? -r.amountCents : r.amountCents)
  }
  for (const adj of adjustments) {
    addDelta(defaultId, adj.amountCents)
  }

  return accounts
    .filter((a) => !a.archived)
    .sort((a, b) => (a.isDefault ? -1 : b.isDefault ? 1 : a.createdAt.localeCompare(b.createdAt)))
    .map((acc, idx) => ({
      ...acc,
      type: acc.type ?? (acc.isDefault ? 'cash' : 'bank'),
      color: acc.color ?? ACCOUNT_PRESET_COLORS[idx % ACCOUNT_PRESET_COLORS.length],
      balanceCents: acc.initialBalanceCents + (deltaMap.get(acc.id) ?? 0),
    }))
}

export interface CreateAccountInput {
  name: string
  type: AccountType
  initialBalanceCents: number
  color?: string
}

export async function createAccount(input: CreateAccountInput): Promise<Account> {
  const name = input.name.trim()
  if (!name) throw new Error('请输入账户名称')
  const cents = Math.round(input.initialBalanceCents)
  if (!Number.isSafeInteger(cents) || Math.abs(cents) > MAX_AMOUNT_CENTS) {
    throw new Error('初始余额超出合理范围')
  }
  const stamp = new Date().toISOString()
  const record: Account = toPlain({
    id: newId(),
    name: name.slice(0, 16),
    type: input.type,
    color: input.color ?? ACCOUNT_PRESET_COLORS[1],
    initialBalanceCents: cents,
    isDefault: false,
    archived: false,
    createdAt: stamp,
    updatedAt: stamp,
  })
  await db.accounts.add(record)
  return record
}

export async function updateAccount(
  id: string,
  patch: Partial<Pick<Account, 'name' | 'type' | 'color' | 'initialBalanceCents'>>,
): Promise<Account> {
  const existing = await db.accounts.get(id)
  if (!existing) throw new Error('账户不存在')
  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name
  if (!nextName) throw new Error('账户名称不能为空')
  const nextInit =
    patch.initialBalanceCents !== undefined
      ? Math.round(patch.initialBalanceCents)
      : existing.initialBalanceCents
  if (!Number.isSafeInteger(nextInit) || Math.abs(nextInit) > MAX_AMOUNT_CENTS) {
    throw new Error('初始余额超出合理范围')
  }
  const updated: Account = toPlain({
    ...existing,
    name: nextName.slice(0, 16),
    type: patch.type ?? existing.type,
    color: patch.color ?? existing.color,
    initialBalanceCents: nextInit,
    updatedAt: new Date().toISOString(),
  })
  await db.accounts.put(updated)
  return updated
}

/** 删除非默认账户：若已有历史账单则归档保留完整性，否则直接删除 */
export async function removeOrArchiveAccount(id: string): Promise<{ archived: boolean }> {
  const existing = await db.accounts.get(id)
  if (!existing) throw new Error('账户不存在')
  if (existing.isDefault) throw new Error('默认主账户不能删除')
  const used = await db.transactions
    .filter((t) => t.accountId === id || t.toAccountId === id)
    .count()
  if (used > 0) {
    await db.accounts.update(id, { archived: true, updatedAt: new Date().toISOString() })
    return { archived: true }
  }
  await db.accounts.delete(id)
  return { archived: false }
}

/** 设置默认账户初始余额 */
export async function updateInitialBalance(initialBalanceCents: number): Promise<Account> {
  const cents = Math.round(initialBalanceCents)
  if (!Number.isSafeInteger(cents) || Math.abs(cents) > MAX_AMOUNT_CENTS) {
    throw new Error('初始资金金额超出合理范围')
  }
  const existing = await getDefaultAccount()
  const stamp = new Date().toISOString()
  if (existing) {
    const updated: Account = toPlain({
      ...existing,
      initialBalanceCents: cents,
      updatedAt: stamp,
    })
    await db.accounts.put(updated)
    return updated
  }
  const created: Account = toPlain({
    id: DEFAULT_ACCOUNT_ID,
    name: '现金账户',
    type: 'cash',
    color: ACCOUNT_PRESET_COLORS[0],
    initialBalanceCents: cents,
    isDefault: true,
    createdAt: stamp,
    updatedAt: stamp,
  })
  await db.accounts.put(created)
  return created
}

/** 校准当前总可用资金：生成可追溯 balanceAdjustments，不污染预算与消费统计 */
export async function calibrateCashBalance(
  targetCashCents: number,
  reason = '余额校准',
): Promise<BalanceAdjustment | null> {
  const target = Math.round(targetCashCents)
  if (!Number.isSafeInteger(target) || Math.abs(target) > MAX_AMOUNT_CENTS) {
    throw new Error('目标金额超出合理范围')
  }
  const cleanReason = reason.trim()
  if (!cleanReason) throw new Error('请填写调整原因')

  const current = await getCashBalance()
  const delta = target - current
  if (delta === 0) return null

  const date = todayKey()
  const record: BalanceAdjustment = toPlain({
    id: newId(),
    amountCents: delta,
    reason: cleanReason.slice(0, 60),
    date,
    month: monthKeyOf(date),
    createdAt: new Date().toISOString(),
  })
  await db.balanceAdjustments.add(record)
  return record
}

export async function listBalanceAdjustments(): Promise<BalanceAdjustment[]> {
  const rows = await db.balanceAdjustments.toArray()
  return rows.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
}

export async function deleteBalanceAdjustment(id: string): Promise<void> {
  await db.balanceAdjustments.delete(id)
}
