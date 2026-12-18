import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { computeAccountBalances } from '@/lib/finance'
import { utcDateToDateKey } from '@/lib/cycle'
import { toNumberCents } from '@/lib/money'
import { updateSettingsSchema } from '@/lib/validators'

export async function GET() {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const [
    settings,
    accounts,
    categories,
    recurringBills,
    recurringTemplates,
    allTxs,
    cycleCount,
    savingsRecordCount,
    demoTxCount,
  ] = await Promise.all([
    prisma.userSetting.findUnique({ where: { userId: user.id } }),
    prisma.account.findMany({
      where: { userId: user.id },
      orderBy: [{ isLiability: 'asc' }, { isDefault: 'desc' }, { isSavings: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.category.findMany({
      where: { userId: user.id },
      orderBy: [{ type: 'asc' }, { sortOrder: 'asc' }],
    }),
    prisma.recurringBill.findMany({
      where: { userId: user.id },
      include: { category: true, account: true },
      orderBy: { dueDay: 'asc' },
    }),
    prisma.recurringTemplate.findMany({
      where: { userId: user.id },
      include: { category: true, account: true, toAccount: true },
      orderBy: [{ isActive: 'desc' }, { dayOfMonth: 'asc' }],
    }),
    prisma.transaction.findMany({
      where: { userId: user.id },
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
    prisma.budgetCycle.count({ where: { userId: user.id } }),
    prisma.savingsRecord.count({ where: { userId: user.id } }),
    prisma.transaction.count({
      where: { userId: user.id, note: { startsWith: '[演示]' } },
    }),
  ])

  const accInputs = accounts.map((a) => ({
    id: a.id,
    name: a.name,
    initialBalanceCents: toNumberCents(a.initialBalanceCents),
    isSavings: a.isSavings,
    isLiability: a.isLiability || a.type === 'CREDIT' || a.type === 'LOAN',
  }))
  const balancesMap = computeAccountBalances(
    accInputs,
    allTxs.map((t) => ({
      id: t.id,
      type: t.type,
      amountCents: toNumberCents(t.amountCents),
      categoryId: t.categoryId,
      accountId: t.accountId,
      toAccountId: t.toAccountId,
      date: utcDateToDateKey(t.date),
    })),
  )

  let totalAssetCents = 0
  let totalLiabilityCents = 0
  for (const a of accInputs) {
    const bal = balancesMap.get(a.id) ?? 0
    if (a.isLiability) {
      if (bal < 0) totalLiabilityCents += Math.abs(bal)
    } else {
      totalAssetCents += bal
    }
  }

  return NextResponse.json({
    user,
    stats: {
      transactionCount: allTxs.length,
      cycleCount,
      savingsRecordCount,
      demoCount: demoTxCount,
    },
    netWorth: {
      totalAssetCents,
      totalLiabilityCents,
      netWorthCents: totalAssetCents - totalLiabilityCents,
    },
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
    accounts: accounts.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      initialBalanceCents: toNumberCents(a.initialBalanceCents),
      balanceCents: balancesMap.get(a.id) ?? 0,
      color: a.color,
      isDefault: a.isDefault,
      isSavings: a.isSavings,
      isLiability: a.isLiability || a.type === 'CREDIT' || a.type === 'LOAN',
      isActive: a.isActive,
    })),
    categories: categories.map((c) => ({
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
    recurringBills: recurringBills.map((b) => ({
      id: b.id,
      name: b.name,
      categoryId: b.categoryId,
      categoryName: b.category.name,
      accountId: b.accountId,
      accountName: b.account?.name ?? null,
      amountCents: toNumberCents(b.amountCents),
      dueDay: b.dueDay,
      remindDaysBefore: b.remindDaysBefore,
      remindEnabled: b.remindEnabled,
      note: b.note,
      isActive: b.isActive,
    })),
    recurringTemplates: recurringTemplates.map((tpl) => ({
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
  })
}

export async function PATCH(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const body = await request.json()
  const parsed = updateSettingsSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || '参数有误' },
      { status: 400 },
    )
  }

  const d = parsed.data
  const updated = await prisma.userSetting.upsert({
    where: { userId: user.id },
    update: {
      ...(d.salaryDay !== undefined ? { salaryDay: d.salaryDay } : {}),
      ...(d.expectedMonthlyIncomeCents !== undefined
        ? { expectedMonthlyIncomeCents: BigInt(d.expectedMonthlyIncomeCents) }
        : {}),
      ...(d.plannedSavingsCents !== undefined
        ? { plannedSavingsCents: BigInt(d.plannedSavingsCents) }
        : {}),
      ...(d.currency !== undefined ? { currency: d.currency } : {}),
      ...(d.theme !== undefined ? { theme: d.theme } : {}),
      ...(d.budgetWarnPct !== undefined ? { budgetWarnPct: d.budgetWarnPct } : {}),
      ...(d.budgetAlertPct !== undefined ? { budgetAlertPct: d.budgetAlertPct } : {}),
      ...(d.forecastMode !== undefined ? { forecastMode: d.forecastMode } : {}),
      ...(d.heatMidRatio !== undefined ? { heatMidRatio: d.heatMidRatio } : {}),
      ...(d.heatHighRatio !== undefined ? { heatHighRatio: d.heatHighRatio } : {}),
      ...(d.safetyLineCents !== undefined ? { safetyLineCents: BigInt(d.safetyLineCents) } : {}),
    },
    create: {
      userId: user.id,
      salaryDay: d.salaryDay ?? 5,
      expectedMonthlyIncomeCents: BigInt(d.expectedMonthlyIncomeCents ?? 500000),
      plannedSavingsCents: BigInt(d.plannedSavingsCents ?? 88000),
      currency: d.currency ?? 'CNY',
      theme: d.theme ?? 'light',
      budgetWarnPct: d.budgetWarnPct ?? 70,
      budgetAlertPct: d.budgetAlertPct ?? 90,
      forecastMode: d.forecastMode ?? 'conservative',
      heatMidRatio: d.heatMidRatio ?? 1.2,
      heatHighRatio: d.heatHighRatio ?? 2.0,
      safetyLineCents: BigInt(d.safetyLineCents ?? 50000),
    },
  })

  return NextResponse.json({
    settings: {
      salaryDay: updated.salaryDay,
      expectedMonthlyIncomeCents: toNumberCents(updated.expectedMonthlyIncomeCents),
      plannedSavingsCents: toNumberCents(updated.plannedSavingsCents),
      currency: updated.currency,
      theme: updated.theme,
      budgetWarnPct: updated.budgetWarnPct,
      budgetAlertPct: updated.budgetAlertPct,
      forecastMode: updated.forecastMode,
      heatMidRatio: updated.heatMidRatio,
      heatHighRatio: updated.heatHighRatio,
      safetyLineCents: toNumberCents(updated.safetyLineCents),
    },
  })
}
