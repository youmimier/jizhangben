export type TxType = 'EXPENSE' | 'INCOME' | 'TRANSFER' | 'REFUND' | 'SAVINGS_TRANSFER'
export type BillStatus = 'PENDING' | 'PAID' | 'SKIPPED' | 'CANCELLED' | 'OVERDUE'
export type IncomeStatus = 'PENDING' | 'PARTIAL' | 'RECEIVED' | 'CANCELLED'

export interface PocketUser {
  id: string
  email: string
  name: string
}

export interface PocketSettings {
  salaryDay: number
  expectedMonthlyIncomeCents: number
  plannedSavingsCents: number
  currency: string
  theme: 'light' | 'dark' | string
}

export interface CycleDTO {
  id: string
  label: string
  startDate: string
  endDate: string
  displayRange: string
  salaryDay: number
  plannedIncomeCents: number
  plannedSavingsCents: number
}

export interface IncomePlanDTO {
  id: string
  cycleId: string
  expectedAmountCents: number
  actualAmountCents: number
  expectedDate: string
  receivedDate: string | null
  accountId: string | null
  status: IncomeStatus
  note: string
}

export interface AccountDTO {
  id: string
  name: string
  type: 'CASH' | 'BANK' | 'EWALLET' | 'CREDIT' | 'SAVINGS'
  color: string
  isDefault: boolean
  isSavings: boolean
  isActive?: boolean
  initialBalanceCents: number
  balanceCents?: number
}

export interface CategoryDTO {
  id: string
  name: string
  type: 'EXPENSE' | 'INCOME'
  group: 'FIXED' | 'FLEXIBLE' | 'GENERAL' | 'HOBBY' | 'INCOME'
  icon: string
  color: string
  defaultBudgetCents: number
  sortOrder: number
  isActive: boolean
}

export interface TransactionDTO {
  id: string
  cycleId: string
  type: TxType
  amountCents: number
  categoryId: string | null
  categoryName: string | null
  categoryColor: string | null
  accountId: string
  accountName: string
  toAccountId: string | null
  toAccountName: string | null
  date: string
  occurredAt: string
  note: string
  refundOfId: string | null
  billInstanceId?: string | null
}

export interface CategoryProgressDTO {
  categoryId: string
  categoryName: string
  categoryGroup: string
  categoryColor: string
  plannedAmountCents: number
  actualSpentCents: number
  remainingCents: number
  usageRatio: number
}

export interface CycleSummaryDTO {
  plannedIncomeCents: number
  actualIncomeCents: number
  actualExpenseCents: number
  totalPlannedBudgetCents: number
  remainingBudgetCents: number
  budgetAllocationRate: number
  plannedSavingsRate: number
  plannedSavingsCents: number
  actualSavingsCents: number
  pendingSavingsCents: number
  unpaidBillsCents: number
  projectedRemainingNecessaryCents: number
  projectedCycleSurplusCents: number
  liquidCashBalanceCents: number
  totalSavingsAssetCents: number
  disposableBalanceCents: number
  categoryProgress: CategoryProgressDTO[]
}

export interface BillInstanceDTO {
  id: string
  recurringBillId: string
  name: string
  categoryId: string
  categoryName: string
  categoryColor: string
  plannedAmountCents: number
  actualAmountCents: number | null
  dueDate: string
  paidDate: string | null
  status: BillStatus
  transactionId: string | null
}

export interface SavingsGoalDTO {
  id: string
  name: string
  targetPerCycleCents: number
  targetTotalCents: number | null
  savingsAccountId: string | null
  isDefault: boolean
  cumulativeCents: number
  cycleSavedCents: number
}

export interface SavingsRecordDTO {
  id: string
  goalId: string
  goalName: string
  fromAccountId: string
  fromAccountName: string
  toAccountId: string
  toAccountName: string
  amountCents: number
  date: string
  note: string
}

export interface DashboardPayload {
  cycle: CycleDTO
  cycles: CycleDTO[]
  settings: PocketSettings | null
  incomePlan: IncomePlanDTO | null
  summary: CycleSummaryDTO
  accounts: AccountDTO[]
  categories: CategoryDTO[]
  billInstances: BillInstanceDTO[]
  savings: {
    plannedPerCycleCents: number
    actualInCycleCents: number
    pendingInCycleCents: number
    cumulativeTotalCents: number
    completionRate: number
    status: 'PENDING' | 'PARTIAL' | 'COMPLETED'
    goals: SavingsGoalDTO[]
    records: SavingsRecordDTO[]
  }
  cycleDailyExpenses: Record<string, number>
  cycleTransactions: TransactionDTO[]
  calendarMonth: string
  calendarDailyExpenses: Record<string, number>
  calendarTransactions: TransactionDTO[]
}

export interface AnalyticsPayload {
  cycle: CycleDTO
  cycles: CycleDTO[]
  summary: CycleSummaryDTO
  dailyTrend: Array<{ date: string; label: string; expenseCents: number; expenseYuan: number }>
  categoryBreakdown: Array<{
    categoryId: string
    name: string
    color: string
    spentCents: number
    spentYuan: number
    sharePercent: number
  }>
  budgetUsage: Array<{
    categoryId: string
    name: string
    color: string
    plannedCents: number
    plannedYuan: number
    spentCents: number
    spentYuan: number
    remainingCents: number
    usagePercent: number
  }>
  cycleComparison: Array<{
    cycleId: string
    label: string
    rangeLabel: string
    incomeCents: number
    incomeYuan: number
    expenseCents: number
    expenseYuan: number
    savingsCents: number
    savingsYuan: number
    cumulativeSavingsCents: number
    cumulativeSavingsYuan: number
    plannedSavingsYuan: number
  }>
}
