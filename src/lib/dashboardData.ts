import dayjs from 'dayjs'
import { prisma } from './prisma'
import { ensureCycleForDate } from './provision'
import { todayDateKey, utcDateToDateKey } from './cycle'
import {
  computeAccountBalances,
  computeCycleSummary,
  computeDailyExpenseTotals,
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
      include: { category: true },
      orderBy: { dueDate: 'asc' },
    }),
    prisma.account.findMany({
      where: { userId, isActive: true },
      orderBy: [{ isDefault: 'desc' }, { isSavings: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.category.findMany({
      where: { userId },
      orderBy: [{ type: 'asc' }, { sortOrder: 'asc' }],
    }),
    prisma.savingsGoal.findMany({
      where: { userId, isActive: true },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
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
  }))

  const cycleSavingsActualCents = cycleSavingsRecordsRaw.reduce(
    (sum, r) => sum + toNumberCents(r.amountCents),
    0,
  )

  const summary = computeCycleSummary({
    plannedIncomeCents: incomePlan
      ? toNumberCents(incomePlan.expectedAmountCents)
      : toNumberCents(cycle.plannedIncomeCents),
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
    accounts: accountInputs,
    allTransactions: allTxInputs,
  })

  const balancesMap = computeAccountBalances(accountInputs, allTxInputs)
  const cumulativeSavingsCents = allSavingsRecordsRaw.reduce(
    (sum, r) => sum + toNumberCents(r.amountCents),
    0,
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
      accountId: t.accountId,
      accountName: t.account.name,
      toAccountId: t.toAccountId,
      toAccountName: t.toAccount?.name ?? null,
      date: utcDateToDateKey(t.date),
      occurredAt: t.occurredAt.toISOString(),
      note: t.note,
      refundOfId: t.refundOfId,
      billInstanceId: t.billInstance?.id ?? null,
    })),
  }
}
