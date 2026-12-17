import { NextResponse } from 'next/server'
import { CategoryType, IncomePlanStatus, TransactionType } from '@prisma/client'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { dateKeyToUtcDate, todayDateKey, utcDateToDateKey } from '@/lib/cycle'
import { toNumberCents } from '@/lib/money'
import { confirmIncomeSchema } from '@/lib/validators'

/**
 * 改写本周期预计收入 & 确认/改写实际到账收入：
 * - 允许随时修改本周期「预计收入」与「实际到账收入」（可增可减、可改回 0 待到账）
 * - 实际到账收入与对应的工资 INCOME 交易严格同步，避免重复入账或账户余额漂移
 * - 可选同步更新为未来周期的默认预计月收入（不影响其他历史周期）
 */
export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const body = await request.json()
    const parsed = confirmIncomeSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '参数有误' },
        { status: 400 },
      )
    }

    const d = parsed.data
    const plan = await prisma.incomePlan.findFirst({
      where: { userId: user.id, cycleId: d.cycleId },
    })
    if (!plan) {
      return NextResponse.json({ error: '收入计划不存在' }, { status: 404 })
    }

    const nextExpected =
      d.expectedAmountCents !== undefined
        ? d.expectedAmountCents
        : toNumberCents(plan.expectedAmountCents)

    const nextActual = d.status === 'CANCELLED' ? 0 : d.actualAmountCents

    const nextStatus: IncomePlanStatus =
      d.status === 'CANCELLED'
        ? 'CANCELLED'
        : nextActual <= 0
          ? 'PENDING'
          : nextExpected > 0 && nextActual < nextExpected
            ? 'PARTIAL'
            : 'RECEIVED'

    const defaultAccount =
      (d.accountId
        ? await prisma.account.findFirst({ where: { id: d.accountId, userId: user.id } })
        : null) ??
      (plan.accountId
        ? await prisma.account.findFirst({ where: { id: plan.accountId, userId: user.id } })
        : null) ??
      (await prisma.account.findFirst({
        where: { userId: user.id, isActive: true, isSavings: false },
        orderBy: { isDefault: 'desc' },
      }))

    if (!defaultAccount) {
      return NextResponse.json({ error: '请先创建资金账户' }, { status: 400 })
    }

    const salaryCat = await prisma.category.findFirst({
      where: { userId: user.id, type: CategoryType.INCOME },
      orderBy: { sortOrder: 'asc' },
    })

    const receivedDateStr =
      d.receivedDate || (plan.receivedDate ? utcDateToDateKey(plan.receivedDate) : todayDateKey())

    const updatedPlan = await prisma.$transaction(async (tx) => {
      // 1. 若改写了本周期预计收入，同步更新本周期快照（可选同步至未来默认设置）
      if (d.expectedAmountCents !== undefined) {
        await tx.budgetCycle.update({
          where: { id: plan.cycleId },
          data: { plannedIncomeCents: BigInt(nextExpected) },
        })
        if (d.applyAsDefault) {
          await tx.userSetting.updateMany({
            where: { userId: user.id },
            data: { expectedMonthlyIncomeCents: BigInt(nextExpected) },
          })
        }
      }

      // 2. 精确同步本周期的工资到账 INCOME 交易（支持随时改大、改小或改回 0）
      const existingSalaryTxs = await tx.transaction.findMany({
        where: {
          userId: user.id,
          cycleId: plan.cycleId,
          type: TransactionType.INCOME,
          note: { startsWith: '工资' },
        },
        orderBy: { createdAt: 'asc' },
      })

      if (nextActual <= 0) {
        if (existingSalaryTxs.length > 0) {
          await tx.transaction.deleteMany({
            where: { id: { in: existingSalaryTxs.map((t) => t.id) } },
          })
        }
      } else if (existingSalaryTxs.length > 0) {
        // 保留第一条并更新为最新实际到账金额，移除多余历史分批条目，确保总额 100% 一致
        const [primary, ...extras] = existingSalaryTxs
        if (extras.length > 0) {
          await tx.transaction.deleteMany({
            where: { id: { in: extras.map((t) => t.id) } },
          })
        }
        await tx.transaction.update({
          where: { id: primary.id },
          data: {
            amountCents: BigInt(nextActual),
            accountId: defaultAccount.id,
            categoryId: salaryCat?.id ?? primary.categoryId,
            date: dateKeyToUtcDate(receivedDateStr),
            note: d.note?.trim() || (nextStatus === 'PARTIAL' ? '工资部分到账' : '工资到账'),
          },
        })
      } else {
        await tx.transaction.create({
          data: {
            userId: user.id,
            cycleId: plan.cycleId,
            type: TransactionType.INCOME,
            amountCents: BigInt(nextActual),
            categoryId: salaryCat?.id ?? null,
            accountId: defaultAccount.id,
            date: dateKeyToUtcDate(receivedDateStr),
            occurredAt: new Date(),
            note: d.note?.trim() || (nextStatus === 'PARTIAL' ? '工资部分到账' : '工资到账'),
          },
        })
      }

      return tx.incomePlan.update({
        where: { id: plan.id },
        data: {
          expectedAmountCents: BigInt(nextExpected),
          actualAmountCents: BigInt(nextActual),
          status: nextStatus,
          accountId: defaultAccount.id,
          receivedDate: nextActual > 0 ? dateKeyToUtcDate(receivedDateStr) : null,
          note: d.note || plan.note,
        },
      })
    })

    return NextResponse.json({
      incomePlan: {
        id: updatedPlan.id,
        cycleId: updatedPlan.cycleId,
        expectedAmountCents: toNumberCents(updatedPlan.expectedAmountCents),
        actualAmountCents: toNumberCents(updatedPlan.actualAmountCents),
        expectedDate: utcDateToDateKey(updatedPlan.expectedDate),
        receivedDate: updatedPlan.receivedDate ? utcDateToDateKey(updatedPlan.receivedDate) : null,
        accountId: updatedPlan.accountId,
        status: updatedPlan.status,
        note: updatedPlan.note,
      },
    })
  } catch (err) {
    console.error('Confirm/edit income error:', err)
    return NextResponse.json({ error: '保存收入信息失败' }, { status: 500 })
  }
}
