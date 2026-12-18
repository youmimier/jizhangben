import { describe, expect, it } from 'vitest'
import {
  computeAccountBalances,
  computeCycleSummary,
  computeDailyExpenseTotals,
  computeSavingsStreak,
  type FinanceAccountInput,
  type FinanceBillInput,
  type FinanceBudgetItemInput,
  type FinanceTxInput,
} from '@/lib/finance'

const ACCOUNTS: FinanceAccountInput[] = [
  { id: 'acc-main', name: '日常账户', initialBalanceCents: 0, isSavings: false, isLiability: false },
  { id: 'acc-wallet', name: '微信钱包', initialBalanceCents: 100000, isSavings: false, isLiability: false },
  { id: 'acc-save', name: '储蓄账户', initialBalanceCents: 0, isSavings: true, isLiability: false },
  { id: 'acc-cc', name: '招行信用卡', initialBalanceCents: 0, isSavings: false, isLiability: true },
]

// PRD 1.1 第 2.2 节初始预算分配：总支出预算 ¥4,120（82.4%）+ 储蓄 ¥880（17.6%）= ¥5,000
const PRD_BUDGETS: FinanceBudgetItemInput[] = [
  { categoryId: 'c-fixed', categoryName: '固定账单', categoryGroup: 'FIXED', categoryColor: '#475569', plannedAmountCents: 52000 },
  { categoryId: 'c-rent', categoryName: '房租', categoryGroup: 'FIXED', categoryColor: '#6366f1', plannedAmountCents: 100000 },
  { categoryId: 'c-ent', categoryName: '娱乐支出', categoryGroup: 'FLEXIBLE', categoryColor: '#ec4899', plannedAmountCents: 80000 },
  { categoryId: 'c-shop', categoryName: '购物生活', categoryGroup: 'FLEXIBLE', categoryColor: '#f59e0b', plannedAmountCents: 30000 },
  { categoryId: 'c-comm', categoryName: '话费/GPT/车费', categoryGroup: 'GENERAL', categoryColor: '#0ea5e9', plannedAmountCents: 20000 },
  { categoryId: 'c-life', categoryName: '生活费', categoryGroup: 'FLEXIBLE', categoryColor: '#10b981', plannedAmountCents: 80000 },
  { categoryId: 'c-climb', categoryName: '攀岩', categoryGroup: 'HOBBY', categoryColor: '#f97316', plannedAmountCents: 50000 },
]

