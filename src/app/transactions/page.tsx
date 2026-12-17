'use client'

import { useMemo, useState } from 'react'
import dayjs from 'dayjs'
import { useQuery } from '@tanstack/react-query'
import { RotateCcw, Search } from 'lucide-react'
import { AppShell } from '@/components/AppShell'
import { apiFetch } from '@/lib/api'
import { formatCNY } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type { DashboardPayload, TransactionDTO } from '@/types/pocket'

const TYPE_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'EXPENSE', label: '支出' },
  { value: 'INCOME', label: '收入' },
  { value: 'REFUND', label: '退款' },
  { value: 'TRANSFER', label: '转账' },
  { value: 'SAVINGS_TRANSFER', label: '储蓄' },
]

export default function TransactionsPage() {
  const activeCycleId = usePocketStore((s) => s.activeCycleId)
  const openEditTransaction = usePocketStore((s) => s.openEditTransaction)
  const openQuickRecord = usePocketStore((s) => s.openQuickRecord)

  const [scope, setScope] = useState<'cycle' | 'all'>('cycle')
  const [typeFilter, setTypeFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [keyword, setKeyword] = useState('')

  const metaQuery = useQuery({
    queryKey: ['dashboard-meta', activeCycleId],
    queryFn: () =>
      apiFetch<DashboardPayload>(
        activeCycleId ? `/api/dashboard?cycleId=${encodeURIComponent(activeCycleId)}` : '/api/dashboard',
      ),
  })

  const queryParams = new URLSearchParams()
  if (scope === 'cycle' && (activeCycleId || metaQuery.data?.cycle?.id)) {
    queryParams.set('cycleId', activeCycleId || metaQuery.data!.cycle.id)
  }
  if (typeFilter) queryParams.set('type', typeFilter)
  if (categoryFilter) queryParams.set('categoryId', categoryFilter)
  if (fromDate) queryParams.set('from', fromDate)
  if (toDate) queryParams.set('to', toDate)
  if (keyword.trim()) queryParams.set('q', keyword.trim())

  const txQuery = useQuery({
    queryKey: ['transactions', queryParams.toString()],
    queryFn: () => apiFetch<{ transactions: TransactionDTO[] }>(`/api/transactions?${queryParams.toString()}`),
  })

  const grouped = useMemo(() => {
    const map = new Map<string, { date: string; expenseCents: number; items: TransactionDTO[] }>()
    for (const tx of txQuery.data?.transactions ?? []) {
      const entry = map.get(tx.date) ?? { date: tx.date, expenseCents: 0, items: [] }
      entry.items.push(tx)
      if (tx.type === 'EXPENSE') entry.expenseCents += tx.amountCents
      else if (tx.type === 'REFUND') entry.expenseCents = Math.max(0, entry.expenseCents - tx.amountCents)
      map.set(tx.date, entry)
    }
    return [...map.values()]
  }, [txQuery.data?.transactions])

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-white">账单明细</h1>
            <p className="text-xs text-zinc-500">按日期分组查看全部收支、退款与储蓄流水</p>
          </div>
          <div className="inline-flex rounded-full border border-zinc-200 bg-white p-1 text-xs font-medium dark:border-zinc-800 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => setScope('cycle')}
              className={`rounded-full px-3 py-1 ${
                scope === 'cycle'
                  ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                  : 'text-zinc-600 dark:text-zinc-400'
              }`}
            >
              当前工资周期
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`rounded-full px-3 py-1 ${
                scope === 'all'
                  ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                  : 'text-zinc-600 dark:text-zinc-400'
              }`}
            >
              全部历史
            </button>
          </div>
        </div>

        {/* 筛选与搜索栏 */}
        <div className="grid gap-3 rounded-3xl border border-zinc-200/80 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索备注、分类或账户…"
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pr-3 pl-9 text-sm outline-none focus:border-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:focus:border-white"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="分类筛选"
              className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
            >
              <option value="">全部分类</option>
              {(metaQuery.data?.categories ?? []).map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>

            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              aria-label="开始日期"
              className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-700 dark:bg-zinc-950"
            />
            <span className="text-xs text-zinc-400">至</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              aria-label="结束日期"
              className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-700 dark:bg-zinc-950"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {TYPE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setTypeFilter(opt.value)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                  typeFilter === opt.value
                    ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                    : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* 日期分组列表 */}
        {txQuery.isLoading ? (
          <div className="h-48 animate-pulse rounded-3xl bg-white dark:bg-zinc-900" />
        ) : grouped.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-zinc-200 bg-white py-16 text-center dark:border-zinc-800 dark:bg-zinc-900">
            <p className="text-sm font-medium text-zinc-600 dark:text-zinc-300">暂无符合条件的账单</p>
            <button
              type="button"
              onClick={() => openQuickRecord({ type: 'EXPENSE' })}
              className="mt-3 rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950"
            >
              立即记一笔
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {grouped.map((group) => (
              <section
                key={group.date}
                className="overflow-hidden rounded-3xl border border-zinc-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-900"
              >
                <header className="flex items-center justify-between border-b border-zinc-100 bg-zinc-50/70 px-5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950/40">
                  <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                    {dayjs(group.date).format('YYYY年M月D日')}
                  </span>
                  {group.expenseCents > 0 && (
                    <span className="text-zinc-500 tabular-nums">
                      当日支出 {formatCNY(group.expenseCents)}
                    </span>
                  )}
                </header>
                <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {group.items.map((tx) => (
                    <li key={tx.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                      <button
                        type="button"
                        onClick={() => openEditTransaction(tx)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: tx.categoryColor || '#71717a' }}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                            {tx.note || tx.categoryName || tx.type}
                          </p>
                          <p className="text-xs text-zinc-500">
                            {tx.categoryName || (tx.type === 'SAVINGS_TRANSFER' ? '储蓄存入' : '账户转账')} ·{' '}
                            {dayjs(tx.occurredAt).format('HH:mm')} · {tx.accountName}
                            {tx.toAccountName ? ` → ${tx.toAccountName}` : ''}
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-2">
                        <span
                          className={`text-sm font-semibold tabular-nums ${
                            tx.type === 'INCOME' || tx.type === 'REFUND'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : tx.type === 'TRANSFER' || tx.type === 'SAVINGS_TRANSFER'
                                ? 'text-sky-600 dark:text-sky-400'
                                : 'text-zinc-950 dark:text-zinc-100'
                          }`}
                        >
                          {tx.type === 'INCOME' || tx.type === 'REFUND'
                            ? '+'
                            : tx.type === 'EXPENSE'
                              ? '-'
                              : ''}
                          {formatCNY(tx.amountCents)}
                        </span>

                        {tx.type === 'EXPENSE' && (
                          <button
                            type="button"
                            title="记录退款冲正"
                            onClick={() =>
                              openQuickRecord({
                                type: 'REFUND',
                                date: tx.date,
                                categoryId: tx.categoryId,
                                accountId: tx.accountId,
                                amountCents: tx.amountCents,
                                refundOfId: tx.id,
                                note: `退款：${tx.note || tx.categoryName || ''}`,
                              })
                            }
                            className="rounded-lg p-1.5 text-zinc-400 hover:bg-amber-50 hover:text-amber-600 dark:hover:bg-amber-950/40"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  )
}
