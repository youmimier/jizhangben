import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'
import { updateBudgetItemSchema } from '@/lib/validators'

/** 调整单个周期的分类预算（只影响指定周期，不影响历史周期快照） */
export async function PUT(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const body = await request.json()
    const parsed = updateBudgetItemSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '参数有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    const cycle = await prisma.budgetCycle.findFirst({ where: { id: d.cycleId, userId: user.id } })
    const cat = await prisma.category.findFirst({ where: { id: d.categoryId, userId: user.id } })
    if (!cycle || !cat) {
      return NextResponse.json({ error: '周期或分类不存在' }, { status: 404 })
    }

    const item = await prisma.$transaction(async (tx) => {
      const upserted = await tx.budgetItem.upsert({
        where: {
          cycleId_categoryId: {
            cycleId: d.cycleId,
            categoryId: d.categoryId,
          },
        },
        update: { plannedAmountCents: BigInt(d.plannedAmountCents) },
        create: {
          userId: user.id,
          cycleId: d.cycleId,
          categoryId: d.categoryId,
          plannedAmountCents: BigInt(d.plannedAmountCents),
        },
      })

      if (d.applyAsDefault) {
        await tx.category.update({
          where: { id: d.categoryId },
          data: { defaultBudgetCents: BigInt(d.plannedAmountCents) },
        })
      }

      return upserted
    })

    return NextResponse.json({
      budgetItem: {
        id: item.id,
        cycleId: item.cycleId,
        categoryId: item.categoryId,
        plannedAmountCents: toNumberCents(item.plannedAmountCents),
      },
    })
  } catch (err) {
    console.error('Update budget item error:', err)
    return NextResponse.json({ error: '更新预算失败' }, { status: 500 })
  }
}
