'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  ListOrdered,
  PieChart,
  Plus,
  Search,
  Settings,
  Wallet,
} from 'lucide-react'
import { apiFetch, ApiError } from '@/lib/api'
import { usePocketStore } from '@/store/usePocketStore'
import type { CycleDTO, DashboardPayload, PocketSettings, PocketUser } from '@/types/pocket'
import { CommandPalette } from './CommandPalette'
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
  const theme = usePocketStore((s) => s.theme)
  const setTheme = usePocketStore((s) => s.setTheme)
  const privacyMode = usePocketStore((s) => s.privacyMode)
  const togglePrivacyMode = usePocketStore((s) => s.togglePrivacyMode)
  const setCommandPaletteOpen = usePocketStore((s) => s.setCommandPaletteOpen)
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

  // 全局键盘快捷键：⌘K/Ctrl+K 命令面板、N 极速记账、P 隐私模式（输入框聚焦时不误触）
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCommandPaletteOpen(true)
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault()
        openQuickRecord({ type: 'EXPENSE' })
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault()
        togglePrivacyMode()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [openQuickRecord, setCommandPaletteOpen, togglePrivacyMode])

  async function toggleAppTheme() {
    const next = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    await apiFetch('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ theme: next }),
    }).catch(() => {})
    showToast(next === 'dark' ? '已切换为深灰绿夜间主题' : '已切换为浅色暖纸主题', 'info')
  }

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

  if (meQuery.isError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--pocket-bg)] p-6">
        <div className="pocket-card-lg max-w-sm p-6 text-center">
          <p className="text-base font-semibold text-[var(--pocket-text)]">Pocket 暂时无法连接服务</p>
          <p className="mt-1.5 text-xs text-[var(--pocket-muted)]">
            {meQuery.error instanceof Error ? meQuery.error.message : '请检查本地数据库服务是否正常运行'}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <button
              type="button"
              onClick={() => void meQuery.refetch()}
              className="rounded-[10px] bg-[#183B2D] px-4 py-2 text-xs font-semibold text-white dark:bg-[#2F9B72]"
            >
              重新加载
            </button>
            <Link
              href="/login"
              className="rounded-[10px] border border-[var(--pocket-border)] px-4 py-2 text-xs font-medium text-[var(--pocket-text)]"
            >
              前往登录页
            </Link>
          </div>
        </div>
      </div>
    )
  }

  if (meQuery.isLoading || (meQuery.isSuccess && !meQuery.data.user)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--pocket-bg)]">
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 animate-spin rounded-full border-2 border-[#183B2D]/20 border-t-[#183B2D] dark:border-[#2F9B72]/20 dark:border-t-[#2F9B72]" />
          <p className="text-sm text-[var(--pocket-muted)]">正在加载 Pocket…</p>
        </div>
      </div>
    )
  }

  const currentCycle = dashQuery.data?.cycle
  const lastTransaction = dashQuery.data?.cycleTransactions?.[0] ?? null

  return (
    <div className="min-h-screen bg-[var(--pocket-bg)] text-[var(--pocket-text)] pb-20 md:pb-10">
      {/* 顶部导航栏 */}
      <header className="sticky top-0 z-30 border-b border-[var(--pocket-border)] bg-[var(--pocket-surface)]/90 backdrop-blur-xl">
        <div className="mx-auto flex h-15 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          {/* Logo & 桌面主导航 */}
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#183B2D] text-sm font-bold text-white shadow-xs dark:bg-[#2F9B72]">
                P
              </span>
              <span className="text-base font-semibold tracking-tight text-[var(--pocket-text)]">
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
                    className={`flex items-center gap-1.5 rounded-[10px] px-3.5 py-1.5 text-sm font-medium transition ${
                      active
                        ? 'bg-[#183B2D] text-white dark:bg-[#2F9B72] dark:text-white'
                        : 'text-[var(--pocket-muted)] hover:bg-[var(--pocket-subtle)] hover:text-[var(--pocket-text)]'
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
          <div className="flex items-center gap-1 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-1 py-1">
            <button
              type="button"
              onClick={() => void shiftActiveCycle(-1)}
              aria-label="上一工资周期"
              className="flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--pocket-muted)] transition hover:bg-[var(--pocket-surface)] hover:text-[var(--pocket-text)]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span
              className="px-2 text-xs font-medium whitespace-nowrap text-[var(--pocket-text)] tabular-nums sm:text-sm"
              title={currentCycle ? `工资周期：${currentCycle.startDate} 至 ${currentCycle.endDate}` : ''}
            >
              {currentCycle ? currentCycle.displayRange : '加载周期…'}
            </span>
            <button
              type="button"
              onClick={() => void shiftActiveCycle(1)}
              aria-label="下一工资周期"
              className="flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--pocket-muted)] transition hover:bg-[var(--pocket-surface)] hover:text-[var(--pocket-text)]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* 右侧：命令面板 + 隐私模式 + 快速记账 + 设置 */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              aria-label="打开命令面板"
              title="命令面板 (⌘K)"
              className="hidden h-9 items-center gap-1.5 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] px-2.5 text-xs text-[var(--pocket-muted)] transition hover:text-[var(--pocket-text)] lg:inline-flex"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="rounded bg-[var(--pocket-subtle)] px-1 py-0.5 text-[10px] font-semibold">⌘K</span>
            </button>
            <button
              type="button"
              onClick={togglePrivacyMode}
              aria-label={privacyMode ? '关闭隐私模式' : '开启隐私模式'}
              title={privacyMode ? '关闭隐私模式 (P)' : '开启隐私模式隐藏金额 (P)'}
              className={`flex h-9 w-9 items-center justify-center rounded-[10px] border transition ${
                privacyMode
                  ? 'border-[#D8A64C] bg-[#D8A64C]/15 text-[#9E701C] dark:text-[#E5B763]'
                  : 'border-[var(--pocket-border)] bg-[var(--pocket-surface)] text-[var(--pocket-muted)] hover:text-[var(--pocket-text)]'
              }`}
            >
              {privacyMode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => openQuickRecord({ type: 'EXPENSE' })}
              className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#183B2D] px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-[#122E23] active:scale-[0.98] sm:text-sm dark:bg-[#2F9B72] dark:hover:bg-[#278360]"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">记一笔</span>
            </button>
            <Link
              href="/settings"
              aria-label="设置"
              className={`flex h-9 w-9 items-center justify-center rounded-[10px] border transition ${
                pathname.startsWith('/settings')
                  ? 'border-[#183B2D] bg-[#183B2D] text-white dark:border-[#2F9B72] dark:bg-[#2F9B72]'
                  : 'border-[var(--pocket-border)] bg-[var(--pocket-surface)] text-[var(--pocket-muted)] hover:text-[var(--pocket-text)]'
              }`}
            >
              <Settings className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </header>

      {/* 页面主容器 */}
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">{children}</main>

      {/* 克制页脚标语 */}
      <footer className="mx-auto hidden max-w-6xl px-6 pb-4 pt-2 text-center text-[11px] text-[var(--pocket-muted)]/75 md:block">
        Pocket 1.1 · Personal Finance OS — Make every dollar count.
      </footer>

      {/* 移动端底部四导航 */}
      <nav
        aria-label="底部导航"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--pocket-border)] bg-[var(--pocket-surface)]/95 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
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
                  active ? 'text-[#183B2D] dark:text-[#45B88B]' : 'text-[var(--pocket-muted)]'
                }`}
              >
                <Icon className="h-5 w-5" strokeWidth={active ? 2.2 : 1.7} />
                {item.label}
              </Link>
            )
          })}
        </div>
      </nav>

      {/* 全局命令面板（⌘K / Ctrl+K） */}
      <CommandPalette
        accounts={dashQuery.data?.accounts ?? []}
        categories={dashQuery.data?.categories ?? []}
        recentTransactions={dashQuery.data?.cycleTransactions ?? []}
        onToggleTheme={() => void toggleAppTheme()}
      />

      {/* 全局 5 秒极速记账弹窗 */}
      <QuickRecordModal
        accounts={dashQuery.data?.accounts ?? []}
        categories={dashQuery.data?.categories ?? []}
        lastTransaction={lastTransaction}
        recurringTemplates={dashQuery.data?.recurringTemplates ?? []}
      />
    </div>
  )
}
