'use client'

import { useMemo, useState } from 'react'
import dayjs from 'dayjs'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { formatCNY } from '@/lib/money'
import type { BillInstanceDTO, CycleDTO, TransactionDTO } from '@/types/pocket'

interface CalendarBoardProps {
  month: string // YYYY-MM
  selectedDate: string // YYYY-MM-DD
  cycle: CycleDTO
  dailyExpenses: Record<string, number>
  transactions?: TransactionDTO[]
  cycleTransactions?: TransactionDTO[]
  billInstances?: BillInstanceDTO[]
  heatMidRatio?: number
  heatHighRatio?: number
  onChangeMonth: (nextMonth: string) => void
  onSelectDate: (dateKey: string) => void
  onQuickAddForDate?: (dateKey: string) => void
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

type CalendarMode = 'month' | 'cycle'
type SpendGroupFilter = 'ALL' | 'FIXED' | 'FLEXIBLE' | 'HOBBY'

const GROUP_FILTERS: Array<{ key: SpendGroupFilter; label: string }> = [
  { key: 'ALL', label: '全部支出' },
  { key: 'FIXED', label: '固定支出' },
  { key: 'FLEXIBLE', label: '弹性消费' },
  { key: 'HOBBY', label: '兴趣消费' },
]

function formatCompactYuan(cents: number, isMobile = false): string {
  const yuan = cents / 100
  const hasDec = cents % 100 !== 0
  if (isMobile) {
    return `¥${hasDec ? Number(yuan.toFixed(1)) : Math.round(yuan)}`
  }
  return `¥${yuan.toLocaleString('zh-CN', {
    minimumFractionDigits: hasDec ? 2 : 0,
    maximumFractionDigits: hasDec ? 2 : 0,
  })}`
}

export function CalendarBoard({
  month,
  selectedDate,
  cycle,
  dailyExpenses,
  transactions = [],
  cycleTransactions = [],
  billInstances = [],
  heatMidRatio = 1.2,
  heatHighRatio = 2.0,
  onChangeMonth,
  onSelectDate,
  onQuickAddForDate,
}: CalendarBoardProps) {
  const [mode, setMode] = useState<CalendarMode>('month')
  const [groupFilter, setGroupFilter] = useState<SpendGroupFilter>('ALL')

  const todayKey = dayjs().format('YYYY-MM-DD')
  const monthStart = dayjs(`${month}-01`)

  // 按模式生成周对齐日历格（自然月 或 工资周期）
  const cells = useMemo(() => {
    if (mode === 'cycle') {
      const cStart = dayjs(cycle.startDate)
      const cEnd = dayjs(cycle.endDate)
      const leading = (cStart.day() + 6) % 7
      const trailing = (7 - ((cEnd.day() + 6) % 7) - 1) % 7
      const gridStart = cStart.subtract(leading, 'day')
      const gridEnd = cEnd.add(trailing, 'day')
      const totalCells = gridEnd.diff(gridStart, 'day') + 1

      return Array.from({ length: totalCells }, (_, idx) => {
        const d = gridStart.add(idx, 'day')
        const key = d.format('YYYY-MM-DD')
        const inActiveCycle = key >= cycle.startDate && key <= cycle.endDate
        return {
          dateKey: key,
          dayOfMonth: d.date(),
          monthPrefix: d.date() === 1 || idx === leading ? `${d.month() + 1}月` : '',
          inScope: inActiveCycle,
          inActiveCycle,
          isToday: key === todayKey,
        }
      })
    }

    const firstWeekdayOffset = (monthStart.day() + 6) % 7
    const daysInMonth = monthStart.daysInMonth()
    const totalCells = Math.ceil((firstWeekdayOffset + daysInMonth) / 7) * 7
    const gridStart = monthStart.subtract(firstWeekdayOffset, 'day')

    return Array.from({ length: totalCells }, (_, idx) => {
      const d = gridStart.add(idx, 'day')
      const key = d.format('YYYY-MM-DD')
      return {
        dateKey: key,
        dayOfMonth: d.date(),
        monthPrefix: '',
        inScope: d.format('YYYY-MM') === month,
        inActiveCycle: key >= cycle.startDate && key <= cycle.endDate,
        isToday: key === todayKey,
      }
    })
  }, [mode, month, monthStart, cycle.startDate, cycle.endDate, todayKey])

  // 合并可用流水用于消费类型筛选与微标
  const sourceTxs = useMemo(() => {
    if (mode === 'cycle') return cycleTransactions.length ? cycleTransactions : transactions
    return transactions
  }, [mode, transactions, cycleTransactions])

  // 依据消费类型筛选动态计算每日有效支出总额（绝不混入收入/转账/储蓄）
  const effectiveDailyExpenses = useMemo(() => {
    if (groupFilter === 'ALL' && mode === 'month') {
      return dailyExpenses
    }
    const map: Record<string, number> = {}
    for (const tx of sourceTxs) {
      if (tx.type !== 'EXPENSE' && tx.type !== 'REFUND') continue
      if (groupFilter !== 'ALL') {
        const grp = tx.categoryGroup || 'FLEXIBLE'
        if (groupFilter === 'FIXED' && grp !== 'FIXED') continue
        if (groupFilter === 'FLEXIBLE' && grp !== 'FLEXIBLE' && grp !== 'GENERAL') continue
        if (groupFilter === 'HOBBY' && grp !== 'HOBBY') continue
      }
      if (tx.type === 'EXPENSE') {
        map[tx.date] = (map[tx.date] ?? 0) + tx.amountCents
      } else if (tx.type === 'REFUND') {
        map[tx.date] = Math.max(0, (map[tx.date] ?? 0) - tx.amountCents)
      }
    }
    return map
  }, [groupFilter, mode, dailyExpenses, sourceTxs])

  // 每日附加元信息（收入点、储蓄点、待付账单徽标）
  const metaByDate = useMemo(() => {
    const map = new Map<string, { hasIncome: boolean; hasSavings: boolean; pendingBillName: string | null }>()
    const ensure = (date: string) => {
      let item = map.get(date)
      if (!item) {
        item = { hasIncome: false, hasSavings: false, pendingBillName: null }
        map.set(date, item)
      }
      return item
    }
    for (const tx of sourceTxs) {
      if (tx.type === 'INCOME') ensure(tx.date).hasIncome = true
      if (tx.type === 'SAVINGS_TRANSFER') ensure(tx.date).hasSavings = true
    }
    for (const bill of billInstances) {
      if (bill.status === 'PENDING' || bill.status === 'OVERDUE') {
        ensure(bill.dueDate).pendingBillName = bill.name
      }
    }
    return map
  }, [sourceTxs, billInstances])

  // 4 项日历统计指标：累计支出 / 消费天数 / 消费日均 / 最高消费日
  const scopeStats = useMemo(() => {
    let totalCents = 0
    let spendDays = 0
    let peakDate = ''
    let peakCents = 0

    for (const c of cells) {
      if (!c.inScope) continue
      const v = effectiveDailyExpenses[c.dateKey] ?? 0
      if (v > 0) {
        totalCents += v
        spendDays += 1
        if (v > peakCents) {
          peakCents = v
          peakDate = c.dateKey
        }
      }
    }
    const avgPerSpendDay = spendDays > 0 ? Math.round(totalCents / spendDays) : 0
    return { totalCents, spendDays, avgPerSpendDay, peakDate, peakCents }
  }, [cells, effectiveDailyExpenses])

  // 可配置 3 档热力底色（Pocket 1.1 克制浅绿 / 浅琥珀 / 浅红）
  function heatClasses(cents: number): string {
    if (cents <= 0) return ''
    const avg = Math.max(scopeStats.avgPerSpendDay, 5000)
    if (cents >= avg * heatHighRatio) {
      return 'bg-[#D96B70]/12 border-[#D96B70]/35 dark:bg-[#D96B70]/18 dark:border-[#D96B70]/35'
    }
    if (cents >= avg * heatMidRatio) {
      return 'bg-[#D8A64C]/12 border-[#D8A64C]/35 dark:bg-[#D8A64C]/18 dark:border-[#D8A64C]/35'
    }
    return 'bg-[#2F9B72]/8 border-[#2F9B72]/25 dark:bg-[#2F9B72]/14 dark:border-[#2F9B72]/28'
  }

  return (
    <section
      aria-label="月度消费大日历"
      className="pocket-card-lg p-4 shadow-xs sm:p-6"
    >
      {/* 日历头部：标题 + 模式切换 + 月份控制 */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h2 className="text-xl font-bold tracking-tight text-[var(--pocket-text)] sm:text-2xl">
            {mode === 'month' ? monthStart.format('YYYY年M月') : `${cycle.label} 工资周期`}
          </h2>
          <span className="rounded-[8px] bg-[var(--pocket-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--pocket-muted)]">
            {cycle.displayRange}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 自然月 / 工资周期 显示模式切换 */}
          <div className="inline-flex rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setMode('month')}
              className={`rounded-[8px] px-2.5 py-1 transition ${
                mode === 'month'
                  ? 'bg-[var(--pocket-surface)] text-[var(--pocket-text)] shadow-xs'
                  : 'text-[var(--pocket-muted)]'
              }`}
            >
              自然月
            </button>
            <button
              type="button"
              onClick={() => setMode('cycle')}
              className={`rounded-[8px] px-2.5 py-1 transition ${
                mode === 'cycle'
                  ? 'bg-[var(--pocket-surface)] text-[var(--pocket-text)] shadow-xs'
                  : 'text-[var(--pocket-muted)]'
              }`}
            >
              工资周期
            </button>
          </div>

          {mode === 'month' && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onChangeMonth(dayjs().format('YYYY-MM'))
                  onSelectDate(todayKey)
                }}
                className="rounded-[10px] border border-[var(--pocket-border)] px-3 py-1.5 text-xs font-medium text-[var(--pocket-text)] transition hover:bg-[var(--pocket-subtle)]"
              >
                今天
              </button>
              <button
                type="button"
                onClick={() => onChangeMonth(monthStart.subtract(1, 'month').format('YYYY-MM'))}
                aria-label="上个月"
                className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-[var(--pocket-border)] text-[var(--pocket-muted)] transition hover:bg-[var(--pocket-subtle)] hover:text-[var(--pocket-text)]"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onChangeMonth(monthStart.add(1, 'month').format('YYYY-MM'))}
                aria-label="下个月"
                className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-[var(--pocket-border)] text-[var(--pocket-muted)] transition hover:bg-[var(--pocket-subtle)] hover:text-[var(--pocket-text)]"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 日历 4 项统计 + 消费类型筛选 */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--pocket-border)] pb-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--pocket-muted)] tabular-nums">
          <span>
            {mode === 'month' ? '本月支出' : '周期支出'}{' '}
            <strong className="font-semibold text-[var(--pocket-text)]">
              {formatCNY(scopeStats.totalCents)}
            </strong>
          </span>
          <span>
            消费天数 <strong className="font-semibold text-[var(--pocket-text)]">{scopeStats.spendDays}</strong> 天
          </span>
          <span>
            消费日均{' '}
            <strong className="font-semibold text-[var(--pocket-text)]">
              {formatCNY(scopeStats.avgPerSpendDay)}
            </strong>
          </span>
          {scopeStats.peakDate && (
            <span className="hidden sm:inline">
              最高消费日{' '}
              <strong className="font-semibold text-[#D96B70]">
                {dayjs(scopeStats.peakDate).format('M/D')} ({formatCNY(scopeStats.peakCents, { compact: true })})
              </strong>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {GROUP_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setGroupFilter(f.key)}
              className={`rounded-[8px] px-2.5 py-1 text-[11px] font-medium transition ${
                groupFilter === f.key
                  ? 'bg-[#183B2D] text-white dark:bg-[#2F9B72]'
                  : 'bg-[var(--pocket-subtle)] text-[var(--pocket-muted)] hover:text-[var(--pocket-text)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* 星期标头 */}
      <div className="mb-2 grid grid-cols-7 gap-1.5 text-center sm:gap-2">
        {WEEKDAYS.map((w, idx) => (
          <div
            key={w}
            className={`py-1 text-xs font-medium ${
              idx >= 5 ? 'text-[var(--pocket-text)]/70' : 'text-[var(--pocket-muted)]'
            }`}
          >
            周{w}
          </div>
        ))}
      </div>

      {/* 日历网格 */}
      <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
        {cells.map((cell) => {
          const spentCents = effectiveDailyExpenses[cell.dateKey] ?? 0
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
              className={`group relative flex min-h-[70px] cursor-pointer flex-col justify-between overflow-hidden rounded-[12px] border p-1.5 text-left transition duration-150 sm:min-h-[92px] sm:rounded-[14px] sm:p-2.5 ${
                isSelected
                  ? 'border-[#183B2D] bg-[#183B2D]/[0.05] ring-2 ring-[#183B2D]/15 dark:border-[#45B88B] dark:bg-[#2F9B72]/[0.12] dark:ring-[#45B88B]/20'
                  : heat
                    ? `${heat} hover:border-[#183B2D]/40`
                    : cell.inActiveCycle
                      ? 'border-[var(--pocket-border)] bg-[var(--pocket-surface)] hover:border-[#183B2D]/35 hover:bg-[var(--pocket-subtle)]/50'
                      : 'border-transparent bg-[var(--pocket-subtle)]/60 hover:border-[var(--pocket-border)]'
              } ${!cell.inScope ? 'opacity-40' : ''}`}
            >
              {/* 顶部行 */}
              <div className="flex items-start justify-between gap-0.5 sm:gap-1">
                <div className="flex items-center gap-0.5 sm:gap-1">
                  <span
                    className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums sm:h-6 sm:w-6 sm:text-sm ${
                      cell.isToday
                        ? 'bg-[#183B2D] text-white shadow-xs dark:bg-[#2F9B72]'
                        : 'text-[var(--pocket-text)]'
                    }`}
                  >
                    {cell.dayOfMonth}
                  </span>
                  {cell.monthPrefix && (
                    <span className="hidden text-[10px] font-medium text-[var(--pocket-muted)] sm:inline">
                      {cell.monthPrefix}
                    </span>
                  )}
                  {dayMeta && (dayMeta.hasIncome || dayMeta.hasSavings) && (
                    <span className="flex items-center gap-0.5" aria-hidden="true">
                      {dayMeta.hasIncome && (
                        <span className="h-1 w-1 rounded-full bg-[#2F9B72] sm:h-1.5 sm:w-1.5" title="有收入" />
                      )}
                      {dayMeta.hasSavings && (
                        <span className="h-1 w-1 rounded-full bg-[#5D96D2] sm:h-1.5 sm:w-1.5" title="有储蓄" />
                      )}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  {cell.dateKey === cycle.startDate && (
                    <span className="hidden rounded-[6px] bg-[#2F9B72]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#2F9B72] sm:inline">
                      发薪
                    </span>
                  )}
                  {dayMeta?.pendingBillName && cell.dateKey !== cycle.startDate && (
                    <span className="hidden max-w-[56px] truncate rounded-[6px] bg-[#D8A64C]/18 px-1.5 py-0.5 text-[10px] font-medium text-[#B48224] sm:inline dark:text-[#E5B763]">
                      {dayMeta.pendingBillName}
                    </span>
                  )}
                  {onQuickAddForDate && (
                    <button
                      type="button"
                      title={`新增 ${cell.dateKey} 账单`}
                      aria-label={`新增 ${cell.dateKey} 账单`}
                      onClick={(e) => {
                        e.stopPropagation()
                        onQuickAddForDate(cell.dateKey)
                      }}
                      className="hidden h-5 w-5 items-center justify-center rounded-[6px] bg-[#183B2D] text-white opacity-0 transition group-hover:opacity-100 sm:inline-flex dark:bg-[#2F9B72]"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>

              {/* 底部金额：无消费日期绝不显示 ¥0 */}
              <div className="mt-1.5 min-h-[18px]">
                {hasSpend ? (
                  <>
                    <span className="hidden truncate text-[13px] font-semibold tracking-tight text-[var(--pocket-text)] tabular-nums sm:block">
                      {formatCompactYuan(spentCents, false)}
                    </span>
                    <span className="block truncate text-[10px] font-semibold tracking-tighter text-[var(--pocket-text)] tabular-nums sm:hidden">
                      {formatCompactYuan(spentCents, true)}
                    </span>
                  </>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>

      {/* 底部图例 */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--pocket-muted)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-[#2F9B72]" />
            收入
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-[#5D96D2]" />
            储蓄
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-[4px] border border-[#2F9B72]/35 bg-[#2F9B72]/15" />
            常规消费
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-[4px] border border-[#D8A64C]/40 bg-[#D8A64C]/18" />
            中高消费
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-[4px] border border-[#D96B70]/40 bg-[#D96B70]/18" />
            高消费日
          </span>
        </div>
        <span className="hidden sm:inline">点击任意日期查看明细 · 按 N 键极速记账</span>
      </div>
    </section>
  )
}
