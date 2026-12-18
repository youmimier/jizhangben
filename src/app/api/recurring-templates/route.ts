import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'
import { createRecurringTemplateSchema } from '@/lib/validators'

/** 重复记账模板（PRD 1.1 第 12 节）：仅生成待确认提醒，绝不自动产生虚假实际支出 */
export async function GET() {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const rows = await prisma.recurringTemplate.findMany({
    where: { userId: user.id },
    include: { category: true, account: true, toAccount: true },
    orderBy: [{ isActive: 'desc' }, { dayOfMonth: 'asc' }, { createdAt: 'asc' }],
  })

  return NextResponse.json({
    templates: rows.map((tpl) => ({
      id: tpl.id,
      name: tpl.name,
      type: tpl.type,
      amountCents: toNumberCents(tpl.amountCents),
      categoryId: tpl.categoryId,
      categoryName: tpl.category?.name ?? null,
      categoryColor: tpl.category?.color ?? null,
      accountId: tpl.accountId,
      accountName: tpl.account.name,
      toAccountId: tpl.toAccountId,
      toAccountName: tpl.toAccount?.name ?? null,
      dayOfMonth: tpl.dayOfMonth,
      note: tpl.note,
      isActive: tpl.isActive,
    })),
  })
}

export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const body = await request.json()
    const parsed = createRecurringTemplateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '模板参数有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    const acc = await prisma.account.findFirst({ where: { id: d.accountId, userId: user.id } })
    if (!acc) return NextResponse.json({ error: '账户不存在' }, { status: 404 })

    const created = await prisma.recurringTemplate.create({
      data: {
        userId: user.id,
        name: d.name,
        type: d.type,
        amountCents: BigInt(d.amountCents),
        categoryId: d.categoryId ?? null,
        accountId: d.accountId,
        toAccountId: d.type === 'TRANSFER' ? (d.toAccountId ?? null) : null,
        dayOfMonth: d.dayOfMonth,
        note: d.note?.trim() || '',
        isActive: d.isActive ?? true,
      },
      include: { category: true, account: true, toAccount: true },
    })

    return NextResponse.json(
      {
        template: {
          id: created.id,
          name: created.name,
          type: created.type,
          amountCents: toNumberCents(created.amountCents),
          categoryId: created.categoryId,
          categoryName: created.category?.name ?? null,
          categoryColor: created.category?.color ?? null,
          accountId: created.accountId,
          accountName: created.account.name,
          toAccountId: created.toAccountId,
          toAccountName: created.toAccount?.name ?? null,
          dayOfMonth: created.dayOfMonth,
          note: created.note,
          isActive: created.isActive,
        },
      },
      { status: 201 },
    )
  } catch (err) {
    console.error('Create recurring template error:', err)
    return NextResponse.json({ error: '创建重复模板失败' }, { status: 500 })
  }
}
