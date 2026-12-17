'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ListOrdered,
  PieChart,
  Plus,
  Settings,
  Wallet,
} from 'lucide-react'
import { apiFetch, ApiError } from '@/lib/api'
import { usePocketStore } from '@/store/usePocketStore'
import type { CycleDTO, DashboardPayload, PocketSettings, PocketUser } from '@/types/pocket'
import { QuickRecordModal } from './QuickRecordModal'

const NAV_ITEMS = [
  { href: '/', label: '首页', icon: CalendarDays },
  { href: '/transactions', label: '账单', icon: ListOrdered },
  { href: '/analytics', label: '分析', icon: PieChart },
  { href: '/budgets', label: '预算', icon: Wallet },
]

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const queryClient = useQueryClient()

  const activeCycleId = usePocketStore((s) => s.activeCycleId)
  const setActiveCycleId = usePocketStore((s) => s.setActiveCycleId)
  const openQuickRecord = usePocketStore((s) => s.openQuickRecord)
  const setTheme = usePocketStore((s) => s.setTheme)
  const showToast = usePocketStore((s) => s.showToast)

  const meQuery = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<{ user: PocketUser | null; settings?: PocketSettings | null }>('/api/auth/me'),
    staleTime: 60_000,
  })

  const dashQuery = useQuery({
    queryKey: ['dashboard-meta', activeCycleId],
    enabled: Boolean(meQuery.data?.user),
    queryFn: () =>
      apiFetch<DashboardPayload>(
        activeCycleId ? `/api/dashboard?cycleId=${encodeURIComponent(activeCycleId)}` : '/api/dashboard',
      ),
  })

  useEffect(() => {
    if (meQuery.isSuccess && !meQuery.data.user) {
      router.replace('/login')
    }
  }, [meQuery.isSuccess, meQuery.data, router])

  useEffect(() => {
    const t = meQuery.data?.settings?.theme
    if (t === 'dark' || t === 'light') {
      setTheme(t)
    }
  }, [meQuery.data?.settings?.theme, setTheme])

  useEffect(() => {
    if (dashQuery.data?.cycle && !activeCycleId) {
      setActiveCycleId(dashQuery.data.cycle.id)
    }
  }, [dashQuery.data?.cycle, activeCycleId, setActiveCycleId])

  // 全局键盘快捷键：按 N 键任意页面秒开快速记账
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault()
        openQuickRecord({ type: 'EXPENSE' })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [openQuickRecord])

  async function shiftActiveCycle(delta: number) {
    const curId = activeCycleId || dashQuery.data?.cycle?.id
    if (!curId) return
    try {
      const res = await apiFetch<{ cycle: CycleDTO }>('/api/cycles', {
        method: 'POST',
        body: JSON.stringify({ fromCycleId: curId, delta }),
      })
      setActiveCycleId(res.cycle.id)
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      await queryClient.invalidateQueries({ queryKey: ['dashboard-meta'] })
      await queryClient.invalidateQueries({ queryKey: ['analytics'] })
      await queryClient.invalidateQueries({ queryKey: ['transactions'] })
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '切换周期失败', 'error')
    }
  }

  if (meQuery.isLoading || (meQuery.isSuccess && !meQuery.data.user)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--pocket-bg)]">
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-900 dark:border-zinc-700 dark:border-t-white" />
          <p className="text-sm text-zinc-500">正在加载 Pocket…</p>
        </div>
      </div>
    )
  }

  const currentCycle = dashQuery.data?.cycle

  return (
    <div className="min-h-screen bg-[var(--pocket-bg)] pb-20 md:pb-10">
      {/* 顶部导航栏（Pocket Logo + 4 主导航 + 工资周期切换 + 设置 + 快速记账） */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/85 backdrop-blur-xl dark:border-zinc-800/80 dark:bg-zinc-950/85">
        <div className="mx-auto flex h-15 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          {/* Logo & 桌面主导航 */}
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-zinc-950 text-sm font-bold text-white shadow-sm dark:bg-white dark:text-zinc-950">
                P
              </span>
              <span className="text-base font-semibold tracking-tight text-zinc-950 dark:text-white">
                Pocket
              </span>
            </Link>

            <nav className="hidden items-center gap-1 md:flex" aria-label="主导航">
              {NAV_ITEMS.map((item) => {
                const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href)
                const Icon = item.icon
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
                      active
                        ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                        : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                )
              })}
            </nav>
          </div>

          {/* 工资周期切换器 */}
          <div className="flex items-center gap-1 rounded-full border border-zinc-200/80 bg-zinc-50/90 px-1 py-1 dark:border-zinc-800 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => void shiftActiveCycle(-1)}
              aria-label="上一工资周期"
              className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-600 hover:bg-white hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span
              className="px-2 text-xs font-medium whitespace-nowrap text-zinc-800 tabular-nums sm:text-sm dark:text-zinc-200"
              title={currentCycle ? `工资周期：${currentCycle.startDate} 至 ${currentCycle.endDate}` : ''}
            >
              {currentCycle ? currentCycle.displayRange : '加载周期…'}
            </span>
            <button
              type="button"
              onClick={() => void shiftActiveCycle(1)}
              aria-label="下一工资周期"
              className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-600 hover:bg-white hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* 右侧：快速记账 + 设置 */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openQuickRecord({ type: 'EXPENSE' })}
              className="inline-flex items-center gap-1.5 rounded-full bg-zinc-950 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-zinc-800 active:scale-95 sm:text-sm dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">记一笔</span>
            </button>
            <Link
              href="/settings"
              aria-label="设置"
              className={`flex h-9 w-9 items-center justify-center rounded-full border transition ${
                pathname.startsWith('/settings')
                  ? 'border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                  : 'border-zinc-200 bg-white text-zinc-600 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300'
              }`}
            >
              <Settings className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </header>

      {/* 页面主容器 */}
      <main className="mx-auto max-w-6xl px-4 py-5 sm:px-6 sm:py-6">{children}</main>

      {/* 移动端底部四导航 */}
      <nav
        aria-label="底部导航"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200/80 bg-white/90 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden dark:border-zinc-800/80 dark:bg-zinc-950/90"
      >
        <div className="grid grid-cols-4">
          {NAV_ITEMS.map((item) => {
            const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href)
            const Icon = item.icon
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-medium ${
                  active ? 'text-zinc-950 dark:text-white' : 'text-zinc-400 dark:text-zinc-500'
                }`}
              >
                <Icon className="h-5 w-5" strokeWidth={active ? 2.2 : 1.7} />
                {item.label}
              </Link>
            )
          })}
        </div>
      </nav>

      {/* 全局 5 秒极速记账弹窗 */}
      <QuickRecordModal
        accounts={dashQuery.data?.accounts ?? []}
        categories={dashQuery.data?.categories ?? []}
      />
    </div>
  )
}
