/**
 * Pocket 1.1 财务计算引擎（Personal Finance OS — 严格遵循第 05 / 06 / 08 / 09 / 16 节）
 *
 * 核心铁律：
 * 1. 严格区分 5 类核心资金口径：账户实际资金、剩余预算、可自由支配金额、预计周期结余、储蓄资产。
 * 2. 资产与负债分离：信用卡/借款账户作为负债单独核算，额度绝不计入日常可用资金或自由支配金额；
 *    信用卡消费计入消费并增加负债，信用卡还款属于负债偿还（Bank -> CreditCard 转账），绝不重复计消费。
 * 3. 计划与实际分离：未确认到账的计划收入不计入实际资金；计划储蓄不等于实际储蓄。
 * 4. 资金预留（FundReservation）从可自由支配金额扣除，但不记作实际消费。
 * 5. 双口径预计周期结余：保守预测（假设剩余预算全用完）与当前趋势预测（按日均弹性消费速度推算）分开展示。
 * 6. 严防重复扣减：已支付固定账单、已完成储蓄转账绝不重复扣减。
 */

export type TxType = 'EXPENSE' | 'INCOME' | 'TRANSFER' | 'REFUND' | 'SAVINGS_TRANSFER'
export type BillStatus = 'PENDING' | 'PAID' | 'SKIPPED' | 'CANCELLED' | 'OVERDUE'
export type IncomeStatus = 'PENDING' | 'PARTIAL' | 'RECEIVED' | 'CANCELLED'
export type BudgetWarnLevel = 'none' | 'mild' | 'high' | 'over'

export interface FinanceTxInput {
  id: string
  type: TxType
  amountCents: number
  categoryId: string | null
  accountId: string
  toAccountId: string | null
  date: string
  billInstanceId?: string | null
}

export interface FinanceBudgetItemInput {
  categoryId: string
  categoryName: string
  categoryGroup: string
  categoryColor: string
  plannedAmountCents: number
}

export interface FinanceBillInput {
  id: string
  name: string
  categoryId: string
  plannedAmountCents: number
  actualAmountCents: number | null
  status: BillStatus
}

export interface FinanceAccountInput {
  id: string
  name: string
  initialBalanceCents: number
  isSavings: boolean
  isLiability?: boolean
}

export interface CategoryBudgetProgress {
  categoryId: string
  categoryName: string
  categoryGroup: string
  categoryColor: string
  plannedAmountCents: number
  actualSpentCents: number
  remainingCents: number
  usageRatio: number
  warnLevel: BudgetWarnLevel
}

export interface CycleFinancialSummary {
  /** 预计收入（计划） */
  plannedIncomeCents: number
  /** 实际收入（已确认到账 + 收入流水） */
  actualIncomeCents: number
  /** 实际有效净支出（支出 - 退款冲正，不含转账与储蓄） */
  actualExpenseCents: number
  /** 本周期计划支出预算总额 */
  totalPlannedBudgetCents: number
  /** 剩余预算 = 计划支出预算 - 实际净支出（允许负数） */
  remainingBudgetCents: number
  /** 预算分配率（计划支出预算 / 预计收入） */
  budgetAllocationRate: number
  /** 计划储蓄率（计划储蓄 / 预计收入） */
  plannedSavingsRate: number
  /** 计划储蓄 */
  plannedSavingsCents: number
  /** 本周期实际储蓄 */
  actualSavingsCents: number
  /** 待储蓄 = max(0, 计划储蓄 - 实际储蓄) */
  pendingSavingsCents: number
  /** 尚未支付的固定账单总额（仅 PENDING / OVERDUE） */
  unpaidBillsCents: number
  /** 当前活跃资金预留总额（不计作消费，但从可自由支配金额扣除） */
  activeReservedCents: number
  /** 预计剩余必要支出（未支付固定账单 + 待储蓄 + 活跃预留） */
  projectedRemainingNecessaryCents: number
  /** 预计周期结余（按用户默认预测口径） */
  projectedCycleSurplusCents: number
  /** A. 保守预测周期结余（假设未用完的分类预算全部花完，且不重复扣减待付账单） */
  conservativeSurplusCents: number
  /** B. 当前趋势预测周期结余（按本周期已过天数日均弹性支出推算剩余天数） */
  trendSurplusCents: number
  /** 日常资产账户实际可用资金（不含储蓄专户、不含信用卡负债） */
  liquidCashBalanceCents: number
  /** 历史累计储蓄资产（储蓄专户总余额） */
  totalSavingsAssetCents: number
  /** 总资产（日常资产 + 储蓄资产） */
  totalAssetCents: number
  /** 总负债（信用卡/借款账户待还金额之和，正数表示负债规模） */
  totalLiabilityCents: number
  /** 净资产 = 总资产 - 总负债 */
  netWorthCents: number
  /** 可自由支配金额 = 日常资产实际资金 - 待支付必要账单 - 待储蓄 - 活跃资金预留 */
  disposableBalanceCents: number
  /** 距离下次工资到账的剩余天数 */
  remainingDaysInCycle: number
  /** 本周期已过天数 */
  elapsedDaysInCycle: number
  /** 本周期总天数 */
  totalDaysInCycle: number
  /** 参考日均可用预算 = max(0, 可自由支配金额) / 剩余天数 */
  dailySafeSpendCents: number
  /** 按分类汇总的预算执行明细 */
  categoryProgress: CategoryBudgetProgress[]
}

