import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'
import { updateReservationSchema } from '@/lib/validators'

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params
  const existing = await prisma.fundReservation.findFirst({ where: { id, userId: user.id } })
  if (!existing) {
    return NextResponse.json({ error: '资金预留记录不存在' }, { status: 404 })
  }

  try {
    const body = await request.json()
    const parsed = updateReservationSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '参数有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    const updated = await prisma.fundReservation.update({
      where: { id: existing.id },
      data: {
        ...(d.name !== undefined ? { name: d.name } : {}),
        ...(d.purpose !== undefined ? { purpose: d.purpose } : {}),
        ...(d.amountCents !== undefined ? { amountCents: BigInt(d.amountCents) } : {}),
        ...(d.status !== undefined
          ? {
              status: d.status,
              cancelledAt: d.status === 'CANCELLED' ? new Date() : d.status === 'ACTIVE' ? null : existing.cancelledAt,
            }
          : {}),
      },
    })

    return NextResponse.json({
      reservation: {
        id: updated.id,
        cycleId: updated.cycleId,
        name: updated.name,
        purpose: updated.purpose,
        amountCents: toNumberCents(updated.amountCents),
        status: updated.status,
        cancelledAt: updated.cancelledAt ? updated.cancelledAt.toISOString() : null,
        createdAt: updated.createdAt.toISOString(),
      },
    })
  } catch (err) {
    console.error('Update reservation error:', err)
    return NextResponse.json({ error: '更新资金预留失败' }, { status: 500 })
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params
  const existing = await prisma.fundReservation.findFirst({ where: { id, userId: user.id } })
  if (!existing) {
    return NextResponse.json({ error: '资金预留记录不存在' }, { status: 404 })
  }

  await prisma.fundReservation.delete({ where: { id: existing.id } })
  return NextResponse.json({ ok: true })
}
