'use client'

import { useMemo, useState } from 'react'
import dayjs from 'dayjs'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDownWideNarrow,
  CalendarDays,
  CheckSquare,
  Copy,
  Download,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { AppShell } from '@/components/AppShell'
import { CsvImportModal } from '@/components/CsvImportModal'
import { apiFetch, ApiError } from '@/lib/api'
import { formatCNY } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type { DashboardPayload, TransactionDTO } from '@/types/pocket'

const TYPE_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'EXPENSE', label: '支出' },
  { value: 'INCOME', label: '收入' },
  { value: 'REFUND', label: '退款' },
  { value: 'TRANSFER', label: '转账/还款' },
  { value: 'SAVINGS_TRANSFER', label: '储蓄' },
]

export default function TransactionsPage() {
  const queryClient = useQueryClient()
  const activeCycleId = usePocketStore((s) => s.activeCycleId)
  const openEditTransaction = usePocketStore((s) => s.openEditTransaction)
  const openQuickRecord = usePocketStore((s) => s.openQuickRecord)
  const showToast = usePocketStore((s) => s.showToast)

  const [scope, setScope] = useState<'cycle' | 'all'>('cycle')
  const [sortBy, setSortBy] = useState<'date' | 'amount'>('date')
  const [typeFilter, setTypeFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [accountFilter, setAccountFilter] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [keyword, setKeyword] = useState('')

  // 批量管理模式 + CSV 导入弹窗
  const [batchMode, setBatchMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [batchCatId, setBatchCatId] = useState('')
  const [batchBusy, setBatchBusy] = useState(false)
  const [importOpen, setImportOpen] = useState(false)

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

  function toggleSelectTx(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function runBatch(action: 'delete' | 'recategorize') {
    const ids = [...selectedIds]
    if (ids.length === 0) return
    if (action === 'recategorize' && !batchCatId) {
      showToast('请先选择目标分类', 'info')
      return
    }
    setBatchBusy(true)
    try {
      const res = await apiFetch<{ affectedCount: number }>('/api/transactions/batch', {
        method: 'POST',
        body: JSON.stringify({
          action,
          ids,
          categoryId: action === 'recategorize' ? batchCatId : undefined,
        }),
      })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['transactions'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard-meta'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics'] }),
      ])
      setSelectedIds(new Set())
      showToast(
        action === 'delete'
          ? `已批量删除 ${res.affectedCount} 笔账单并重算统计`
          : `已将 ${res.affectedCount} 笔账单批量迁移分类`,
      )
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '批量操作失败', 'error')
    } finally {
      setBatchBusy(false)
    }
  }

  function renderTxRow(tx: TransactionDTO, rank?: number) {
    const isCardRepay = tx.type === 'TRANSFER' && tx.toAccountIsLiability
    const isChecked = selectedIds.has(tx.id)
    return (
      <li
        key={tx.id}
        className={`flex items-center justify-between gap-3 px-5 py-3.5 transition hover:bg-[var(--pocket-subtle)]/60 ${
          isChecked ? 'bg-[#183B2D]/[0.05] dark:bg-[#2F9B72]/[0.12]' : ''
        }`}
      >
        {batchMode && (
          <input
            type="checkbox"
            checked={isChecked}
            onChange={() => toggleSelectTx(tx.id)}
            aria-label={`选择账单 ${tx.note || tx.id}`}
            className="h-4 w-4 shrink-0 rounded"
          />
        )}
        <button
          type="button"
          onClick={() => (batchMode ? toggleSelectTx(tx.id) : openEditTransaction(tx))}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          {rank !== undefined ? (
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] text-[11px] font-bold tabular-nums ${
                rank === 1
                  ? 'bg-[#183B2D] text-white dark:bg-[#2F9B72]'
                  : rank <= 3
                    ? 'bg-[var(--pocket-subtle)] text-[var(--pocket-text)]'
                    : 'bg-[var(--pocket-subtle)]/60 text-[var(--pocket-muted)]'
              }`}
            >
              {rank}
            </span>
          ) : (
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: tx.categoryColor || '#8B918D' }}
            />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="truncate text-sm font-semibold text-[var(--pocket-text)]">
                {tx.note || tx.categoryName || (isCardRepay ? '信用卡还款' : tx.type)}
              </p>
              {isCardRepay && (
                <span className="rounded-[6px] bg-[#5D96D2]/12 px-1.5 py-0.5 text-[10px] font-medium text-[#5D96D2]">
                  负债偿还
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--pocket-muted)]">
              {rank !== undefined ? `${tx.date} · ` : ''}
              {isCardRepay
                ? '信用卡还款'
                : tx.categoryName || (tx.type === 'SAVINGS_TRANSFER' ? '储蓄存入' : '账户转账')}{' '}
              · {dayjs(tx.occurredAt).format('HH:mm')} · {tx.accountName}
              {tx.toAccountName ? ` → ${tx.toAccountName}` : ''}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1.5">
          <span
            className={`mr-1 text-sm font-semibold tabular-nums ${
              tx.type === 'INCOME' || tx.type === 'REFUND'
                ? 'text-[#2F9B72]'
                : tx.type === 'TRANSFER' || tx.type === 'SAVINGS_TRANSFER'
                  ? 'text-[#5D96D2]'
                  : 'text-[var(--pocket-text)]'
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
              className="rounded-[8px] p-1.5 text-[var(--pocket-muted)] transition hover:bg-[var(--pocket-subtle)] hover:text-[var(--pocket-text)]"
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
              className="rounded-[8px] p-1.5 text-[var(--pocket-muted)] transition hover:bg-[#D8A64C]/15 hover:text-[#B48224]"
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
            <h1 className="text-2xl font-bold tracking-tight text-[var(--pocket-text)]">账单明细</h1>
            <p className="text-xs text-[var(--pocket-muted)]">完整财务流水管理：收支、退款冲正、信用卡还款与储蓄转账</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setSortBy('date')}
                className={`inline-flex items-center gap-1 rounded-[8px] px-2.5 py-1 transition ${
                  sortBy === 'date'
                    ? 'bg-[#183B2D] text-white dark:bg-[#2F9B72]'
                    : 'text-[var(--pocket-muted)]'
                }`}
              >
                <CalendarDays className="h-3 w-3" />
                按日期
              </button>
              <button
                type="button"
                onClick={() => setSortBy('amount')}
                className={`inline-flex items-center gap-1 rounded-[8px] px-2.5 py-1 transition ${
                  sortBy === 'amount'
                    ? 'bg-[#183B2D] text-white dark:bg-[#2F9B72]'
                    : 'text-[var(--pocket-muted)]'
                }`}
              >
                <ArrowDownWideNarrow className="h-3 w-3" />
                按金额
              </button>
            </div>

            <div className="inline-flex rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setScope('cycle')}
                className={`rounded-[8px] px-3 py-1 transition ${
                  scope === 'cycle'
                    ? 'bg-[#183B2D] text-white dark:bg-[#2F9B72]'
                    : 'text-[var(--pocket-muted)]'
                }`}
              >
                当前工资周期
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`rounded-[8px] px-3 py-1 transition ${
                  scope === 'all'
                    ? 'bg-[#183B2D] text-white dark:bg-[#2F9B72]'
                    : 'text-[var(--pocket-muted)]'
                }`}
              >
                全部历史
              </button>
            </div>
          </div>
        </div>

        {/* 筛选与搜索栏 */}
        <div className="pocket-card-lg grid gap-3 p-4 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--pocket-muted)]" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索备注、分类或账户…"
                className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] py-2 pr-3 pl-9 text-sm outline-none"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="分类筛选"
              className="rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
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
              className="rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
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
              className="rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs"
            />
            <span className="text-xs text-[var(--pocket-muted)]">至</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              aria-label="结束日期"
              className="rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs"
            />
          </div>

          {/* 快捷日期胶囊 + 本周期高频分类快筛 */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-[var(--pocket-muted)]">日期：</span>
            {[
              {
                label: '今天',
                apply: () => {
                  const t = dayjs().format('YYYY-MM-DD')
                  setScope('all')
                  setFromDate(t)
                  setToDate(t)
                },
              },
              {
                label: '近 7 天',
                apply: () => {
                  setScope('all')
                  setFromDate(dayjs().subtract(6, 'day').format('YYYY-MM-DD'))
                  setToDate(dayjs().format('YYYY-MM-DD'))
                },
              },
              {
                label: '近 30 天',
                apply: () => {
                  setScope('all')
                  setFromDate(dayjs().subtract(29, 'day').format('YYYY-MM-DD'))
                  setToDate(dayjs().format('YYYY-MM-DD'))
                },
              },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={p.apply}
                className="rounded-[6px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] px-2 py-0.5 font-medium text-[var(--pocket-text)] transition hover:bg-[var(--pocket-subtle)]"
              >
                {p.label}
              </button>
            ))}

            {(metaQuery.data?.summary.categoryProgress ?? []).some((c) => c.actualSpentCents > 0) && (
              <>
                <span className="ml-2 text-[var(--pocket-muted)]">高频分类：</span>
                {(metaQuery.data?.summary.categoryProgress ?? [])
                  .filter((c) => c.actualSpentCents > 0)
                  .sort((a, b) => b.actualSpentCents - a.actualSpentCents)
                  .slice(0, 4)
                  .map((c) => (
                    <button
                      key={c.categoryId}
                      type="button"
                      onClick={() =>
                        setCategoryFilter((cur) => (cur === c.categoryId ? '' : c.categoryId))
                      }
                      className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 font-medium transition ${
                        categoryFilter === c.categoryId
                          ? 'bg-[#183B2D] text-white dark:bg-[#2F9B72]'
                          : 'bg-[var(--pocket-subtle)] text-[var(--pocket-text)] hover:bg-[#183B2D]/10'
                      }`}
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{
                          backgroundColor: categoryFilter === c.categoryId ? '#fff' : c.categoryColor,
                        }}
                      />
                      {c.categoryName}
                    </button>
                  ))}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setTypeFilter(opt.value)}
                  className={`rounded-[8px] px-3 py-1 text-xs font-medium transition ${
                    typeFilter === opt.value
                      ? 'bg-[#183B2D] text-white dark:bg-[#2F9B72]'
                      : 'bg-[var(--pocket-subtle)] text-[var(--pocket-muted)] hover:text-[var(--pocket-text)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 rounded-[8px] bg-[var(--pocket-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--pocket-muted)] hover:text-[var(--pocket-text)]"
                >
                  <X className="h-3 w-3" />
                  重置筛选
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setBatchMode((b) => !b)
                  setSelectedIds(new Set())
                }}
                className={`inline-flex items-center gap-1 rounded-[8px] border px-3 py-1 text-xs font-medium transition ${
                  batchMode
                    ? 'border-[#183B2D] bg-[#183B2D] text-white dark:border-[#2F9B72] dark:bg-[#2F9B72]'
                    : 'border-[var(--pocket-border)] text-[var(--pocket-text)] hover:bg-[var(--pocket-subtle)]'
                }`}
              >
                <CheckSquare className="h-3 w-3" />
                {batchMode ? '退出批量' : '批量管理'}
              </button>
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--pocket-border)] px-3 py-1 text-xs font-medium text-[var(--pocket-text)] transition hover:bg-[var(--pocket-subtle)]"
              >
                <Upload className="h-3 w-3" />
                导入 CSV
              </button>
              <a
                href={
                  scope === 'cycle' && (activeCycleId || metaQuery.data?.cycle?.id)
                    ? `/api/export?format=transactions-csv&cycleId=${encodeURIComponent(
                        activeCycleId || metaQuery.data!.cycle.id,
                      )}`
                    : '/api/export?format=transactions-csv'
                }
                className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--pocket-border)] px-3 py-1 text-xs font-medium text-[var(--pocket-text)] transition hover:bg-[var(--pocket-subtle)]"
              >
                <Download className="h-3 w-3" />
                导出 CSV
              </a>
            </div>
          </div>
        </div>

        {/* 批量操作条 */}
        {batchMode && (
          <div className="pocket-card flex flex-wrap items-center justify-between gap-2 border-[#183B2D]/30 bg-[#183B2D]/[0.04] px-4 py-2.5 text-xs dark:bg-[#2F9B72]/10">
            <div className="flex items-center gap-3">
              <span className="font-semibold text-[var(--pocket-text)]">
                已选择 {selectedIds.size} 笔账单
              </span>
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(
                    selectedIds.size === filteredTxs.length
                      ? new Set()
                      : new Set(filteredTxs.map((t) => t.id)),
                  )
                }
                className="text-[#183B2D] hover:underline dark:text-[#45B88B]"
              >
                {selectedIds.size === filteredTxs.length ? '取消全选' : '全选当前列表'}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={batchCatId}
                onChange={(e) => setBatchCatId(e.target.value)}
                aria-label="批量目标分类"
                className="rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] px-2.5 py-1 text-xs"
              >
                <option value="">选择目标分类…</option>
                {(metaQuery.data?.categories ?? [])
                  .filter((c) => c.isActive)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}（{c.type === 'INCOME' ? '收入' : '支出'}）
                    </option>
                  ))}
              </select>
              <button
                type="button"
                disabled={batchBusy || selectedIds.size === 0 || !batchCatId}
                onClick={() => void runBatch('recategorize')}
                className="rounded-[8px] bg-[#183B2D] px-3 py-1 font-semibold text-white disabled:opacity-40 dark:bg-[#2F9B72]"
              >
                批量改分类
              </button>
              <button
                type="button"
                disabled={batchBusy || selectedIds.size === 0}
                onClick={() => void runBatch('delete')}
                className="inline-flex items-center gap-1 rounded-[8px] bg-[#D96B70] px-3 py-1 font-semibold text-white disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
                批量删除
              </button>
            </div>
          </div>
        )}

        {/* 实时筛选汇总条 */}
        <section
          aria-label="筛选结果汇总"
          className="pocket-card flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs tabular-nums"
        >
          <span className="font-medium text-[var(--pocket-muted)]">
            共 <strong className="text-[var(--pocket-text)]">{stats.count}</strong> 笔记录
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-[var(--pocket-muted)]">
              收入 <strong className="text-[#2F9B72]">+{formatCNY(stats.incomeCents)}</strong>
            </span>
            <span className="text-[var(--pocket-muted)]">
              净支出 <strong className="text-[var(--pocket-text)]">-{formatCNY(stats.netExpenseCents)}</strong>
            </span>
            {stats.savingsCents > 0 && (
              <span className="text-[var(--pocket-muted)]">
                储蓄转入 <strong className="text-[#5D96D2]">{formatCNY(stats.savingsCents)}</strong>
              </span>
            )}
            <span className="text-[var(--pocket-muted)]">
              净收支{' '}
              <strong className={stats.netCashflowCents >= 0 ? 'text-[#2F9B72]' : 'text-[#D96B70]'}>
                {stats.netCashflowCents >= 0 ? '+' : ''}
                {formatCNY(stats.netCashflowCents)}
              </strong>
            </span>
          </div>
        </section>

        {/* 账单列表 */}
        {txQuery.isLoading ? (
          <div className="h-48 animate-pulse rounded-[18px] bg-[var(--pocket-surface)]" />
        ) : filteredTxs.length === 0 ? (
          <div className="pocket-card-lg border-dashed py-16 text-center">
            <p className="text-sm font-medium text-[var(--pocket-text)]">暂无符合条件的账单</p>
            <div className="mt-3 flex justify-center gap-2">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="rounded-[10px] border border-[var(--pocket-border)] px-4 py-2 text-xs font-medium text-[var(--pocket-muted)]"
                >
                  清空筛选条件
                </button>
              )}
              <button
                type="button"
                onClick={() => openQuickRecord({ type: 'EXPENSE' })}
                className="rounded-[10px] bg-[#183B2D] px-4 py-2 text-xs font-semibold text-white dark:bg-[#2F9B72]"
              >
                立即记一笔
              </button>
            </div>
          </div>
        ) : sortBy === 'amount' ? (
          <section className="pocket-card-lg overflow-hidden shadow-xs">
            <header className="flex items-center justify-between border-b border-[var(--pocket-border)] bg-[var(--pocket-subtle)]/70 px-5 py-2.5 text-xs">
              <span className="font-semibold text-[var(--pocket-text)]">大额账单排行（金额由高到低）</span>
              <span className="text-[var(--pocket-muted)]">快速定位大额消费</span>
            </header>
            <ul className="divide-y divide-[var(--pocket-border)]">
              {sortedByAmount.map((tx, idx) => renderTxRow(tx, idx + 1))}
            </ul>
          </section>
        ) : (
          <div className="space-y-3">
            {grouped.map((group) => (
              <section key={group.date} className="pocket-card-lg overflow-hidden shadow-xs">
                <header className="flex items-center justify-between border-b border-[var(--pocket-border)] bg-[var(--pocket-subtle)]/70 px-5 py-2.5 text-xs">
                  <span className="font-semibold text-[var(--pocket-text)]">
                    {dayjs(group.date).format('YYYY年M月D日')}
                  </span>
                  <div className="flex items-center gap-3 tabular-nums">
                    {group.incomeCents > 0 && (
                      <span className="text-[#2F9B72]">收入 +{formatCNY(group.incomeCents)}</span>
                    )}
                    {group.expenseCents > 0 && (
                      <span className="text-[var(--pocket-muted)]">当日支出 {formatCNY(group.expenseCents)}</span>
                    )}
                  </div>
                </header>
                <ul className="divide-y divide-[var(--pocket-border)]">
                  {group.items.map((tx) => renderTxRow(tx))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>

      <CsvImportModal
        open={importOpen}
        accounts={metaQuery.data?.accounts ?? []}
        categories={metaQuery.data?.categories ?? []}
        onClose={() => setImportOpen(false)}
      />
    </AppShell>
  )
}
