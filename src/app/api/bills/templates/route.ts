import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'
import { createRecurringBillSchema } from '@/lib/validators'

/** 新增固定账单模板（仅对未来新建周期生效，绝不修改历史已生成实例） */
export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const body = await request.json()
  const parsed = createRecurringBillSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数有误' }, { status: 400 })
  }

  const d = parsed.data
  const cat = await prisma.category.findFirst({ where: { id: d.categoryId, userId: user.id } })
  if (!cat) return NextResponse.json({ error: '分类不存在' }, { status: 404 })

  const created = await prisma.recurringBill.create({
    data: {
      userId: user.id,
      name: d.name,
      categoryId: d.categoryId,
      accountId: d.accountId ?? null,
      amountCents: BigInt(d.amountCents),
      dueDay: d.dueDay,
      remindDaysBefore: d.remindDaysBefore ?? 3,
      remindEnabled: d.remindEnabled ?? true,
      note: d.note ?? '',
      isActive: d.isActive,
    },
    include: { category: true },
  })

  return NextResponse.json(
    {
      recurringBill: {
        id: created.id,
        name: created.name,
        categoryId: created.categoryId,
        categoryName: created.category.name,
        amountCents: toNumberCents(created.amountCents),
        dueDay: created.dueDay,
        remindDaysBefore: created.remindDaysBefore,
        remindEnabled: created.remindEnabled,
        note: created.note,
        isActive: created.isActive,
      },
    },
    { status: 201 },
  )
}
