import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { ensureCycleForDate } from '@/lib/provision'
import { dateKeyToUtcDate, utcDateToDateKey } from '@/lib/cycle'
import { toNumberCents } from '@/lib/money'

const importItemSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  type: z.enum(['EXPENSE', 'INCOME', 'REFUND']),
  amountCents: z.number().int().positive(),
  categoryId: z.string().uuid().nullable().optional(),
  note: z.string().max(120).optional().default(''),
})

const batchImportSchema = z.object({
  accountId: z.string().uuid('请选择导入目标账户'),
  skipDuplicates: z.boolean().optional().default(true),
  items: z.array(importItemSchema).min(1, '至少选择 1 条账单').max(300, '单次最多导入 300 条'),
})

/**
 * 批量导入经过用户预览确认的微信/支付宝/通用 CSV 账单：
 * - 自动按日期归属到各自工资周期
 * - 支持同日期 + 同金额 + 同备注自动去重
 * - 整个导入在事务中原子执行
 */
export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const body = await request.json()
    const parsed = batchImportSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '导入数据格式有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    const account = await prisma.account.findFirst({ where: { id: d.accountId, userId: user.id } })
    if (!account) {
      return NextResponse.json({ error: '导入目标账户不存在' }, { status: 404 })
    }

    // 预先确保所有涉及日期的工资周期均存在（幂等）
    const uniqueDates = [...new Set(d.items.map((it) => it.date))]
    const cycleByDate = new Map<string, string>()
    for (const dateKey of uniqueDates) {
      const cycle = await ensureCycleForDate(user.id, dateKey)
      cycleByDate.set(dateKey, cycle.id)
    }

    // 查重指纹（date|type|amountCents|note）
    const existingSet = new Set<string>()
    if (d.skipDuplicates) {
      const sortedDates = [...uniqueDates].sort()
      const existingRows = await prisma.transaction.findMany({
        where: {
          userId: user.id,
          date: {
            gte: dateKeyToUtcDate(sortedDates[0]),
            lte: dateKeyToUtcDate(sortedDates[sortedDates.length - 1]),
          },
        },
        select: { date: true, type: true, amountCents: true, note: true },
      })
      for (const r of existingRows) {
        existingSet.add(`${utcDateToDateKey(r.date)}|${r.type}|${toNumberCents(r.amountCents)}|${r.note.trim()}`)
      }
    }

    let importedCount = 0
    let duplicateCount = 0

    await prisma.$transaction(async (tx) => {
      for (const item of d.items) {
        const cleanNote = item.note.trim()
        const fp = `${item.date}|${item.type}|${item.amountCents}|${cleanNote}`
        if (d.skipDuplicates && existingSet.has(fp)) {
          duplicateCount += 1
          continue
        }
        existingSet.add(fp)
        await tx.transaction.create({
          data: {
            userId: user.id,
            cycleId: cycleByDate.get(item.date)!,
            type: item.type,
            amountCents: BigInt(item.amountCents),
            categoryId: item.categoryId ?? null,
            accountId: account.id,
            date: dateKeyToUtcDate(item.date),
            occurredAt: new Date(`${item.date}T12:00:00+08:00`),
            note: cleanNote,
          },
        })
        importedCount += 1
      }
    })

    return NextResponse.json({ ok: true, importedCount, duplicateCount }, { status: 201 })
  } catch (err) {
    console.error('CSV import error:', err)
    return NextResponse.json({ error: '导入账单失败' }, { status: 500 })
  }
}
