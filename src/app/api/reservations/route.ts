import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'
import { createReservationSchema } from '@/lib/validators'

/** 资金预留机制（PRD 1.1 第 5.5 节）：预留不等于消费，但从可自由支配金额中单独扣除 */
export async function GET(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { searchParams } = new URL(request.url)
  const cycleId = searchParams.get('cycleId')

  const rows = await prisma.fundReservation.findMany({
    where: { userId: user.id, ...(cycleId ? { cycleId } : {}) },
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
  })

  return NextResponse.json({
    reservations: rows.map((r) => ({
      id: r.id,
      cycleId: r.cycleId,
      name: r.name,
      purpose: r.purpose,
      amountCents: toNumberCents(r.amountCents),
      status: r.status,
      cancelledAt: r.cancelledAt ? r.cancelledAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
    })),
  })
}

export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const body = await request.json()
    const parsed = createReservationSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '预留参数有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    const cycle = await prisma.budgetCycle.findFirst({ where: { id: d.cycleId, userId: user.id } })
    if (!cycle) {
      return NextResponse.json({ error: '工资周期不存在' }, { status: 404 })
    }

    const created = await prisma.fundReservation.create({
      data: {
        userId: user.id,
        cycleId: cycle.id,
        name: d.name,
        purpose: d.purpose?.trim() || '',
        amountCents: BigInt(d.amountCents),
        status: 'ACTIVE',
      },
    })

    return NextResponse.json(
      {
        reservation: {
          id: created.id,
          cycleId: created.cycleId,
          name: created.name,
          purpose: created.purpose,
          amountCents: toNumberCents(created.amountCents),
          status: created.status,
          cancelledAt: null,
          createdAt: created.createdAt.toISOString(),
        },
      },
      { status: 201 },
    )
  } catch (err) {
    console.error('Create reservation error:', err)
    return NextResponse.json({ error: '创建资金预留失败' }, { status: 500 })
  }
}
