import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

const batchActionSchema = z.object({
  action: z.enum(['delete', 'recategorize']),
  ids: z.array(z.string().uuid()).min(1, '请选择至少 1 笔账单').max(200),
  categoryId: z.string().uuid().optional(),
})

/** 账单批量管理接口：支持多选批量改分类、批量安全删除（同步回滚固定账单/储蓄关联） */
export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const body = await request.json()
    const parsed = batchActionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '批量操作参数有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    const owned = await prisma.transaction.findMany({
      where: { userId: user.id, id: { in: d.ids } },
      include: { billInstance: true, savingsRecord: true },
    })

    if (owned.length === 0) {
      return NextResponse.json({ error: '未找到可操作的账单' }, { status: 404 })
    }

    if (d.action === 'recategorize') {
      if (!d.categoryId) {
        return NextResponse.json({ error: '请选择目标分类' }, { status: 400 })
      }
      const cat = await prisma.category.findFirst({ where: { id: d.categoryId, userId: user.id } })
      if (!cat) {
        return NextResponse.json({ error: '目标分类不存在' }, { status: 404 })
      }

      const eligibleIds = owned
        .filter((t) => t.type !== 'TRANSFER' && t.type !== 'SAVINGS_TRANSFER')
        .map((t) => t.id)

      const updated = await prisma.transaction.updateMany({
        where: { userId: user.id, id: { in: eligibleIds } },
        data: { categoryId: cat.id },
      })

      return NextResponse.json({ ok: true, affectedCount: updated.count })
    }

    // 批量删除：同步回滚固定账单与储蓄记录关联
    await prisma.$transaction(async (tx) => {
      for (const row of owned) {
        if (row.billInstance) {
          await tx.billInstance.update({
            where: { id: row.billInstance.id },
            data: {
              status: 'PENDING',
              actualAmountCents: null,
              paidDate: null,
              transactionId: null,
            },
          })
        }
        if (row.savingsRecord) {
          await tx.savingsRecord.delete({ where: { id: row.savingsRecord.id } })
        }
      }
      await tx.transaction.deleteMany({
        where: { userId: user.id, id: { in: owned.map((r) => r.id) } },
      })
    })

    return NextResponse.json({ ok: true, affectedCount: owned.length })
  } catch (err) {
    console.error('Batch transaction action error:', err)
    return NextResponse.json({ error: '批量操作失败' }, { status: 500 })
  }
}
