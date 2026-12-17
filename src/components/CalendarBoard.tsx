'use client'

import { useMemo } from 'react'
import dayjs from 'dayjs'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { buildMonthCalendarGrid } from '@/lib/cycle'
import { formatCNY } from '@/lib/money'
import type { BillInstanceDTO, CycleDTO, TransactionDTO } from '@/types/pocket'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

interface Props {
  monthKey: string
  selectedDate: string
  cycle: CycleDTO
  dailyExpenses: Record<string, number>
  transactions?: TransactionDTO[]
  billInstances?: BillInstanceDTO[]
  onChangeMonth: (monthKey: string) => void
  onSelectDate: (dateKey: string) => void
  onQuickAddDate?: (dateKey: string) => void
}

/**
 * Pocket 旗舰级月度消费热力大日历（PRD 第 5.1 & 5.2 节）：
 * - 完整自然月展示，占据首页核心视觉面积
 * - 每天仅显示有效支出总额（收入/储蓄不计入支出金额），无消费日期绝不显示 ¥0
 * - 消费热力色阶 + 固定账单到期徽章 + 收入/储蓄微圆点 + 悬浮快捷「+」记当天
 */
export function CalendarBoard({
  monthKey,
  selectedDate,
  cycle,
  dailyExpenses,
  transactions = [],
  billInstances = [],
  onChangeMonth,
  onSelectDate,
  onQuickAddDate,
}: Props) {
  const cells = useMemo(
    () =>
      buildMonthCalendarGrid(monthKey, {
        startDate: cycle.startDate,
        endDate: cycle.endDate,
      }),
    [monthKey, cycle.startDate, cycle.endDate],
  )

  // 计算当月有效消费统计与热力分档基准
  const monthStats = useMemo(() => {
    let totalCents = 0
    let activeDays = 0
    let maxDayCents = 0
    for (const c of cells) {
      if (!c.inCurrentMonth) continue
      const v = dailyExpenses[c.dateKey] ?? 0
      if (v > 0) {
        totalCents += v
        activeDays += 1
        if (v > maxDayCents) maxDayCents = v
      }
    }
    const avgActiveCents = activeDays > 0 ? Math.round(totalCents / activeDays) : 0
    return { totalCents, activeDays, avgActiveCents, maxDayCents }
  }, [cells, dailyExpenses])

  // 按日期索引收入/储蓄微标记与待付固定账单到期日
  const metaByDate = useMemo(() => {
    const map = new Map<string, { hasIncome: boolean; hasSavings: boolean; bills: BillInstanceDTO[] }>()
    const ensure = (d: string) => {
      let item = map.get(d)
      if (!item) {
        item = { hasIncome: false, hasSavings: false, bills: [] }
        map.set(d, item)
      }
      return item
    }
    for (const tx of transactions) {
      if (tx.type === 'INCOME') ensure(tx.date).hasIncome = true
      if (tx.type === 'SAVINGS_TRANSFER') ensure(tx.date).hasSavings = true
    }
    for (const bill of billInstances) {
      if (bill.status === 'PENDING' || bill.status === 'OVERDUE') {
        ensure(bill.dueDate).bills.push(bill)
      }
    }
    return map
  }, [transactions, billInstances])

  const currentMonthDate = dayjs(`${monthKey}-01`)
  const monthLabel = `${currentMonthDate.year()}年${currentMonthDate.month() + 1}月`
  const todayStr = dayjs().format('YYYY-MM-DD')

  function heatClasses(spentCents: number): string {
    if (spentCents <= 0) return ''
    const base = Math.max(monthStats.avgActiveCents, 10000) // 至少 ¥100 起步才标高亮
    if (spentCents >= base * 1.8) {
      return 'bg-rose-50/70 border-rose-200/80 dark:bg-rose-950/25 dark:border-rose-900/50'
    }
    if (spentCents >= base * 0.9) {
      return 'bg-amber-50/60 border-amber-200/75 dark:bg-amber-950/20 dark:border-amber-900/40'
    }
    return 'bg-emerald-50/45 border-emerald-200/60 dark:bg-emerald-950/15 dark:border-emerald-900/35'
  }

  return (
    <section
      aria-label="月度消费大日历"
      className="rounded-3xl border border-zinc-200/80 bg-white p-4 shadow-xs sm:p-6 dark:border-zinc-800/90 dark:bg-zinc-900/95"
    >
      {/* 日历头部 + 本月消费汇总条 */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          <h2 className="text-xl font-bold tracking-tight text-zinc-950 sm:text-2xl dark:text-white">
            {monthLabel}
          </h2>
          <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
            工资周期 {cycle.displayRange}
          </span>
          {monthStats.totalCents > 0 && (
            <span className="hidden items-center gap-2 text-xs text-zinc-500 tabular-nums md:inline-flex">
              <span>
                本月支出 <strong className="text-zinc-900 dark:text-zinc-100">{formatCNY(monthStats.totalCents, { compact: true })}</strong>
              </span>
              <span className="text-zinc-300 dark:text-zinc-700">·</span>
              <span>{monthStats.activeDays} 天有消费</span>
              <span className="text-zinc-300 dark:text-zinc-700">·</span>
              <span>消费日均 {formatCNY(monthStats.avgActiveCents, { compact: true })}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSelectDate(todayStr)}
            className="rounded-full border border-zinc-200 px-3 py-1 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            今天
          </button>
          <button
            type="button"
            aria-label="上个月"
            onClick={() => onChangeMonth(currentMonthDate.subtract(1, 'month').format('YYYY-MM'))}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200 text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="下个月"
            onClick={() => onChangeMonth(currentMonthDate.add(1, 'month').format('YYYY-MM'))}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200 text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 星期标头 */}
      <div className="mb-2 grid grid-cols-7 gap-1.5 text-center sm:gap-2">
        {WEEKDAYS.map((w, idx) => (
          <div
            key={w}
            className={`py-1 text-xs font-medium ${
              idx >= 5 ? 'text-zinc-500 dark:text-zinc-400' : 'text-zinc-400 dark:text-zinc-500'
            }`}
          >
            周{w}
          </div>
        ))}
      </div>

      {/* 日历网格 */}
      <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
        {cells.map((cell) => {
          const spentCents = dailyExpenses[cell.dateKey] ?? 0
          const isSelected = cell.dateKey === selectedDate
          const hasSpend = spentCents > 0
          const dayMeta = metaByDate.get(cell.dateKey)
          const heat = hasSpend ? heatClasses(spentCents) : ''

          return (
            <div
              key={cell.dateKey}
              role="button"
              tabIndex={0}
              data-date={cell.dateKey}
              onClick={() => onSelectDate(cell.dateKey)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onSelectDate(cell.dateKey)
                }
              }}
              className={`group relative flex min-h-[70px] cursor-pointer flex-col justify-between overflow-hidden rounded-xl border p-1.5 text-left transition duration-150 sm:min-h-[92px] sm:rounded-2xl sm:p-2.5 ${
                isSelected
                  ? 'border-zinc-950 bg-zinc-950/[0.04] ring-2 ring-zinc-950/15 dark:border-white dark:bg-white/[0.07] dark:ring-white/20'
                  : heat
                    ? `${heat} hover:border-zinc-400 dark:hover:border-zinc-500`
                    : cell.inActiveCycle
                      ? 'border-zinc-200/75 bg-white hover:border-zinc-400 hover:bg-zinc-50/50 dark:border-zinc-800 dark:bg-zinc-900/90 dark:hover:border-zinc-600'
                      : 'border-transparent bg-zinc-50/80 hover:border-zinc-200 dark:bg-zinc-950/40 dark:hover:border-zinc-800'
              } ${!cell.inCurrentMonth ? 'opacity-40' : ''}`}
            >
              {/* 顶部行：日期 + 发薪/到期账单微标 + 悬浮快捷记当天 */}
              <div className="flex items-start justify-between gap-0.5 sm:gap-1">
                <div className="flex items-center gap-0.5 sm:gap-1">
                  <span
                    className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums sm:h-6 sm:w-6 sm:text-sm ${
                      cell.isToday
                        ? 'bg-zinc-950 text-white shadow-xs dark:bg-white dark:text-zinc-950'
                        : 'text-zinc-800 dark:text-zinc-200'
                    }`}
                  >
                    {cell.dayOfMonth}
                  </span>

                  {/* 收入 / 储蓄 微圆点 */}
                  {dayMeta && (dayMeta.hasIncome || dayMeta.hasSavings) && (
                    <span className="flex items-center gap-0.5" aria-hidden="true">
                      {dayMeta.hasIncome && (
                        <span className="h-1 w-1 rounded-full bg-emerald-500 sm:h-1.5 sm:w-1.5" title="有收入" />
                      )}
                      {dayMeta.hasSavings && (
                        <span className="h-1 w-1 rounded-full bg-sky-500 sm:h-1.5 sm:w-1.5" title="有储蓄" />
                      )}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  {cell.dateKey === cycle.startDate && (
                    <span className="hidden rounded-md bg-emerald-100/90 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 sm:inline dark:bg-emerald-950/70 dark:text-emerald-300">
                      发薪
                    </span>
                  )}
                  {dayMeta?.bills && dayMeta.bills.length > 0 && (
                    <span
                      title={`待付账单：${dayMeta.bills.map((b) => b.name).join('、')}`}
                      className="hidden max-w-[56px] truncate rounded-md bg-amber-100/90 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 sm:inline dark:bg-amber-950/70 dark:text-amber-300"
                    >
                      {dayMeta.bills[0].name}
                    </span>
                  )}
                  {onQuickAddDate && (
                    <button
                      type="button"
                      aria-label={`快速记 ${cell.dateKey}`}
                      title="记这一天"
                      onClick={(e) => {
                        e.stopPropagation()
                        onQuickAddDate(cell.dateKey)
                      }}
                      className="hidden h-5 w-5 items-center justify-center rounded-full bg-zinc-900/5 text-zinc-500 opacity-0 transition group-hover:opacity-100 hover:bg-zinc-950 hover:text-white sm:flex dark:bg-white/10 dark:text-zinc-300 dark:hover:bg-white dark:hover:text-zinc-950"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>

              {/* 底部行：仅在有消费时显示当日支出总额，绝不显示 ¥0 */}
              <div className="mt-auto pt-1">
                {hasSpend ? (
                  <>
                    <p className="truncate text-[10px] font-semibold tracking-tighter text-zinc-950 tabular-nums sm:hidden dark:text-zinc-100">
                      ¥{spentCents % 100 === 0 ? Math.round(spentCents / 100) : (spentCents / 100).toFixed(1)}
                    </p>
                    <p className="hidden truncate text-sm font-bold text-zinc-950 tabular-nums sm:block dark:text-zinc-100">
                      {formatCNY(spentCents, { compact: true })}
                    </p>
                  </>
                ) : (
                  <span className="block h-4" aria-hidden="true" />
                )}
              </div>
            </div>
          )
        })}
      </div>

      {/* 底部图例 */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-3 text-[11px] text-zinc-400 dark:border-zinc-800/80">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            收入
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-sky-500" />
            储蓄
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs border border-amber-300 bg-amber-100 dark:border-amber-800 dark:bg-amber-950/60" />
            中高消费
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs border border-rose-300 bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60" />
            高消费日
          </span>
        </div>
        <span className="hidden sm:inline">点击任意日期查看明细 · 按 N 键极速记账</span>
      </div>
    </section>
  )
}
