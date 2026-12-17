import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { toNumberCents } from '@/lib/money'

export async function GET() {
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
        }
      : null,
  })
}
