import { NextResponse } from 'next/server'
import { CategoryType, TransactionType } from '@prisma/client'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { dateKeyToUtcDate, todayDateKey, utcDateToDateKey } from '@/lib/cycle'
import { toNumberCents } from '@/lib/money'
import { confirmIncomeSchema } from '@/lib/validators'

/**
 * 确认工资收入到账（严格遵守 PRD 3.3：用户确认实际到账后才计入实际收入与账户余额）
 */
export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const body = await request.json()
    const parsed = confirmIncomeSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '参数有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    const plan = await prisma.incomePlan.findFirst({
      where: { userId: user.id, cycleId: d.cycleId },
    })
    if (!plan) {
      return NextResponse.json({ error: '收入计划不存在' }, { status: 404 })
    }

    const prevActual = toNumberCents(plan.actualAmountCents)
    const nextActual = d.status === 'PENDING' || d.status === 'CANCELLED' ? 0 : d.actualAmountCents
    const deltaCents = nextActual - prevActual

    const defaultAccount =
      (d.accountId
        ? await prisma.account.findFirst({ where: { id: d.accountId, userId: user.id } })
        : null) ??
      (await prisma.account.findFirst({
        where: { userId: user.id, isActive: true, isSavings: false },
        orderBy: { isDefault: 'desc' },
      }))

    if (!defaultAccount) {
      return NextResponse.json({ error: '请先创建资金账户' }, { status: 400 })
    }

    const salaryCat = await prisma.category.findFirst({
      where: { userId: user.id, type: CategoryType.INCOME },
      orderBy: { sortOrder: 'asc' },
    })

    const receivedDateStr = d.receivedDate || todayDateKey()

    const updatedPlan = await prisma.$transaction(async (tx) => {
      // 若有实际新增到账金额，自动生成对应的正式收入交易（以实际到账为准）
      if (deltaCents > 0) {
        await tx.transaction.create({
          data: {
            userId: user.id,
            cycleId: plan.cycleId,
            type: TransactionType.INCOME,
            amountCents: BigInt(deltaCents),
            categoryId: salaryCat?.id ?? null,
            accountId: defaultAccount.id,
            date: dateKeyToUtcDate(receivedDateStr),
            occurredAt: new Date(),
            note: d.note || (d.status === 'PARTIAL' ? '工资部分到账' : '工资到账'),
          },
        })
      }

      return tx.incomePlan.update({
        where: { id: plan.id },
        data: {
          actualAmountCents: BigInt(nextActual),
          status: d.status,
          accountId: defaultAccount.id,
          receivedDate: nextActual > 0 ? dateKeyToUtcDate(receivedDateStr) : null,
          note: d.note || plan.note,
        },
      })
    })

    return NextResponse.json({
      incomePlan: {
        id: updatedPlan.id,
        cycleId: updatedPlan.cycleId,
        expectedAmountCents: toNumberCents(updatedPlan.expectedAmountCents),
        actualAmountCents: toNumberCents(updatedPlan.actualAmountCents),
        expectedDate: utcDateToDateKey(updatedPlan.expectedDate),
        receivedDate: updatedPlan.receivedDate ? utcDateToDateKey(updatedPlan.receivedDate) : null,
        accountId: updatedPlan.accountId,
        status: updatedPlan.status,
        note: updatedPlan.note,
      },
    })
  } catch (err) {
    console.error('Confirm income error:', err)
    return NextResponse.json({ error: '更新收入计划失败' }, { status: 500 })
  }
}