/**
 * 计算全量账户的实时余额（带符号）：
 * - 资产账户：正数表示可用余额
 * - 负债账户（信用卡）：消费使其余额更负，还款（Bank -> CreditCard 的 TRANSFER）使其余额回升趋近 0
 */
export function computeAccountBalances(
  accounts: FinanceAccountInput[],
  allTransactions: FinanceTxInput[],
): Map<string, number> {
  const balances = new Map<string, number>()
  for (const acc of accounts) {
    balances.set(acc.id, acc.initialBalanceCents)
  }

  for (const tx of allTransactions) {
    const curFrom = balances.get(tx.accountId) ?? 0
    if (tx.type === 'INCOME' || tx.type === 'REFUND') {
      balances.set(tx.accountId, curFrom + tx.amountCents)
    } else if (tx.type === 'EXPENSE') {
      balances.set(tx.accountId, curFrom - tx.amountCents)
    } else if (tx.type === 'TRANSFER' || tx.type === 'SAVINGS_TRANSFER') {
      balances.set(tx.accountId, curFrom - tx.amountCents)
      if (tx.toAccountId) {
        const curTo = balances.get(tx.toAccountId) ?? 0
        balances.set(tx.toAccountId, curTo + tx.amountCents)
      }
    }
  }

  return balances
}

/**
 * 计算日历每日有效支出总额（YYYY-MM-DD -> cents）。
 * 支持按分类集合过滤（如仅看固定支出 / 弹性消费 / 兴趣消费）。
 */
export function computeDailyExpenseTotals(
  transactions: FinanceTxInput[],
  allowedCategoryIds?: Set<string>,
): Record<string, number> {
  const map: Record<string, number> = {}
  for (const tx of transactions) {
    if (allowedCategoryIds && (!tx.categoryId || !allowedCategoryIds.has(tx.categoryId))) {
      continue
    }
    if (tx.type === 'EXPENSE') {
      map[tx.date] = (map[tx.date] ?? 0) + tx.amountCents
    } else if (tx.type === 'REFUND') {
      map[tx.date] = Math.max(0, (map[tx.date] ?? 0) - tx.amountCents)
    }
  }
  return map
}

/**
 * 计算当前工资周期的完整财务总览（Pocket 1.1 Personal Finance OS）
 */
