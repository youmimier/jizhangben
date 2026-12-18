import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { utcDateToDateKey } from '@/lib/cycle'
import { centsToYuanString, toNumberCents } from '@/lib/money'

function csvEscape(val: string): string {
  if (/[",\n\r]/.test(val)) return `"${val.replace(/"/g, '""')}"`
  return val
}

/**
 * Pocket 1.0 数据导出接口（支持全量 JSON 备份、账单 CSV、周期预算 CSV）
 */
export async function GET(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { searchParams } = new URL(request.url)
  const format = searchParams.get('format') || 'json'
  const cycleId = searchParams.get('cycleId')

  if (format === 'transactions-csv') {
    const txs = await prisma.transaction.findMany({
      where: { userId: user.id, ...(cycleId ? { cycleId } : {}) },
      include: { category: true, account: true, toAccount: true, cycle: true },
      orderBy: [{ date: 'desc' }, { occurredAt: 'desc' }],
    })

    const header = ['日期', '工资周期', '类型', '分类', '金额(CNY)', '账户', '转入账户', '备注']
    const typeLabels: Record<string, string> = {
      EXPENSE: '支出',
      INCOME: '收入',
      TRANSFER: '转账',
      REFUND: '退款冲正',
      SAVINGS_TRANSFER: '储蓄存入',
    }

    const lines = [
      header.join(','),
      ...txs.map((t) =>
        [
          utcDateToDateKey(t.date),
          t.cycle.label,
          typeLabels[t.type] || t.type,
          t.category?.name || '',
          centsToYuanString(t.amountCents),
          t.account.name,
          t.toAccount?.name || '',
          t.note,
        ]
          .map((v) => csvEscape(String(v)))
          .join(','),
      ),
    ]

    const bom = '\uFEFF'
    return new NextResponse(bom + lines.join('\n'), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="pocket-transactions-${cycleId ? 'cycle' : 'all'}.csv"`,
      },
    })
  }

  if (format === 'budgets-csv') {
    const items = await prisma.budgetItem.findMany({
      where: { userId: user.id, ...(cycleId ? { cycleId } : {}) },
      include: { category: true, cycle: true },
      orderBy: [{ cycle: { startDate: 'desc' } }, { category: { sortOrder: 'asc' } }],
    })

    const header = ['工资周期', '周期开始', '周期结束', '分类', '计划预算(CNY)']
    const lines = [
      header.join(','),
      ...items.map((item) =>
        [
          item.cycle.label,
          utcDateToDateKey(item.cycle.startDate),
          utcDateToDateKey(item.cycle.endDate),
          item.category.name,
          centsToYuanString(item.plannedAmountCents),
        ]
          .map((v) => csvEscape(String(v)))
          .join(','),
      ),
    ]

    const bom = '\uFEFF'
    return new NextResponse(bom + lines.join('\n'), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="pocket-budgets.csv"',
      },
    })
  }

  // 默认全量 JSON 备份（Pocket 1.1 全量表）
  const [
    settings,
    accounts,
    categories,
    cycles,
    incomePlans,
    budgetItems,
    budgetAdjustments,
    fundReservations,
    transactions,
    recurringBills,
    billInstances,
    recurringTemplates,
    savingsGoals,
    savingsRecords,
  ] = await Promise.all([
    prisma.userSetting.findUnique({ where: { userId: user.id } }),
    prisma.account.findMany({ where: { userId: user.id } }),
    prisma.category.findMany({ where: { userId: user.id } }),
    prisma.budgetCycle.findMany({ where: { userId: user.id } }),
    prisma.incomePlan.findMany({ where: { userId: user.id } }),
    prisma.budgetItem.findMany({ where: { userId: user.id } }),
    prisma.budgetAdjustment.findMany({ where: { userId: user.id } }),
    prisma.fundReservation.findMany({ where: { userId: user.id } }),
    prisma.transaction.findMany({ where: { userId: user.id } }),
    prisma.recurringBill.findMany({ where: { userId: user.id } }),
    prisma.billInstance.findMany({ where: { userId: user.id } }),
    prisma.recurringTemplate.findMany({ where: { userId: user.id } }),
    prisma.savingsGoal.findMany({ where: { userId: user.id } }),
    prisma.savingsRecord.findMany({ where: { userId: user.id } }),
  ])

  const payload = JSON.stringify(
    {
      product: 'Pocket 1.1',
      exportedAt: new Date().toISOString(),
      user: { id: user.id, email: user.email, name: user.name },
      settings,
      accounts,
      categories,
      cycles,
      incomePlans,
      budgetItems,
      budgetAdjustments,
      fundReservations,
      transactions,
      recurringBills,
      billInstances,
      recurringTemplates,
      savingsGoals,
      savingsRecords,
    },
    (_k, v) => (typeof v === 'bigint' ? toNumberCents(v) : v),
    2,
  )

  return new NextResponse(payload, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="pocket-backup.json"',
    },
  })
}
