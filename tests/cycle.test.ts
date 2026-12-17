import { describe, expect, it } from 'vitest'
import {
  buildMonthCalendarGrid,
  getSalaryCycleForDate,
  resolveBillDueDateInCycle,
  shiftCycle,
} from '@/lib/cycle'

describe('Pocket 工资周期引擎（每月5日至次月4日）', () => {
  it('按发薪日 5 号精确划定工资周期边界', () => {
    // 1月5日属于 1月5日 – 2月4日
    const c1 = getSalaryCycleForDate('2026-01-05', 5)
    expect(c1.startDate).toBe('2026-01-05')
    expect(c1.endDate).toBe('2026-02-04')
    expect(c1.label).toBe('2026-01')

    // 2月4日仍属于 1月5日 – 2月4日
    const c2 = getSalaryCycleForDate('2026-02-04', 5)
    expect(c2.startDate).toBe('2026-01-05')
    expect(c2.endDate).toBe('2026-02-04')

    // 2月5日进入下一个周期：2月5日 – 3月4日
    const c3 = getSalaryCycleForDate('2026-02-05', 5)
    expect(c3.startDate).toBe('2026-02-05')
    expect(c3.endDate).toBe('2026-03-04')

    // 跨年边界：12月17日属于 2026-12-05 ~ 2027-01-04
    const c4 = getSalaryCycleForDate('2026-12-17', 5)
    expect(c4.startDate).toBe('2026-12-05')
    expect(c4.endDate).toBe('2027-01-04')
    expect(c4.displayRange).toBe('12月5日 – 1月4日')
  })

  it('支持前后平滑切换工资周期并正确计算固定账单到期日', () => {
    const prev = shiftCycle('2026-01-05', -1, 5)
    expect(prev.startDate).toBe('2025-12-05')
    expect(prev.endDate).toBe('2026-01-04')

    const next = shiftCycle('2026-12-05', 1, 5)
    expect(next.startDate).toBe('2027-01-05')
    expect(next.endDate).toBe('2027-02-04')

    // 固定账单每月 15 日到期，在 12/5 - 1/4 周期内落 12/15
    expect(resolveBillDueDateInCycle('2026-12-05', '2027-01-04', 15)).toBe('2026-12-15')
    // 固定账单每月 2 日到期，在 12/5 - 1/4 周期内落次月 1/2
    expect(resolveBillDueDateInCycle('2026-12-05', '2027-01-04', 2)).toBe('2027-01-02')
  })

  it('构建完整自然月大日历并正确标注周期归属与今日状态', () => {
    const grid = buildMonthCalendarGrid(
      '2026-12',
      { startDate: '2026-12-05', endDate: '2027-01-04' },
      '2026-12-17',
    )
    expect(grid.length === 35 || grid.length === 42).toBe(true)
    const dec4 = grid.find((c) => c.dateKey === '2026-12-04')
    const dec5 = grid.find((c) => c.dateKey === '2026-12-05')
    const dec17 = grid.find((c) => c.dateKey === '2026-12-17')
    expect(dec4?.inActiveCycle).toBe(false)
    expect(dec5?.inActiveCycle).toBe(true)
    expect(dec17?.isToday).toBe(true)
  })
})
