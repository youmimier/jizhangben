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
  name: z.string().trim().min(1, '请输入昵称').max(40),
  email: z.string().email('请输入有效邮箱'),
  password: z.string().min(6, '密码至少 6 位').max(72),
})

type FormData = z.infer<typeof schema>

export default function RegisterPage() {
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
      await apiFetch('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(data),
      })
      await queryClient.invalidateQueries({ queryKey: ['auth-me'] })
      showToast('账号创建成功，已初始化 ¥5,000 工资周期与预算模板')
      router.replace('/')
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : '注册失败')
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--pocket-bg)] px-4 py-12">
      <div className="w-full max-w-sm rounded-3xl border border-zinc-200/80 bg-white p-8 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-950 text-xl font-bold text-white dark:bg-white dark:text-zinc-950">
            P
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-white">创建 Pocket 账号</h1>
          <p className="mt-1 text-xs text-zinc-500">默认配置每月 5 日工资周期 · ¥5,000 计划收入 · ¥880 储蓄目标</p>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">昵称</label>
            <input
              {...register('name')}
              type="text"
              placeholder="怎么称呼你"
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-sm outline-none focus:border-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:focus:border-white"
            />
            {errors.name && <p className="mt-1 text-xs text-rose-500">{errors.name.message}</p>}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">邮箱</label>
            <input
              {...register('email')}
              type="email"
              placeholder="name@example.com"
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-sm outline-none focus:border-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:focus:border-white"
            />
            {errors.email && <p className="mt-1 text-xs text-rose-500">{errors.email.message}</p>}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">密码（至少 6 位）</label>
            <input
              {...register('password')}
              type="password"
              placeholder="设置登录密码"
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-sm outline-none focus:border-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:focus:border-white"
            />
            {errors.password && <p className="mt-1 text-xs text-rose-500">{errors.password.message}</p>}
          </div>

          {errorMsg && (
            <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-2xl bg-zinc-950 py-3 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            {isSubmitting ? '创建中…' : '创建并进入 Pocket'}
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-zinc-500">
          已有账号？{' '}
          <Link href="/login" className="font-semibold text-zinc-950 underline-offset-4 hover:underline dark:text-white">
            直接登录
          </Link>
        </p>
      </div>
    </div>
  )
}
