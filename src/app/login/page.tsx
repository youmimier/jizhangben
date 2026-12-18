'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useQueryClient } from '@tanstack/react-query'
import { apiFetch, ApiError } from '@/lib/api'
import { usePocketStore } from '@/store/usePocketStore'

const schema = z.object({
  email: z.string().email('请输入有效邮箱'),
  password: z.string().min(1, '请输入密码'),
})

type FormData = z.infer<typeof schema>

export default function LoginPage() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const showToast = usePocketStore((s) => s.showToast)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  async function onSubmit(data: FormData) {
    setErrorMsg(null)
    try {
      await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(data),
      })
      await queryClient.invalidateQueries({ queryKey: ['auth-me'] })
      showToast('欢迎回到 Pocket')
      router.replace('/')
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : '登录失败')
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--pocket-bg)] px-4 py-12">
      <div className="pocket-card-lg w-full max-w-sm p-8 shadow-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-[14px] bg-[#183B2D] text-xl font-bold text-white dark:bg-[#2F9B72]">
            P
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--pocket-text)]">登录 Pocket</h1>
          <p className="mt-1 text-xs text-[var(--pocket-muted)]">Personal Finance OS · Make every dollar count.</p>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">邮箱</label>
            <input
              {...register('email')}
              type="email"
              placeholder="name@example.com"
              className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3.5 py-2.5 text-sm outline-none"
            />
            {errors.email && <p className="mt-1 text-xs text-[#D96B70]">{errors.email.message}</p>}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">密码</label>
            <input
              {...register('password')}
              type="password"
              placeholder="请输入密码"
              className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3.5 py-2.5 text-sm outline-none"
            />
            {errors.password && <p className="mt-1 text-xs text-[#D96B70]">{errors.password.message}</p>}
          </div>

          {errorMsg && (
            <p className="rounded-[10px] bg-[#D96B70]/12 px-3 py-2 text-xs text-[#C15257] dark:text-[#E38186]">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-[10px] bg-[#183B2D] py-3 text-sm font-semibold text-white transition hover:bg-[#122E23] disabled:opacity-50 dark:bg-[#2F9B72]"
          >
            {isSubmitting ? '登录中…' : '登录'}
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-[var(--pocket-muted)]">
          还没有账号？{' '}
          <Link href="/register" className="font-semibold text-[#183B2D] underline-offset-4 hover:underline dark:text-[#45B88B]">
            立即注册（自动初始化 Pocket 1.1 预算模板）
          </Link>
        </p>
      </div>
    </div>
  )
}
