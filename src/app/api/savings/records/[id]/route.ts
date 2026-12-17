import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

/**
 * 撤销一笔误录的储蓄记录，并同步删除对应的 SAVINGS_TRANSFER 账户转账流水，确保账户余额准确回滚。
 */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params

  try {
    const record = await prisma.savingsRecord.findFirst({
      where: { id, userId: user.id },
    })
    if (!record) {
      return NextResponse.json({ error: '储蓄记录不存在' }, { status: 404 })
    }

    await prisma.$transaction(async (tx) => {
      await tx.savingsRecord.delete({ where: { id: record.id } })
      if (record.transactionId) {
        await tx.transaction.deleteMany({
          where: { id: record.transactionId, userId: user.id },
        })
      }
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('Delete savings record error:', err)
    return NextResponse.json({ error: '撤销储蓄记录失败' }, { status: 500 })
  }
}
