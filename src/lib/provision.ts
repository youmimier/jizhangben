import { AccountType, CategoryGroup, CategoryType } from '@prisma/client'
import { prisma } from './prisma'
import {
  dateKeyToUtcDate,
  getSalaryCycleForDate,
  resolveBillDueDateInCycle,
  todayDateKey,
  utcDateToDateKey,
} from './cycle'

/** PRD 第 3.2 节：初始预算分类模板（7 项支出合计 ¥4,120 + 储蓄 ¥880 = ¥5,000） */
export const DEFAULT_EXPENSE_CATEGORIES: Array<{
  name: string
  group: CategoryGroup
  icon: string
  color: string
  defaultBudgetCents: bigint
  sortOrder: number
}> = [
  { name: '固定账单', group: CategoryGroup.FIXED, icon: 'receipt', color: '#475569', defaultBudgetCents: 52000n, sortOrder: 1 },
  { name: '房租', group: CategoryGroup.FIXED, icon: 'home', color: '#6366f1', defaultBudgetCents: 100000n, sortOrder: 2 },
  { name: '娱乐支出', group: CategoryGroup.FLEXIBLE, icon: 'gamepad', color: '#ec4899', defaultBudgetCents: 80000n, sortOrder: 3 },
  { name: '购物生活', group: CategoryGroup.FLEXIBLE, icon: 'shopping-bag', color: '#f59e0b', defaultBudgetCents: 30000n, sortOrder: 4 },
  { name: '话费/GPT/车费', group: CategoryGroup.GENERAL, icon: 'smartphone', color: '#0ea5e9', defaultBudgetCents: 20000n, sortOrder: 5 },
  { name: '生活费', group: CategoryGroup.FLEXIBLE, icon: 'utensils', color: '#10b981', defaultBudgetCents: 80000n, sortOrder: 6 },
  { name: '攀岩', group: CategoryGroup.HOBBY, icon: 'mountain', color: '#f97316', defaultBudgetCents: 50000n, sortOrder: 7 },
]

export const DEFAULT_INCOME_CATEGORIES: Array<{
  name: string
  icon: string
  color: string
  sortOrder: number
}> = [
  { name: '工资', icon: 'wallet', color: '#10b981', sortOrder: 1 },
  { name: '其他收入', icon: 'sparkles', color: '#0ea5e9', sortOrder: 2 },
]

/**
 * 新用户注册后自动初始化 Pocket 1.0 全套默认参数（PRD 第 3.1 / 3.2 / 3.4 / 3.5 节）
 */
export async function provisionNewUser(userId: string): Promise<void> {
  // 1. 用户基础设置：每月 5 日发薪、¥5,000 预计收入、¥880 储蓄计划
  await prisma.userSetting.upsert({
    where: { userId },
    update: {},
    create: {
      userId,
      salaryDay: 5,
      expectedMonthlyIncomeCents: 500000n,
      plannedSavingsCents: 88000n,
      currency: 'CNY',
      theme: 'light',
    },
  })

  // 2. 默认账户：日常账户 + 储蓄专户（用于储蓄真实转账）
  const existingAccounts = await prisma.account.count({ where: { userId } })
  let defaultAccountId = ''
  let savingsAccountId = ''

  if (existingAccounts === 0) {
    const mainAcc = await prisma.account.create({
      data: {
        userId,
        name: '日常账户',
        type: AccountType.BANK,
        initialBalanceCents: 0n,
        color: '#18181b',
        isDefault: true,
        isSavings: false,
      },
    })
    const saveAcc = await prisma.account.create({
      data: {
        userId,
        name: '储蓄账户',
        type: AccountType.SAVINGS,
        initialBalanceCents: 0n,
        color: '#10b981',
        isDefault: false,
        isSavings: true,
      },
    })
    defaultAccountId = mainAcc.id
    savingsAccountId = saveAcc.id
  } else {
    const accs = await prisma.account.findMany({ where: { userId } })
    defaultAccountId = accs.find((a) => a.isDefault)?.id ?? accs[0].id
    savingsAccountId = accs.find((a) => a.isSavings)?.id ?? defaultAccountId
  }

  // 3. 预设分类（严格对应 PRD 第 3.2 节）
  const existingCats = await prisma.category.count({ where: { userId } })
  if (existingCats === 0) {
    await prisma.category.createMany({
      data: [
        ...DEFAULT_EXPENSE_CATEGORIES.map((c) => ({
          userId,
          name: c.name,
          type: CategoryType.EXPENSE,
          group: c.group,
          icon: c.icon,
          color: c.color,
          defaultBudgetCents: c.defaultBudgetCents,
          sortOrder: c.sortOrder,
        })),
        ...DEFAULT_INCOME_CATEGORIES.map((c) => ({
          userId,
          name: c.name,
          type: CategoryType.INCOME,
          group: CategoryGroup.INCOME,
          icon: c.icon,
          color: c.color,
          defaultBudgetCents: 0n,
          sortOrder: c.sortOrder,
        })),
      ],
    })
  }

  // 4. 默认固定账单模板：固定账单 ¥520 + 房租 ¥1,000（PRD 第 3.4 节）
  const existingBills = await prisma.recurringBill.count({ where: { userId } })
  if (existingBills === 0) {
    const cats = await prisma.category.findMany({ where: { userId, type: CategoryType.EXPENSE } })
    const fixedCat = cats.find((c) => c.name === '固定账单') ?? cats[0]
    const rentCat = cats.find((c) => c.name === '房租') ?? cats[0]
    if (fixedCat && rentCat) {
      await prisma.recurringBill.createMany({
        data: [
          {
            userId,
            name: '固定账单',
            categoryId: fixedCat.id,
            accountId: defaultAccountId,
            amountCents: 52000n,
            dueDay: 10,
            isActive: true,
          },
          {
            userId,
            name: '房租',
            categoryId: rentCat.id,
            accountId: defaultAccountId,
            amountCents: 100000n,
            dueDay: 15,
            isActive: true,
          },
        ],
      })
    }
  }

  // 5. 默认储蓄目标：长期储蓄 每周期 ¥880（PRD 1.1 第 2.4 & 8.1 节）
  const existingGoals = await prisma.savingsGoal.count({ where: { userId } })
  if (existingGoals === 0) {
    await prisma.savingsGoal.create({
      data: {
        userId,
        name: '长期储蓄',
        targetPerCycleCents: 88000n,
        targetTotalCents: 1056000n, // 年度 12 周期参考目标 ¥10,560
        savingsAccountId,
        priority: 1,
        status: 'ACTIVE',
        isDefault: true,
        isActive: true,
      },
    })
  }

  // 6. 自动生成当前工资周期及其收入计划、预算快照与固定账单实例
  await ensureCycleForDate(userId, todayDateKey())
}

