import dayjs from 'dayjs'

export interface CycleWindow {
  /** YYYY-MM 标识（以周期开始月命名，例如 2026-12 表示 2026-12-05 ~ 2027-01-04） */
  label: string
  /** YYYY-MM-DD */
  startDate: string
  /** YYYY-MM-DD */
  endDate: string
  /** 展示用简短文案，如 "12月5日 – 1月4日" */
  displayRange: string
  salaryDay: number
}

/** 将 YYYY-MM-DD 转为 UTC 零点 Date，用于 Prisma @db.Date 精确读写不偏时区 */
export function dateKeyToUtcDate(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1))
}

/** 将 Prisma @db.Date 返回的 Date 格式化为 YYYY-MM-DD */
export function utcDateToDateKey(date: Date | string): string {
  if (typeof date === 'string') return date.slice(0, 10)
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 本地今天 YYYY-MM-DD */
export function todayDateKey(now: Date = new Date()): string {
  return dayjs(now).format('YYYY-MM-DD')
}

/** 计算给定年月里合法的发薪日（如 31 号在 2 月自动钳位到 28/29 号） */
export function clampedDayInMonth(year: number, month1To12: number, day: number): string {
  const safeDay = Math.max(1, Math.min(28, day))
  // 若设置 29~31，则取该月最大天数与 day 的较小值
  const daysInM = dayjs(`${year}-${String(month1To12).padStart(2, '0')}-01`).daysInMonth()
  const actualDay = Math.max(1, Math.min(daysInM, Math.max(day, safeDay === day ? day : Math.min(day, daysInM))))
  const clamped = Math.max(1, Math.min(daysInM, day))
  void actualDay
  return `${year}-${String(month1To12).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`
}

/**
 * 根据任意日期 YYYY-MM-DD 和工资到账日（默认每月 5 日），计算所属工资周期。
 *
 * 示例（salaryDay = 5）：
 * - 2026-12-17 -> 2026-12-05 ~ 2027-01-04（label: "2026-12"）
 * - 2026-12-05 -> 2026-12-05 ~ 2027-01-04（label: "2026-12"）
 * - 2026-12-04 -> 2026-11-05 ~ 2026-12-04（label: "2026-11"）
 */
export function getSalaryCycleForDate(dateKey: string, salaryDay = 5): CycleWindow {
  const safeSalaryDay = Math.max(1, Math.min(28, Math.round(salaryDay)))
  const target = dayjs(dateKey)
  const year = target.year()
  const month = target.month() + 1 // 1..12

  const thisMonthStart = clampedDayInMonth(year, month, safeSalaryDay)

  let startYear = year
  let startMonth = month
  if (dateKey < thisMonthStart) {
    const prev = target.subtract(1, 'month')
    startYear = prev.year()
    startMonth = prev.month() + 1
  }

  return buildCycleFromStartMonth(startYear, startMonth, safeSalaryDay)
}

export function buildCycleFromStartMonth(year: number, month1To12: number, salaryDay = 5): CycleWindow {
  const safeSalaryDay = Math.max(1, Math.min(28, Math.round(salaryDay)))
  const startDate = clampedDayInMonth(year, month1To12, safeSalaryDay)
  const nextMonth = dayjs(startDate).add(1, 'month')
  const nextStart = clampedDayInMonth(nextMonth.year(), nextMonth.month() + 1, safeSalaryDay)
  const endDate = dayjs(nextStart).subtract(1, 'day').format('YYYY-MM-DD')

  const s = dayjs(startDate)
  const e = dayjs(endDate)
  const label = `${year}-${String(month1To12).padStart(2, '0')}`
  const displayRange = `${s.month() + 1}月${s.date()}日 – ${e.month() + 1}月${e.date()}日`

  return {
    label,
    startDate,
    endDate,
    displayRange,
    salaryDay: safeSalaryDay,
  }
}

/** 向前或向后偏移 N 个工资周期 */
export function shiftCycle(currentStartDate: string, deltaMonths: number, salaryDay = 5): CycleWindow {
  const base = dayjs(currentStartDate).add(deltaMonths, 'month')
  return buildCycleFromStartMonth(base.year(), base.month() + 1, salaryDay)
}

/** 计算固定账单在指定工资周期内的具体到期日 YYYY-MM-DD */
export function resolveBillDueDateInCycle(cycleStart: string, cycleEnd: string, dueDay: number): string {
  const s = dayjs(cycleStart)
  const candidate1 = clampedDayInMonth(s.year(), s.month() + 1, dueDay)
  if (candidate1 >= cycleStart && candidate1 <= cycleEnd) return candidate1
  const e = dayjs(cycleEnd)
  const candidate2 = clampedDayInMonth(e.year(), e.month() + 1, dueDay)
  if (candidate2 >= cycleStart && candidate2 <= cycleEnd) return candidate2
  return cycleStart
}

export interface CalendarCell {
  dateKey: string
  dayOfMonth: number
  inCurrentMonth: boolean
  inActiveCycle: boolean
  isToday: boolean
  isFuture: boolean
}

/**
 * 构建完整自然月大日历（周一为首列，固定 35 或 42 格）
 */
export function buildMonthCalendarGrid(
  monthKey: string,
  cycleRange?: { startDate: string; endDate: string } | null,
  today: string = todayDateKey(),
): CalendarCell[] {
  const firstOfMonth = dayjs(`${monthKey}-01`)
  // 周一=0 .. 周日=6
  const mondayOffset = (firstOfMonth.day() + 6) % 7
  const gridStart = firstOfMonth.subtract(mondayOffset, 'day')
  const daysInMonth = firstOfMonth.daysInMonth()
  const totalCells = mondayOffset + daysInMonth > 35 ? 42 : 35

  const cells: CalendarCell[] = []
  for (let i = 0; i < totalCells; i += 1) {
    const d = gridStart.add(i, 'day')
    const dateKey = d.format('YYYY-MM-DD')
    cells.push({
      dateKey,
      dayOfMonth: d.date(),
      inCurrentMonth: d.month() === firstOfMonth.month(),
      inActiveCycle: cycleRange ? dateKey >= cycleRange.startDate && dateKey <= cycleRange.endDate : true,
      isToday: dateKey === today,
      isFuture: dateKey > today,
    })
  }
  return cells
}
