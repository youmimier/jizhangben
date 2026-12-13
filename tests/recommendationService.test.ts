import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import {
  recommendBudget,
  saveRecommendation,
  suggestGroups,
} from '@/services/recommendationService'
import { getCategoryBudgetTotal, getMonthlyBudget } from '@/services/budgetService'
import { sumCents } from '@/utils/money'

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('推荐算法', () => {
  it('先保留固定支出、储蓄、备用金，剩余按分组建议', () => {
    const result = recommendBudget({
      expectedIncomeCents: 800000,
      fixedExpenseCents: 200000,
      fixedCategoryId: 'category-3',
      savingsTargetCents: 180000,
      emergencyFundCents: 60000,
    })

    expect(result.discretionaryCents).toBe(360000)
    expect(result.monthBudgetCents).toBe(560000)
    expect(result.unallocatedCents).toBe(0)
    expect(sumCents(result.groups.map((g) => g.amountCents))).toBe(360000)
    expect(result.issues).toEqual([])
  })

  it('分配合计不会超过可分配收入', () => {
    const result = recommendBudget({
      expectedIncomeCents: 100000,
      fixedExpenseCents: 80000,
      fixedCategoryId: null,
      savingsTargetCents: 50000,
      emergencyFundCents: 30000,
    })
    expect(result.discretionaryCents).toBe(0)
    expect(result.monthBudgetCents).toBe(80000)
    expect(result.issues.length).toBeGreaterThan(0)
  })

  it('没有收入时给出提示', () => {
    const result = recommendBudget({
      expectedIncomeCents: 0,
      fixedExpenseCents: 0,
      fixedCategoryId: null,
      savingsTargetCents: 0,
      emergencyFundCents: 0,
    })
    expect(result.issues).toContain('请先填写本月预计收入')
  })

  it('分组建议的余数不会丢钱', () => {
    const groups = suggestGroups(100001)
    expect(sumCents(groups.map((g) => g.amountCents))).toBe(100001)
  })
})

describe('保存推荐方案', () => {
  it('写入月预算与分类预算，固定支出记到指定分类', async () => {
    await saveRecommendation({
      month: '2026-11',
      expectedIncomeCents: 800000,
      fixedExpenseCents: 200000,
      fixedCategoryId: 'category-3', // 房租
      savingsTargetCents: 180000,
      emergencyFundCents: 60000,
      groups: suggestGroups(360000),
    })

    expect((await getMonthlyBudget('2026-11'))?.totalAmountCents).toBe(560000)
    expect(await getCategoryBudgetTotal('2026-11')).toBe(560000)

    const rentBudget = await db.categoryBudgets.get('cbudget-2026-11-category-3')
    expect(rentBudget?.amountCents).toBe(200000)

    const plan = await db.monthlyPlans.get('2026-11')
    expect(plan?.confirmed).toBe(true)
    expect(plan?.expectedIncomeCents).toBe(800000)
    expect(plan?.emergencyFundCents).toBe(60000)
  })

  it('用户调整后的分组金额被原样采用', async () => {
    await saveRecommendation({
      month: '2026-11',
      expectedIncomeCents: 800000,
      fixedExpenseCents: 200000,
      fixedCategoryId: 'category-3',
      savingsTargetCents: 0,
      emergencyFundCents: 0,
      groups: [
        { group: 'living', amountCents: 300000 },
        { group: 'entertainment', amountCents: 100000 },
        { group: 'shopping', amountCents: 200000 },
        { group: 'other', amountCents: 0 },
      ],
    })
    expect((await getMonthlyBudget('2026-11'))?.totalAmountCents).toBe(800000)
    expect(await getCategoryBudgetTotal('2026-11')).toBe(800000)
  })

  it('固定支出没有选分类时拒绝保存，避免这笔钱在分类里消失', async () => {
    await expect(
      saveRecommendation({
        month: '2026-11',
        expectedIncomeCents: 800000,
        fixedExpenseCents: 200000,
        fixedCategoryId: null,
        savingsTargetCents: 0,
        emergencyFundCents: 0,
        groups: suggestGroups(600000),
      }),
    ).rejects.toThrow('请选择固定支出所属的分类')
  })

  it('分配超过可分配收入时拒绝保存', async () => {
    await expect(
      saveRecommendation({
        month: '2026-11',
        expectedIncomeCents: 100000,
        fixedExpenseCents: 100000,
        fixedCategoryId: null,
        savingsTargetCents: 50000,
        emergencyFundCents: 0,
        groups: [{ group: 'living', amountCents: 50000 }],
      }),
    ).rejects.toThrow('分配总额超过可分配收入')
  })
})
