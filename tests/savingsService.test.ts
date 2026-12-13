import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import {
  confirmMonthClosing,
  confirmPendingDeposit,
  createSavingsGoal,
  createSavingsPlan,
  depositToGoal,
  generateDueSavingsDeposits,
  getMonthClosing,
  getMonthClosingDraft,
  getSavingsOverview,
  listPendingDeposits,
  skipPendingDeposit,
  withdrawFromGoal,
} from '@/services/savingsService'
import {
  getCashBalance,
  getMonthExpenseCents,
  getMonthIncomeCents,
  setMonthlyBudget,
} from '@/services/budgetService'
import { createTransaction } from '@/services/transactionService'
import { sumCents } from '@/utils/money'
import { todayKey } from '@/utils/date'

const INCOME_CATEGORY = 'category-19'

async function giveIncome(amountCents: number, date = '2026-11-10'): Promise<void> {
  await createTransaction({
    type: 'income',
    amountCents,
    categoryId: INCOME_CATEGORY,
    date,
  })
}

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('储蓄目标与存取', () => {
  it('存入减少可用资金、增加目标余额，且不计为消费', async () => {
    await giveIncome(800000)
    const goal = await createSavingsGoal({ name: '旅行基金', targetAmountCents: 1000000 })

    await depositToGoal(goal.id, 100000)
    expect(await getCashBalance()).toBe(700000)
    expect((await db.savingsGoals.get(goal.id))?.currentAmountCents).toBe(100000)
    expect(await getMonthExpenseCents('2026-11')).toBe(0)
  })

  it('可用资金不足时拒绝存入', async () => {
    await giveIncome(50000)
    const goal = await createSavingsGoal({ name: '设备基金', targetAmountCents: 300000 })
    await expect(depositToGoal(goal.id, 60000)).rejects.toThrow('可用资金不足')
    expect((await db.savingsGoals.get(goal.id))?.currentAmountCents).toBe(0)
  })

  it('取出必须填原因，且不能超过余额；取出增加可用资金但不计为收入', async () => {
    await giveIncome(200000)
    const goal = await createSavingsGoal({ name: '应急基金', targetAmountCents: 1000000 })
    await depositToGoal(goal.id, 100000)

    await expect(withdrawFromGoal(goal.id, 50000, '  ')).rejects.toThrow('取出资金需要填写原因')
    await expect(withdrawFromGoal(goal.id, 200000, '临时应急')).rejects.toThrow('取出金额超过该目标当前余额')

    await withdrawFromGoal(goal.id, 40000, '临时应急')
    expect((await db.savingsGoals.get(goal.id))?.currentAmountCents).toBe(60000)
    expect(await getCashBalance()).toBe(140000)
    expect(await getMonthIncomeCents('2026-11')).toBe(200000) // 只有工资，取出不算收入
  })

  it('达成目标后状态变为 achieved，取出后回到 active', async () => {
    await giveIncome(500000)
    const goal = await createSavingsGoal({ name: '小目标', targetAmountCents: 100000 })
    await depositToGoal(goal.id, 100000)
    expect((await db.savingsGoals.get(goal.id))?.status).toBe('achieved')
    await withdrawFromGoal(goal.id, 10000, '调整')
    expect((await db.savingsGoals.get(goal.id))?.status).toBe('active')
  })

  it('总览统计本月存入/取出与完成率', async () => {
    await giveIncome(500000)
    const goal = await createSavingsGoal({ name: '旅行基金', targetAmountCents: 1000000 })
    const month = todayKey().slice(0, 7)
    await depositToGoal(goal.id, 200000, { date: `${month}-05` })
    await withdrawFromGoal(goal.id, 50000, '调整')

    const overview = await getSavingsOverview(month)
    expect(overview.totalCents).toBe(150000)
    expect(overview.monthDepositCents).toBe(200000)
    expect(overview.monthWithdrawCents).toBe(50000)
    expect(overview.goalCount).toBe(1)
    expect(overview.completionRate).toBeCloseTo(0.15, 5)
  })
})

