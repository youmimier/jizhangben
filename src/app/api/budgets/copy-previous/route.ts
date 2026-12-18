import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

const copySchema = z.object({
  cycleId: z.string().uuid(),
})

/**
 * 一键复制上一工资周期的分类预算到当前周期（只修改目标周期，绝不篡改历史周期）
 */
export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const body = await request.json()
    const parsed = copySchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: '周期参数无效' }, { status: 400 })
    }

    const targetCycle = await prisma.budgetCycle.findFirst({
      where: { id: parsed.data.cycleId, userId: user.id },
    })
    if (!targetCycle) {
      return NextResponse.json({ error: '目标周期不存在' }, { status: 404 })
    }

    const prevCycle = await prisma.budgetCycle.findFirst({
      where: {
        userId: user.id,
        startDate: { lt: targetCycle.startDate },
      },
      orderBy: { startDate: 'desc' },
    })

    if (!prevCycle) {
      return NextResponse.json({ error: '暂无上一工资周期可供复制' }, { status: 404 })
    }

    const prevItems = await prisma.budgetItem.findMany({
      where: { userId: user.id, cycleId: prevCycle.id },
    })

    if (prevItems.length === 0) {
      return NextResponse.json({ error: '上一周期未设置分类预算' }, { status: 400 })
    }

    await prisma.$transaction(async (tx) => {
      for (const item of prevItems) {
        await tx.budgetItem.upsert({
          where: {
            cycleId_categoryId: {
              cycleId: targetCycle.id,
              categoryId: item.categoryId,
            },
          },
          update: { plannedAmountCents: item.plannedAmountCents },
          create: {
            userId: user.id,
            cycleId: targetCycle.id,
            categoryId: item.categoryId,
            plannedAmountCents: item.plannedAmountCents,
          },
        })
      }
      await tx.budgetCycle.update({
        where: { id: targetCycle.id },
        data: { plannedSavingsCents: prevCycle.plannedSavingsCents },
      })
    })

    return NextResponse.json({
      ok: true,
      copiedCount: prevItems.length,
      sourceLabel: prevCycle.label,
    })
  } catch (err) {
    console.error('Copy previous budget error:', err)
    return NextResponse.json({ error: '复制上周期预算失败' }, { status: 500 })
  }
}
