import { NextResponse } from 'next/server'
import { AccountType, CategoryGroup, CategoryType, TransactionType } from '@prisma/client'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { ensureCycleForDate } from '@/lib/provision'
import { dateKeyToUtcDate, utcDateToDateKey } from '@/lib/cycle'
import { toNumberCents } from '@/lib/money'

interface BackupAccount {
  id?: string
  name: string
  type?: string
  initialBalanceCents?: number
  color?: string
  isSavings?: boolean
  isLiability?: boolean
}

interface BackupCategory {
  id?: string
  name: string
  type?: string
  group?: string
  color?: string
  defaultBudgetCents?: number
}

interface BackupTransaction {
  type: string
  amountCents: number
  categoryId?: string | null
  accountId?: string
  toAccountId?: string | null
  date: string
  occurredAt?: string
  note?: string
}

const VALID_ACC_TYPES = new Set(['CASH', 'BANK', 'EWALLET', 'CREDIT', 'LOAN', 'SAVINGS'])
const VALID_CAT_GROUPS = new Set(['FIXED', 'FLEXIBLE', 'GENERAL', 'HOBBY', 'INCOME'])
const VALID_TX_TYPES = new Set(['EXPENSE', 'INCOME', 'TRANSFER', 'REFUND', 'SAVINGS_TRANSFER'])

/**
 * 从 Pocket 导出的 pocket-backup.json 安全合并恢复数据：
 * - 按名称幂等匹配已有账户/分类，缺失的自动补建
 * - 按 (date|type|amountCents|note) 指纹自动去重，绝不重复导入已有账单
 * - 自动按账单日期归入对应工资周期
 */
