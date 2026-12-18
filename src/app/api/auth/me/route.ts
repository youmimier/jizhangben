import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'

export async function GET() {
  try {
    const user = await getSessionUser()
    if (!user) {
      return NextResponse.json({ user: null }, { status: 200 })
    }
    const settings = await prisma.userSetting.findUnique({ where: { userId: user.id } })
    return NextResponse.json({
      user,
      settings: settings
        ? {
            salaryDay: settings.salaryDay,
            expectedMonthlyIncomeCents: toNumberCents(settings.expectedMonthlyIncomeCents),
            plannedSavingsCents: toNumberCents(settings.plannedSavingsCents),
            currency: settings.currency,
            theme: settings.theme,
            safetyLineCents: toNumberCents(settings.safetyLineCents),
          }
        : null,
    })
  } catch (err) {
    console.error('Auth me error:', err)
    return NextResponse.json(
      { error: '数据库连接或初始化未完成，请确认本地 PostgreSQL 已运行并刷新重试' },
      { status: 500 },
    )
  }
}
