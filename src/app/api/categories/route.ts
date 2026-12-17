import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'
import { createCategorySchema } from '@/lib/validators'

export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const body = await request.json()
  const parsed = createCategorySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || '参数有误' },
      { status: 400 },
    )
  }

  const d = parsed.data
  const count = await prisma.category.count({ where: { userId: user.id, type: d.type } })
  const created = await prisma.category.create({
    data: {
      userId: user.id,
      name: d.name,
      type: d.type,
      group: d.type === 'INCOME' ? 'INCOME' : d.group,
      icon: d.icon,
      color: d.color,
      defaultBudgetCents: BigInt(d.type === 'INCOME' ? 0 : d.defaultBudgetCents),
      sortOrder: count + 1,
    },
  })

  return NextResponse.json(
    {
      category: {
        id: created.id,
        name: created.name,
        type: created.type,
        group: created.group,
        icon: created.icon,
        color: created.color,
        defaultBudgetCents: toNumberCents(created.defaultBudgetCents),
        sortOrder: created.sortOrder,
        isActive: created.isActive,
      },
    },
    { status: 201 },
  )
}
