import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'
import { createSavingsGoalSchema } from '@/lib/validators'

export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const body = await request.json()
    const parsed = createSavingsGoalSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '参数有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    let savingsAccountId = d.savingsAccountId ?? null
    if (savingsAccountId) {
      const acc = await prisma.account.findFirst({
        where: { id: savingsAccountId, userId: user.id },
      })
      if (!acc) {
        return NextResponse.json({ error: '指定的储蓄账户不存在' }, { status: 404 })
      }
    }

    const goal = await prisma.savingsGoal.create({
      data: {
        userId: user.id,
        name: d.name,
        targetPerCycleCents: BigInt(d.targetPerCycleCents),
        targetTotalCents:
          d.targetTotalCents !== undefined && d.targetTotalCents !== null
            ? BigInt(d.targetTotalCents)
            : null,
        savingsAccountId,
        isDefault: false,
        isActive: true,
      },
    })

    return NextResponse.json(
      {
        goal: {
          id: goal.id,
          name: goal.name,
          targetPerCycleCents: toNumberCents(goal.targetPerCycleCents),
          targetTotalCents:
            goal.targetTotalCents !== null ? toNumberCents(goal.targetTotalCents) : null,
          savingsAccountId: goal.savingsAccountId,
          isDefault: goal.isDefault,
        },
      },
      { status: 201 },
    )
  } catch (err) {
    console.error('Create savings goal error:', err)
    return NextResponse.json({ error: '创建储蓄目标失败' }, { status: 500 })
  }
}