export function computeCycleSummary(params: {
  plannedIncomeCents: number
  incomePlanStatus?: IncomeStatus
  plannedSavingsCents: number
  cycleTransactions: FinanceTxInput[]
  budgetItems: FinanceBudgetItemInput[]
  billInstances: FinanceBillInput[]
  cycleSavingsActualCents: number
  activeReservedCents?: number
  accounts: FinanceAccountInput[]
  allTransactions: FinanceTxInput[]
  elapsedDaysInCycle?: number
  remainingDaysInCycle?: number
  totalDaysInCycle?: number
  budgetWarnPct?: number
  budgetAlertPct?: number
  forecastMode?: 'conservative' | 'trend' | string
}): CycleFinancialSummary {
  const {
    plannedIncomeCents,
    incomePlanStatus = 'PENDING',
    plannedSavingsCents,
    cycleTransactions,
    budgetItems,
    billInstances,
    cycleSavingsActualCents,
    activeReservedCents = 0,
    accounts,
    allTransactions,
    elapsedDaysInCycle = 15,
    remainingDaysInCycle = 15,
    totalDaysInCycle = 30,
    budgetWarnPct = 70,
    budgetAlertPct = 90,
    forecastMode = 'conservative',
  } = params

  // 1. 本周期实际收入与实际净支出（转账、信用卡还款与储蓄绝不计入消费）
  let actualIncomeCents = 0
  let grossExpenseCents = 0
  let refundCents = 0
  const spentByCategory = new Map<string, number>()

  for (const tx of cycleTransactions) {
    if (tx.type === 'INCOME') {
      actualIncomeCents += tx.amountCents
    } else if (tx.type === 'EXPENSE') {
      grossExpenseCents += tx.amountCents
      if (tx.categoryId) {
        spentByCategory.set(tx.categoryId, (spentByCategory.get(tx.categoryId) ?? 0) + tx.amountCents)
      }
    } else if (tx.type === 'REFUND') {
      refundCents += tx.amountCents
      if (tx.categoryId) {
        spentByCategory.set(
          tx.categoryId,
          Math.max(0, (spentByCategory.get(tx.categoryId) ?? 0) - tx.amountCents),
        )
      }
    }
  }

  const actualExpenseCents = Math.max(0, grossExpenseCents - refundCents)

  // 2. 分类预算执行明细与 3 级预警
  let totalPlannedBudgetCents = 0
  let actualBudgetExpenseCents = 0
  const warnRatio = Math.max(1, budgetWarnPct) / 100
  const alertRatio = Math.max(warnRatio * 100, budgetAlertPct) / 100

  const categoryProgress: CategoryBudgetProgress[] = budgetItems.map((item) => {
    const spent = spentByCategory.get(item.categoryId) ?? 0
    totalPlannedBudgetCents += item.plannedAmountCents
    actualBudgetExpenseCents += spent
    const remaining = item.plannedAmountCents - spent
    const usageRatio = item.plannedAmountCents > 0 ? spent / item.plannedAmountCents : spent > 0 ? 1 : 0

    let warnLevel: BudgetWarnLevel = 'none'
    if (remaining < 0 || usageRatio >= 1) warnLevel = 'over'
    else if (usageRatio >= alertRatio) warnLevel = 'high'
    else if (usageRatio >= warnRatio) warnLevel = 'mild'

    return {
      categoryId: item.categoryId,
      categoryName: item.categoryName,
      categoryGroup: item.categoryGroup,
      categoryColor: item.categoryColor,
      plannedAmountCents: item.plannedAmountCents,
      actualSpentCents: spent,
      remainingCents: remaining,
      usageRatio,
      warnLevel,
    }
  })

  const budgetedCategoryIds = new Set(budgetItems.map((b) => b.categoryId))
  let unbudgetedExpenseCents = 0
  for (const [catId, spent] of spentByCategory.entries()) {
    if (!budgetedCategoryIds.has(catId)) unbudgetedExpenseCents += spent
  }
  const remainingBudgetCents = totalPlannedBudgetCents - (actualBudgetExpenseCents + unbudgetedExpenseCents)

  // 3. 待支付固定账单（仅 PENDING / OVERDUE；已 PAID/SKIPPED/CANCELLED 绝不重复扣减）
  let unpaidBillsCents = 0
  const unpaidBillsByCategory = new Map<string, number>()
  for (const bill of billInstances) {
    if (bill.status === 'PENDING' || bill.status === 'OVERDUE') {
      unpaidBillsCents += bill.plannedAmountCents
      unpaidBillsByCategory.set(
        bill.categoryId,
        (unpaidBillsByCategory.get(bill.categoryId) ?? 0) + bill.plannedAmountCents,
      )
    }
  }

  // 4. 待储蓄 = max(0, 计划储蓄 - 实际储蓄)
  const actualSavingsCents = Math.max(0, cycleSavingsActualCents)
  const pendingSavingsCents = Math.max(0, plannedSavingsCents - actualSavingsCents)

  // 5. 双口径预计周期结余（PRD 1.1 第 5.4 节）
  const projectedIncomeTotalCents =
    incomePlanStatus === 'CANCELLED'
      ? actualIncomeCents
      : Math.max(plannedIncomeCents, actualIncomeCents)

  // 5A. 保守预测：对每个分类取 max(剩余正预算, 该分类未付固定账单)，防止固定账单与对应分类预算重复扣减
  let conservativeFutureSpendCents = 0
  const handledBillCats = new Set<string>()
  for (const cp of categoryProgress) {
    const posRem = Math.max(0, cp.remainingCents)
    const catUnpaidBills = unpaidBillsByCategory.get(cp.categoryId) ?? 0
    handledBillCats.add(cp.categoryId)
    conservativeFutureSpendCents += Math.max(posRem, catUnpaidBills)
  }
  for (const [catId, unpaid] of unpaidBillsByCategory.entries()) {
    if (!handledBillCats.has(catId)) conservativeFutureSpendCents += unpaid
  }
  const conservativeSurplusCents =
    projectedIncomeTotalCents -
    actualExpenseCents -
    conservativeFutureSpendCents -
    pendingSavingsCents -
    activeReservedCents

  // 5B. 当前趋势预测：用非固定支出日均消费速度 × 剩余天数 + 未付固定账单 + 待储蓄 + 活跃预留
  const fixedCatIds = new Set(
    budgetItems.filter((b) => b.categoryGroup === 'FIXED').map((b) => b.categoryId),
  )
  let discretionarySpentSoFar = 0
  for (const [catId, spent] of spentByCategory.entries()) {
    if (!fixedCatIds.has(catId)) discretionarySpentSoFar += spent
  }
  const safeElapsed = Math.max(1, elapsedDaysInCycle)
  const safeRemaining = Math.max(0, remainingDaysInCycle)
  const projectedFutureDiscretionaryCents = Math.round(
    (discretionarySpentSoFar / safeElapsed) * safeRemaining,
  )
  const trendSurplusCents =
    projectedIncomeTotalCents -
    actualExpenseCents -
    unpaidBillsCents -
    projectedFutureDiscretionaryCents -
    pendingSavingsCents -
    activeReservedCents

  const projectedRemainingNecessaryCents = unpaidBillsCents + pendingSavingsCents + activeReservedCents
  const projectedCycleSurplusCents =
    forecastMode === 'trend' ? trendSurplusCents : conservativeSurplusCents

  // 6. 资产与负债分离核算（PRD 1.1 第 5.1 & 9 节）
  const accountBalances = computeAccountBalances(accounts, allTransactions)
  let liquidCashBalanceCents = 0
  let totalSavingsAssetCents = 0
  let totalLiabilityCents = 0

  for (const acc of accounts) {
    const bal = accountBalances.get(acc.id) ?? 0
    if (acc.isLiability) {
      // 负债账户：余额为负时代表待还负债，绝不计入资产或可自由支配金额
      if (bal < 0) totalLiabilityCents += Math.abs(bal)
    } else if (acc.isSavings) {
      totalSavingsAssetCents += bal
    } else {
      liquidCashBalanceCents += bal
    }
  }

  const totalAssetCents = liquidCashBalanceCents + totalSavingsAssetCents
  const netWorthCents = totalAssetCents - totalLiabilityCents

  // 可自由支配金额 = 日常资产实际资金 - 待支付必要账单 - 待储蓄 - 活跃资金预留
  const disposableBalanceCents =
    liquidCashBalanceCents - unpaidBillsCents - pendingSavingsCents - activeReservedCents

  const dailySafeSpendCents =
    disposableBalanceCents > 0
      ? Math.round(disposableBalanceCents / Math.max(1, safeRemaining || 1))
      : 0

  const budgetAllocationRate = plannedIncomeCents > 0 ? totalPlannedBudgetCents / plannedIncomeCents : 0
  const plannedSavingsRate = plannedIncomeCents > 0 ? plannedSavingsCents / plannedIncomeCents : 0

  return {
    plannedIncomeCents,
    actualIncomeCents,
    actualExpenseCents,
    totalPlannedBudgetCents,
    remainingBudgetCents,
    budgetAllocationRate,
    plannedSavingsRate,
    plannedSavingsCents,
    actualSavingsCents,
    pendingSavingsCents,
    unpaidBillsCents,
    activeReservedCents,
    projectedRemainingNecessaryCents,
    projectedCycleSurplusCents,
    conservativeSurplusCents,
    trendSurplusCents,
    liquidCashBalanceCents,
    totalSavingsAssetCents,
    totalAssetCents,
    totalLiabilityCents,
    netWorthCents,
    disposableBalanceCents,
    remainingDaysInCycle: safeRemaining,
    elapsedDaysInCycle: safeElapsed,
    totalDaysInCycle: Math.max(1, totalDaysInCycle),
    dailySafeSpendCents,
    categoryProgress,
  }
}

/** 计算连续完成储蓄目标的周期数（从最新周期往前连续计数） */
export function computeSavingsStreak(
  cyclesDesc: Array<{ plannedSavingsCents: number; actualSavingsCents: number }>,
): number {
  let streak = 0
  for (const c of cyclesDesc) {
    if (c.plannedSavingsCents > 0 && c.actualSavingsCents >= c.plannedSavingsCents) {
      streak += 1
    } else {
      break
    }
  }
  return streak
}
