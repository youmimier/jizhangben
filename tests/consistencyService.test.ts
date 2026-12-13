import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import { repairConsistency, runConsistencyCheck } from '@/services/consistencyService'
import { createTransaction, deleteTransaction } from '@/services/transactionService'
import { confirmPlanned, createPlanned } from '@/services/plannedService'
import { createSavingsGoal } from '@/services/savingsService'
import { todayKey } from '@/utils/date'

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('数据自检', () => {
  it('干净数据没有问题', async () => {
    await createTransaction({ type: 'expense', amountCents: 1000, categoryId: 'category-1', date: '2026-11-10' })
    expect(await runConsistencyCheck()).toEqual([])
  })

  it('能发现账单月份与日期不一致，并可修复', async () => {
    const tx = await createTransaction({
      type: 'expense',
      amountCents: 1000,
      categoryId: 'category-1',
      date: '2026-11-10',
    })
    await db.transactions.put({ ...tx, month: '2025-01' })

    const issues = await runConsistencyCheck()
    const issue = issues.find((i) => i.code === 'transaction_month')
    expect(issue?.count).toBe(1)
    expect(issue?.fixable).toBe(true)

    const result = await repairConsistency()
    expect(result.transactionMonths).toBe(1)
    expect((await db.transactions.get(tx.id))?.month).toBe('2026-11')
    expect(await runConsistencyCheck()).toEqual([])
  })

  it('能发现储蓄余额与流水不一致，并按流水修复', async () => {
    const goal = await createSavingsGoal({ name: '旅行基金', targetAmountCents: 100000 })
    await db.savingsRecords.put({
      id: 'record-1',
      goalId: goal.id,
      type: 'deposit',
      amountCents: 5000,
      date: '2026-11-10',
      month: '2026-11',
      note: '',
      createdAt: '2026-11-10T00:00:00.000Z',
    })

    const issues = await runConsistencyCheck()
    expect(issues.some((i) => i.code === 'savings_balance')).toBe(true)

    const result = await repairConsistency()
    expect(result.savingsGoals).toBe(1)
    expect((await db.savingsGoals.get(goal.id))?.currentAmountCents).toBe(5000)
  })

  it('能发现已确认计划丢失账单的异常', async () => {
    const plan = await createPlanned({
      amountCents: 1000,
      categoryId: 'category-1',
      plannedDate: todayKey(),
    })
    const tx = await confirmPlanned(plan.id)
    await db.transactions.delete(tx.id)

    const issues = await runConsistencyCheck()
    expect(issues.some((i) => i.code === 'plan_link')).toBe(true)
  })

  it('删除由计划生成的账单后，计划回到待执行，可再次确认', async () => {
    const plan = await createPlanned({
      amountCents: 2000,
      categoryId: 'category-1',
      plannedDate: todayKey(),
    })
    const tx = await confirmPlanned(plan.id)
    await deleteTransaction(tx.id)

    const reopened = await db.plannedTransactions.get(plan.id)
    expect(reopened?.status).toBe('pending')
    expect(reopened?.confirmedTransactionId).toBeNull()
    expect(await runConsistencyCheck()).toEqual([])

    const again = await confirmPlanned(plan.id)
    expect(again.amountCents).toBe(2000)
    expect(await db.transactions.count()).toBe(1)
  })
})