describe('固定储蓄计划', () => {
  it('到期生成待确认存入，确认后才动余额；重复确认幂等', async () => {
    await giveIncome(500000)
    const goal = await createSavingsGoal({ name: '旅行基金', targetAmountCents: 1000000 })
    await createSavingsPlan({
      goalId: goal.id,
      monthlyAmountCents: 100000,
      dayOfMonth: 10,
      startDate: '2026-09-01',
    })

    const created = await generateDueSavingsDeposits('2026-11-15')
    expect(created).toBe(3)
    expect(await generateDueSavingsDeposits('2026-11-15')).toBe(0)

    const pending = await listPendingDeposits()
    expect(pending.length).toBe(3)
    expect((await db.savingsGoals.get(goal.id))?.currentAmountCents).toBe(0)

    const first = pending[0]
    const record = await confirmPendingDeposit(first.id)
    expect(record.amountCents).toBe(100000)
    expect((await db.savingsGoals.get(goal.id))?.currentAmountCents).toBe(100000)

    const again = await confirmPendingDeposit(first.id)
    expect(again.id).toBe(record.id)
    expect((await db.savingsGoals.get(goal.id))?.currentAmountCents).toBe(100000)
  })

  it('资金不足时确认存入被拒绝，可以跳过', async () => {
    const goal = await createSavingsGoal({ name: '无钱目标', targetAmountCents: 100000 })
    await createSavingsPlan({
      goalId: goal.id,
      monthlyAmountCents: 50000,
      dayOfMonth: 1,
      startDate: '2026-11-01',
    })
    await generateDueSavingsDeposits('2026-11-05')
    const [pending] = await listPendingDeposits()

    await expect(confirmPendingDeposit(pending.id)).rejects.toThrow('可用资金不足')
    await skipPendingDeposit(pending.id)
    expect((await db.savingsPending.get(pending.id))?.status).toBe('skipped')
    expect(await listPendingDeposits()).toHaveLength(0)
  })
})

describe('月底结余转存', () => {
  it('生成结余报告并按确认金额转存，保留部分留在可用资金', async () => {
    await giveIncome(600000)
    await setMonthlyBudget('2026-11', 600000)
    await createTransaction({
      type: 'expense',
      amountCents: 480000,
      categoryId: 'category-1',
      date: '2026-11-15',
      budgetImpact: true,
    })
    const travel = await createSavingsGoal({ name: '旅行基金', targetAmountCents: 1000000 })
    const emergency = await createSavingsGoal({ name: '应急基金', targetAmountCents: 1000000 })

    const draft = await getMonthClosingDraft('2026-11')
    expect(draft.surplusCents).toBe(120000)
    expect(sumCents(draft.suggested.map((s) => s.amountCents))).toBe(120000)

    const closing = await confirmMonthClosing('2026-11', [
      { goalId: travel.id, amountCents: 80000 },
      { goalId: emergency.id, amountCents: 20000 },
    ])
    expect(closing.retainedCents).toBe(20000)
    expect((await db.savingsGoals.get(travel.id))?.currentAmountCents).toBe(80000)
    expect((await db.savingsGoals.get(emergency.id))?.currentAmountCents).toBe(20000)
    // 工资 6000 - 支出 4800 - 转存 1000 = 200
    expect(await getCashBalance()).toBe(20000)
    expect(await getMonthExpenseCents('2026-11')).toBe(480000) // 转存不计为消费

    const report = await getMonthClosing('2026-11')
    expect(report?.status).toBe('confirmed')
    expect(report?.allocations.length).toBe(2)
  })

  it('同一个月不能重复转存', async () => {
    await giveIncome(600000)
    await setMonthlyBudget('2026-11', 600000)
    await createTransaction({ type: 'expense', amountCents: 480000, categoryId: 'category-1', date: '2026-11-15' })
    const goal = await createSavingsGoal({ name: '旅行基金', targetAmountCents: 1000000 })

    await confirmMonthClosing('2026-11', [{ goalId: goal.id, amountCents: 100000 }])
    await expect(
      confirmMonthClosing('2026-11', [{ goalId: goal.id, amountCents: 100000 }]),
    ).rejects.toThrow('本月结余已经转存过')
    expect((await db.savingsGoals.get(goal.id))?.currentAmountCents).toBe(100000)
  })

  it('转存总额超过结余时拒绝', async () => {
    await giveIncome(600000)
    await setMonthlyBudget('2026-11', 600000)
    await createTransaction({ type: 'expense', amountCents: 480000, categoryId: 'category-1', date: '2026-11-15' })
    const goal = await createSavingsGoal({ name: '旅行基金', targetAmountCents: 1000000 })

    await expect(
      confirmMonthClosing('2026-11', [{ goalId: goal.id, amountCents: 130000 }]),
    ).rejects.toThrow('转存总额不能超过本月结余')
  })

  it('预算未设置或超支时没有可转存结余', async () => {
    const goal = await createSavingsGoal({ name: '旅行基金', targetAmountCents: 1000000 })
    await expect(
      confirmMonthClosing('2026-11', [{ goalId: goal.id, amountCents: 10000 }]),
    ).rejects.toThrow('本月没有可转存的结余')
  })
})
