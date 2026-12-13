import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import {
  advanceRecurrence,
  createRecurrence,
  generateDuePlans,
  setRecurrenceEnabled,
} from '@/services/recurrenceService'
import { getMonthPlannedPendingCents } from '@/services/budgetService'

const CATEGORY = 'category-2'

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('周期推进', () => {
  it('每月 31 号会夹到目标月最后一天', () => {
    expect(advanceRecurrence('2026-01-31', { frequency: 'monthly', interval: 1, dayOfMonth: 31 })).toBe(
      '2026-02-28',
    )
    expect(advanceRecurrence('2026-02-28', { frequency: 'monthly', interval: 1, dayOfMonth: 31 })).toBe(
      '2026-03-31',
    )
  })

  it('每周/每天/每年按间隔推进', () => {
    expect(advanceRecurrence('2026-01-01', { frequency: 'weekly', interval: 2, dayOfMonth: null })).toBe(
      '2026-01-15',
    )
    expect(advanceRecurrence('2026-01-01', { frequency: 'daily', interval: 3, dayOfMonth: null })).toBe(
      '2026-01-04',
    )
    expect(advanceRecurrence('2026-01-01', { frequency: 'yearly', interval: 1, dayOfMonth: 1 })).toBe(
      '2027-01-01',
    )
  })
})

describe('生成待确认计划', () => {
  it('到期后生成 pending 计划，重复调用不会重复生成', async () => {
    await createRecurrence({
      name: '房租',
      frequency: 'monthly',
      interval: 1,
      startDate: '2026-01-15',
      dayOfMonth: 15,
      amountCents: 250000,
      categoryId: CATEGORY,
    })

    const created = await generateDuePlans('2026-03-20')
    expect(created).toBe(3)

    const plans = await db.plannedTransactions.toArray()
    expect(plans.map((p) => p.plannedDate).sort()).toEqual(['2026-01-15', '2026-02-15', '2026-03-15'])
    expect(plans.every((p) => p.status === 'pending')).toBe(true)
    expect(plans.every((p) => p.confirmedTransactionId === null)).toBe(true)

    // 重复调用（例如刷新页面）不会重复生成
    expect(await generateDuePlans('2026-03-20')).toBe(0)
    expect(await db.plannedTransactions.count()).toBe(3)

    const rule = (await db.recurrences.toArray())[0]
    expect(rule.nextDate).toBe('2026-04-15')
  })

  it('周期计划只占用预算，绝不自动生成真实账单', async () => {
    await createRecurrence({
      name: '会员',
      frequency: 'monthly',
      interval: 1,
      startDate: '2026-01-01',
      dayOfMonth: 1,
      amountCents: 3000,
      categoryId: CATEGORY,
    })
    await generateDuePlans('2026-02-15')

    expect(await db.transactions.count()).toBe(0)
    expect(await getMonthPlannedPendingCents('2026-01')).toBe(3000)
    expect(await getMonthPlannedPendingCents('2026-02')).toBe(3000)
  })

  it('超过结束日期后停止生成并自动停用', async () => {
    await createRecurrence({
      name: '短期订阅',
      frequency: 'daily',
      interval: 1,
      startDate: '2026-01-01',
      endDate: '2026-01-03',
      amountCents: 100,
      categoryId: CATEGORY,
    })
    const created = await generateDuePlans('2026-01-10')
    expect(created).toBe(3)
    const rule = (await db.recurrences.toArray())[0]
    expect(rule.enabled).toBe(false)
    expect(rule.nextDate > '2026-01-03').toBe(true)
  })

  it('暂停的规则不再生成计划', async () => {
    const rule = await createRecurrence({
      name: '暂停订阅',
      frequency: 'monthly',
      interval: 1,
      startDate: '2026-01-01',
      dayOfMonth: 1,
      amountCents: 100,
      categoryId: CATEGORY,
    })
    await setRecurrenceEnabled(rule.id, false)
    expect(await generateDuePlans('2026-06-01')).toBe(0)
    expect(await db.plannedTransactions.count()).toBe(0)
  })
})
