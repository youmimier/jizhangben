/**
 * Money Flow —— 领域模型（唯一类型来源）
 *
 * 三条硬性约定：
 * 1. 所有金额字段以「整数分」存储，字段名统一以 Cents 结尾，禁止用浮点数存钱。
 * 2. 所有日期字段以「本地日期字符串」存储：日期 `YYYY-MM-DD`，月份 `YYYY-MM`，时间 ISO 字符串（仅创建时间等审计字段用）。
 * 3. 预算、真实资金、计划支出、储蓄是四个互相独立的概念，不共用金额字段。
 */

export type ID = string

/** 本地日期字符串 YYYY-MM-DD（不含时区信息，避免跨时区落错月份） */
export type DateKey = string
/** 本地月份字符串 YYYY-MM */
export type MonthKey = string
/** ISO 时间戳，仅用于 createdAt / updatedAt 等审计字段 */
export type Timestamp = string

/* ------------------------------------------------------------------ */
/* 账户与资金                                                          */
/* ------------------------------------------------------------------ */

export type AccountType = 'cash' | 'bank' | 'ewallet' | 'credit'

export interface Account {
  id: ID
  name: string
  /** 初始资金（分）。账户余额的起点。 */
  initialBalanceCents: number
  isDefault: boolean
  /** Wallet 风格多账户视觉与类型属性（老数据缺省兼容） */
  type?: AccountType
  color?: string
  icon?: string
  archived?: boolean
  createdAt: Timestamp
  updatedAt: Timestamp
}

/** 手动资金调整（补记、纠错）。必须填写原因。 */
export interface BalanceAdjustment {
  id: ID
  /** 正数=增加可用资金，负数=减少可用资金 */
  amountCents: number
  reason: string
  date: DateKey
  month: MonthKey
  createdAt: Timestamp
}

/* ------------------------------------------------------------------ */
/* 分类                                                                */
/* ------------------------------------------------------------------ */

export type CategoryGroup = 'living' | 'entertainment' | 'shopping' | 'other'

export interface Category {
  id: ID
  name: string
  /** 线性图标名，映射到 CategoryIcon.vue */
  icon: string
  /** 十六进制色值 */
  color: string
  group: CategoryGroup
  /** 收入分类用 income，支出/计划支出用 expense */
  type: 'expense' | 'income'
  /** 停用而不是删除：已产生历史数据的分类只允许停用 */
  isActive: boolean
  /** 是否纳入预算统计（false 时只记账、不占预算） */
  includeInBudget: boolean
  sortOrder: number
  createdAt: Timestamp
  updatedAt: Timestamp
}

/* ------------------------------------------------------------------ */
/* 真实账单                                                            */
/* ------------------------------------------------------------------ */

export type TransactionType = 'income' | 'expense' | 'transfer'

export interface Transaction {
  id: ID
  type: TransactionType
  /** 真实金额（分），恒为正数；方向由 type 决定 */
  amountCents: number
  categoryId: ID | null
  date: DateKey
  /** 由 date 派生并建索引，用于按月查询；写入时统一由 service 生成 */
  month: MonthKey
  /** 可选消费时间 HH:mm，仅用于展示，不参与统计 */
  time?: string | null
  note: string
  accountId: ID
  /** 账户间转账的目标账户 id（仅 type='transfer' 有值） */
  toAccountId?: ID | null
  /** 是否计入预算（仅 expense 有意义；收入/转账恒为 false） */
  budgetImpact: boolean
  /** 由计划支出确认生成时，记录来源计划 id，用于防重复确认 */
  sourcePlanId?: ID | null
  createdAt: Timestamp
  updatedAt: Timestamp
}

/* ------------------------------------------------------------------ */
/* 计划支出                                                            */
/* ------------------------------------------------------------------ */

export type PlannedStatus = 'pending' | 'confirmed' | 'cancelled' | 'overdue'

export interface PlannedTransaction {
  id: ID
  /** 计划类型：支出占用预算，收入不占用预算 */
  type: 'expense' | 'income'
  amountCents: number
  categoryId: ID
  plannedDate: DateKey
  /** 由 plannedDate 派生，跨月计划归属其计划日期所在月份 */
  month: MonthKey
  note: string
  status: PlannedStatus
  /** 由周期账单生成时记录来源规则 id */
  recurrenceId?: ID | null
  /** 确认后指向生成的真实账单 id，用于幂等校验 */
  confirmedTransactionId?: ID | null
  confirmedAt?: Timestamp | null
  createdAt: Timestamp
  updatedAt: Timestamp
}

export type RecurrenceFrequency = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom'

