import { NextResponse } from 'next/server'
import { Prisma, TransactionType } from '@prisma/client'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { ensureCycleForDate } from '@/lib/provision'
import { dateKeyToUtcDate, utcDateToDateKey } from '@/lib/cycle'
import { toNumberCents } from '@/lib/money'
import { createTransactionSchema } from '@/lib/validators'

export async function GET(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  const { searchParams } = new URL(request.url)
  const cycleId = searchParams.get('cycleId')
  const type = searchParams.get('type')
  const categoryId = searchParams.get('categoryId')
  const from = searchParams.get('from')
  const to = searchParams.get('to')
  const q = searchParams.get('q')?.trim()

  const where: Prisma.TransactionWhereInput = { userId: user.id }
  if (cycleId) where.cycleId = cycleId
  if (type && ['EXPENSE', 'INCOME', 'TRANSFER', 'REFUND', 'SAVINGS_TRANSFER'].includes(type)) {
    where.type = type as TransactionType
  }
  if (categoryId) where.categoryId = categoryId
  if (from || to) {
    where.date = {
      ...(from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? { gte: dateKeyToUtcDate(from) } : {}),
      ...(to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? { lte: dateKeyToUtcDate(to) } : {}),
    }
  }
  if (q) {
    where.OR = [
      { note: { contains: q, mode: 'insensitive' } },
      { category: { name: { contains: q, mode: 'insensitive' } } },
      { account: { name: { contains: q, mode: 'insensitive' } } },
    ]
  }

  const rows = await prisma.transaction.findMany({
    where,
    include: { category: true, account: true, toAccount: true, billInstance: true },
    orderBy: [{ date: 'desc' }, { occurredAt: 'desc' }],
    take: 500,
  })

  return NextResponse.json({
    transactions: rows.map((t) => ({
      id: t.id,
      cycleId: t.cycleId,
      type: t.type,
      amountCents: toNumberCents(t.amountCents),
      categoryId: t.categoryId,
      categoryName: t.category?.name ?? null,
      categoryColor: t.category?.color ?? null,
      categoryGroup: t.category?.group ?? null,
      accountId: t.accountId,
      accountName: t.account.name,
      toAccountId: t.toAccountId,
      toAccountName: t.toAccount?.name ?? null,
      toAccountIsLiability: t.toAccount
        ? t.toAccount.isLiability || t.toAccount.type === 'CREDIT' || t.toAccount.type === 'LOAN'
        : false,
      date: utcDateToDateKey(t.date),
      occurredAt: t.occurredAt.toISOString(),
      note: t.note,
      refundOfId: t.refundOfId,
      billInstanceId: t.billInstance?.id ?? null,
    })),
  })
}

export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const body = await request.json()
    const parsed = createTransactionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '账单参数有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    if (d.type === 'TRANSFER') {
      if (!d.toAccountId || d.toAccountId === d.accountId) {
        return NextResponse.json({ error: '请选择不同的转出和转入账户' }, { status: 400 })
      }
    } else if ((d.type === 'EXPENSE' || d.type === 'INCOME') && !d.categoryId) {
      return NextResponse.json({ error: '请选择分类' }, { status: 400 })
    }

    // 权限校验：确保账户、分类属于当前用户
    const account = await prisma.account.findFirst({ where: { id: d.accountId, userId: user.id } })
    if (!account) {
      return NextResponse.json({ error: '账户不存在' }, { status: 404 })
    }

    if (d.categoryId) {
      const cat = await prisma.category.findFirst({ where: { id: d.categoryId, userId: user.id } })
      if (!cat) {
        return NextResponse.json({ error: '分类不存在' }, { status: 404 })
      }
    }

    // 退款累计金额约束（PRD 1.1 第 14 & 16 节：退款超过原消费金额必须拒绝）
    if (d.type === 'REFUND' && d.refundOfId) {
      const orig = await prisma.transaction.findFirst({
        where: { id: d.refundOfId, userId: user.id, type: 'EXPENSE' },
      })
      if (!orig) {
        return NextResponse.json({ error: '关联的原消费记录不存在' }, { status: 404 })
      }
      const existingRefunds = await prisma.transaction.findMany({
        where: { userId: user.id, type: 'REFUND', refundOfId: orig.id },
        select: { amountCents: true },
      })
      const alreadyRefunded = existingRefunds.reduce((s, r) => s + toNumberCents(r.amountCents), 0)
      const origAmount = toNumberCents(orig.amountCents)
      if (alreadyRefunded + d.amountCents > origAmount) {
        const remaining = Math.max(0, origAmount - alreadyRefunded)
        return NextResponse.json(
          { error: `退款累计金额不能超过原消费金额，当前最多还可退 ¥${(remaining / 100).toFixed(2)}` },
          { status: 400 },
        )
      }
    }

    // 严格按账单日期归入所属工资周期
    const cycle = await ensureCycleForDate(user.id, d.date)

    const occurredAt = d.time
      ? new Date(`${d.date}T${d.time}:00+08:00`)
      : new Date()

    const created = await prisma.transaction.create({
      data: {
        userId: user.id,
        cycleId: cycle.id,
        type: d.type,
        amountCents: BigInt(d.amountCents),
        categoryId: d.type === 'TRANSFER' ? null : (d.categoryId ?? null),
        accountId: d.accountId,
        toAccountId: d.type === 'TRANSFER' ? (d.toAccountId ?? null) : null,
        date: dateKeyToUtcDate(d.date),
        occurredAt,
        note: d.note || '',
        refundOfId: d.type === 'REFUND' ? (d.refundOfId ?? null) : null,
      },
      include: { category: true, account: true, toAccount: true },
    })

    return NextResponse.json(
      {
        transaction: {
          id: created.id,
          cycleId: created.cycleId,
          type: created.type,
          amountCents: toNumberCents(created.amountCents),
          categoryId: created.categoryId,
          categoryName: created.category?.name ?? null,
          categoryColor: created.category?.color ?? null,
          accountId: created.accountId,
          accountName: created.account.name,
          toAccountId: created.toAccountId,
          toAccountName: created.toAccount?.name ?? null,
          date: utcDateToDateKey(created.date),
          occurredAt: created.occurredAt.toISOString(),
          note: created.note,
          refundOfId: created.refundOfId,
        },
      },
      { status: 201 },
    )
  } catch (err) {
    console.error('Create transaction error:', err)
    return NextResponse.json({ error: '保存账单失败' }, { status: 500 })
  }
}
