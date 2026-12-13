import { describe, expect, it } from 'vitest'
import {
  addDays,
  addMonthClamped,
  addMonths,
  monthRange,
  parseDateKey,
  toDateKey,
  weekRangeOf,
  weekdayOf,
  weeksOfMonth,
} from '@/utils/date'

describe('本地日期解析（不受时区影响）', () => {
  it('parseDateKey 得到本地当天，而不是 UTC 零点', () => {
    const date = parseDateKey('2025-11-15')
    expect(date.getFullYear()).toBe(2025)
    expect(date.getMonth()).toBe(10)
    expect(date.getDate()).toBe(15)
    expect(toDateKey(date)).toBe('2025-11-15')
  })

  it('跨月加减天数', () => {
    expect(addDays('2025-11-30', 1)).toBe('2025-12-01')
    expect(addDays('2025-03-01', -1)).toBe('2025-02-28')
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29')
  })

  it('月份起止与天数', () => {
    expect(monthRange('2025-02')).toEqual({ start: '2025-02-01', end: '2025-02-28', days: 28 })
    expect(monthRange('2024-02').days).toBe(29)
    expect(monthRange('2025-11').end).toBe('2025-11-30')
  })

  it('月份偏移跨年', () => {
    expect(addMonths('2025-12', 1)).toBe('2026-01')
    expect(addMonths('2025-01', -1)).toBe('2024-12')
  })
})

describe('周计算', () => {
  it('weekdayOf：周一=1，周日=7', () => {
    expect(weekdayOf('2025-11-17')).toBe(1)
    expect(weekdayOf('2025-11-23')).toBe(7)
  })

  it('周一为起始日的周区间', () => {
    expect(weekRangeOf('2025-11-19', 1)).toEqual({ periodStart: '2025-11-17', periodEnd: '2025-11-23' })
  })

  it('周日起始日的周区间', () => {
    expect(weekRangeOf('2025-11-19', 7)).toEqual({ periodStart: '2025-11-16', periodEnd: '2025-11-22' })
  })

  it('月内自然周：跨月周按本月区间裁剪，且覆盖整月', () => {
    const weeks = weeksOfMonth('2025-11', 1)
    expect(weeks).toHaveLength(5)
    expect(weeks[0].periodStart).toBe('2025-10-27')
    expect(weeks[0].clippedStart).toBe('2025-11-01')
    expect(weeks[0].daysInMonth).toBe(2)
    expect(weeks.at(-1)!.clippedEnd).toBe('2025-11-30')

    const covered = weeks.reduce((sum, w) => sum + w.daysInMonth, 0)
    expect(covered).toBe(30)
  })
})

describe('月末夹取', () => {
  it('31 号推进到 30 天的月份时落在月末', () => {
    expect(addMonthClamped('2025-01-31', 1)).toBe('2025-02-28')
    expect(addMonthClamped('2025-03-31', 1)).toBe('2025-04-30')
    expect(addMonthClamped('2025-01-15', 1)).toBe('2025-02-15')
  })
})
