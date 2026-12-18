'use client'

import dayjs from 'dayjs'
import { Copy, Plus, RotateCcw, X } from 'lucide-react'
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
  EXPENSE: { label: '支出', cls: 'bg-[var(--pocket-subtle)] text-[var(--pocket-text)]' },
  INCOME: { label: '收入', cls: 'bg-[#2F9B72]/12 text-[#2F9B72]' },
  TRANSFER: { label: '转账', cls: 'bg-[#5D96D2]/12 text-[#5D96D2]' },
  REFUND: { label: '退款', cls: 'bg-[#D8A64C]/15 text-[#B48224] dark:text-[#E5B763]' },
  SAVINGS_TRANSFER: { label: '储蓄', cls: 'bg-[#5D96D2]/12 text-[#5D96D2]' },
}

export function DayDrawer({ open, dateKey, transactions, onClose }: Props) {
  const openQuickRecord = usePocketStore((s) => s.openQuickRecord)
  const openEditTransaction = usePocketStore((s) => s.openEditTransaction)

  if (!open) return null

  let dayExpenseCents = 0
  let dayIncomeCents = 0
  for (const t of transactions) {
    if (t.type === 'EXPENSE') dayExpenseCents += t.amountCents
    else if (t.type === 'REFUND') dayExpenseCents = Math.max(0, dayExpenseCents - t.amountCents)
    else if (t.type === 'INCOME') dayIncomeCents += t.amountCents
  }

  const formattedDate = dayjs(dateKey).format('YYYY年M月D日')
  const isFuture = dateKey > dayjs().format('YYYY-MM-DD')

  return (
    <div
      className="animate-fade-in fixed inset-0 z-40 flex items-end justify-end bg-black/35 backdrop-blur-xs md:items-stretch"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-label={`${formattedDate} 账单详情`}
        onClick={(e) => e.stopPropagation()}
        className="animate-slide-up md:animate-slide-right flex max-h-[86vh] w-full flex-col rounded-t-[18px] bg-[var(--pocket-surface)] shadow-2xl md:h-full md:max-h-none md:max-w-md md:rounded-none"
      >
        {/* 移动端顶部拖动指示条 */}
        <div className="flex justify-center pt-2.5 md:hidden">
          <span className="h-1 w-10 rounded-full bg-[var(--pocket-border)]" />
        </div>

        <div className="border-b border-[var(--pocket-border)] px-5 py-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-base font-semibold text-[var(--pocket-text)]">{formattedDate}</p>
              <p className="text-xs text-[var(--pocket-muted)]">
                共 {transactions.length} 笔{isFuture ? ' · 未来日期可添加计划账单' : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭抽屉"
              className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[var(--pocket-subtle)] text-[var(--pocket-muted)] hover:text-[var(--pocket-text)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* 当日收支双栏汇总 */}
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <div className="rounded-[10px] bg-[var(--pocket-subtle)] px-3 py-2">
              <p className="text-[11px] text-[var(--pocket-muted)]">当日有效支出</p>
              <p className="text-sm font-bold text-[var(--pocket-text)] tabular-nums">
                {formatCNY(dayExpenseCents)}
              </p>
            </div>
            <div className="rounded-[10px] bg-[#2F9B72]/10 px-3 py-2">
              <p className="text-[11px] text-[#2F9B72]">当日收入</p>
              <p className="text-sm font-bold text-[#2F9B72] tabular-nums">
                +{formatCNY(dayIncomeCents)}
              </p>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {transactions.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-[14px] border border-dashed border-[var(--pocket-border)] py-14 text-center">
              <p className="text-sm font-medium text-[var(--pocket-text)]">这一天还没有账单记录</p>
              <p className="mt-1 text-xs text-[var(--pocket-muted)]">点击下方按钮即可快速补充当天收支</p>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--pocket-border)]">
              {transactions.map((tx) => {
                const isCardRepay = tx.type === 'TRANSFER' && tx.toAccountIsLiability
                const badge = isCardRepay
                  ? { label: '信用卡还款', cls: 'bg-[#5D96D2]/12 text-[#5D96D2]' }
                  : (TYPE_BADGE[tx.type] ?? TYPE_BADGE.EXPENSE)
                const sign = tx.type === 'INCOME' || tx.type === 'REFUND' ? '+' : tx.type === 'EXPENSE' ? '-' : ''
                return (
                  <li key={tx.id} className="flex items-center justify-between gap-2 py-3.5">
                    <button
                      type="button"
                      onClick={() => openEditTransaction(tx)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: tx.categoryColor || '#8B918D' }}
                        />
                        <span className="truncate text-sm font-semibold text-[var(--pocket-text)]">
                          {tx.note || tx.categoryName || badge.label}
                        </span>
                        <span className={`rounded-[6px] px-1.5 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                          {isCardRepay ? '信用卡还款' : (tx.categoryName || badge.label)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--pocket-muted)]">
                        {dayjs(tx.occurredAt).format('HH:mm')} · {tx.accountName}
                        {tx.toAccountName ? ` → ${tx.toAccountName}` : ''}
                      </p>
                    </button>

                    <div className="flex items-center gap-1">
                      <span
                        className={`mr-1 text-sm font-semibold tabular-nums ${
                          tx.type === 'INCOME' || tx.type === 'REFUND'
                            ? 'text-[#2F9B72]'
                            : tx.type === 'TRANSFER' || tx.type === 'SAVINGS_TRANSFER'
                              ? 'text-[#5D96D2]'
                              : 'text-[var(--pocket-text)]'
                        }`}
                      >
                        {sign}
                        {formatCNY(tx.amountCents)}
                      </span>

                      {tx.type === 'EXPENSE' && (
                        <>
                          <button
                            type="button"
                            title="再来一笔"
                            aria-label="再来一笔"
                            onClick={() =>
                              openQuickRecord({
                                type: 'EXPENSE',
                                date: dateKey,
                                categoryId: tx.categoryId,
                                accountId: tx.accountId,
                                amountCents: tx.amountCents,
                                note: tx.note,
                              })
                            }
                            className="rounded-[8px] p-1.5 text-[var(--pocket-muted)] hover:bg-[var(--pocket-subtle)] hover:text-[var(--pocket-text)]"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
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
                            className="rounded-[8px] p-1.5 text-[var(--pocket-muted)] hover:bg-[#D8A64C]/15 hover:text-[#B48224]"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 border-t border-[var(--pocket-border)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => openQuickRecord({ type: 'INCOME', date: dateKey })}
            className="flex items-center justify-center gap-1.5 rounded-[10px] border border-[var(--pocket-border)] py-2.5 text-xs font-semibold text-[var(--pocket-text)] hover:bg-[var(--pocket-subtle)]"
          >
            <Plus className="h-4 w-4 text-[#2F9B72]" />
            记收入
          </button>
          <button
            type="button"
            onClick={() => openQuickRecord({ type: 'EXPENSE', date: dateKey })}
            className="flex items-center justify-center gap-1.5 rounded-[10px] bg-[#183B2D] py-2.5 text-xs font-semibold text-white hover:bg-[#122E23] dark:bg-[#2F9B72] dark:hover:bg-[#278360]"
          >
            <Plus className="h-4 w-4" />
            新增 {dayjs(dateKey).format('M月D日')} 账单
          </button>
        </div>
      </aside>
    </div>
  )
}
