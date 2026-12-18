import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'
import { updateRecurringTemplateSchema } from '@/lib/validators'

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params
  const existing = await prisma.recurringTemplate.findFirst({ where: { id, userId: user.id } })
  if (!existing) return NextResponse.json({ error: '模板不存在' }, { status: 404 })

  const body = await request.json()
  const parsed = updateRecurringTemplateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数有误' }, { status: 400 })
  }

  const d = parsed.data
  const updated = await prisma.recurringTemplate.update({
    where: { id: existing.id },
    data: {
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(d.type !== undefined ? { type: d.type } : {}),
      ...(d.amountCents !== undefined ? { amountCents: BigInt(d.amountCents) } : {}),
      ...(d.categoryId !== undefined ? { categoryId: d.categoryId } : {}),
      ...(d.accountId !== undefined ? { accountId: d.accountId } : {}),
      ...(d.toAccountId !== undefined ? { toAccountId: d.toAccountId } : {}),
      ...(d.dayOfMonth !== undefined ? { dayOfMonth: d.dayOfMonth } : {}),
      ...(d.note !== undefined ? { note: d.note } : {}),
      ...(d.isActive !== undefined ? { isActive: d.isActive } : {}),
    },
  })

  return NextResponse.json({
    template: {
      id: updated.id,
      name: updated.name,
      amountCents: toNumberCents(updated.amountCents),
      dayOfMonth: updated.dayOfMonth,
      isActive: updated.isActive,
    },
  })
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params
  const existing = await prisma.recurringTemplate.findFirst({ where: { id, userId: user.id } })
  if (!existing) return NextResponse.json({ error: '模板不存在' }, { status: 404 })

  await prisma.recurringTemplate.delete({ where: { id: existing.id } })
  return NextResponse.json({ ok: true })
}
