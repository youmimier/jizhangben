import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'
import { updateCategorySchema } from '@/lib/validators'

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params
  const existing = await prisma.category.findFirst({ where: { id, userId: user.id } })
  if (!existing) return NextResponse.json({ error: '分类不存在' }, { status: 404 })

  const body = await request.json()
  const parsed = updateCategorySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数有误' }, { status: 400 })
  }

  const d = parsed.data
  const updated = await prisma.category.update({
    where: { id: existing.id },
    data: {
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(d.group !== undefined ? { group: d.group } : {}),
      ...(d.color !== undefined ? { color: d.color } : {}),
      ...(d.defaultBudgetCents !== undefined ? { defaultBudgetCents: BigInt(d.defaultBudgetCents) } : {}),
      ...(d.isActive !== undefined ? { isActive: d.isActive } : {}),
    },
  })

  return NextResponse.json({
    category: {
      id: updated.id,
      name: updated.name,
      type: updated.type,
      group: updated.group,
      color: updated.color,
      defaultBudgetCents: toNumberCents(updated.defaultBudgetCents),
      isActive: updated.isActive,
    },
  })
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params
  const existing = await prisma.category.findFirst({ where: { id, userId: user.id } })
  if (!existing) return NextResponse.json({ error: '分类不存在' }, { status: 404 })

  const usage = await prisma.transaction.count({ where: { userId: user.id, categoryId: existing.id } })
  if (usage > 0) {
    await prisma.category.update({ where: { id: existing.id }, data: { isActive: false } })
    return NextResponse.json({ deactivated: true })
  }

  await prisma.category.delete({ where: { id: existing.id } })
  return NextResponse.json({ deleted: true })
}
