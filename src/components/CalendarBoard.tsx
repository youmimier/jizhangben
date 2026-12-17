'use client'

import dayjs from 'dayjs'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { buildMonthCalendarGrid } from '@/lib/cycle'
import { formatCNY } from '@/lib/money'
import type { CycleDTO } from '@/types/pocket'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

interface Props {
  monthKey: string
  selectedDate: string
  cycle: CycleDTO
  dailyExpenses: Record<string, number>
  onChangeMonth: (monthKey: string) => void
  onSelectDate: (dateKey: string) => void
}

/**
 * Pocket 核心大日历（严格遵循 PRD 第 5.1 & 5.2 节）：
 * - 完整自然月展示，占据首页主要视觉面积
 * - 每天仅显示有效支出总额（收入不计入），无消费日期绝不显示 ¥0
 * - 今日特殊标识，选中日期高亮边框，柔和区分当前工资周期
 */
export function CalendarBoard({
  monthKey,
  selectedDate,
  cycle,
  dailyExpenses,
  onChangeMonth,
  onSelectDate,
}: Props) {
  const cells = buildMonthCalendarGrid(monthKey, {
    startDate: cycle.startDate,
    endDate: cycle.endDate,
  })

  const currentMonthDate = dayjs(`${monthKey}-01`)
  const monthLabel = `${currentMonthDate.year()}年${currentMonthDate.month() + 1}月`
  const todayStr = dayjs().format('YYYY-MM-DD')

  return (
    <section
      aria-label="月度消费大日历"
      className="rounded-3xl border border-zinc-200/80 bg-white p-4 shadow-xs sm:p-6 dark:border-zinc-800 dark:bg-zinc-900"
    >
      {/* 日历头部 */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-bold tracking-tight text-zinc-950 sm:text-2xl dark:text-white">
            {monthLabel}
          </h2>
          <span className="hidden rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-600 sm:inline-block dark:bg-zinc-800 dark:text-zinc-300">
            工资周期 {cycle.displayRange}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSelectDate(todayStr)}
            className="rounded-full border border-zinc-200 px-3 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            今天
          </button>
          <button
            type="button"
            aria-label="上个月"
            onClick={() => onChangeMonth(currentMonthDate.subtract(1, 'month').format('YYYY-MM'))}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="下个月"
            onClick={() => onChangeMonth(currentMonthDate.add(1, 'month').format('YYYY-MM'))}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 星期标头 */}
      <div className="mb-2 grid grid-cols-7 gap-1.5 text-center">
        {WEEKDAYS.map((w) => (
          <div key={w} className="py-1 text-xs font-medium text-zinc-400 dark:text-zinc-500">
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

          return (
            <button
              key={cell.dateKey}
              type="button"
              data-date={cell.dateKey}
              onClick={() => onSelectDate(cell.dateKey)}
              className={`group relative flex min-h-[66px] flex-col justify-between rounded-xl border p-1.5 text-left transition sm:min-h-[86px] sm:rounded-2xl sm:p-2.5 ${
                isSelected
                  ? 'border-zinc-950 bg-zinc-950/[0.03] ring-2 ring-zinc-950/15 dark:border-white dark:bg-white/[0.06] dark:ring-white/20'
                  : cell.inActiveCycle
                    ? 'border-zinc-200/75 bg-white hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900/90 dark:hover:border-zinc-600'
                    : 'border-transparent bg-zinc-50/80 hover:border-zinc-200 dark:bg-zinc-950/40 dark:hover:border-zinc-800'
              } ${!cell.inCurrentMonth ? 'opacity-45' : ''}`}
            >
              <div className="flex items-center justify-between">
                <span
                  className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold tabular-nums sm:text-sm ${
                    cell.isToday
                      ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                      : 'text-zinc-800 dark:text-zinc-200'
                  }`}
                >
                  {cell.dayOfMonth}
                </span>

                {cell.dateKey === cycle.startDate && (
                  <span className="hidden rounded bg-emerald-50 px-1 py-0.5 text-[10px] font-medium text-emerald-700 sm:inline dark:bg-emerald-950/60 dark:text-emerald-300">
                    发薪
                  </span>
                )}
              </div>

              {/* 仅在有消费时显示当日支出总额，绝不显示 ¥0 */}
              <div className="mt-auto pt-1">
                {hasSpend ? (
                  <>
                    <p className="truncate text-[10px] font-semibold tracking-tighter text-zinc-950 tabular-nums sm:hidden dark:text-zinc-100">
                      ¥{spentCents % 100 === 0 ? Math.round(spentCents / 100) : (spentCents / 100).toFixed(1)}
                    </p>
                    <p className="hidden truncate text-sm font-semibold text-zinc-950 tabular-nums sm:block dark:text-zinc-100">
                      {formatCNY(spentCents, { compact: true })}
                    </p>
                  </>
                ) : (
                  <span className="block h-4" aria-hidden="true" />
                )}
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}
