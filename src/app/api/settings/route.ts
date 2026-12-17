import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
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
    transactionCount,
    cycleCount,
    savingsRecordCount,
    demoTxCount,
  ] = await Promise.all([
    prisma.userSetting.findUnique({ where: { userId: user.id } }),
    prisma.account.findMany({
      where: { userId: user.id },
      orderBy: [{ isDefault: 'desc' }, { isSavings: 'asc' }, { createdAt: 'asc' }],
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
    prisma.transaction.count({ where: { userId: user.id } }),
    prisma.budgetCycle.count({ where: { userId: user.id } }),
    prisma.savingsRecord.count({ where: { userId: user.id } }),
    prisma.transaction.count({
      where: { userId: user.id, note: { startsWith: '[演示]' } },
    }),
  ])

  return NextResponse.json({
    user,
    stats: {
      transactionCount,
      cycleCount,
      savingsRecordCount,
      demoCount: demoTxCount,
    },
    settings: settings
      ? {
          salaryDay: settings.salaryDay,
          expectedMonthlyIncomeCents: toNumberCents(settings.expectedMonthlyIncomeCents),
          plannedSavingsCents: toNumberCents(settings.plannedSavingsCents),
          currency: settings.currency,
          theme: settings.theme,
        }
      : null,
    accounts: accounts.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      initialBalanceCents: toNumberCents(a.initialBalanceCents),
      color: a.color,
      isDefault: a.isDefault,
      isSavings: a.isSavings,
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
      isActive: b.isActive,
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
    },
    create: {
      userId: user.id,
      salaryDay: d.salaryDay ?? 5,
      expectedMonthlyIncomeCents: BigInt(d.expectedMonthlyIncomeCents ?? 500000),
      plannedSavingsCents: BigInt(d.plannedSavingsCents ?? 88000),
      currency: d.currency ?? 'CNY',
      theme: d.theme ?? 'light',
    },
  })

  return NextResponse.json({
    settings: {
      salaryDay: updated.salaryDay,
      expectedMonthlyIncomeCents: toNumberCents(updated.expectedMonthlyIncomeCents),
      plannedSavingsCents: toNumberCents(updated.plannedSavingsCents),
      currency: updated.currency,
      theme: updated.theme,
    },
  })
}
