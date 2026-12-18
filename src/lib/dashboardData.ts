import dayjs from 'dayjs'
import { prisma } from './prisma'
import { ensureCycleForDate } from './provision'
import { todayDateKey, utcDateToDateKey } from './cycle'
import {
  computeAccountBalances,
  computeCycleSummary,
  computeDailyExpenseTotals,
  computeSavingsStreak,
  type FinanceTxInput,
} from './finance'
import { toNumberCents } from './money'

export function serializeCycle(cycle: {
  id: string
  label: string
  startDate: Date
  endDate: Date
  salaryDay: number
  plannedIncomeCents: bigint
  plannedSavingsCents: bigint
}) {
  const startDate = utcDateToDateKey(cycle.startDate)
  const endDate = utcDateToDateKey(cycle.endDate)
  const s = dayjs(startDate)
  const e = dayjs(endDate)
  return {
    id: cycle.id,
    label: cycle.label,
    startDate,
    endDate,
    displayRange: `${s.month() + 1}月${s.date()}日 – ${e.month() + 1}月${e.date()}日`,
    salaryDay: cycle.salaryDay,
    plannedIncomeCents: toNumberCents(cycle.plannedIncomeCents),
    plannedSavingsCents: toNumberCents(cycle.plannedSavingsCents),
  }
}

