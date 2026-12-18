import { z } from 'zod'

export const registerSchema = z.object({
  email: z.string().email('请输入有效邮箱'),
  name: z.string().trim().min(1, '请输入昵称').max(40, '昵称不超过 40 字'),
  password: z.string().min(6, '密码至少 6 位').max(72),
})

export const loginSchema = z.object({
  email: z.string().email('请输入有效邮箱'),
  password: z.string().min(1, '请输入密码'),
})

export const dateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式需为 YYYY-MM-DD')

export const createTransactionSchema = z.object({
  type: z.enum(['EXPENSE', 'INCOME', 'TRANSFER', 'REFUND']),
  amountCents: z.number().int().positive('金额必须大于 0'),
  categoryId: z.string().uuid().nullable().optional(),
  accountId: z.string().uuid('请选择账户'),
  toAccountId: z.string().uuid().nullable().optional(),
  date: dateKeySchema,
  time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  note: z.string().max(120).optional().default(''),
  refundOfId: z.string().uuid().nullable().optional(),
})

export const updateTransactionSchema = createTransactionSchema.partial()

export const confirmIncomeSchema = z.object({
  cycleId: z.string().uuid(),
  expectedAmountCents: z.number().int().nonnegative().optional(),
  actualAmountCents: z.number().int().nonnegative(),
  receivedDate: dateKeySchema.optional(),
  accountId: z.string().uuid().optional(),
  status: z.enum(['PENDING', 'PARTIAL', 'RECEIVED', 'CANCELLED']).optional(),
  applyAsDefault: z.boolean().optional().default(false),
  note: z.string().max(120).optional().default(''),
})

export const updateBudgetItemSchema = z.object({
  cycleId: z.string().uuid(),
  categoryId: z.string().uuid(),
  plannedAmountCents: z.number().int().nonnegative('预算金额不能为负'),
  applyAsDefault: z.boolean().optional().default(false),
})

export const adjustBudgetSchema = z.object({
  cycleId: z.string().uuid(),
  fromCategoryId: z.string().uuid('请选择调出分类'),
  toCategoryId: z.string().uuid('请选择调入分类'),
  amountCents: z.number().int().positive('调配金额必须大于 0'),
  reason: z.string().max(120).optional().default(''),
})

export const createReservationSchema = z.object({
  cycleId: z.string().uuid(),
  name: z.string().trim().min(1, '请输入预留名称').max(40),
  purpose: z.string().max(120).optional().default(''),
  amountCents: z.number().int().positive('预留金额必须大于 0'),
})

export const updateReservationSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  purpose: z.string().max(120).optional(),
  amountCents: z.number().int().positive().optional(),
  status: z.enum(['ACTIVE', 'RELEASED', 'CANCELLED']).optional(),
})

export const createRecurringTemplateSchema = z.object({
  name: z.string().trim().min(1, '请输入模板名称').max(40),
  type: z.enum(['EXPENSE', 'INCOME', 'TRANSFER']).default('EXPENSE'),
  amountCents: z.number().int().positive('金额必须大于 0'),
  categoryId: z.string().uuid().nullable().optional(),
  accountId: z.string().uuid('请选择账户'),
  toAccountId: z.string().uuid().nullable().optional(),
  dayOfMonth: z.number().int().min(1).max(28).default(1),
  note: z.string().max(120).optional().default(''),
  isActive: z.boolean().optional().default(true),
})

export const updateRecurringTemplateSchema = createRecurringTemplateSchema.partial()

export const updateCycleSchema = z.object({
  plannedSavingsCents: z.number().int().nonnegative('计划储蓄不能为负').optional(),
  applyAsDefault: z.boolean().optional().default(false),
  action: z.enum(['sync-bills']).optional(),
})

