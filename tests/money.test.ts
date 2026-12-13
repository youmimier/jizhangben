import { describe, expect, it } from 'vitest'
import { formatCents, percent, splitCents, sumCents, toCents } from '@/utils/money'

describe('toCents：元 -> 分', () => {
  it('解析常见金额', () => {
    expect(toCents('12.34')).toBe(1234)
    expect(toCents('0.1')).toBe(10)
    expect(toCents('100')).toBe(10000)
    expect(toCents('1,234.5')).toBe(123450)
    expect(toCents('¥88')).toBe(8800)
  })

  it('拒绝超过两位小数和非法输入', () => {
    expect(toCents('1.234')).toBeNull()
    expect(toCents('abc')).toBeNull()
    expect(toCents('')).toBeNull()
    expect(toCents(null)).toBeNull()
    expect(toCents('.')).toBeNull()
  })

  it('避免浮点误差：0.1 + 0.2 在整数分下精确', () => {
    const a = toCents('0.1')!
    const b = toCents('0.2')!
    expect(a + b).toBe(30)
    expect(formatCents(a + b)).toBe('¥0.30')
  })
})

describe('formatCents：分 -> 展示', () => {
  it('千分位与两位小数', () => {
    expect(formatCents(123456)).toBe('¥1,234.56')
    expect(formatCents(0)).toBe('¥0.00')
    expect(formatCents(-250)).toBe('-¥2.50')
    expect(formatCents(250, { signed: true })).toBe('+¥2.50')
    expect(formatCents(260, { decimals: false })).toBe('¥3')
  })
})

describe('percent / sumCents / splitCents', () => {
  it('百分比保留一位小数，分母为 0 返回 0', () => {
    expect(percent(50, 200)).toBe(25)
    expect(percent(100, 0)).toBe(0)
    expect(percent(1, 3)).toBe(33.3)
  })

  it('求和忽略 null/undefined', () => {
    expect(sumCents([100, null, undefined, 250])).toBe(350)
  })

  it('拆分金额不吃钱也不多钱', () => {
    const parts = splitCents(1000, 3)
    expect(parts).toEqual([333, 333, 334])
    expect(sumCents(parts)).toBe(1000)
  })
})