export async function loadCycleSnapshot(userId: string, cycleId?: string | null, anchorDate?: string | null) {
  let cycle = cycleId
    ? await prisma.budgetCycle.findFirst({ where: { id: cycleId, userId } })
    : null

  if (!cycle) {
    cycle = await ensureCycleForDate(userId, anchorDate || todayDateKey())
  }

  const [
    incomePlan,
    cycleTxsRaw,
    allTxsRaw,
    budgetItemsRaw,
    billInstancesRaw,
    accountsRaw,
    categoriesRaw,
    savingsGoalsRaw,
    cycleSavingsRecordsRaw,
    allSavingsRecordsRaw,
    settings,
    adjustmentsRaw,
    reservationsRaw,
    recurringTemplatesRaw,
    allCyclesRaw,
  ] = await Promise.all([
    prisma.incomePlan.findUnique({ where: { cycleId: cycle.id } }),
    prisma.transaction.findMany({
      where: { userId, cycleId: cycle.id },
      include: { category: true, account: true, toAccount: true, billInstance: true },
      orderBy: [{ date: 'desc' }, { occurredAt: 'desc' }],
    }),
    prisma.transaction.findMany({
      where: { userId },
      select: {
        id: true,
        type: true,
        amountCents: true,
        categoryId: true,
        accountId: true,
        toAccountId: true,
        date: true,
      },
    }),
    prisma.budgetItem.findMany({
      where: { userId, cycleId: cycle.id },
      include: { category: true },
      orderBy: { category: { sortOrder: 'asc' } },
    }),
    prisma.billInstance.findMany({
      where: { userId, cycleId: cycle.id },
      include: { category: true, recurringBill: true },
      orderBy: { dueDate: 'asc' },
    }),
    prisma.account.findMany({
      where: { userId, isActive: true },
      orderBy: [{ isLiability: 'asc' }, { isDefault: 'desc' }, { isSavings: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.category.findMany({
      where: { userId },
      orderBy: [{ type: 'asc' }, { sortOrder: 'asc' }],
    }),
    prisma.savingsGoal.findMany({
      where: { userId, isActive: true },
      orderBy: [{ isDefault: 'desc' }, { priority: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.savingsRecord.findMany({
      where: { userId, cycleId: cycle.id },
      include: { fromAccount: true, toAccount: true, goal: true },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    }),
    prisma.savingsRecord.findMany({
      where: { userId },
      select: { amountCents: true, goalId: true, cycleId: true },
    }),
    prisma.userSetting.findUnique({ where: { userId } }),
    prisma.budgetAdjustment.findMany({
      where: { userId, cycleId: cycle.id },
      include: { fromCategory: true, toCategory: true },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
    prisma.fundReservation.findMany({
      where: { userId, cycleId: cycle.id },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    }),
    prisma.recurringTemplate.findMany({
      where: { userId, isActive: true },
      include: { category: true, account: true, toAccount: true },
      orderBy: [{ dayOfMonth: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.budgetCycle.findMany({
      where: { userId },
      select: { id: true, plannedSavingsCents: true, startDate: true },
      orderBy: { startDate: 'desc' },
      take: 24,
    }),
  ])

  const cycleTxInputs: FinanceTxInput[] = cycleTxsRaw.map((t) => ({
    id: t.id,
    type: t.type,
    amountCents: toNumberCents(t.amountCents),
    categoryId: t.categoryId,
    accountId: t.accountId,
    toAccountId: t.toAccountId,
    date: utcDateToDateKey(t.date),
    billInstanceId: t.billInstance?.id ?? null,
  }))

  const allTxInputs: FinanceTxInput[] = allTxsRaw.map((t) => ({
    id: t.id,
    type: t.type,
    amountCents: toNumberCents(t.amountCents),
    categoryId: t.categoryId,
    accountId: t.accountId,
    toAccountId: t.toAccountId,
    date: utcDateToDateKey(t.date),
  }))

  const accountInputs = accountsRaw.map((a) => ({
    id: a.id,
    name: a.name,
    initialBalanceCents: toNumberCents(a.initialBalanceCents),
    isSavings: a.isSavings,
    isLiability: a.isLiability || a.type === 'CREDIT' || a.type === 'LOAN',
  }))

  const cycleSavingsActualCents = cycleSavingsRecordsRaw.reduce(
    (sum, r) => sum + toNumberCents(r.amountCents),
    0,
  )

  const activeReservedCents = reservationsRaw
    .filter((r) => r.status === 'ACTIVE')
    .reduce((sum, r) => sum + toNumberCents(r.amountCents), 0)

  const startD = dayjs(utcDateToDateKey(cycle.startDate))
  const endD = dayjs(utcDateToDateKey(cycle.endDate))
  const todayD = dayjs(todayDateKey())
  const totalDaysInCycle = Math.max(1, endD.diff(startD, 'day') + 1)
  const elapsedDaysInCycle = todayD.isBefore(startD)
    ? 1
    : todayD.isAfter(endD)
      ? totalDaysInCycle
      : Math.max(1, todayD.diff(startD, 'day') + 1)
  const remainingDaysInCycle = todayD.isAfter(endD)
    ? 0
    : todayD.isBefore(startD)
      ? totalDaysInCycle
      : Math.max(1, endD.diff(todayD, 'day') + 1)

  const summary = computeCycleSummary({
    plannedIncomeCents: incomePlan
      ? toNumberCents(incomePlan.expectedAmountCents)
      : toNumberCents(cycle.plannedIncomeCents),
    incomePlanStatus: incomePlan?.status ?? 'PENDING',
    plannedSavingsCents: toNumberCents(cycle.plannedSavingsCents),
    cycleTransactions: cycleTxInputs,
    budgetItems: budgetItemsRaw.map((b) => ({
      categoryId: b.categoryId,
      categoryName: b.category.name,
      categoryGroup: b.category.group,
      categoryColor: b.category.color,
      plannedAmountCents: toNumberCents(b.plannedAmountCents),
    })),
    billInstances: billInstancesRaw.map((b) => ({
      id: b.id,
      name: b.name,
      categoryId: b.categoryId,
      plannedAmountCents: toNumberCents(b.plannedAmountCents),
      actualAmountCents: b.actualAmountCents !== null ? toNumberCents(b.actualAmountCents) : null,
      status: b.status,
    })),
    cycleSavingsActualCents,
    activeReservedCents,
    accounts: accountInputs,
    allTransactions: allTxInputs,
    elapsedDaysInCycle,
    remainingDaysInCycle,
    totalDaysInCycle,
    budgetWarnPct: settings?.budgetWarnPct ?? 70,
    budgetAlertPct: settings?.budgetAlertPct ?? 90,
    forecastMode: settings?.forecastMode ?? 'conservative',
  })

  const balancesMap = computeAccountBalances(accountInputs, allTxInputs)
  const cumulativeSavingsCents = allSavingsRecordsRaw.reduce(
    (sum, r) => sum + toNumberCents(r.amountCents),
    0,
  )

  const savingsByCycle = new Map<string, number>()
  for (const sr of allSavingsRecordsRaw) {
    savingsByCycle.set(sr.cycleId, (savingsByCycle.get(sr.cycleId) ?? 0) + toNumberCents(sr.amountCents))
  }
  const consecutiveCompletedCycles = computeSavingsStreak(
    allCyclesRaw.map((c) => ({
      plannedSavingsCents: toNumberCents(c.plannedSavingsCents),
      actualSavingsCents: savingsByCycle.get(c.id) ?? 0,
    })),
  )

  return {
    cycle: serializeCycle(cycle),
    settings: settings
      ? {
          salaryDay: settings.salaryDay,
          expectedMonthlyIncomeCents: toNumberCents(settings.expectedMonthlyIncomeCents),
          plannedSavingsCents: toNumberCents(settings.plannedSavingsCents),
          currency: settings.currency,
          theme: settings.theme,
          budgetWarnPct: settings.budgetWarnPct,
          budgetAlertPct: settings.budgetAlertPct,
          forecastMode: settings.forecastMode,
          heatMidRatio: settings.heatMidRatio,
          heatHighRatio: settings.heatHighRatio,
          safetyLineCents: toNumberCents(settings.safetyLineCents),
        }
      : null,
    incomePlan: incomePlan
      ? {
          id: incomePlan.id,
          cycleId: incomePlan.cycleId,
          expectedAmountCents: toNumberCents(incomePlan.expectedAmountCents),
          actualAmountCents: toNumberCents(incomePlan.actualAmountCents),
          expectedDate: utcDateToDateKey(incomePlan.expectedDate),
          receivedDate: incomePlan.receivedDate ? utcDateToDateKey(incomePlan.receivedDate) : null,
          accountId: incomePlan.accountId,
          status: incomePlan.status,
          note: incomePlan.note,
        }
      : null,
    summary,
    accounts: accountsRaw.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      color: a.color,
      isDefault: a.isDefault,
      isSavings: a.isSavings,
      isLiability: a.isLiability || a.type === 'CREDIT' || a.type === 'LOAN',
      initialBalanceCents: toNumberCents(a.initialBalanceCents),
      balanceCents: balancesMap.get(a.id) ?? 0,
    })),
    categories: categoriesRaw.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      group: c.group,
      icon: c.icon,
      color: c.color,
      defaultBudgetCents: toNumberCents(c.defaultBudgetCents),
      sortOrder: c.sortOrder,
      isActive: c.isActive,
    })),
    billInstances: billInstancesRaw.map((b) => ({
      id: b.id,
      recurringBillId: b.recurringBillId,
      name: b.name,
      categoryId: b.categoryId,
      categoryName: b.category.name,
      categoryColor: b.category.color,
      plannedAmountCents: toNumberCents(b.plannedAmountCents),
      actualAmountCents: b.actualAmountCents !== null ? toNumberCents(b.actualAmountCents) : null,
      dueDate: utcDateToDateKey(b.dueDate),
      paidDate: b.paidDate ? utcDateToDateKey(b.paidDate) : null,
      status: b.status,
      transactionId: b.transactionId,
      remindDaysBefore: b.recurringBill?.remindDaysBefore ?? 3,
      remindEnabled: b.recurringBill?.remindEnabled ?? true,
      note: b.recurringBill?.note ?? '',
    })),
    budgetAdjustments: adjustmentsRaw.map((adj) => ({
      id: adj.id,
      cycleId: adj.cycleId,
      fromCategoryId: adj.fromCategoryId,
      fromCategoryName: adj.fromCategory.name,
      fromCategoryColor: adj.fromCategory.color,
      toCategoryId: adj.toCategoryId,
      toCategoryName: adj.toCategory.name,
      toCategoryColor: adj.toCategory.color,
      amountCents: toNumberCents(adj.amountCents),
      reason: adj.reason,
      fromBeforeCents: toNumberCents(adj.fromBeforeCents),
      fromAfterCents: toNumberCents(adj.fromAfterCents),
      toBeforeCents: toNumberCents(adj.toBeforeCents),
      toAfterCents: toNumberCents(adj.toAfterCents),
      createdAt: adj.createdAt.toISOString(),
    })),
    reservations: reservationsRaw.map((r) => ({
      id: r.id,
      cycleId: r.cycleId,
      name: r.name,
      purpose: r.purpose,
      amountCents: toNumberCents(r.amountCents),
      status: r.status,
      cancelledAt: r.cancelledAt ? r.cancelledAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
    })),
    recurringTemplates: recurringTemplatesRaw.map((tpl) => ({
      id: tpl.id,
      name: tpl.name,
      type: tpl.type,
      amountCents: toNumberCents(tpl.amountCents),
      categoryId: tpl.categoryId,
      categoryName: tpl.category?.name ?? null,
      categoryColor: tpl.category?.color ?? null,
      accountId: tpl.accountId,
      accountName: tpl.account.name,
      toAccountId: tpl.toAccountId,
      toAccountName: tpl.toAccount?.name ?? null,
      dayOfMonth: tpl.dayOfMonth,
      note: tpl.note,
      isActive: tpl.isActive,
    })),
    savings: {
      plannedPerCycleCents: toNumberCents(cycle.plannedSavingsCents),
      actualInCycleCents: cycleSavingsActualCents,
      pendingInCycleCents: Math.max(0, toNumberCents(cycle.plannedSavingsCents) - cycleSavingsActualCents),
      cumulativeTotalCents: cumulativeSavingsCents,
      completionRate:
        toNumberCents(cycle.plannedSavingsCents) > 0
          ? cycleSavingsActualCents / toNumberCents(cycle.plannedSavingsCents)
          : 0,
      consecutiveCompletedCycles,
      status:
        cycleSavingsActualCents >= toNumberCents(cycle.plannedSavingsCents)
          ? 'COMPLETED'
          : cycleSavingsActualCents > 0
            ? 'PARTIAL'
            : 'PENDING',
      goals: savingsGoalsRaw.map((g) => ({
        id: g.id,
        name: g.name,
        targetPerCycleCents: toNumberCents(g.targetPerCycleCents),
        targetTotalCents: g.targetTotalCents !== null ? toNumberCents(g.targetTotalCents) : null,
        savingsAccountId: g.savingsAccountId,
        deadline: g.deadline ? utcDateToDateKey(g.deadline) : null,
        priority: g.priority,
        status: g.status,
        isDefault: g.isDefault,
        cumulativeCents: allSavingsRecordsRaw
          .filter((r) => r.goalId === g.id)
          .reduce((s, r) => s + toNumberCents(r.amountCents), 0),
        cycleSavedCents: cycleSavingsRecordsRaw
          .filter((r) => r.goalId === g.id)
          .reduce((s, r) => s + toNumberCents(r.amountCents), 0),
      })),
      records: cycleSavingsRecordsRaw.map((r) => ({
        id: r.id,
        goalId: r.goalId,
        goalName: r.goal.name,
        fromAccountId: r.fromAccountId,
        fromAccountName: r.fromAccount.name,
        toAccountId: r.toAccountId,
        toAccountName: r.toAccount.name,
        amountCents: toNumberCents(r.amountCents),
        date: utcDateToDateKey(r.date),
        note: r.note,
      })),
    },
    cycleDailyExpenses: computeDailyExpenseTotals(cycleTxInputs),
    cycleTransactions: cycleTxsRaw.map((t) => ({
      id: t.id,
      cycleId: t.cycleId,
      type: t.type,
      amountCents: toNumberCents(t.amountCents),
      categoryId: t.categoryId,
      categoryName: t.category?.name ?? null,
      categoryColor: t.category?.color ?? null,
      categoryGroup: t.category?.group ?? null,
      accountId: t.accountId,
      accountName: t.account.name,
      toAccountId: t.toAccountId,
      toAccountName: t.toAccount?.name ?? null,
      toAccountIsLiability: t.toAccount
        ? t.toAccount.isLiability || t.toAccount.type === 'CREDIT' || t.toAccount.type === 'LOAN'
        : false,
      date: utcDateToDateKey(t.date),
      occurredAt: t.occurredAt.toISOString(),
      note: t.note,
      refundOfId: t.refundOfId,
      billInstanceId: t.billInstance?.id ?? null,
    })),
  }
}