/** 周期性账单规则：只生成待确认计划，绝不自动记账 */
export interface Recurrence {
  id: ID
  name: string
  /** 周期类型：支出（房租/会员）或收入（工资/房租收入） */
  type: 'expense' | 'income'
  frequency: RecurrenceFrequency
  /** 间隔倍数，如「每 2 周」frequency=weekly, interval=2 */
  interval: number
  startDate: DateKey
  endDate?: DateKey | null
  /** monthly/yearly 用：每月几号（29-31 号自动落到月末） */
  dayOfMonth?: number | null
  /** weekly 用：1=周一 … 7=周日 */
  weekday?: number | null
  amountCents: number
  categoryId: ID
  note: string
  enabled: boolean
  /** 下一次应生成待确认计划的日期 */
  nextDate: DateKey
  createdAt: Timestamp
  updatedAt: Timestamp
}

/* ------------------------------------------------------------------ */
/* 预算                                                                */
/* ------------------------------------------------------------------ */

export type BudgetPeriodType = 'monthly' | 'weekly'
export type BudgetMode = 'auto' | 'manual'

export interface Budget {
  id: ID
  periodType: BudgetPeriodType
  /** 周期第一天（local date）。monthly 为 YYYY-MM-01，weekly 为周一或设置的周起始日 */
  periodStart: DateKey
  periodEnd: DateKey
  /** 月度预算恒为所属月份；周预算也记录其起始日所在月份，便于按月列出 */
  month: MonthKey
  totalAmountCents: number
  /** 周预算：auto = 由月预算自动分配，manual = 用户手填 */
  mode: BudgetMode
  /** 快照标记：历史月份预算一经确认即冻结，不随设置变化 */
  locked: boolean
  createdAt: Timestamp
  updatedAt: Timestamp
}

/** 分类预算是所属月预算的子预算，不额外增加总预算 */
export interface CategoryBudget {
  id: ID
  budgetId: ID
  month: MonthKey
  categoryId: ID
  amountCents: number
  createdAt: Timestamp
  updatedAt: Timestamp
}

/** 预算调整审计 */
export interface BudgetChangeLog {
  id: ID
  budgetId: ID
  month: MonthKey
  field: 'totalAmountCents' | 'categoryAmountCents'
  categoryId?: ID | null
  beforeCents: number
  afterCents: number
  reason: string
  changedAt: Timestamp
}

/** 月初收入与预算偏好，用于智能预算推荐（保存后生成 budgets） */
export interface MonthlyPlan {
  id: MonthKey
  expectedIncomeCents: number
  fixedExpenseCents: number
  savingsTargetCents: number
  /** 推荐结果：分类 id -> 金额（分）。用户可改，确认后写入 categoryBudgets */
  allocations: Record<ID, number>
  emergencyFundCents: number
  confirmed: boolean
  createdAt: Timestamp
  updatedAt: Timestamp
}

/* ------------------------------------------------------------------ */
/* 储蓄                                                                */
/* ------------------------------------------------------------------ */

export type SavingsGoalStatus = 'active' | 'achieved' | 'archived'
export type SavingsRecordType = 'deposit' | 'withdrawal'

export interface SavingsGoal {
  id: ID
  name: string
  targetAmountCents: number
  /** 由 savingsRecords 汇总派生并冗余保存，写入必须在事务内完成 */
  currentAmountCents: number
  targetDate?: DateKey | null
  description: string
  status: SavingsGoalStatus
  color: string
  createdAt: Timestamp
  updatedAt: Timestamp
}

export interface SavingsRecord {
  id: ID
  goalId: ID
  type: SavingsRecordType
  amountCents: number
  date: DateKey
  month: MonthKey
  note: string
  /** 由固定储蓄计划确认生成 */
  sourcePlanId?: ID | null
  /** 由月底结余转存生成，保证同一笔结余不会重复转存 */
  monthClosingId?: ID | null
  createdAt: Timestamp
}

export type SavingsPendingStatus = 'pending' | 'confirmed' | 'skipped'

/**
 * 固定储蓄计划生成的「待确认存入」。
 * 只有用户确认后才会写入 savingsRecords 并更新目标余额。
 */
export interface SavingsPendingDeposit {
  id: ID
  /** 来源固定储蓄计划；规则删除后置空，但记录保留 */
  planId: ID | null
  goalId: ID
  amountCents: number
  dueDate: DateKey
  month: MonthKey
  status: SavingsPendingStatus
  /** 确认后指向生成的储蓄流水，用于幂等 */
  recordId?: ID | null
  note: string
  createdAt: Timestamp
  confirmedAt?: Timestamp | null
}

