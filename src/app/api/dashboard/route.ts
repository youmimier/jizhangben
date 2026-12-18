import { NextResponse } from 'next/server'
import dayjs from 'dayjs'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { loadCycleSnapshot, serializeCycle } from '@/lib/dashboardData'
import { dateKeyToUtcDate, todayDateKey, utcDateToDateKey } from '@/lib/cycle'
import { computeDailyExpenseTotals } from '@/lib/finance'
import { toNumberCents } from '@/lib/money'

export async function GET(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { searchParams } = new URL(request.url)
  const cycleId = searchParams.get('cycleId')
  const anchorDate = searchParams.get('date')
  const monthParam = searchParams.get('month') // YYYY-MM 自然月大日历

  const snapshot = await loadCycleSnapshot(user.id, cycleId, anchorDate)

  // 自然月大日历查询范围（含首尾跨月周格，保证 42 格全都有准确每日支出总额）
  const calendarMonth = monthParam && /^\d{4}-\d{2}$/.test(monthParam)
    ? monthParam
    : dayjs(todayDateKey()).format('YYYY-MM')

  const gridFrom = dayjs(`${calendarMonth}-01`).subtract(7, 'day').format('YYYY-MM-DD')
  const gridTo = dayjs(`${calendarMonth}-01`).add(1, 'month').add(7, 'day').format('YYYY-MM-DD')

  const [calendarTxsRaw, cyclesRaw] = await Promise.all([
    prisma.transaction.findMany({
      where: {
        userId: user.id,
        date: {
          gte: dateKeyToUtcDate(gridFrom),
          lte: dateKeyToUtcDate(gridTo),
        },
      },
      include: { category: true, account: true, toAccount: true, billInstance: true },
      orderBy: [{ date: 'desc' }, { occurredAt: 'desc' }],
    }),
    prisma.budgetCycle.findMany({
      where: { userId: user.id },
      orderBy: { startDate: 'desc' },
      take: 24,
    }),
  ])

  const calendarDailyExpenses = computeDailyExpenseTotals(
    calendarTxsRaw.map((t) => ({
      id: t.id,
      type: t.type,
      amountCents: toNumberCents(t.amountCents),
      categoryId: t.categoryId,
      accountId: t.accountId,
      toAccountId: t.toAccountId,
      date: utcDateToDateKey(t.date),
    })),
  )

  const calendarTransactions = calendarTxsRaw.map((t) => ({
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
  }))

  return NextResponse.json({
    ...snapshot,
    calendarMonth,
    calendarDailyExpenses,
    calendarTransactions,
    cycles: cyclesRaw.map(serializeCycle),
  })
}
