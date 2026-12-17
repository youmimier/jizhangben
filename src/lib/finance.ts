/**
 * Pocket 1.0 财务计算引擎（严格遵循 PRD 第 03、05、07 节）
 *
 * 核心铁律：
 * 1. 严格区分「计划数据」与「实际数据」：未确认到账的计划收入不计入实际收入和账户余额；
 *    计划储蓄不等于实际储蓄，仅实际存入金额累计进入储蓄资产。
 * 2. 账户间转账和储蓄转账绝不计入消费或收入。
 * 3. 退款采用独立 REFUND 记录冲正对应分类/当日净支出，不删除历史交易。
 * 4. 严防重复扣减：固定账单确认支付后生成正式支出，不再计入「待支付固定账单」。
 */

export type TxType = 'EXPENSE' | 'INCOME' | 'TRANSFER' | 'REFUND' | 'SAVINGS_TRANSFER'
export type BillStatus = 'PENDING' | 'PAID' | 'SKIPPED' | 'CANCELLED' | 'OVERDUE'
export type IncomeStatus = 'PENDING' | 'PARTIAL' | 'RECEIVED' | 'CANCELLED'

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
}

export interface CycleFinancialSummary {
  /** 预计收入（计划） */
  plannedIncomeCents: number
  /** 实际收入（已确认收入 + 工资已到账） */
  actualIncomeCents: number
  /** 实际有效支出（支出 - 退款冲正，不含转账与储蓄） */
  actualExpenseCents: number
  /** 本周期计划支出预算总额 */
  totalPlannedBudgetCents: number
  /** 剩余预算 = 计划支出预算 - 实际预算支出 */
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
  /** 预计剩余必要支出（未支付固定账单 + 尚未花完的弹性预算？严格按 PRD：未支付固定账单与待储蓄不重复扣减） */
  projectedRemainingNecessaryCents: number
  /** 预计周期结余 = 基准收入 - 实际支出 - 未支付固定账单 - 待储蓄（不重复扣减已付账单） */
  projectedCycleSurplusCents: number
  /** 当前日常账户实际可用资金（不含储蓄专用账户） */
  liquidCashBalanceCents: number
  /** 历史累计储蓄资产（全部储蓄账户余额 / 累计储蓄） */
  totalSavingsAssetCents: number
  /** 可自由支配金额 = 实际可用资金 - 尚未支付的必要账单 - 尚未转入的储蓄 */
  disposableBalanceCents: number
  /** 按分类汇总的预算执行明细 */
  categoryProgress: CategoryBudgetProgress[]
}

/** 计算全量账户的实时余额（严格考虑收支、退款、内部转账、储蓄转账） */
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
 * 规则：
 * - 仅汇总 EXPENSE，退款 REFUND 按日期冲正扣减（最低为 0）。
 * - 收入、转账、储蓄转账绝不计入每日消费金额。
 */
export function computeDailyExpenseTotals(transactions: FinanceTxInput[]): Record<string, number> {
  const map: Record<string, number> = {}
  for (const tx of transactions) {
    if (tx.type === 'EXPENSE') {
      map[tx.date] = (map[tx.date] ?? 0) + tx.amountCents
    } else if (tx.type === 'REFUND') {
      map[tx.date] = Math.max(0, (map[tx.date] ?? 0) - tx.amountCents)
    }
  }
  return map
}

/**
 * 计算当前工资周期的完整财务总览（严格遵循 PRD 第 07 节公式）
 */
export function computeCycleSummary(params: {
  plannedIncomeCents: number
  plannedSavingsCents: number
  cycleTransactions: FinanceTxInput[]
  budgetItems: FinanceBudgetItemInput[]
  billInstances: FinanceBillInput[]
  cycleSavingsActualCents: number
  accounts: FinanceAccountInput[]
  allTransactions: FinanceTxInput[]
}): CycleFinancialSummary {
  const {
    plannedIncomeCents,
    plannedSavingsCents,
    cycleTransactions,
    budgetItems,
    billInstances,
    cycleSavingsActualCents,
    accounts,
    allTransactions,
  } = params

  // 1. 本周期实际收入与实际支出（转账与储蓄绝不计入消费）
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

  // 2. 分类预算执行明细（剩余预算 = 计划支出预算 - 实际预算支出）
  let totalPlannedBudgetCents = 0
  let actualBudgetExpenseCents = 0
  const categoryProgress: CategoryBudgetProgress[] = budgetItems.map((item) => {
    const spent = spentByCategory.get(item.categoryId) ?? 0
    totalPlannedBudgetCents += item.plannedAmountCents
    actualBudgetExpenseCents += spent
    const remaining = item.plannedAmountCents - spent
    const usageRatio = item.plannedAmountCents > 0 ? spent / item.plannedAmountCents : spent > 0 ? 1 : 0
    return {
      categoryId: item.categoryId,
      categoryName: item.categoryName,
      categoryGroup: item.categoryGroup,
      categoryColor: item.categoryColor,
      plannedAmountCents: item.plannedAmountCents,
      actualSpentCents: spent,
      remainingCents: remaining,
      usageRatio,
    }
  })

  // 未列入预算分类的支出同样纳入剩余预算核算，避免统计失真
  const budgetedCategoryIds = new Set(budgetItems.map((b) => b.categoryId))
  let unbudgetedExpenseCents = 0
  for (const [catId, spent] of spentByCategory.entries()) {
    if (!budgetedCategoryIds.has(catId)) unbudgetedExpenseCents += spent
  }
  const remainingBudgetCents = totalPlannedBudgetCents - (actualBudgetExpenseCents + unbudgetedExpenseCents)

  // 3. 待支付固定账单（只计 PENDING / OVERDUE，已 PAID/SKIPPED/CANCELLED 绝不重复扣减）
  let unpaidBillsCents = 0
  for (const bill of billInstances) {
    if (bill.status === 'PENDING' || bill.status === 'OVERDUE') {
      unpaidBillsCents += bill.plannedAmountCents
    }
  }

  // 4. 待储蓄 = max(0, 计划储蓄 - 实际储蓄)
  const actualSavingsCents = Math.max(0, cycleSavingsActualCents)
  const pendingSavingsCents = Math.max(0, plannedSavingsCents - actualSavingsCents)

  // 5. 预计周期结余（PRD 7.3：预计收入 - 实际支出 - 预计剩余必要支出，不重复扣除已付账单）
  const incomeBaseline = Math.max(plannedIncomeCents, actualIncomeCents)
  const projectedRemainingNecessaryCents = unpaidBillsCents + pendingSavingsCents
  const projectedCycleSurplusCents = incomeBaseline - actualExpenseCents - projectedRemainingNecessaryCents

  // 6. 账户真实余额与可自由支配金额（PRD 7.4）
  const accountBalances = computeAccountBalances(accounts, allTransactions)
  let liquidCashBalanceCents = 0
  let totalSavingsAssetCents = 0
  for (const acc of accounts) {
    const bal = accountBalances.get(acc.id) ?? 0
    if (acc.isSavings) totalSavingsAssetCents += bal
    else liquidCashBalanceCents += bal
  }

  // 可自由支配金额 = 实际可用资金 - 尚未支付的必要账单 - 尚未转入的储蓄
  const disposableBalanceCents = liquidCashBalanceCents - unpaidBillsCents - pendingSavingsCents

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
    projectedRemainingNecessaryCents,
    projectedCycleSurplusCents,
    liquidCashBalanceCents,
    totalSavingsAssetCents,
    disposableBalanceCents,
    categoryProgress,
  }
}
