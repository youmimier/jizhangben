'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import {
  CalendarDays,
  CornerDownLeft,
  Download,
  Eye,
  EyeOff,
  ListOrdered,
  Moon,
  PieChart,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Wallet,
  X,
} from 'lucide-react'
import { apiFetch, ApiError } from '@/lib/api'
import { formatCNY } from '@/lib/money'
import { parseNaturalTransaction } from '@/lib/nlParser'
import { usePocketStore } from '@/store/usePocketStore'
import type { AccountDTO, CategoryDTO, TransactionDTO } from '@/types/pocket'

interface Props {
  accounts: AccountDTO[]
  categories: CategoryDTO[]
  recentTransactions: TransactionDTO[]
  onToggleTheme: () => void
}

export function CommandPalette({
  accounts,
  categories,
  recentTransactions,
  onToggleTheme,
}: Props) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const open = usePocketStore((s) => s.commandPaletteOpen)
  const setOpen = usePocketStore((s) => s.setCommandPaletteOpen)
  const theme = usePocketStore((s) => s.theme)
  const privacyMode = usePocketStore((s) => s.privacyMode)
  const togglePrivacyMode = usePocketStore((s) => s.togglePrivacyMode)
  const openQuickRecord = usePocketStore((s) => s.openQuickRecord)
  const openEditTransaction = usePocketStore((s) => s.openEditTransaction)
  const showToast = usePocketStore((s) => s.showToast)

  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setQuery('')
      setTimeout(() => inputRef.current?.focus(), 20)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  const nlParsed = useMemo(() => {
    if (!query.trim()) return null
    const p = parseNaturalTransaction(
      query,
      categories.filter((c) => c.isActive),
      accounts,
    )
    return p.amountCents ? p : null
  }, [query, categories, accounts])

  const matchedTxs = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return recentTransactions.slice(0, 4)
    return recentTransactions
      .filter(
        (t) =>
          (t.note || '').toLowerCase().includes(q) ||
          (t.categoryName || '').toLowerCase().includes(q) ||
          (t.accountName || '').toLowerCase().includes(q),
      )
      .slice(0, 5)
  }, [query, recentTransactions])

  const quickActions = useMemo(() => {
    const all = [
      {
        id: 'nav-home',
        label: '前往首页 · 资金决策中心与大日历',
        keywords: '首页 home dashboard 日历',
        icon: CalendarDays,
        run: () => router.push('/'),
      },
      {
        id: 'nav-tx',
        label: '前往账单明细 · 搜索 / 批量管理 / CSV 导入',
        keywords: '账单 transactions 流水 导出 导入',
        icon: ListOrdered,
        run: () => router.push('/transactions'),
      },
      {
        id: 'nav-analytics',
        label: '前往财务复盘 · 燃尽曲线与消费洞察',
        keywords: '分析 analytics 复盘 图表 同比',
        icon: PieChart,
        run: () => router.push('/analytics'),
      },
      {
        id: 'nav-budgets',
        label: '前往预算与规划 · 动态调配 / 资金预留 / 储蓄',
        keywords: '预算 budgets 固定账单 储蓄 预留 调配',
        icon: Wallet,
        run: () => router.push('/budgets'),
      },
      {
        id: 'nav-settings',
        label: '前往设置 · 资产负债 / 预警规则 / 备份恢复',
        keywords: '设置 settings 信用卡 账户 分类 安全线 备份',
        icon: Settings,
        run: () => router.push('/settings'),
      },
      {
        id: 'act-new',
        label: '打开极速记账弹窗 (快捷键 N)',
        keywords: '记账 新增 支出 收入',
        icon: Plus,
        run: () => openQuickRecord({ type: 'EXPENSE' }),
      },
      {
        id: 'act-privacy',
        label: privacyMode ? '关闭隐私模式（恢复清晰金额）' : '开启隐私模式（隐藏全站金额 · 快捷键 P）',
        keywords: '隐私 模糊 隐藏 金额 privacy',
        icon: privacyMode ? Eye : EyeOff,
        run: () => {
          togglePrivacyMode()
          showToast(!privacyMode ? '已开启隐私模式（悬停数字可临时查看）' : '已关闭隐私模式', 'info')
        },
      },
      {
        id: 'act-theme',
        label: theme === 'dark' ? '切换为浅色暖纸主题' : '切换为深灰绿夜间主题',
        keywords: '深色 浅色 主题 夜间 theme dark light',
        icon: theme === 'dark' ? Sun : Moon,
        run: onToggleTheme,
      },
      {
        id: 'act-export',
        label: '一键下载全部账单 CSV',
        keywords: '导出 csv 备份 excel',
        icon: Download,
        run: () => {
          window.location.href = '/api/export?format=transactions-csv'
        },
      },
    ]

    const q = query.trim().toLowerCase()
    if (!q) return all
    return all.filter(
      (a) => a.label.toLowerCase().includes(q) || a.keywords.toLowerCase().includes(q),
    )
  }, [query, router, openQuickRecord, privacyMode, togglePrivacyMode, showToast, theme, onToggleTheme])

  if (!open) return null

  async function saveNaturalFromPalette() {
    if (!nlParsed || !nlParsed.amountCents || !nlParsed.accountId) return
    if (nlParsed.type === 'TRANSFER' && !nlParsed.toAccountId) {
      setOpen(false)
      openQuickRecord({
        type: 'TRANSFER',
        amountCents: nlParsed.amountCents,
        date: nlParsed.date,
        accountId: nlParsed.accountId,
        note: nlParsed.note,
      })
      return
    }
    setBusy(true)
    try {
      await apiFetch('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          type: nlParsed.type,
          amountCents: nlParsed.amountCents,
          categoryId: nlParsed.type === 'TRANSFER' ? null : nlParsed.categoryId,
          accountId: nlParsed.accountId,
          toAccountId: nlParsed.type === 'TRANSFER' ? nlParsed.toAccountId : null,
          date: nlParsed.date,
          note: nlParsed.note,
        }),
      })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard-meta'] }),
        queryClient.invalidateQueries({ queryKey: ['transactions'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics'] }),
        queryClient.invalidateQueries({ queryKey: ['settings'] }),
      ])
      showToast(`命令面板速记成功：${nlParsed.note} ${formatCNY(nlParsed.amountCents)}`)
      setOpen(false)
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '保存失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="animate-fade-in fixed inset-0 z-50 flex items-start justify-center bg-black/45 px-4 pt-[12vh] backdrop-blur-xs"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-label="全局命令面板"
        onClick={(e) => e.stopPropagation()}
        className="animate-slide-up w-full max-w-lg overflow-hidden rounded-[18px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--pocket-border)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--pocket-muted)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && nlParsed && !busy) {
                e.preventDefault()
                void saveNaturalFromPalette()
              }
            }}
            placeholder="输入命令、搜索账单，或直接说一句「午饭 35」回车秒记…"
            aria-label="命令面板搜索"
            className="w-full bg-transparent text-sm text-[var(--pocket-text)] placeholder:text-[var(--pocket-muted)] outline-none"
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="关闭命令面板"
            className="rounded-[8px] p-1 text-[var(--pocket-muted)] hover:bg-[var(--pocket-subtle)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2.5 space-y-3">
          {/* 一句话实时解析入账 */}
          {nlParsed && nlParsed.amountCents && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void saveNaturalFromPalette()}
              className="flex w-full items-center justify-between rounded-[12px] bg-[#183B2D] px-3.5 py-3 text-left text-white transition hover:bg-[#122E23] dark:bg-[#2F9B72]"
            >
              <div className="flex items-center gap-2.5">
                <Sparkles className="h-4 w-4 shrink-0 text-[#7FE2B8]" />
                <div>
                  <p className="text-xs font-semibold">
                    回车立即记账：{nlParsed.note} · {formatCNY(nlParsed.amountCents)}
                  </p>
                  <p className="text-[11px] text-white/75">
                    {nlParsed.categoryName || '转账/还款'} · {nlParsed.date} · {nlParsed.accountName}
                    {nlParsed.toAccountName ? ` → ${nlParsed.toAccountName}` : ''}
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 rounded-[6px] bg-white/15 px-2 py-1 text-[11px] font-medium">
                <CornerDownLeft className="h-3 w-3" />
                {busy ? '入账中' : '确认'}
              </span>
            </button>
          )}

          {/* 快捷动作 */}
          {quickActions.length > 0 && (
            <div>
              <p className="px-2 pb-1 text-[10px] font-semibold tracking-wider text-[var(--pocket-muted)] uppercase">
                快捷操作与导航
              </p>
              <div className="space-y-0.5">
                {quickActions.map((act) => {
                  const Icon = act.icon
                  return (
                    <button
                      key={act.id}
                      type="button"
                      onClick={() => {
                        setOpen(false)
                        act.run()
                      }}
                      className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-xs font-medium text-[var(--pocket-text)] transition hover:bg-[var(--pocket-subtle)]"
                    >
                      <Icon className="h-4 w-4 text-[var(--pocket-muted)]" />
                      <span>{act.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* 匹配最近账单 */}
          {matchedTxs.length > 0 && (
            <div>
              <p className="px-2 pb-1 text-[10px] font-semibold tracking-wider text-[var(--pocket-muted)] uppercase">
                {query.trim() ? '匹配的账单' : '最近账单（点击编辑）'}
              </p>
              <div className="space-y-0.5">
                {matchedTxs.map((tx) => (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => {
                      setOpen(false)
                      openEditTransaction(tx)
                    }}
                    className="flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-left text-xs transition hover:bg-[var(--pocket-subtle)]"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-[var(--pocket-text)]">
                        {tx.note || tx.categoryName || tx.type}
                      </span>
                      <span className="ml-2 text-[11px] text-[var(--pocket-muted)]">
                        {tx.date} · {tx.accountName}
                      </span>
                    </div>
                    <span className="shrink-0 font-semibold text-[var(--pocket-text)] tabular-nums">
                      {tx.type === 'EXPENSE' ? '-' : '+'}
                      {formatCNY(tx.amountCents)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--pocket-border)] bg-[var(--pocket-subtle)]/60 px-4 py-2 text-[11px] text-[var(--pocket-muted)]">
          <span>⌘K 打开面板 · N 快速记账 · P 隐私模式</span>
          <span>Esc 关闭</span>
        </div>
      </div>
    </div>
  )
}
