import { NextResponse } from 'next/server'
import dayjs from 'dayjs'
import { TransactionType } from '@prisma/client'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { ensureCycleForDate } from '@/lib/provision'
import { dateKeyToUtcDate, todayDateKey, utcDateToDateKey } from '@/lib/cycle'

const DEMO_PREFIX = '[演示]'

/**
 * 一键加载真实感演示数据（覆盖上个周期 + 当前周期），所有演示记录均带 `[演示]` 前缀，
 * 可随时一键无痕清除，绝不触碰用户真实记账数据。
 */
export async function POST() {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const existingDemo = await prisma.transaction.count({
      where: { userId: user.id, note: { startsWith: DEMO_PREFIX } },
    })
    if (existingDemo > 0) {
      return NextResponse.json({ ok: true, createdCount: 0, alreadyLoaded: true })
    }

    const todayKey = todayDateKey()
    const currentCycle = await ensureCycleForDate(user.id, todayKey)
    const prevAnchor = dayjs(utcDateToDateKey(currentCycle.startDate)).subtract(2, 'day').format('YYYY-MM-DD')
    const prevCycle = await ensureCycleForDate(user.id, prevAnchor)

    const [accounts, categories, goals] = await Promise.all([
      prisma.account.findMany({ where: { userId: user.id, isActive: true } }),
      prisma.category.findMany({ where: { userId: user.id, isActive: true } }),
      prisma.savingsGoal.findMany({ where: { userId: user.id, isActive: true } }),
    ])

    const mainAcc = accounts.find((a) => a.isDefault && !a.isSavings) ?? accounts.find((a) => !a.isSavings) ?? accounts[0]
    const saveAcc = accounts.find((a) => a.isSavings) ?? accounts[accounts.length - 1]
    const mainGoal = goals.find((g) => g.isDefault) ?? goals[0]
    if (!mainAcc) {
      return NextResponse.json({ error: '请先创建一个账户' }, { status: 400 })
    }

    const catByName = (name: string) =>
      categories.find((c) => c.name === name) ?? categories.find((c) => c.type === 'EXPENSE')
    const incomeCat = categories.find((c) => c.type === 'INCOME')

    const clampDateInCycle = (cycleStart: Date, cycleEnd: Date, offsetDays: number, capToday: boolean) => {
      const s = dayjs(utcDateToDateKey(cycleStart))
      const e = dayjs(utcDateToDateKey(cycleEnd))
      const maxD = capToday && dayjs(todayKey).isBefore(e) ? dayjs(todayKey) : e
      let d = s.add(offsetDays, 'day')
      if (d.isAfter(maxD)) d = maxD
      if (d.isBefore(s)) d = s
      return d.format('YYYY-MM-DD')
    }

    const prevSamples: Array<{ offset: number; cat: string; cents: number; note: string; type?: TransactionType }> = [
      { offset: 0, cat: '工资', cents: 500000, note: `${DEMO_PREFIX} 上周期工资入账`, type: TransactionType.INCOME },
      { offset: 1, cat: '房租', cents: 100000, note: `${DEMO_PREFIX} 上月房租` },
      { offset: 3, cat: '固定账单', cents: 52000, note: `${DEMO_PREFIX} 水电网物业` },
      { offset: 4, cat: '生活费', cents: 4200, note: `${DEMO_PREFIX} 工作日午餐与咖啡` },
      { offset: 7, cat: '攀岩', cents: 18000, note: `${DEMO_PREFIX} 岩馆次卡充值` },
      { offset: 10, cat: '购物生活', cents: 13800, note: `${DEMO_PREFIX} 日用品补货` },
      { offset: 14, cat: '娱乐支出', cents: 26800, note: `${DEMO_PREFIX} 周末聚餐与电影` },
      { offset: 18, cat: '话费/GPT/车费', cents: 15600, note: `${DEMO_PREFIX} 话费与地铁卡` },
      { offset: 22, cat: '生活费', cents: 21500, note: `${DEMO_PREFIX} 超市生鲜采购` },
      { offset: 25, cat: '娱乐支出', cents: 19600, note: `${DEMO_PREFIX} 露营与桌游` },
    ]

    const curSamples: Array<{ offset: number; cat: string; cents: number; note: string }> = [
      { offset: 0, cat: '生活费', cents: 3650, note: `${DEMO_PREFIX} 早餐 + 拿铁` },
      { offset: 1, cat: '话费/GPT/车费', cents: 6800, note: `${DEMO_PREFIX} 地铁月卡充值` },
      { offset: 2, cat: '生活费', cents: 8900, note: `${DEMO_PREFIX} 牛肉面与水果` },
      { offset: 4, cat: '攀岩', cents: 15800, note: `${DEMO_PREFIX} 周末抱石门票` },
      { offset: 5, cat: '购物生活', cents: 12400, note: `${DEMO_PREFIX} 洗护与收纳盒` },
      { offset: 7, cat: '娱乐支出', cents: 24500, note: `${DEMO_PREFIX} 朋友聚餐火锅` },
      { offset: 9, cat: '生活费', cents: 5400, note: `${DEMO_PREFIX} 沙拉与便利店` },
      { offset: 11, cat: '娱乐支出', cents: 13600, note: `${DEMO_PREFIX} IMAX 电影与零食` },
    ]

    let createdCount = 0

    await prisma.$transaction(async (tx) => {
      // 上周期流水
      for (const s of prevSamples) {
        const isInc = s.type === TransactionType.INCOME
        const cat = isInc ? incomeCat : catByName(s.cat)
        const dKey = clampDateInCycle(prevCycle.startDate, prevCycle.endDate, s.offset, false)
        await tx.transaction.create({
          data: {
            userId: user.id,
            cycleId: prevCycle.id,
            type: isInc ? TransactionType.INCOME : TransactionType.EXPENSE,
            amountCents: BigInt(s.cents),
            categoryId: cat?.id ?? null,
            accountId: mainAcc.id,
            date: dateKeyToUtcDate(dKey),
            occurredAt: new Date(`${dKey}T12:30:00Z`),
            note: s.note,
          },
        })
        createdCount += 1
      }

      // 上周期储蓄
      if (mainGoal && saveAcc && saveAcc.id !== mainAcc.id) {
        const prevSaveDate = clampDateInCycle(prevCycle.startDate, prevCycle.endDate, 5, false)
        const transferTx = await tx.transaction.create({
          data: {
            userId: user.id,
            cycleId: prevCycle.id,
            type: TransactionType.SAVINGS_TRANSFER,
            amountCents: 88000n,
            accountId: mainAcc.id,
            toAccountId: saveAcc.id,
            date: dateKeyToUtcDate(prevSaveDate),
            occurredAt: new Date(`${prevSaveDate}T10:00:00Z`),
            note: `${DEMO_PREFIX} 上周期储蓄存入`,
          },
        })
        await tx.savingsRecord.create({
          data: {
            userId: user.id,
            cycleId: prevCycle.id,
            goalId: mainGoal.id,
            fromAccountId: mainAcc.id,
            toAccountId: saveAcc.id,
            amountCents: 88000n,
            date: dateKeyToUtcDate(prevSaveDate),
            note: `${DEMO_PREFIX} 上周期完成储蓄`,
            transactionId: transferTx.id,
          },
        })
        createdCount += 1
      }

      // 本周期流水
      for (const s of curSamples) {
        const cat = catByName(s.cat)
        const dKey = clampDateInCycle(currentCycle.startDate, currentCycle.endDate, s.offset, true)
        await tx.transaction.create({
          data: {
            userId: user.id,
            cycleId: currentCycle.id,
            type: TransactionType.EXPENSE,
            amountCents: BigInt(s.cents),
            categoryId: cat?.id ?? null,
            accountId: mainAcc.id,
            date: dateKeyToUtcDate(dKey),
            occurredAt: new Date(`${dKey}T13:15:00Z`),
            note: s.note,
          },
        })
        createdCount += 1
      }
    })

    return NextResponse.json({ ok: true, createdCount }, { status: 201 })
  } catch (err) {
    console.error('Seed demo error:', err)
    return NextResponse.json({ error: '加载演示数据失败' }, { status: 500 })
  }
}

/** 一键无痕清除所有 `[演示]` 标记数据，不影响真实记录 */
export async function DELETE() {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const result = await prisma.$transaction(async (tx) => {
      const delSavings = await tx.savingsRecord.deleteMany({
        where: { userId: user.id, note: { startsWith: DEMO_PREFIX } },
      })
      const delTxs = await tx.transaction.deleteMany({
        where: { userId: user.id, note: { startsWith: DEMO_PREFIX } },
      })
      return { deletedTransactions: delTxs.count, deletedSavings: delSavings.count }
    })

    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    console.error('Clear demo error:', err)
    return NextResponse.json({ error: '清除演示数据失败' }, { status: 500 })
  }
}
