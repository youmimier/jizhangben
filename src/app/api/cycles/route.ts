import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { ensureCycleForDate } from '@/lib/provision'
import { shiftCycle, todayDateKey, utcDateToDateKey } from '@/lib/cycle'
import { serializeCycle } from '@/lib/dashboardData'

export async function GET() {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  await ensureCycleForDate(user.id, todayDateKey())

  const cycles = await prisma.budgetCycle.findMany({
    where: { userId: user.id },
    orderBy: { startDate: 'desc' },
    take: 24,
  })

  return NextResponse.json({
    cycles: cycles.map(serializeCycle),
  })
}

export async function POST(request: Request) {
  const { user, response } = await requireAuthUser()
  if (!user) return response

  try {
    const body = (await request.json()) as {
      anchorDate?: string
      fromCycleId?: string
      delta?: number
    }
    const settings = await prisma.userSetting.findUnique({ where: { userId: user.id } })
    const salaryDay = settings?.salaryDay ?? 5

    let targetDate = body.anchorDate || todayDateKey()
    if (body.fromCycleId && typeof body.delta === 'number') {
      const fromCycle = await prisma.budgetCycle.findFirst({
        where: { id: body.fromCycleId, userId: user.id },
      })
      if (fromCycle) {
        const nextWin = shiftCycle(utcDateToDateKey(fromCycle.startDate), body.delta, salaryDay)
        targetDate = nextWin.startDate
      }
    }

    const cycle = await ensureCycleForDate(user.id, targetDate)
    return NextResponse.json({ cycle: serializeCycle(cycle) })
  } catch (err) {
    console.error('Create/shift cycle error:', err)
    return NextResponse.json({ error: '切换工资周期失败' }, { status: 500 })
  }
}
