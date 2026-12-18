import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'
import { updateAccountSchema } from '@/lib/validators'

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params
  const existing = await prisma.account.findFirst({ where: { id, userId: user.id } })
  if (!existing) return NextResponse.json({ error: '账户不存在' }, { status: 404 })

  const body = await request.json()
  const parsed = updateAccountSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数有误' }, { status: 400 })
  }

  const d = parsed.data
  const nextType = d.type ?? existing.type
  const nextIsLiability =
    d.isLiability !== undefined
      ? d.isLiability
      : d.type !== undefined
        ? nextType === 'CREDIT' || nextType === 'LOAN'
        : existing.isLiability
  const updated = await prisma.$transaction(async (tx) => {
    if (d.isDefault && !nextIsLiability) {
      await tx.account.updateMany({ where: { userId: user.id }, data: { isDefault: false } })
    }
    return tx.account.update({
      where: { id: existing.id },
      data: {
        ...(d.name !== undefined ? { name: d.name } : {}),
        ...(d.type !== undefined ? { type: d.type } : {}),
        ...(d.initialBalanceCents !== undefined ? { initialBalanceCents: BigInt(d.initialBalanceCents) } : {}),
        ...(d.color !== undefined ? { color: d.color } : {}),
        ...(d.isDefault !== undefined ? { isDefault: !nextIsLiability && d.isDefault } : {}),
        ...(d.isSavings !== undefined ? { isSavings: !nextIsLiability && d.isSavings } : {}),
        isLiability: nextIsLiability,
        ...(d.isActive !== undefined ? { isActive: d.isActive } : {}),
      },
    })
  })

  return NextResponse.json({
    account: {
      id: updated.id,
      name: updated.name,
      type: updated.type,
      initialBalanceCents: toNumberCents(updated.initialBalanceCents),
      color: updated.color,
      isDefault: updated.isDefault,
      isSavings: updated.isSavings,
      isLiability: updated.isLiability,
      isActive: updated.isActive,
    },
  })
}