export const createSavingsGoalSchema = z.object({
  name: z.string().trim().min(1, '请输入目标名称').max(40),
  targetPerCycleCents: z.number().int().nonnegative('每周期目标不能为负'),
  targetTotalCents: z.number().int().positive().nullable().optional(),
  savingsAccountId: z.string().uuid().nullable().optional(),
  deadline: dateKeySchema.nullable().optional(),
  priority: z.number().int().min(1).max(3).optional().default(2),
  status: z.enum(['ACTIVE', 'COMPLETED', 'PAUSED']).optional().default('ACTIVE'),
})

export const updateSavingsGoalSchema = createSavingsGoalSchema.partial().extend({
  isActive: z.boolean().optional(),
})

export const payBillInstanceSchema = z.object({
  actualAmountCents: z.number().int().positive('支付金额必须大于 0'),
  accountId: z.string().uuid('请选择付款账户'),
  paidDate: dateKeySchema,
  note: z.string().max(120).optional(),
})

export const updateBillStatusSchema = z.object({
  status: z.enum(['PENDING', 'SKIPPED', 'CANCELLED']),
})

export const createRecurringBillSchema = z.object({
  name: z.string().trim().min(1, '请输入账单名称').max(40),
  categoryId: z.string().uuid('请选择分类'),
  accountId: z.string().uuid().nullable().optional(),
  amountCents: z.number().int().positive('金额必须大于 0'),
  dueDay: z.number().int().min(1).max(28),
  remindDaysBefore: z.number().int().min(0).max(14).optional().default(3),
  remindEnabled: z.boolean().optional().default(true),
  note: z.string().max(120).optional().default(''),
  isActive: z.boolean().optional().default(true),
})

export const updateRecurringBillSchema = createRecurringBillSchema.partial()

export const createSavingsDepositSchema = z.object({
  cycleId: z.string().uuid(),
  goalId: z.string().uuid(),
  fromAccountId: z.string().uuid('请选择转出账户'),
  toAccountId: z.string().uuid('请选择储蓄账户'),
  amountCents: z.number().int().positive('存入金额必须大于 0'),
  date: dateKeySchema,
  note: z.string().max(120).optional().default(''),
})

export const updateSettingsSchema = z.object({
  salaryDay: z.number().int().min(1).max(28).optional(),
  expectedMonthlyIncomeCents: z.number().int().nonnegative().optional(),
  plannedSavingsCents: z.number().int().nonnegative().optional(),
  currency: z.string().min(3).max(6).optional(),
  theme: z.enum(['light', 'dark']).optional(),
  budgetWarnPct: z.number().int().min(30).max(95).optional(),
  budgetAlertPct: z.number().int().min(50).max(100).optional(),
  forecastMode: z.enum(['conservative', 'trend']).optional(),
  heatMidRatio: z.number().min(0.5).max(3).optional(),
  heatHighRatio: z.number().min(1).max(5).optional(),
  safetyLineCents: z.number().int().nonnegative().optional(),
})

export const createCategorySchema = z.object({
  name: z.string().trim().min(1, '请输入分类名称').max(30),
  type: z.enum(['EXPENSE', 'INCOME']),
  group: z.enum(['FIXED', 'FLEXIBLE', 'GENERAL', 'HOBBY', 'INCOME']).default('FLEXIBLE'),
  icon: z.string().max(30).default('tag'),
  color: z.string().max(20).default('#52525b'),
  defaultBudgetCents: z.number().int().nonnegative().default(0),
})

export const updateCategorySchema = createCategorySchema.partial().extend({
  isActive: z.boolean().optional(),
})

export const createAccountSchema = z.object({
  name: z.string().trim().min(1, '请输入账户名称').max(30),
  type: z.enum(['CASH', 'BANK', 'EWALLET', 'CREDIT', 'LOAN', 'SAVINGS']).default('BANK'),
  initialBalanceCents: z.number().int().default(0),
  color: z.string().max(20).default('#183B2D'),
  isDefault: z.boolean().optional().default(false),
  isSavings: z.boolean().optional().default(false),
  isLiability: z.boolean().optional().default(false),
})

export const updateAccountSchema = createAccountSchema.partial().extend({
  isActive: z.boolean().optional(),
})
