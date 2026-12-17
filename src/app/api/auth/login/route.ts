import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { setSessionCookie, verifyPassword } from '@/lib/auth'
import { ensureCycleForDate } from '@/lib/provision'
import { todayDateKey } from '@/lib/cycle'
import { loginSchema } from '@/lib/validators'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const parsed = loginSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || '请输入邮箱和密码' },
        { status: 400 },
      )
    }

    const email = parsed.data.email.trim().toLowerCase()
    const user = await prisma.user.findUnique({ where: { email } })
    if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
      return NextResponse.json({ error: '邮箱或密码错误' }, { status: 401 })
    }

    await ensureCycleForDate(user.id, todayDateKey())
    await setSessionCookie(user.id)

    return NextResponse.json({
      user: { id: user.id, email: user.email, name: user.name },
    })
  } catch (err) {
    console.error('Login error:', err)
    return NextResponse.json({ error: '登录失败，请稍后重试' }, { status: 500 })
  }
}