/** 固定储蓄计划：只生成待确认存钱计划 */
export interface SavingsPlan {
  id: ID
  goalId: ID
  monthlyAmountCents: number
  dayOfMonth: number
  startDate: DateKey
  endDate?: DateKey | null
  enabled: boolean
  nextDate: DateKey
  createdAt: Timestamp
  updatedAt: Timestamp
}

export interface MonthClosingAllocation {
  goalId: ID
  amountCents: number
}

/** 月底结余报告：用户确认前不改动任何储蓄余额 */
export interface MonthClosing {
  id: ID
  month: MonthKey
  totalBudgetCents: number
  actualExpenseCents: number
  surplusCents: number
  allocations: MonthClosingAllocation[]
  /** 结余中保留在可用资金的部分 */
  retainedCents: number
  status: 'draft' | 'confirmed'
  createdAt: Timestamp
  confirmedAt?: Timestamp | null
}

/* ------------------------------------------------------------------ */
/* 设置                                                                */
/* ------------------------------------------------------------------ */

export type ThemeMode = 'light' | 'dark' | 'system'

export interface BudgetThresholds {
  /** 0 ~ normalMax：正常 */
  normalMax: number
  /** normalMax+1 ~ warnMax：提醒 */
  warnMax: number
  /** warnMax+1 ~ dangerMax：接近上限 */
  dangerMax: number
}

export interface AppSettings {
  /** 单例记录，固定 id = 'app' */
  id: 'app'
  currency: 'CNY' | 'USD' | 'EUR' | 'JPY' | 'HKD' | string
  currencySymbol: string
  /** 1=周一 … 7=周日 */
  weekStart: number
  thresholds: BudgetThresholds
  theme: ThemeMode
  defaultBudgetMode: BudgetMode
  /** 每月固定储蓄日 */
  monthlySavingsDay: number
  remindersEnabled: boolean
  updatedAt: Timestamp
}

/** 内部键值表：数据库版本标记、演示数据开关等 */
export interface MetaRecord {
  key: string
  value: string
  updatedAt: Timestamp
}

/** 本地快照的触发原因 */
export type SnapshotReason = 'before-import' | 'before-clear' | 'before-restore' | 'manual'

/**
 * 本地快照：导入 / 清空 / 恢复前自动保存的一份完整数据。
 * payload 是备份文件的 JSON 字符串，与导出的 .json 结构完全一致，可直接恢复。
 * 只保留最近若干份，见 MAX_SNAPSHOTS。
 */
export interface BackupSnapshot {
  id: string
  createdAt: Timestamp
  reason: SnapshotReason
  schemaVersion: number
  /** 备份 JSON 原文 */
  payload: string
  sizeBytes: number
  transactionCount: number
  /** 人类可读摘要，例如「12 笔账单 · 3 个目标」 */
  summary: string
}

/* ------------------------------------------------------------------ */
/* 派生视图模型（不落库）                                              */
/* ------------------------------------------------------------------ */

/** 首页核心资金卡片 */
export interface MoneyOverview {
  monthBudgetCents: number
  actualExpenseCents: number
  budgetRemainingCents: number
  plannedPendingCents: number
  /** 可自由支配 = 预算剩余 - 未完成计划占用 */
  availableToSpendCents: number
  /** 账户真实可用余额（含初始资金、收入、支出、储蓄），与预算无关 */
  cashBalanceCents: number
  savingsBalanceCents: number
  totalAssetsCents: number
}

export interface CategoryBudgetProgress {
  categoryId: ID
  budgetCents: number
  spentCents: number
  plannedCents: number
  /** 分类预算剩余 = 预算 - 实际支出 */
  remainingCents: number
  /** 扣除未完成计划后的可自由支配金额 */
  availableCents: number
  /** 0~1+，可能超过 1 */
  usageRatio: number
  level: 'normal' | 'warning' | 'danger' | 'over'
}

export interface WeekBudgetProgress {
  periodStart: DateKey
  periodEnd: DateKey
  budgetCents: number
  spentCents: number
  plannedCents: number
  remainingCents: number
  availableToSpendCents: number
}

export interface MonthForecast {
  month: MonthKey
  monthBudgetCents: number
  actualExpenseCents: number
  pendingPlannedCents: number
  dailyAverageCents: number
  projectedRemainingDailyCents: number
  projectedExpenseCents: number
  projectedSurplusCents: number
  /** 预测始终是估算值，UI 必须标注 */
  isEstimate: true
  daysPassed: number
  daysRemaining: number
}
