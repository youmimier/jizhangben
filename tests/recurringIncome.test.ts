import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import { createRecurrence, generateDuePlans } from '@/services/recurrenceService'
import { confirmPlanned, createPlanned } from '@/services/plannedService'
import { getMonthPlannedPendingCents } from '@/services/budgetService'
import { currentMonthKey, todayKey } from '@/utils/date'

const INCOME_CATEGORY = 'category-19' // 工资
const EXPENSE_CATEGORY = 'category-1' // 餐饮

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('周期收入', () => {
  it('用收入分类创建周期收入，到期生成收入计划且不占用预算', async () => {
    const rule = await createRecurrence({
      name: '工资',
      type: 'income',
      frequency: 'monthly',
      interval: 1,
      startDate: todayKey(),
      dayOfMonth: 5,
      amountCents: 800000,
      categoryId: INCOME_CATEGORY,
    })
    expect(rule.type).toBe('income')

    await generateDuePlans(todayKey())

    const plans = await db.plannedTransactions.toArray()
    expect(plans).toHaveLength(1)
    expect(plans[0].type).toBe('income')
    expect(plans[0].amountCents).toBe(800000)
    expect(await getMonthPlannedPendingCents(currentMonthKey())).toBe(0)
  })

  it('周期收入不能用支出分类，周期支出也不能用收入分类', async () => {
    await expect(
      createRecurrence({
        name: '工资',
        type: 'income',
        frequency: 'monthly',
        interval: 1,
        startDate: todayKey(),
        amountCents: 800000,
        categoryId: EXPENSE_CATEGORY,
      }),
    ).rejects.toThrow('收入分类')

    await expect(
      createRecurrence({
        name: '房租',
        type: 'expense',
        frequency: 'monthly',
        interval: 1,
        startDate: todayKey(),
        amountCents: 300000,
        categoryId: INCOME_CATEGORY,
      }),
    ).rejects.toThrow('支出分类')
  })

  it('确认收入计划生成收入账单，不计入预算', async () => {
    const plan = await createPlanned({
      type: 'income',
      amountCents: 800000,
      categoryId: INCOME_CATEGORY,
      plannedDate: todayKey(),
      note: '本月工资',
    })

    const tx = await confirmPlanned(plan.id)
    expect(tx.type).toBe('income')
    expect(tx.budgetImpact).toBe(false)
    expect(tx.amountCents).toBe(800000)
    expect(await getMonthPlannedPendingCents(currentMonthKey())).toBe(0)
  })

  it('支出计划仍然占用预算，收入计划不占用', async () => {
    await createPlanned({
      type: 'expense',
      amountCents: 30000,
      categoryId: EXPENSE_CATEGORY,
      plannedDate: todayKey(),
    })
    await createPlanned({
      type: 'income',
      amountCents: 800000,
      categoryId: INCOME_CATEGORY,
      plannedDate: todayKey(),
    })

    expect(await getMonthPlannedPendingCents(currentMonthKey())).toBe(30000)
  })

  it('计划收入只能用收入分类', async () => {
    await expect(
      createPlanned({
        type: 'income',
        amountCents: 1000,
        categoryId: EXPENSE_CATEGORY,
        plannedDate: todayKey(),
      }),
    ).rejects.toThrow('收入分类')
  })
})
