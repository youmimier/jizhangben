import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { MoneyFlowDB } from '@/db/db'
import { DB_NAME, TABLE_SCHEMA_V1, TABLE_SCHEMA_V3 } from '@/db/schema'

let opened: MoneyFlowDB | null = null

afterEach(async () => {
  opened?.close()
  opened = null
  await Dexie.delete(DB_NAME)
})

describe('数据库升级', () => {
  it('v3 老数据升级到 v4 后，计划和周期规则自动补 type=expense', async () => {
    const old = new Dexie(DB_NAME)
    old.version(1).stores({ ...TABLE_SCHEMA_V1 })
    old.version(2).stores({ savingsPending: 'id, status, dueDate, month, planId, goalId' })
    old.version(3).stores({ ...TABLE_SCHEMA_V3 })
    await old.open()

    await old.table('plannedTransactions').put({
      id: 'old-plan',
      amountCents: 10000,
      categoryId: 'category-1',
      plannedDate: '2026-11-20',
      month: '2026-11',
      note: '老计划',
      status: 'pending',
      recurrenceId: null,
      confirmedTransactionId: null,
      confirmedAt: null,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    })
    await old.table('recurrences').put({
      id: 'old-rule',
      name: '房租',
      frequency: 'monthly',
      interval: 1,
      startDate: '2026-11-01',
      endDate: null,
      dayOfMonth: 1,
      weekday: null,
      amountCents: 300000,
      categoryId: 'category-3',
      note: '',
      enabled: true,
      nextDate: '2026-12-01',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    })
    old.close()

    opened = new MoneyFlowDB()
    await opened.open()

    const plan = await opened.plannedTransactions.get('old-plan')
    const rule = await opened.recurrences.get('old-rule')
    expect(plan?.type).toBe('expense')
    expect(rule?.type).toBe('expense')
    expect(plan?.amountCents).toBe(10000)
  })
})
