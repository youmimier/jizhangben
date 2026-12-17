'use client'

import { useMemo, useState } from 'react'
import dayjs from 'dayjs'
import { useQuery } from '@tanstack/react-query'
import { ArrowDownWideNarrow, CalendarDays, Copy, Download, RotateCcw, Search, X } from 'lucide-react'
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
  const [sortBy, setSortBy] = useState<'date' | 'amount'>('date')
  const [typeFilter, setTypeFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [accountFilter, setAccountFilter] = useState('')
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

  const filteredTxs = useMemo(() => {
    const raw = txQuery.data?.transactions ?? []
    if (!accountFilter) return raw
    return raw.filter((t) => t.accountId === accountFilter || t.toAccountId === accountFilter)
  }, [txQuery.data?.transactions, accountFilter])

  const hasActiveFilters = Boolean(
    typeFilter || categoryFilter || accountFilter || fromDate || toDate || keyword.trim(),
  )

  function resetFilters() {
    setTypeFilter('')
    setCategoryFilter('')
    setAccountFilter('')
    setFromDate('')
    setToDate('')
    setKeyword('')
  }

  // 实时筛选统计摘要
  const stats = useMemo(() => {
    let incomeCents = 0
    let expenseCents = 0
    let refundCents = 0
    let savingsCents = 0
    for (const tx of filteredTxs) {
      if (tx.type === 'INCOME') incomeCents += tx.amountCents
      else if (tx.type === 'EXPENSE') expenseCents += tx.amountCents
      else if (tx.type === 'REFUND') refundCents += tx.amountCents
      else if (tx.type === 'SAVINGS_TRANSFER') savingsCents += tx.amountCents
    }
    const netExpenseCents = Math.max(0, expenseCents - refundCents)
    const netCashflowCents = incomeCents - netExpenseCents
    return {
      count: filteredTxs.length,
      incomeCents,
      netExpenseCents,
      savingsCents,
      netCashflowCents,
    }
  }, [filteredTxs])

  const grouped = useMemo(() => {
    const map = new Map<string, { date: string; expenseCents: number; incomeCents: number; items: TransactionDTO[] }>()
    for (const tx of filteredTxs) {
      const entry = map.get(tx.date) ?? { date: tx.date, expenseCents: 0, incomeCents: 0, items: [] }
      entry.items.push(tx)
      if (tx.type === 'EXPENSE') entry.expenseCents += tx.amountCents
      else if (tx.type === 'REFUND') entry.expenseCents = Math.max(0, entry.expenseCents - tx.amountCents)
      else if (tx.type === 'INCOME') entry.incomeCents += tx.amountCents
      map.set(tx.date, entry)
    }
    return [...map.values()]
  }, [filteredTxs])

  const sortedByAmount = useMemo(() => {
    return [...filteredTxs].sort((a, b) => b.amountCents - a.amountCents)
  }, [filteredTxs])

  function renderTxRow(tx: TransactionDTO, rank?: number) {
    return (
      <li
        key={tx.id}
        className="flex items-center justify-between gap-3 px-5 py-3.5 transition hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40"
      >
        <button
          type="button"
          onClick={() => openEditTransaction(tx)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          {rank !== undefined ? (
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold tabular-nums ${
                rank === 1
                  ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                  : rank <= 3
                    ? 'bg-zinc-200 text-zinc-800 dark:bg-zinc-700 dark:text-zinc-100'
                    : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
              }`}
            >
              {rank}
            </span>
          ) : (
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: tx.categoryColor || '#71717a' }}
            />
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-100">
              {tx.note || tx.categoryName || tx.type}
            </p>
            <p className="text-xs text-zinc-500">
              {rank !== undefined ? `${tx.date} · ` : ''}
              {tx.categoryName || (tx.type === 'SAVINGS_TRANSFER' ? '储蓄存入' : '账户转账')} ·{' '}
              {dayjs(tx.occurredAt).format('HH:mm')} · {tx.accountName}
              {tx.toAccountName ? ` → ${tx.toAccountName}` : ''}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1.5">
          <span
            className={`mr-1 text-sm font-semibold tabular-nums ${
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

          {(tx.type === 'EXPENSE' || tx.type === 'INCOME') && (
            <button
              type="button"
              title="再来一笔（复制到今天）"
              aria-label="再来一笔"
              onClick={() =>
                openQuickRecord({
                  type: tx.type === 'INCOME' ? 'INCOME' : 'EXPENSE',
                  date: dayjs().format('YYYY-MM-DD'),
                  categoryId: tx.categoryId,
                  accountId: tx.accountId,
                  amountCents: tx.amountCents,
                  note: tx.note,
                })
              }
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          )}

          {tx.type === 'EXPENSE' && (
            <button
              type="button"
              title="记录退款冲正"
              aria-label="退款冲正"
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
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-amber-50 hover:text-amber-600 dark:hover:bg-amber-950/40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </li>
    )
  }

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-white">账单明细</h1>
            <p className="text-xs text-zinc-500">按日期或金额透视全部收支、退款与储蓄流水</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* 排序切换 */}
            <div className="inline-flex rounded-full border border-zinc-200 bg-white p-1 text-xs font-medium dark:border-zinc-800 dark:bg-zinc-900">
              <button
                type="button"
                onClick={() => setSortBy('date')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition ${
                  sortBy === 'date'
                    ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                <CalendarDays className="h-3 w-3" />
                按日期
              </button>
              <button
                type="button"
                onClick={() => setSortBy('amount')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition ${
                  sortBy === 'amount'
                    ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                <ArrowDownWideNarrow className="h-3 w-3" />
                按金额
              </button>
            </div>

            {/* 范围切换 */}
            <div className="inline-flex rounded-full border border-zinc-200 bg-white p-1 text-xs font-medium dark:border-zinc-800 dark:bg-zinc-900">
              <button
                type="button"
                onClick={() => setScope('cycle')}
                className={`rounded-full px-3 py-1 transition ${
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
                className={`rounded-full px-3 py-1 transition ${
                  scope === 'all'
                    ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                全部历史
              </button>
            </div>
          </div>
        </div>

        {/* 筛选与搜索栏 */}
        <div className="grid gap-3 rounded-3xl border border-zinc-200/80 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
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

            <select
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
              aria-label="账户筛选"
              className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
            >
              <option value="">全部账户</option>
              {(metaQuery.data?.accounts ?? []).map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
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

          <div className="flex flex-wrap items-center justify-between gap-2">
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

            <div className="flex items-center gap-2">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300"
                >
                  <X className="h-3 w-3" />
                  重置筛选
                </button>
              )}
              <a
                href={
                  scope === 'cycle' && (activeCycleId || metaQuery.data?.cycle?.id)
                    ? `/api/export?format=transactions-csv&cycleId=${encodeURIComponent(
                        activeCycleId || metaQuery.data!.cycle.id,
                      )}`
                    : '/api/export?format=transactions-csv'
                }
                className="inline-flex items-center gap-1 rounded-full border border-zinc-200 px-3 py-1 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                <Download className="h-3 w-3" />
                导出 CSV
              </a>
            </div>
          </div>
        </div>

        {/* 实时筛选汇总条 */}
        <section
          aria-label="筛选结果汇总"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200/70 bg-zinc-50/80 px-4 py-3 text-xs tabular-nums dark:border-zinc-800 dark:bg-zinc-900/70"
        >
          <span className="font-medium text-zinc-600 dark:text-zinc-300">
            共 <strong className="text-zinc-950 dark:text-white">{stats.count}</strong> 笔记录
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-zinc-500">
              收入{' '}
              <strong className="text-emerald-600 dark:text-emerald-400">
                +{formatCNY(stats.incomeCents)}
              </strong>
            </span>
            <span className="text-zinc-500">
              净支出{' '}
              <strong className="text-zinc-950 dark:text-white">
                -{formatCNY(stats.netExpenseCents)}
              </strong>
            </span>
            {stats.savingsCents > 0 && (
              <span className="text-zinc-500">
                储蓄转入{' '}
                <strong className="text-sky-600 dark:text-sky-400">
                  {formatCNY(stats.savingsCents)}
                </strong>
              </span>
            )}
            <span className="text-zinc-500">
              净收支{' '}
              <strong
                className={
                  stats.netCashflowCents >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }
              >
                {stats.netCashflowCents >= 0 ? '+' : ''}
                {formatCNY(stats.netCashflowCents)}
              </strong>
            </span>
          </div>
        </section>

        {/* 账单列表（按日期分组 或 按金额降序排行） */}
        {txQuery.isLoading ? (
          <div className="h-48 animate-pulse rounded-3xl bg-white dark:bg-zinc-900" />
        ) : filteredTxs.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-zinc-200 bg-white py-16 text-center dark:border-zinc-800 dark:bg-zinc-900">
            <p className="text-sm font-medium text-zinc-600 dark:text-zinc-300">暂无符合条件的账单</p>
            <div className="mt-3 flex justify-center gap-2">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="rounded-full border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                >
                  清空筛选条件
                </button>
              )}
              <button
                type="button"
                onClick={() => openQuickRecord({ type: 'EXPENSE' })}
                className="rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950"
              >
                立即记一笔
              </button>
            </div>
          </div>
        ) : sortBy === 'amount' ? (
          <section className="overflow-hidden rounded-3xl border border-zinc-200/80 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
            <header className="flex items-center justify-between border-b border-zinc-100 bg-zinc-50/70 px-5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950/40">
              <span className="font-semibold text-zinc-700 dark:text-zinc-300">大额账单排行（金额由高到低）</span>
              <span className="text-zinc-400">快速定位大额消费</span>
            </header>
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
              {sortedByAmount.map((tx, idx) => renderTxRow(tx, idx + 1))}
            </ul>
          </section>
        ) : (
          <div className="space-y-3">
            {grouped.map((group) => (
              <section
                key={group.date}
                className="overflow-hidden rounded-3xl border border-zinc-200/80 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900"
              >
                <header className="flex items-center justify-between border-b border-zinc-100 bg-zinc-50/70 px-5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950/40">
                  <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                    {dayjs(group.date).format('YYYY年M月D日')}
                  </span>
                  <div className="flex items-center gap-3 tabular-nums">
                    {group.incomeCents > 0 && (
                      <span className="text-emerald-600 dark:text-emerald-400">
                        收入 +{formatCNY(group.incomeCents)}
                      </span>
                    )}
                    {group.expenseCents > 0 && (
                      <span className="text-zinc-500">
                        当日支出 {formatCNY(group.expenseCents)}
                      </span>
                    )}
                  </div>
                </header>
                <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {group.items.map((tx) => renderTxRow(tx))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  )
}
