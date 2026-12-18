import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'
import { updateRecurringBillSchema } from '@/lib/validators'

/** 修改固定账单模板（严格遵守 PRD 3.4：仅影响未来新生成的账单实例，绝不篡改历史账单） */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params
  const existing = await prisma.recurringBill.findFirst({ where: { id, userId: user.id } })
  if (!existing) return NextResponse.json({ error: '固定账单模板不存在' }, { status: 404 })

  const body = await request.json()
  const parsed = updateRecurringBillSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数有误' }, { status: 400 })
  }

  const d = parsed.data
  const updated = await prisma.recurringBill.update({
    where: { id: existing.id },
    data: {
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(d.categoryId !== undefined ? { categoryId: d.categoryId } : {}),
      ...(d.accountId !== undefined ? { accountId: d.accountId } : {}),
      ...(d.amountCents !== undefined ? { amountCents: BigInt(d.amountCents) } : {}),
      ...(d.dueDay !== undefined ? { dueDay: d.dueDay } : {}),
      ...(d.remindDaysBefore !== undefined ? { remindDaysBefore: d.remindDaysBefore } : {}),
      ...(d.remindEnabled !== undefined ? { remindEnabled: d.remindEnabled } : {}),
      ...(d.note !== undefined ? { note: d.note } : {}),
      ...(d.isActive !== undefined ? { isActive: d.isActive } : {}),
    },
  })

  return NextResponse.json({
    recurringBill: {
      id: updated.id,
      name: updated.name,
      amountCents: toNumberCents(updated.amountCents),
      dueDay: updated.dueDay,
      remindDaysBefore: updated.remindDaysBefore,
      remindEnabled: updated.remindEnabled,
      note: updated.note,
      isActive: updated.isActive,
    },
  })
}
