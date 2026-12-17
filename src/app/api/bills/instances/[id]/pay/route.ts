import { NextResponse } from 'next/server'
import { TransactionType } from '@prisma/client'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { dateKeyToUtcDate, utcDateToDateKey } from '@/lib/cycle'
import { toNumberCents } from '@/lib/money'
import { payBillInstanceSchema } from '@/lib/validators'

/**
 * 确认支付固定账单（严格满足 PRD 3.4 & 6.4）：
 * - 同一笔固定账单只能支付一次（原子防重）。
 * - 支付后生成 1 笔正式 EXPENSE 交易，且不再计入待支付重复扣减。
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params
  try {
    const body = await request.json()
    const parsed = payBillInstanceSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '参数有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    const account = await prisma.account.findFirst({ where: { id: d.accountId, userId: user.id } })
    if (!account) {
      return NextResponse.json({ error: '付款账户不存在' }, { status: 404 })
    }

    const result = await prisma.$transaction(async (tx) => {
      const instance = await tx.billInstance.findFirst({
        where: { id, userId: user.id },
      })
      if (!instance) {
        throw new Error('NOT_FOUND')
      }
      if (instance.status === 'PAID' || instance.transactionId) {
        throw new Error('ALREADY_PAID')
      }

      const createdTx = await tx.transaction.create({
        data: {
          userId: user.id,
          cycleId: instance.cycleId,
          type: TransactionType.EXPENSE,
          amountCents: BigInt(d.actualAmountCents),
          categoryId: instance.categoryId,
          accountId: d.accountId,
          date: dateKeyToUtcDate(d.paidDate),
          occurredAt: new Date(),
          note: d.note?.trim() || instance.name,
        },
      })

      const updatedBill = await tx.billInstance.update({
        where: { id: instance.id },
        data: {
          status: 'PAID',
          actualAmountCents: BigInt(d.actualAmountCents),
          paidDate: dateKeyToUtcDate(d.paidDate),
          transactionId: createdTx.id,
        },
      })

      return { updatedBill, createdTx }
    })

    return NextResponse.json({
      billInstance: {
        id: result.updatedBill.id,
        status: result.updatedBill.status,
        actualAmountCents: toNumberCents(result.updatedBill.actualAmountCents),
        paidDate: result.updatedBill.paidDate ? utcDateToDateKey(result.updatedBill.paidDate) : null,
        transactionId: result.updatedBill.transactionId,
      },
      transactionId: result.createdTx.id,
    })
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      return NextResponse.json({ error: '固定账单不存在' }, { status: 404 })
    }
    if (err instanceof Error && err.message === 'ALREADY_PAID') {
      return NextResponse.json({ error: '该笔固定账单已支付，不可重复付款' }, { status: 409 })
    }
    console.error('Pay bill error:', err)
    return NextResponse.json({ error: '确认支付失败' }, { status: 500 })
  }
}
