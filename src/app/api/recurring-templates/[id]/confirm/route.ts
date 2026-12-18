import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { ensureCycleForDate } from '@/lib/provision'
import { dateKeyToUtcDate, todayDateKey, utcDateToDateKey } from '@/lib/cycle'
import { toNumberCents } from '@/lib/money'

/** 用户手动确认重复记账模板后，才写入一笔真实交易记录 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params
  const tpl = await prisma.recurringTemplate.findFirst({
    where: { id, userId: user.id },
  })
  if (!tpl) return NextResponse.json({ error: '模板不存在' }, { status: 404 })

  try {
    const body = await request.json().catch(() => ({}))
    const dateKey =
      typeof body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
        ? body.date
        : todayDateKey()
    const amountCents =
      typeof body?.amountCents === 'number' && body.amountCents > 0
        ? Math.round(body.amountCents)
        : toNumberCents(tpl.amountCents)
    const note = typeof body?.note === 'string' ? body.note : tpl.note || tpl.name

    const cycle = await ensureCycleForDate(user.id, dateKey)
    const created = await prisma.transaction.create({
      data: {
        userId: user.id,
        cycleId: cycle.id,
        type: tpl.type,
        amountCents: BigInt(amountCents),
        categoryId: tpl.type === 'TRANSFER' ? null : tpl.categoryId,
        accountId: tpl.accountId,
        toAccountId: tpl.type === 'TRANSFER' ? tpl.toAccountId : null,
        date: dateKeyToUtcDate(dateKey),
        occurredAt: new Date(),
        note,
      },
    })

    return NextResponse.json(
      {
        transaction: {
          id: created.id,
          date: utcDateToDateKey(created.date),
          amountCents: toNumberCents(created.amountCents),
          note: created.note,
        },
      },
      { status: 201 },
    )
  } catch (err) {
    console.error('Confirm recurring template error:', err)
    return NextResponse.json({ error: '确认入账失败' }, { status: 500 })
  }
}
