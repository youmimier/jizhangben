import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'
import { adjustBudgetSchema } from '@/lib/validators'

/**
 * 动态预算调配（PRD 1.1 第 6.3 节）：
 * - 在同一工资周期内，从调出分类扣除预算并等额转入调入分类（周期预算总额保持不变）
 * - 绝不修改实际消费流水，绝不影响历史周期
 * - 原子写入 budget_adjustments 审计记录
 */
export async function GET(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { searchParams } = new URL(request.url)
  const cycleId = searchParams.get('cycleId')

  const rows = await prisma.budgetAdjustment.findMany({
    where: { userId: user.id, ...(cycleId ? { cycleId } : {}) },
    include: { fromCategory: true, toCategory: true },
    orderBy: { createdAt: 'desc' },
    take: 50,
  })

  return NextResponse.json({
    adjustments: rows.map((adj) => ({
      id: adj.id,
      cycleId: adj.cycleId,
      fromCategoryId: adj.fromCategoryId,
      fromCategoryName: adj.fromCategory.name,
      fromCategoryColor: adj.fromCategory.color,
      toCategoryId: adj.toCategoryId,
      toCategoryName: adj.toCategory.name,
      toCategoryColor: adj.toCategory.color,
      amountCents: toNumberCents(adj.amountCents),
      reason: adj.reason,
      fromBeforeCents: toNumberCents(adj.fromBeforeCents),
      fromAfterCents: toNumberCents(adj.fromAfterCents),
      toBeforeCents: toNumberCents(adj.toBeforeCents),
      toAfterCents: toNumberCents(adj.toAfterCents),
      createdAt: adj.createdAt.toISOString(),
    })),
  })
}

export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const body = await request.json()
    const parsed = adjustBudgetSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '调配参数有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    if (d.fromCategoryId === d.toCategoryId) {
      return NextResponse.json({ error: '调出分类与调入分类不能相同' }, { status: 400 })
    }

    const [cycle, fromCat, toCat] = await Promise.all([
      prisma.budgetCycle.findFirst({ where: { id: d.cycleId, userId: user.id } }),
      prisma.category.findFirst({ where: { id: d.fromCategoryId, userId: user.id, type: 'EXPENSE' } }),
      prisma.category.findFirst({ where: { id: d.toCategoryId, userId: user.id, type: 'EXPENSE' } }),
    ])

    if (!cycle || !fromCat || !toCat) {
      return NextResponse.json({ error: '工资周期或分类不存在' }, { status: 404 })
    }

    const result = await prisma.$transaction(async (tx) => {
      const fromItem = await tx.budgetItem.findUnique({
        where: { cycleId_categoryId: { cycleId: cycle.id, categoryId: fromCat.id } },
      })
      const toItem = await tx.budgetItem.findUnique({
        where: { cycleId_categoryId: { cycleId: cycle.id, categoryId: toCat.id } },
      })

      const fromBefore = fromItem ? toNumberCents(fromItem.plannedAmountCents) : 0
      const toBefore = toItem ? toNumberCents(toItem.plannedAmountCents) : 0

      if (d.amountCents > fromBefore) {
        throw new Error(`调出分类「${fromCat.name}」当前预算仅剩 ¥${(fromBefore / 100).toFixed(2)}，不足以调出`)
      }

      const fromAfter = fromBefore - d.amountCents
      const toAfter = toBefore + d.amountCents

      await tx.budgetItem.upsert({
        where: { cycleId_categoryId: { cycleId: cycle.id, categoryId: fromCat.id } },
        update: { plannedAmountCents: BigInt(fromAfter) },
        create: {
          userId: user.id,
          cycleId: cycle.id,
          categoryId: fromCat.id,
          plannedAmountCents: BigInt(fromAfter),
        },
      })

      await tx.budgetItem.upsert({
        where: { cycleId_categoryId: { cycleId: cycle.id, categoryId: toCat.id } },
        update: { plannedAmountCents: BigInt(toAfter) },
        create: {
          userId: user.id,
          cycleId: cycle.id,
          categoryId: toCat.id,
          plannedAmountCents: BigInt(toAfter),
        },
      })

      return tx.budgetAdjustment.create({
        data: {
          userId: user.id,
          cycleId: cycle.id,
          fromCategoryId: fromCat.id,
          toCategoryId: toCat.id,
          amountCents: BigInt(d.amountCents),
          reason: d.reason?.trim() || '',
          fromBeforeCents: BigInt(fromBefore),
          fromAfterCents: BigInt(fromAfter),
          toBeforeCents: BigInt(toBefore),
          toAfterCents: BigInt(toAfter),
        },
        include: { fromCategory: true, toCategory: true },
      })
    })

    return NextResponse.json(
      {
        adjustment: {
          id: result.id,
          cycleId: result.cycleId,
          fromCategoryId: result.fromCategoryId,
          fromCategoryName: result.fromCategory.name,
          fromCategoryColor: result.fromCategory.color,
          toCategoryId: result.toCategoryId,
          toCategoryName: result.toCategory.name,
          toCategoryColor: result.toCategory.color,
          amountCents: toNumberCents(result.amountCents),
          reason: result.reason,
          fromBeforeCents: toNumberCents(result.fromBeforeCents),
          fromAfterCents: toNumberCents(result.fromAfterCents),
          toBeforeCents: toNumberCents(result.toBeforeCents),
          toAfterCents: toNumberCents(result.toAfterCents),
          createdAt: result.createdAt.toISOString(),
        },
      },
      { status: 201 },
    )
  } catch (err) {
    const msg = err instanceof Error ? err.message : '预算调配失败'
    const isClient = msg.includes('不足以调出')
    return NextResponse.json({ error: msg }, { status: isClient ? 400 : 500 })
  }
}
