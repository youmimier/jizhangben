/**
 * 日期工具：一切以「本地日期」为准。
 *
 * 禁止使用 new Date('YYYY-MM-DD') 解析日期字符串 —— 那会被当成 UTC 零点，
 * 在东八区以外可能落错一天，进而落错月份。所有解析都走 parseDateKey()。
 */

import type { DateKey, MonthKey } from '@/types/models'

const DAY_MS = 86_400_000

export const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

/** Date -> 本地日期字符串 YYYY-MM-DD */
export function toDateKey(date: Date): DateKey {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/** 本地日期字符串 -> Date（本地零点） */
export function parseDateKey(key: DateKey): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, (m ?? 1) - 1, d ?? 1)
}

/** Date -> 月份键 YYYY-MM */
export function toMonthKey(date: Date): MonthKey {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`
}

/** 日期字符串 -> 月份键 */
export function monthKeyOf(dateKey: DateKey): MonthKey {
  return dateKey.slice(0, 7)
}

/** 当前本地日期 */
export function todayKey(): DateKey {
  return toDateKey(new Date())
}

/** 当前本地月份 */
export function currentMonthKey(): MonthKey {
  return toMonthKey(new Date())
}

/** 月份键 -> 该月第一天 / 最后一天 */
export function monthRange(month: MonthKey): { start: DateKey; end: DateKey; days: number } {
  const [y, m] = month.split('-').map(Number)
  const days = new Date(y, m, 0).getDate() // 下个月第 0 天 = 本月最后一天
  return {
    start: `${month}-01`,
    end: `${month}-${pad2(days)}`,
    days,
  }
}

export function daysInMonth(month: MonthKey): number {
  return monthRange(month).days
}

/** 月份偏移，如 addMonths('2025-01', 1) -> '2025-02' */
export function addMonths(month: MonthKey, delta: number): MonthKey {
  const [y, m] = month.split('-').map(Number)
  const date = new Date(y, m - 1 + delta, 1)
  return toMonthKey(date)
}

/** 日期偏移（按天，本地时间，无夏令时误差） */
export function addDays(dateKey: DateKey, delta: number): DateKey {
  const date = parseDateKey(dateKey)
  date.setDate(date.getDate() + delta)
  return toDateKey(date)
}

/** 两个日期相差天数（b - a） */
export function diffDays(a: DateKey, b: DateKey): number {
  return Math.round((parseDateKey(b).getTime() - parseDateKey(a).getTime()) / DAY_MS)
}

/** 星期几：1=周一 … 7=周日 */
export function weekdayOf(dateKey: DateKey): number {
  const day = parseDateKey(dateKey).getDay()
  return day === 0 ? 7 : day
}

/** 比较两个日期字符串（同为 YYYY-MM-DD，字典序即时间序） */
export function isBetween(target: DateKey, start: DateKey, end: DateKey): boolean {
  return target >= start && target <= end
}

/** 月份内的所有自然周（按 weekStart），跨月的周按本月区间裁剪，但保留完整周起止用于展示 */
export interface WeekSegment {
  /** 周的开始日（可能在上个月） */
  periodStart: DateKey
  /** 周的结束日（可能在下个月） */
  periodEnd: DateKey
  /** 与本月交集 */
  clippedStart: DateKey
  clippedEnd: DateKey
  /** 本周落在本月内的天数 */
  daysInMonth: number
}

/**
 * 计算某个月包含的所有自然周。
 * 用于「月预算自动分配到周」「周预算列表」。
 */
export function weeksOfMonth(month: MonthKey, weekStart = 1): WeekSegment[] {
  const { start, end } = monthRange(month)
  const firstWeekday = weekdayOf(start)
  // 本月 1 号所属周的第一天
  const offset = (firstWeekday - weekStart + 7) % 7
  let cursor = addDays(start, -offset)
  const segments: WeekSegment[] = []
  while (cursor <= end) {
    const periodEnd = addDays(cursor, 6)
    const clippedStart = cursor < start ? start : cursor
    const clippedEnd = periodEnd > end ? end : periodEnd
    segments.push({
      periodStart: cursor,
      periodEnd,
      clippedStart,
      clippedEnd,
      daysInMonth: diffDays(clippedStart, clippedEnd) + 1,
    })
    cursor = addDays(cursor, 7)
  }
  return segments
}

/** 某天所属周的起止（按 weekStart） */
export function weekRangeOf(dateKey: DateKey, weekStart = 1): { periodStart: DateKey; periodEnd: DateKey } {
  const wd = weekdayOf(dateKey)
  const offset = (wd - weekStart + 7) % 7
  const periodStart = addDays(dateKey, -offset)
  return { periodStart, periodEnd: addDays(periodStart, 6) }
}

/** 按周的起始日判断某日期属于哪个周（用于生成 budget id） */
export function weekKeyOf(dateKey: DateKey, weekStart = 1): DateKey {
  return weekRangeOf(dateKey, weekStart).periodStart
}

/** 月份是否已过完（用于冻结历史预算、生成月底结余报告） */
export function isMonthClosed(month: MonthKey, today = todayKey()): boolean {
  return month < monthKeyOf(today)
}

/** 友好日期：今天 / 昨天 / 11月15日 */
export function formatFriendlyDate(dateKey: DateKey, today = todayKey()): string {
  if (dateKey === today) return '今天'
  if (dateKey === addDays(today, -1)) return '昨天'
  const [y, m, d] = dateKey.split('-').map(Number)
  const sameYear = y === Number(today.slice(0, 4))
  return sameYear ? `${m}月${d}日` : `${y}年${m}月${d}日`
}

/** 月份展示：2025-11 -> 2025年11月 */
export function formatMonthLabel(month: MonthKey): string {
  const [y, m] = month.split('-').map(Number)
  return `${y}年${m}月`
}

/** 生成未来/过去的连续月份列表 */
export function monthSequence(from: MonthKey, to: MonthKey): MonthKey[] {
  const result: MonthKey[] = []
  let cursor = from
  while (cursor <= to) {
    result.push(cursor)
    cursor = addMonths(cursor, 1)
  }
  return result
}

/** 将日期按 month/yearly 规则推进，29-31 号自动落到目标月最后一天 */
export function addMonthClamped(dateKey: DateKey, delta: number): DateKey {
  const date = parseDateKey(dateKey)
  const day = date.getDate()
  const target = new Date(date.getFullYear(), date.getMonth() + delta, 1)
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  target.setDate(Math.min(day, lastDay))
  return toDateKey(target)
}
