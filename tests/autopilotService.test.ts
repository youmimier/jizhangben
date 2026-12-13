import { describe, expect, it } from 'vitest'
import {
  buildLazyQuickChips,
  computeSafeToSpend,
  formatCompactYuan,
  matchAccountByHint,
} from '@/services/autopilotService'
import type { Account, Category, Transaction } from '@/types/models'

const sampleCategories: Category[] = [
  { id: 'c-food', name: '餐饮', type: 'expense', group: 'living', icon: 'utensils', color: '#24a148', includeInBudget: true, sortOrder: 1, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'c-trans', name: '交通', type: 'expense', group: 'living', icon: 'bus', color: '#007aff', includeInBudget: true, sortOrder: 2, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'c-daily', name: '日用品', type: 'expense', group: 'living', icon: 'bag', color: '#ff9500', includeInBudget: true, sortOrder: 3, isActive: true, createdAt: '', updatedAt: '' },
]

const sampleAccounts: Account[] = [
  { id: 'acc-default', name: '个人总资金账户', type: 'cash', color: '#24a148', icon: 'wallet', initialBalanceCents: 0, isDefault: true, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
  { id: 'acc-alipay', name: '支付宝', type: 'ewallet', color: '#1677ff', icon: 'wallet', initialBalanceCents: 0, isDefault: false, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
  { id: 'acc-bank', name: '招行储蓄卡', type: 'bank', color: '#3b82f6', icon: 'bank', initialBalanceCents: 0, isDefault: false, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
]

describe('autopilotService 懒人自动驾驶引擎', () => {
  it('未设预算时不输出恐吓负数，而是给出温和节奏与智能推荐预算', () => {
    const res = computeSafeToSpend({
      month: '2026-12',
      monthBudgetCents: 0,
      actualExpenseCents: 53350,
      plannedPendingCents: 30000,
      availableToSpendCents: -83350,
      monthIncomeCents: 800000,
      todaySpentCents: 6800,
      projectedExpenseCents: 112000,
      symbol: '¥',
      now: new Date(2026, 11, 15, 12, 0),
    })

    expect(res.hasBudget).toBe(false)
    expect(res.tone).toBe('calm')
    expect(res.recommendedBudgetCents).toBeGreaterThanOrEqual(300000)
    expect(res.headline).toContain('今日已花 ¥68')
  })

  it('已设预算时按剩余天数科学计算今日安心花与红绿灯节奏', () => {
    const calm = computeSafeToSpend({
      month: '2026-12',
      monthBudgetCents: 600000,
      actualExpenseCents: 150000,
      plannedPendingCents: 0,
      availableToSpendCents: 450000,
      monthIncomeCents: 800000,
      todaySpentCents: 4000,
      projectedExpenseCents: 310000,
      symbol: '¥',
      now: new Date(2026, 11, 16, 12, 0), // 16号，剩余16天
    })
    expect(calm.hasBudget).toBe(true)
    expect(calm.tone).toBe('calm')
    expect(calm.dailySafeCents).toBe(Math.floor(450000 / 16))
    expect(calm.badge).toContain('今日安心花')

    const alert = computeSafeToSpend({
      month: '2026-12',
      monthBudgetCents: 300000,
      actualExpenseCents: 340000,
      plannedPendingCents: 0,
      availableToSpendCents: -40000,
      monthIncomeCents: 0,
      todaySpentCents: 12000,
      projectedExpenseCents: 600000,
      symbol: '¥',
      now: new Date(2026, 11, 15, 12, 0),
    })
    expect(alert.tone).toBe('alert')
    expect(alert.dailySafeCents).toBe(0)
    expect(alert.badge).toContain('已超')
  })

  it('根据历史习惯 + 当前时段生成 4 个 1-Tap 懒人胶囊', () => {
    const history: Transaction[] = [
      { id: 't1', type: 'expense', amountCents: 1990, categoryId: 'c-food', accountId: 'acc-alipay', toAccountId: null, date: '2026-12-10', month: '2026-12', time: null, note: '瑞幸咖啡', budgetImpact: true, createdAt: '', updatedAt: '' },
      { id: 't2', type: 'expense', amountCents: 1990, categoryId: 'c-food', accountId: 'acc-alipay', toAccountId: null, date: '2026-12-12', month: '2026-12', time: null, note: '瑞幸咖啡', budgetImpact: true, createdAt: '', updatedAt: '' },
    ]
    const morningChips = buildLazyQuickChips(history, sampleCategories, sampleAccounts, new Date(2026, 11, 13, 8, 30))
    expect(morningChips).toHaveLength(4)
    expect(morningChips[0].label).toBe('瑞幸咖啡')
    expect(morningChips[0].amountCents).toBe(1990)
    expect(morningChips[0].accountId).toBe('acc-alipay')
    expect(morningChips[0].source).toBe('habit')
    expect(morningChips[1].source).toBe('smart')
  })

  it('按关键词自动匹配账户并格式化紧凑金额', () => {
    expect(matchAccountByHint('花呗', sampleAccounts)).toBe('acc-alipay')
    expect(matchAccountByHint('招行', sampleAccounts)).toBe('acc-bank')
    expect(formatCompactYuan(1990, '¥')).toBe('¥19.9')
    expect(formatCompactYuan(2500, '¥')).toBe('¥25')
  })
})
