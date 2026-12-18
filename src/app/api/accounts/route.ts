import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'
import { createAccountSchema } from '@/lib/validators'

export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const body = await request.json()
  const parsed = createAccountSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数有误' }, { status: 400 })
  }

  const d = parsed.data
  const isLiability = d.isLiability || d.type === 'CREDIT' || d.type === 'LOAN'
  const isSavings = !isLiability && (d.isSavings || d.type === 'SAVINGS')
  const created = await prisma.$transaction(async (tx) => {
    if (d.isDefault && !isLiability) {
      await tx.account.updateMany({ where: { userId: user.id }, data: { isDefault: false } })
    }
    return tx.account.create({
      data: {
        userId: user.id,
        name: d.name,
        type: d.type,
        initialBalanceCents: BigInt(d.initialBalanceCents),
        color: d.color,
        isDefault: !isLiability && d.isDefault,
        isSavings,
        isLiability,
      },
    })
  })

  return NextResponse.json(
    {
      account: {
        id: created.id,
        name: created.name,
        type: created.type,
        initialBalanceCents: toNumberCents(created.initialBalanceCents),
        color: created.color,
        isDefault: created.isDefault,
        isSavings: created.isSavings,
        isLiability: created.isLiability,
      },
    },
    { status: 201 },
  )
}