/**
 * 幂等获取或创建包含指定日期的工资周期。
 * - 首次进入某周期时自动生成：预算周期快照 + ¥5,000 计划收入 + 分类预算快照 + 固定账单待支付实例。
 * - 已存在的历史周期绝不会被未来模板改动覆盖（严格满足 PRD 7.6）。
 */
export async function ensureCycleForDate(userId: string, dateKey: string) {
  const settings = await prisma.userSetting.findUnique({ where: { userId } })
  const salaryDay = settings?.salaryDay ?? 5
  const plannedIncomeCents = settings?.expectedMonthlyIncomeCents ?? 500000n
  const plannedSavingsCents = settings?.plannedSavingsCents ?? 88000n

  // 优先查找已落库的覆盖周期（历史周期保留自己的起止日，不受后续修改 salaryDay 破坏）
  const targetDate = dateKeyToUtcDate(dateKey)
  const existingCovering = await prisma.budgetCycle.findFirst({
    where: {
      userId,
      startDate: { lte: targetDate },
      endDate: { gte: targetDate },
    },
    orderBy: { startDate: 'desc' },
  })

  if (existingCovering) {
    await refreshOverdueBillInstances(userId, existingCovering.id)
    return existingCovering
  }

  const win = getSalaryCycleForDate(dateKey, salaryDay)
  const startUtc = dateKeyToUtcDate(win.startDate)
  const endUtc = dateKeyToUtcDate(win.endDate)

  const cycle = await prisma.budgetCycle.upsert({
    where: {
      userId_startDate: {
        userId,
        startDate: startUtc,
      },
    },
    update: {},
    create: {
      userId,
      label: win.label,
      startDate: startUtc,
      endDate: endUtc,
      salaryDay: win.salaryDay,
      plannedIncomeCents,
      plannedSavingsCents,
    },
  })

  // 1. 收入计划（唯一约束：每个用户同一周期仅 1 条）
  await prisma.incomePlan.upsert({
    where: { cycleId: cycle.id },
    update: {},
    create: {
      userId,
      cycleId: cycle.id,
      expectedAmountCents: plannedIncomeCents,
      actualAmountCents: 0n,
      expectedDate: startUtc,
      status: 'PENDING',
    },
  })

  // 2. 分类预算快照（仅在当前周期尚无预算项时从分类默认模板初始化）
  const existingBudgetCount = await prisma.budgetItem.count({ where: { cycleId: cycle.id } })
  if (existingBudgetCount === 0) {
    const expenseCats = await prisma.category.findMany({
      where: { userId, type: CategoryType.EXPENSE, isActive: true },
      orderBy: { sortOrder: 'asc' },
    })
    if (expenseCats.length > 0) {
      await prisma.budgetItem.createMany({
        data: expenseCats.map((cat) => ({
          userId,
          cycleId: cycle.id,
          categoryId: cat.id,
          plannedAmountCents: cat.defaultBudgetCents,
        })),
        skipDuplicates: true,
      })
    }
  }

  // 3. 固定账单自动生成实例（唯一约束：同一周期同一模板仅 1 条，绝不重复）
  const activeTemplates = await prisma.recurringBill.findMany({
    where: { userId, isActive: true },
  })
  const todayStr = todayDateKey()
  for (const tpl of activeTemplates) {
    const dueStr = resolveBillDueDateInCycle(
      utcDateToDateKey(cycle.startDate),
      utcDateToDateKey(cycle.endDate),
      tpl.dueDay,
    )
    await prisma.billInstance.upsert({
      where: {
        cycleId_recurringBillId: {
          cycleId: cycle.id,
          recurringBillId: tpl.id,
        },
      },
      update: {},
      create: {
        userId,
        cycleId: cycle.id,
        recurringBillId: tpl.id,
        name: tpl.name,
        categoryId: tpl.categoryId,
        plannedAmountCents: tpl.amountCents,
        dueDate: dateKeyToUtcDate(dueStr),
        status: dueStr < todayStr ? 'OVERDUE' : 'PENDING',
      },
    })
  }

  await refreshOverdueBillInstances(userId, cycle.id)
  return cycle
}

/** 将已过期仍未支付的固定账单实例自动标记为 OVERDUE */
async function refreshOverdueBillInstances(userId: string, cycleId: string): Promise<void> {
  const todayUtc = dateKeyToUtcDate(todayDateKey())
  await prisma.billInstance.updateMany({
    where: {
      userId,
      cycleId,
      status: 'PENDING',
      dueDate: { lt: todayUtc },
    },
    data: { status: 'OVERDUE' },
  })
}
