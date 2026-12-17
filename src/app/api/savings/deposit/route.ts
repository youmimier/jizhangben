import { NextResponse } from 'next/server'
import { TransactionType } from '@prisma/client'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { dateKeyToUtcDate, utcDateToDateKey } from '@/lib/cycle'
import { toNumberCents } from '@/lib/money'
import { createSavingsDepositSchema } from '@/lib/validators'

/**
 * 实际储蓄存入（严格满足 PRD 3.5 & 6.5 & 7.5）：
 * - 生成真实账户资金转移（SAVINGS_TRANSFER，绝不记作消费）
 * - 同步写入 savings_records，累计进入实际储蓄资产
 */
export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const body = await request.json()
    const parsed = createSavingsDepositSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '参数有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    if (d.fromAccountId === d.toAccountId) {
      return NextResponse.json({ error: '资金来源账户与储蓄账户不能相同' }, { status: 400 })
    }

    const [cycle, goal, fromAcc, toAcc] = await Promise.all([
      prisma.budgetCycle.findFirst({ where: { id: d.cycleId, userId: user.id } }),
      prisma.savingsGoal.findFirst({ where: { id: d.goalId, userId: user.id } }),
      prisma.account.findFirst({ where: { id: d.fromAccountId, userId: user.id } }),
      prisma.account.findFirst({ where: { id: d.toAccountId, userId: user.id } }),
    ])

    if (!cycle || !goal || !fromAcc || !toAcc) {
      return NextResponse.json({ error: '周期、储蓄目标或账户不存在' }, { status: 404 })
    }

    const record = await prisma.$transaction(async (tx) => {
      const transferTx = await tx.transaction.create({
        data: {
          userId: user.id,
          cycleId: cycle.id,
          type: TransactionType.SAVINGS_TRANSFER,
          amountCents: BigInt(d.amountCents),
          accountId: fromAcc.id,
          toAccountId: toAcc.id,
          date: dateKeyToUtcDate(d.date),
          occurredAt: new Date(),
          note: d.note?.trim() || `储蓄存入：${goal.name}`,
        },
      })

      return tx.savingsRecord.create({
        data: {
          userId: user.id,
          cycleId: cycle.id,
          goalId: goal.id,
          fromAccountId: fromAcc.id,
          toAccountId: toAcc.id,
          amountCents: BigInt(d.amountCents),
          date: dateKeyToUtcDate(d.date),
          note: d.note?.trim() || '',
          transactionId: transferTx.id,
        },
      })
    })

    return NextResponse.json(
      {
        savingsRecord: {
          id: record.id,
          cycleId: record.cycleId,
          goalId: record.goalId,
          amountCents: toNumberCents(record.amountCents),
          date: utcDateToDateKey(record.date),
          note: record.note,
        },
      },
      { status: 201 },
    )
  } catch (err) {
    console.error('Savings deposit error:', err)
    return NextResponse.json({ error: '记录储蓄存入失败' }, { status: 500 })
  }
}
