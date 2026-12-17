'use client'

import dayjs from 'dayjs'
import { Plus, RotateCcw, X } from 'lucide-react'
import { formatCNY } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type { TransactionDTO } from '@/types/pocket'

interface Props {
  open: boolean
  dateKey: string
  transactions: TransactionDTO[]
  onClose: () => void
}

const TYPE_BADGE: Record<string, { label: string; cls: string }> = {
  EXPENSE: { label: '支出', cls: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300' },
  INCOME: { label: '收入', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  TRANSFER: { label: '转账', cls: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300' },
  REFUND: { label: '退款', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
  SAVINGS_TRANSFER: { label: '储蓄', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
}

export function DayDrawer({ open, dateKey, transactions, onClose }: Props) {
  const openQuickRecord = usePocketStore((s) => s.openQuickRecord)
  const openEditTransaction = usePocketStore((s) => s.openEditTransaction)

  if (!open) return null

  const dayExpenseCents = Math.max(
    0,
    transactions.reduce((acc, t) => {
      if (t.type === 'EXPENSE') return acc + t.amountCents
      if (t.type === 'REFUND') return acc - t.amountCents
      return acc
    }, 0),
  )

  const formattedDate = dayjs(dateKey).format('YYYY年M月D日')
  const isFuture = dateKey > dayjs().format('YYYY-MM-DD')

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/35 backdrop-blur-xs" onClick={onClose}>
      <aside
        role="dialog"
        aria-label={`${formattedDate} 账单详情`}
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl dark:bg-zinc-900"
      >
        <div className="flex items-center justify-between border-b border-zinc-200/80 px-5 py-4 dark:border-zinc-800">
          <div>
            <p className="text-base font-semibold text-zinc-950 dark:text-white">{formattedDate}</p>
            <p className="text-xs text-zinc-500">
              当日有效支出 <strong className="text-zinc-900 tabular-nums dark:text-zinc-100">{formatCNY(dayExpenseCents)}</strong>
              {isFuture ? ' · 未来日期可记录计划账单' : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭抽屉"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-zinc-500 hover:text-zinc-950 dark:bg-zinc-800 dark:text-zinc-400"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {transactions.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-200 py-14 text-center dark:border-zinc-800">
              <p className="text-sm font-medium text-zinc-600 dark:text-zinc-300">这一天还没有账单记录</p>
              <p className="mt-1 text-xs text-zinc-400">点击下方按钮即可快速补充当天收支</p>
            </div>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
              {transactions.map((tx) => {
                const badge = TYPE_BADGE[tx.type] ?? TYPE_BADGE.EXPENSE
                const sign = tx.type === 'INCOME' || tx.type === 'REFUND' ? '+' : tx.type === 'EXPENSE' ? '-' : ''
                return (
                  <li key={tx.id} className="flex items-center justify-between gap-3 py-3.5">
                    <button
                      type="button"
                      onClick={() => openEditTransaction(tx)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: tx.categoryColor || '#71717a' }}
                        />
                        <span className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          {tx.note || tx.categoryName || badge.label}
                        </span>
                        <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                          {tx.categoryName || badge.label}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-zinc-500">
                        {dayjs(tx.occurredAt).format('HH:mm')} · {tx.accountName}
                        {tx.toAccountName ? ` → ${tx.toAccountName}` : ''}
                      </p>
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
                        {sign}
                        {formatCNY(tx.amountCents)}
                      </span>

                      {tx.type === 'EXPENSE' && (
                        <button
                          type="button"
                          title="记录退款冲正（不删除历史交易）"
                          aria-label="退款冲正"
                          onClick={() =>
                            openQuickRecord({
                              type: 'REFUND',
                              date: dateKey,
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
                )
              })}
            </ul>
          )}
        </div>

        <div className="border-t border-zinc-200/80 p-4 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => openQuickRecord({ type: 'EXPENSE', date: dateKey })}
            className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-zinc-950 py-3 text-sm font-semibold text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <Plus className="h-4 w-4" />
            新增 {dayjs(dateKey).format('M月D日')} 账单
          </button>
        </div>
      </aside>
    </div>
  )
}
