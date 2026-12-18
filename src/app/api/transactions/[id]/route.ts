import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { ensureCycleForDate } from '@/lib/provision'
import { dateKeyToUtcDate, utcDateToDateKey } from '@/lib/cycle'
import { toNumberCents } from '@/lib/money'
import { updateTransactionSchema } from '@/lib/validators'

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params
  const existing = await prisma.transaction.findFirst({ where: { id, userId: user.id } })
  if (!existing) {
    return NextResponse.json({ error: '账单不存在' }, { status: 404 })
  }

  try {
    const body = await request.json()
    const parsed = updateTransactionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '参数有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    const nextType = d.type ?? existing.type
    const nextRefundOfId = d.refundOfId !== undefined ? d.refundOfId : existing.refundOfId
    const nextAmountCents = d.amountCents ?? toNumberCents(existing.amountCents)

    if (nextType === 'REFUND' && nextRefundOfId) {
      const orig = await prisma.transaction.findFirst({
        where: { id: nextRefundOfId, userId: user.id, type: 'EXPENSE' },
      })
      if (orig) {
        const otherRefunds = await prisma.transaction.findMany({
          where: { userId: user.id, type: 'REFUND', refundOfId: orig.id, id: { not: existing.id } },
          select: { amountCents: true },
        })
        const alreadyRefunded = otherRefunds.reduce((s, r) => s + toNumberCents(r.amountCents), 0)
        const origAmount = toNumberCents(orig.amountCents)
        if (alreadyRefunded + nextAmountCents > origAmount) {
          const remaining = Math.max(0, origAmount - alreadyRefunded)
          return NextResponse.json(
            { error: `退款累计金额不能超过原消费金额，最多可退 ¥${(remaining / 100).toFixed(2)}` },
            { status: 400 },
          )
        }
      }
    }

    let cycleId = existing.cycleId
    if (d.date) {
      const cycle = await ensureCycleForDate(user.id, d.date)
      cycleId = cycle.id
    }

    const updated = await prisma.transaction.update({
      where: { id: existing.id },
      data: {
        cycleId,
        ...(d.type ? { type: d.type } : {}),
        ...(d.amountCents !== undefined ? { amountCents: BigInt(d.amountCents) } : {}),
        ...(d.categoryId !== undefined ? { categoryId: d.categoryId } : {}),
        ...(d.accountId ? { accountId: d.accountId } : {}),
        ...(d.toAccountId !== undefined ? { toAccountId: d.toAccountId } : {}),
        ...(d.date ? { date: dateKeyToUtcDate(d.date) } : {}),
        ...(d.note !== undefined ? { note: d.note } : {}),
      },
      include: { category: true, account: true, toAccount: true },
    })

    return NextResponse.json({
      transaction: {
        id: updated.id,
        cycleId: updated.cycleId,
        type: updated.type,
        amountCents: toNumberCents(updated.amountCents),
        categoryId: updated.categoryId,
        categoryName: updated.category?.name ?? null,
        categoryColor: updated.category?.color ?? null,
        accountId: updated.accountId,
        accountName: updated.account.name,
        toAccountId: updated.toAccountId,
        toAccountName: updated.toAccount?.name ?? null,
        date: utcDateToDateKey(updated.date),
        occurredAt: updated.occurredAt.toISOString(),
        note: updated.note,
        refundOfId: updated.refundOfId,
      },
    })
  } catch (err) {
    console.error('Update transaction error:', err)
    return NextResponse.json({ error: '更新账单失败' }, { status: 500 })
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params
  const existing = await prisma.transaction.findFirst({
    where: { id, userId: user.id },
    include: { billInstance: true, savingsRecord: true },
  })
  if (!existing) {
    return NextResponse.json({ error: '账单不存在' }, { status: 404 })
  }

  await prisma.$transaction(async (tx) => {
    // 若该笔账单关联了固定账单支付，删除时自动将固定账单恢复为待支付
    if (existing.billInstance) {
      await tx.billInstance.update({
        where: { id: existing.billInstance.id },
        data: {
          status: 'PENDING',
          actualAmountCents: null,
          paidDate: null,
          transactionId: null,
        },
      })
    }
    // 若关联储蓄记录，同步删除储蓄流水
    if (existing.savingsRecord) {
      await tx.savingsRecord.delete({ where: { id: existing.savingsRecord.id } })
    }
    await tx.transaction.delete({ where: { id: existing.id } })
  })

  return NextResponse.json({ ok: true })
}