export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const body = (await request.json()) as {
      product?: string
      accounts?: BackupAccount[]
      categories?: BackupCategory[]
      transactions?: BackupTransaction[]
    }

    if (!body || typeof body !== 'object' || !Array.isArray(body.transactions)) {
      return NextResponse.json(
        { error: '备份文件格式不正确，请选择 Pocket 导出的 pocket-backup.json' },
        { status: 400 },
      )
    }

    const [existingAccs, existingCats] = await Promise.all([
      prisma.account.findMany({ where: { userId: user.id } }),
      prisma.category.findMany({ where: { userId: user.id } }),
    ])

    const accByName = new Map(existingAccs.map((a) => [a.name, a.id]))
    const accIdMap = new Map<string, string>()
    let createdAccounts = 0

    for (const a of body.accounts ?? []) {
      if (!a?.name) continue
      let targetId = accByName.get(a.name)
      if (!targetId) {
        const type = (VALID_ACC_TYPES.has(a.type || '') ? a.type : 'BANK') as AccountType
        const isLiability = Boolean(a.isLiability) || type === 'CREDIT' || type === 'LOAN'
        const created = await prisma.account.create({
          data: {
            userId: user.id,
            name: a.name.slice(0, 30),
            type,
            initialBalanceCents: BigInt(Math.round(Number(a.initialBalanceCents || 0))),
            color: a.color || '#183B2D',
            isSavings: !isLiability && (Boolean(a.isSavings) || type === 'SAVINGS'),
            isLiability,
          },
        })
        targetId = created.id
        accByName.set(a.name, targetId)
        createdAccounts += 1
      }
      if (a.id) accIdMap.set(a.id, targetId)
    }

    const catByKey = new Map(existingCats.map((c) => [`${c.type}:${c.name}`, c.id]))
    const catIdMap = new Map<string, string>()
    let createdCategories = 0

    for (const c of body.categories ?? []) {
      if (!c?.name) continue
      const type = (c.type === 'INCOME' ? 'INCOME' : 'EXPENSE') as CategoryType
      const key = `${type}:${c.name}`
      let targetId = catByKey.get(key)
      if (!targetId) {
        const group = (VALID_CAT_GROUPS.has(c.group || '')
          ? c.group
          : type === 'INCOME'
            ? 'INCOME'
            : 'FLEXIBLE') as CategoryGroup
        const created = await prisma.category.create({
          data: {
            userId: user.id,
            name: c.name.slice(0, 30),
            type,
            group,
            color: c.color || '#52525b',
            defaultBudgetCents: BigInt(Math.max(0, Math.round(Number(c.defaultBudgetCents || 0)))),
          },
        })
        targetId = created.id
        catByKey.set(key, targetId)
        createdCategories += 1
      }
      if (c.id) catIdMap.set(c.id, targetId)
    }

    const fallbackAccId =
      existingAccs.find((a) => a.isDefault)?.id ??
      existingAccs[0]?.id ??
      [...accByName.values()][0]
    if (!fallbackAccId) {
      return NextResponse.json({ error: '缺少可用目标账户' }, { status: 400 })
    }

    // 整理有效交易与周期
    const normalizedTxs = body.transactions
      .slice(0, 1000)
      .filter((t) => t && VALID_TX_TYPES.has(t.type) && Number(t.amountCents) > 0 && typeof t.date === 'string')
      .map((t) => ({
        type: t.type as TransactionType,
        amountCents: Math.round(Number(t.amountCents)),
        dateKey: t.date.slice(0, 10),
        occurredAt: t.occurredAt ? new Date(t.occurredAt) : new Date(`${t.date.slice(0, 10)}T12:00:00Z`),
        categoryId: t.categoryId ? (catIdMap.get(t.categoryId) ?? null) : null,
        accountId: (t.accountId && accIdMap.get(t.accountId)) || fallbackAccId,
        toAccountId: t.toAccountId ? (accIdMap.get(t.toAccountId) ?? null) : null,
        note: String(t.note ?? '').slice(0, 120),
      }))
      .filter((t) => /^\d{4}-\d{2}-\d{2}$/.test(t.dateKey))

    const uniqueDates = [...new Set(normalizedTxs.map((t) => t.dateKey))]
    const cycleMap = new Map<string, string>()
    for (const d of uniqueDates) {
      const c = await ensureCycleForDate(user.id, d)
      cycleMap.set(d, c.id)
    }

    const existingTxs = await prisma.transaction.findMany({
      where: { userId: user.id },
      select: { date: true, type: true, amountCents: true, note: true },
    })
    const existingFp = new Set(
      existingTxs.map(
        (t) => `${utcDateToDateKey(t.date)}|${t.type}|${toNumberCents(t.amountCents)}|${t.note.trim()}`,
      ),
    )

    let importedTransactions = 0
    let skippedDuplicates = 0

    await prisma.$transaction(async (tx) => {
      for (const item of normalizedTxs) {
        const fp = `${item.dateKey}|${item.type}|${item.amountCents}|${item.note.trim()}`
        if (existingFp.has(fp)) {
          skippedDuplicates += 1
          continue
        }
        existingFp.add(fp)
        await tx.transaction.create({
          data: {
            userId: user.id,
            cycleId: cycleMap.get(item.dateKey)!,
            type: item.type,
            amountCents: BigInt(item.amountCents),
            categoryId: item.type === 'TRANSFER' || item.type === 'SAVINGS_TRANSFER' ? null : item.categoryId,
            accountId: item.accountId,
            toAccountId: item.type === 'TRANSFER' || item.type === 'SAVINGS_TRANSFER' ? item.toAccountId : null,
            date: dateKeyToUtcDate(item.dateKey),
            occurredAt: Number.isNaN(item.occurredAt.getTime()) ? new Date() : item.occurredAt,
            note: item.note,
          },
        })
        importedTransactions += 1
      }
    })

    return NextResponse.json(
      {
        ok: true,
        createdAccounts,
        createdCategories,
        importedTransactions,
        skippedDuplicates,
      },
      { status: 201 },
    )
  } catch (err) {
    console.error('JSON restore error:', err)
    return NextResponse.json({ error: '解析或恢复 JSON 备份失败' }, { status: 500 })
  }
}
