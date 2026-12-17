import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { updateBillStatusSchema } from '@/lib/validators'

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { id } = await context.params
  const instance = await prisma.billInstance.findFirst({ where: { id, userId: user.id } })
  if (!instance) {
    return NextResponse.json({ error: '固定账单不存在' }, { status: 404 })
  }
  if (instance.status === 'PAID') {
    return NextResponse.json({ error: '已支付账单请先删除对应支出记录再更改状态' }, { status: 409 })
  }

  const body = await request.json()
  const parsed = updateBillStatusSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: '无效状态' }, { status: 400 })
  }

  const updated = await prisma.billInstance.update({
    where: { id: instance.id },
    data: { status: parsed.data.status },
  })

  return NextResponse.json({ billInstance: { id: updated.id, status: updated.status } })
}