describe('Pocket 1.1 财务引擎核心规则（第 05 / 06 / 08 / 09 / 16 节）', () => {
  it('1. 工资未到账不计入实际收入，且可自由支配资金按真实资产扣减（不为预算余额虚增）', () => {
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
      accounts: [
        { id: 'acc-main', name: '日常账户', initialBalanceCents: 0, isSavings: false, isLiability: false },
        { id: 'acc-save', name: '储蓄账户', initialBalanceCents: 0, isSavings: true, isLiability: false },
      ],
      allTransactions: [],
    })

    expect(summary.totalPlannedBudgetCents).toBe(412000)
    expect(summary.budgetAllocationRate).toBeCloseTo(0.824, 3)
    expect(summary.plannedSavingsRate).toBeCloseTo(0.176, 3)
    expect(summary.actualIncomeCents).toBe(0)
    expect(summary.remainingBudgetCents).toBe(412000)
    // 账户余额 0，待付账单 1520 + 待储蓄 880 = 2400 -> 可自由支配为 -2400（如实反映实际资金不足）
    expect(summary.disposableBalanceCents).toBe(-240000)
    expect(summary.dailySafeSpendCents).toBe(0)
  })

  it('2. 工资到账 + 房租支付 + 储蓄转账 ¥500 + 退款冲正 + 资金预留 ¥300：绝不重复扣减，双口径预测清晰分离', () => {
    const txs: FinanceTxInput[] = [
      { id: 't1', type: 'INCOME', amountCents: 500000, categoryId: 'c-salary', accountId: 'acc-main', toAccountId: null, date: '2026-12-05' },
      { id: 't2', type: 'EXPENSE', amountCents: 100000, categoryId: 'c-rent', accountId: 'acc-main', toAccountId: null, date: '2026-12-15', billInstanceId: 'b2' },
      { id: 't3', type: 'EXPENSE', amountCents: 12000, categoryId: 'c-climb', accountId: 'acc-main', toAccountId: null, date: '2026-12-17' },
      { id: 't4', type: 'EXPENSE', amountCents: 10000, categoryId: 'c-shop', accountId: 'acc-main', toAccountId: null, date: '2026-12-17' },
      { id: 't5', type: 'REFUND', amountCents: 5000, categoryId: 'c-shop', accountId: 'acc-main', toAccountId: null, date: '2026-12-17' },
      { id: 't6', type: 'SAVINGS_TRANSFER', amountCents: 50000, categoryId: null, accountId: 'acc-main', toAccountId: 'acc-save', date: '2026-12-17' },
    ]

    const bills: FinanceBillInput[] = [
      { id: 'b1', name: '固定账单', categoryId: 'c-fixed', plannedAmountCents: 52000, actualAmountCents: null, status: 'PENDING' },
      { id: 'b2', name: '房租', categoryId: 'c-rent', plannedAmountCents: 100000, actualAmountCents: 100000, status: 'PAID' },
    ]

    const summary = computeCycleSummary({
      plannedIncomeCents: 500000,
      incomePlanStatus: 'RECEIVED',
      plannedSavingsCents: 88000,
      cycleTransactions: txs,
      budgetItems: PRD_BUDGETS,
      billInstances: bills,
      cycleSavingsActualCents: 50000,
      activeReservedCents: 30000, // 资金预留 ¥300（不计入消费）
      accounts: [
        { id: 'acc-main', name: '日常账户', initialBalanceCents: 0, isSavings: false, isLiability: false },
        { id: 'acc-save', name: '储蓄账户', initialBalanceCents: 0, isSavings: true, isLiability: false },
      ],
      allTransactions: txs,
      elapsedDaysInCycle: 10,
      remainingDaysInCycle: 20,
      totalDaysInCycle: 30,
    })

    // 有效支出 = 1000 + 120 + 100 - 50 = ¥1,170（储蓄 ¥500 与资金预留 ¥300 绝不计入消费）
    expect(summary.actualExpenseCents).toBe(117000)
    // 购物分类净支出 100 - 50 = 50 -> 剩余 300 - 50 = 250
    const shop = summary.categoryProgress.find((c) => c.categoryId === 'c-shop')!
    expect(shop.actualSpentCents).toBe(5000)
    expect(shop.remainingCents).toBe(25000)
    // 日常资金 = 5000 - 1170 - 500 = 3330；可自由支配 = 3330 - 520(未付账单) - 380(待储蓄) - 300(预留) = ¥2,130
    expect(summary.liquidCashBalanceCents).toBe(333000)
    expect(summary.disposableBalanceCents).toBe(213000)
    // A. 保守预测结余：收入 5000 - 支出 1170 - 剩余预算(含未付固定账单且不重复扣减) 2950 - 待储蓄 380 - 预留 300 = +200？
    // 校验：4120 预算全用完 + 500已存 + 380待存 = 5000，再扣 300 预留 = -300? Wait: actualExpense(1170)+conservativeFuture(2950)=4120!
    // 5000 - 4120 - 380(待储蓄) - 300(预留) = +200（因为已存 500 在账户转账里不在 expense 中）
    expect(summary.conservativeSurplusCents).toBe(20000)
    // B. 趋势预测：弹性已支 170（10天）-> 日均 17 -> 剩 20 天预测弹性 340 -> 5000 - 1170 - 520 - 340 - 380 - 300 = 2290
    expect(summary.trendSurplusCents).toBe(229000)

    const daily = computeDailyExpenseTotals(txs)
    expect(daily['2026-12-05']).toBeUndefined()
    expect(daily['2026-12-17']).toBe(17000)
  })

  it('3. 信用卡消费增加消费与负债，信用卡还款减少负债且不重复计消费；资产内部转账不改变总资产与净资产', () => {
    const txs: FinanceTxInput[] = [
      // 日常账户内部转 ¥200 到微信钱包（资产总额不变）
      { id: 'tr1', type: 'TRANSFER', amountCents: 20000, categoryId: null, accountId: 'acc-wallet', toAccountId: 'acc-main', date: '2026-12-06' },
      // 信用卡消费 ¥300（计入消费 + 信用卡负债增加 ¥300）
      { id: 'cc1', type: 'EXPENSE', amountCents: 30000, categoryId: 'c-ent', accountId: 'acc-cc', toAccountId: null, date: '2026-12-08' },
      // 银行卡给信用卡还款 ¥200（负债降至 ¥100，绝不重复计入消费）
      { id: 'cc2', type: 'TRANSFER', amountCents: 20000, categoryId: null, accountId: 'acc-wallet', toAccountId: 'acc-cc', date: '2026-12-10' },
    ]

    const summary = computeCycleSummary({
      plannedIncomeCents: 500000,
      plannedSavingsCents: 88000,
      cycleTransactions: txs,
      budgetItems: PRD_BUDGETS,
      billInstances: [],
      cycleSavingsActualCents: 0,
      accounts: ACCOUNTS,
      allTransactions: txs,
    })

    // 有效消费仅 ¥300（不含内部转账 ¥200 与信用卡还款 ¥200）
    expect(summary.actualExpenseCents).toBe(30000)
    // 资产余额：acc-main=200, acc-wallet=1000-200-200=600 -> 总资产 ¥800
    expect(summary.totalAssetCents).toBe(80000)
    // 负债余额：信用卡消费 300 - 还款 200 = 待还负债 ¥100
    expect(summary.totalLiabilityCents).toBe(10000)
    // 净资产 = 800 - 100 = ¥700（初始 1000 - 消费 300 = 700，完全守恒！）
    expect(summary.netWorthCents).toBe(70000)

    const balances = computeAccountBalances(ACCOUNTS, txs)
    expect(balances.get('acc-cc')).toBe(-10000)
  })

  it('4. 预算超支如实显示负数，三级预警（70%/90%/100%）与连续储蓄达标周期准确计算', () => {
    const txs: FinanceTxInput[] = [
      // 娱乐预算 800，实际消费 900 -> 剩余 -100（over）
      { id: 'e1', type: 'EXPENSE', amountCents: 90000, categoryId: 'c-ent', accountId: 'acc-main', toAccountId: null, date: '2026-12-10' },
      // 攀岩预算 500，实际消费 460 -> 92%（high）
      { id: 'e2', type: 'EXPENSE', amountCents: 46000, categoryId: 'c-climb', accountId: 'acc-main', toAccountId: null, date: '2026-12-11' },
      // 购物预算 300，实际消费 225 -> 75%（mild）
      { id: 'e3', type: 'EXPENSE', amountCents: 22500, categoryId: 'c-shop', accountId: 'acc-main', toAccountId: null, date: '2026-12-12' },
    ]
    const summary = computeCycleSummary({
      plannedIncomeCents: 500000,
      plannedSavingsCents: 88000,
      cycleTransactions: txs,
      budgetItems: PRD_BUDGETS,
      billInstances: [],
      cycleSavingsActualCents: 0,
      accounts: ACCOUNTS,
      allTransactions: txs,
      budgetWarnPct: 70,
      budgetAlertPct: 90,
    })

    const ent = summary.categoryProgress.find((c) => c.categoryId === 'c-ent')!
    const climb = summary.categoryProgress.find((c) => c.categoryId === 'c-climb')!
    const shop = summary.categoryProgress.find((c) => c.categoryId === 'c-shop')!
    expect(ent.remainingCents).toBe(-10000)
    expect(ent.warnLevel).toBe('over')
    expect(climb.warnLevel).toBe('high')
    expect(shop.warnLevel).toBe('mild')

    expect(
      computeSavingsStreak([
        { plannedSavingsCents: 88000, actualSavingsCents: 90000 },
        { plannedSavingsCents: 88000, actualSavingsCents: 88000 },
        { plannedSavingsCents: 88000, actualSavingsCents: 50000 },
      ]),
    ).toBe(2)
  })
})
