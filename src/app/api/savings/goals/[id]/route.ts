import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { dateKeyToUtcDate, utcDateToDateKey } from '@/lib/cycle'
import { toNumberCents } from '@/lib/money'
import { updateSavingsGoalSchema } from '@/lib/validators'

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params

  try {
    const existing = await prisma.savingsGoal.findFirst({ where: { id, userId: user.id } })
    if (!existing) {
      return NextResponse.json({ error: '储蓄目标不存在' }, { status: 404 })
    }

    const body = await request.json()
    const parsed = updateSavingsGoalSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '参数有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    const updated = await prisma.savingsGoal.update({
      where: { id },
      data: {
        name: d.name,
        targetPerCycleCents:
          d.targetPerCycleCents !== undefined ? BigInt(d.targetPerCycleCents) : undefined,
        targetTotalCents:
          d.targetTotalCents !== undefined
            ? d.targetTotalCents !== null
              ? BigInt(d.targetTotalCents)
              : null
            : undefined,
        savingsAccountId: d.savingsAccountId,
        deadline:
          d.deadline !== undefined ? (d.deadline ? dateKeyToUtcDate(d.deadline) : null) : undefined,
        priority: d.priority,
        status: d.status,
        isActive: d.isActive,
      },
    })

    return NextResponse.json({
      goal: {
        id: updated.id,
        name: updated.name,
        targetPerCycleCents: toNumberCents(updated.targetPerCycleCents),
        targetTotalCents:
          updated.targetTotalCents !== null ? toNumberCents(updated.targetTotalCents) : null,
        savingsAccountId: updated.savingsAccountId,
        deadline: updated.deadline ? utcDateToDateKey(updated.deadline) : null,
        priority: updated.priority,
        status: updated.status,
        isDefault: updated.isDefault,
        isActive: updated.isActive,
      },
    })
  } catch (err) {
    console.error('Update savings goal error:', err)
    return NextResponse.json({ error: '更新储蓄目标失败' }, { status: 500 })
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params
  const existing = await prisma.savingsGoal.findFirst({ where: { id, userId: user.id } })
  if (!existing) {
    return NextResponse.json({ error: '储蓄目标不存在' }, { status: 404 })
  }
  if (existing.isDefault) {
    return NextResponse.json({ error: '默认周期储蓄目标不可删除' }, { status: 400 })
  }

  const recordCount = await prisma.savingsRecord.count({ where: { goalId: id } })
  if (recordCount > 0) {
    await prisma.savingsGoal.update({ where: { id }, data: { isActive: false } })
    return NextResponse.json({ ok: true, archived: true })
  }

  await prisma.savingsGoal.delete({ where: { id } })
  return NextResponse.json({ ok: true, archived: false })
}
