import { describe, expect, it } from 'vitest'
import {
  computeAccountBalances,
  computeCycleSummary,
  computeDailyExpenseTotals,
  type FinanceAccountInput,
  type FinanceBillInput,
  type FinanceBudgetItemInput,
  type FinanceTxInput,
} from '@/lib/finance'

const ACCOUNTS: FinanceAccountInput[] = [
  { id: 'acc-main', name: '日常账户', initialBalanceCents: 0, isSavings: false },
  { id: 'acc-save', name: '储蓄账户', initialBalanceCents: 0, isSavings: true },
]

// PRD 3.2 初始预算分配：总支出预算 ¥4,120（82.4%）+ 储蓄 ¥880（17.6%）= ¥5,000
const PRD_BUDGETS: FinanceBudgetItemInput[] = [
  { categoryId: 'c-fixed', categoryName: '固定账单', categoryGroup: 'FIXED', categoryColor: '#475569', plannedAmountCents: 52000 },
  { categoryId: 'c-rent', categoryName: '房租', categoryGroup: 'FIXED', categoryColor: '#6366f1', plannedAmountCents: 100000 },
  { categoryId: 'c-ent', categoryName: '娱乐支出', categoryGroup: 'FLEXIBLE', categoryColor: '#ec4899', plannedAmountCents: 80000 },
  { categoryId: 'c-shop', categoryName: '购物生活', categoryGroup: 'FLEXIBLE', categoryColor: '#f59e0b', plannedAmountCents: 30000 },
  { categoryId: 'c-comm', categoryName: '话费/GPT/车费', categoryGroup: 'GENERAL', categoryColor: '#0ea5e9', plannedAmountCents: 20000 },
  { categoryId: 'c-life', categoryName: '生活费', categoryGroup: 'FLEXIBLE', categoryColor: '#10b981', plannedAmountCents: 80000 },
  { categoryId: 'c-climb', categoryName: '攀岩', categoryGroup: 'HOBBY', categoryColor: '#f97316', plannedAmountCents: 50000 },
]

describe('Pocket 1.0 财务计算规则（PRD 第 03 & 07 节）', () => {
  it('未确认工资到账前，实际收入与日常余额保持为 0，且预算分配率 82.4%、储蓄率 17.6%', () => {
    const bills: FinanceBillInput[] = [
      { id: 'b1', name: '固定账单', categoryId: 'c-fixed', plannedAmountCents: 52000, actualAmountCents: null, status: 'PENDING' },
      { id: 'b2', name: '房租', categoryId: 'c-rent', plannedAmountCents: 100000, actualAmountCents: null, status: 'PENDING' },
    ]
    const summary = computeCycleSummary({
      plannedIncomeCents: 500000,
      plannedSavingsCents: 88000,
      cycleTransactions: [],
      budgetItems: PRD_BUDGETS,
      billInstances: bills,
      cycleSavingsActualCents: 0,
      accounts: ACCOUNTS,
      allTransactions: [],
    })

    expect(summary.totalPlannedBudgetCents).toBe(412000)
    expect(summary.budgetAllocationRate).toBeCloseTo(0.824, 3)
    expect(summary.plannedSavingsRate).toBeCloseTo(0.176, 3)
    expect(summary.actualIncomeCents).toBe(0)
    expect(summary.remainingBudgetCents).toBe(412000)
    expect(summary.unpaidBillsCents).toBe(152000)
    expect(summary.pendingSavingsCents).toBe(88000)
  })

  it('工资到账 + 支付房租 + 存入部分储蓄 ¥500 + 退款冲正：绝不重复扣减，储蓄不计入消费', () => {
    const txs: FinanceTxInput[] = [
      // 1. 确认工资到账 ¥5,000
      { id: 't1', type: 'INCOME', amountCents: 500000, categoryId: 'c-salary', accountId: 'acc-main', toAccountId: null, date: '2026-12-05' },
      // 2. 确认支付房租 ¥1,000
      { id: 't2', type: 'EXPENSE', amountCents: 100000, categoryId: 'c-rent', accountId: 'acc-main', toAccountId: null, date: '2026-12-15', billInstanceId: 'b2' },
      // 3. 攀岩消费 ¥120 + 购物 ¥80 + 退款冲正 ¥30
      { id: 't3', type: 'EXPENSE', amountCents: 12000, categoryId: 'c-climb', accountId: 'acc-main', toAccountId: null, date: '2026-12-17' },
      { id: 't4', type: 'EXPENSE', amountCents: 8000, categoryId: 'c-shop', accountId: 'acc-main', toAccountId: null, date: '2026-12-17' },
      { id: 't5', type: 'REFUND', amountCents: 3000, categoryId: 'c-shop', accountId: 'acc-main', toAccountId: null, date: '2026-12-17' },
      // 4. 实际储蓄转账 ¥500（日常账户 -> 储蓄账户，绝不记作消费）
      { id: 't6', type: 'SAVINGS_TRANSFER', amountCents: 50000, categoryId: null, accountId: 'acc-main', toAccountId: 'acc-save', date: '2026-12-17' },
    ]

    const bills: FinanceBillInput[] = [
      { id: 'b1', name: '固定账单', categoryId: 'c-fixed', plannedAmountCents: 52000, actualAmountCents: null, status: 'PENDING' },
      { id: 'b2', name: '房租', categoryId: 'c-rent', plannedAmountCents: 100000, actualAmountCents: 100000, status: 'PAID' },
    ]

    const summary = computeCycleSummary({
      plannedIncomeCents: 500000,
      plannedSavingsCents: 88000,
      cycleTransactions: txs,
      budgetItems: PRD_BUDGETS,
      billInstances: bills,
      cycleSavingsActualCents: 50000,
      accounts: ACCOUNTS,
      allTransactions: txs,
    })

    // 实际有效支出 = 1000 + 120 + 80 - 30 = ¥1,170（不含储蓄 ¥500）
    expect(summary.actualExpenseCents).toBe(117000)
    // 剩余预算 = 4120 - 1170 = ¥2,950
    expect(summary.remainingBudgetCents).toBe(295000)
    // 房租已支付，待支付固定账单只剩 ¥520（绝不重复扣减房租）
    expect(summary.unpaidBillsCents).toBe(52000)
    // 计划储蓄 ¥880 - 实存 ¥500 = 待储蓄 ¥380
    expect(summary.pendingSavingsCents).toBe(38000)
    // 日常账户余额 = 5000 - 1000 - 120 - 80 + 30 - 500 = ¥3,330；储蓄账户余额 = ¥500
    expect(summary.liquidCashBalanceCents).toBe(333000)
    expect(summary.totalSavingsAssetCents).toBe(50000)
    // 可自由支配金额 = 3330 - 未付固定账单 520 - 待储蓄 380 = ¥2,430
    expect(summary.disposableBalanceCents).toBe(243000)
    // 预计周期结余 = 5000 - 1170 - 520 - 380 = ¥2,930
    expect(summary.projectedCycleSurplusCents).toBe(293000)

    // 日历每日支出：仅计净支出，收入和储蓄绝不计入
    const daily = computeDailyExpenseTotals(txs)
    expect(daily['2026-12-05']).toBeUndefined()
    expect(daily['2026-12-15']).toBe(100000)
    expect(daily['2026-12-17']).toBe(17000) // 120 + 80 - 30 = 170

    // 账户余额核对
    const balances = computeAccountBalances(ACCOUNTS, txs)
    expect(balances.get('acc-main')).toBe(333000)
    expect(balances.get('acc-save')).toBe(50000)
  })
})
