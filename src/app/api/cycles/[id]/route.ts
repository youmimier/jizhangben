import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import {
  dateKeyToUtcDate,
  resolveBillDueDateInCycle,
  todayDateKey,
  utcDateToDateKey,
} from '@/lib/cycle'
import { toNumberCents } from '@/lib/money'
import { updateCycleSchema } from '@/lib/validators'

/**
 * 更新指定工资周期：
 * 1. 修改本周期计划储蓄（可选同步为默认储蓄计划，绝不改写其他历史周期）
 * 2. 幂等同步当前启用的固定账单模板到本周期（已存在或已支付的实例绝不覆盖/重复生成）
 */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params

  try {
    const body = await request.json()
    const parsed = updateCycleSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '参数有误' },
        { status: 400 },
      )
    }

    const cycle = await prisma.budgetCycle.findFirst({ where: { id, userId: user.id } })
    if (!cycle) {
      return NextResponse.json({ error: '工资周期不存在' }, { status: 404 })
    }

    const d = parsed.data
    let syncedBillsCount = 0

    if (d.action === 'sync-bills') {
      const [activeTemplates, existingInstances] = await Promise.all([
        prisma.recurringBill.findMany({ where: { userId: user.id, isActive: true } }),
        prisma.billInstance.findMany({
          where: { userId: user.id, cycleId: cycle.id },
          select: { recurringBillId: true },
        }),
      ])
      const existingSet = new Set(existingInstances.map((b) => b.recurringBillId))
      const startKey = utcDateToDateKey(cycle.startDate)
      const endKey = utcDateToDateKey(cycle.endDate)
      const todayKey = todayDateKey()

      for (const tpl of activeTemplates) {
        if (existingSet.has(tpl.id)) continue
        const dueStr = resolveBillDueDateInCycle(startKey, endKey, tpl.dueDay)
        await prisma.billInstance.create({
          data: {
            userId: user.id,
            cycleId: cycle.id,
            recurringBillId: tpl.id,
            name: tpl.name,
            categoryId: tpl.categoryId,
            plannedAmountCents: tpl.amountCents,
            dueDate: dateKeyToUtcDate(dueStr),
            status: dueStr < todayKey ? 'OVERDUE' : 'PENDING',
          },
        })
        syncedBillsCount += 1
      }
    }

    let updatedCycle = cycle
    if (d.plannedSavingsCents !== undefined) {
      updatedCycle = await prisma.$transaction(async (tx) => {
        const nextCycle = await tx.budgetCycle.update({
          where: { id: cycle.id },
          data: { plannedSavingsCents: BigInt(d.plannedSavingsCents!) },
        })
        if (d.applyAsDefault) {
          await tx.userSetting.updateMany({
            where: { userId: user.id },
            data: { plannedSavingsCents: BigInt(d.plannedSavingsCents!) },
          })
          await tx.savingsGoal.updateMany({
            where: { userId: user.id, isDefault: true },
            data: { targetPerCycleCents: BigInt(d.plannedSavingsCents!) },
          })
        }
        return nextCycle
      })
    }

    return NextResponse.json({
      cycle: {
        id: updatedCycle.id,
        plannedSavingsCents: toNumberCents(updatedCycle.plannedSavingsCents),
      },
      syncedBillsCount,
    })
  } catch (err) {
    console.error('Update cycle error:', err)
    return NextResponse.json({ error: '更新周期失败' }, { status: 500 })
  }
}
