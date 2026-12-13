/**
 * 金额工具：全部基于「整数分」。
 * 任何涉及金额的加减都在整数域完成，格式化时才转成元。
 */

export type Cents = number

export const MAX_AMOUNT_CENTS = 999_999_999_99 // 约 10 亿元，防误输入

/** 元（number/string）-> 分（整数）。非法输入返回 null。 */
export function toCents(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null
  const raw = typeof input === 'number' ? String(input) : input.replace(/[,\s¥￥]/g, '')
  if (raw === '' || raw === '-' || raw === '.') return null
  if (!/^-?\d*(\.\d{0,2})?$/.test(raw)) return null
  const value = Number(raw)
  if (!Number.isFinite(value)) return null
  // 用字符串解析避免 0.1 + 0.2 类浮点误差：Math.round 对小数额度是安全的
  const cents = Math.round(value * 100)
  if (!Number.isSafeInteger(cents)) return null
  return cents
}

/** 分 -> 元（仅用于展示输入框初值，不参与运算） */
export function toYuanString(cents: number): string {
  return (cents / 100).toFixed(2)
}

export interface FormatMoneyOptions {
  symbol?: string
  /** 是否显示货币符号，默认 true */
  withSymbol?: boolean
  /** 是否总是显示两位小数，默认 true */
  decimals?: boolean
  /** 分 -> 是否显示正负号 */
  signed?: boolean
}

/** 分 -> 展示文本，例如 123456 -> "¥1,234.56" */
export function formatCents(cents: number, options: FormatMoneyOptions = {}): string {
  const { symbol = '¥', withSymbol = true, decimals = true, signed = false } = options
  const negative = cents < 0
  const abs = Math.abs(Math.round(cents))
  const yuan = abs / 100
  const text = yuan.toLocaleString('zh-CN', {
    minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: decimals ? 2 : 0,
  })
  const sign = negative ? '-' : signed ? '+' : ''
  return `${sign}${withSymbol ? symbol : ''}${text}`
}

/** 紧凑展示：1234567 分 -> "1.23万"（用于图表轴标签） */
export function formatCompact(cents: number, symbol = '¥'): string {
  const abs = Math.abs(cents)
  const sign = cents < 0 ? '-' : ''
  if (abs >= 100_000_000) return `${sign}${symbol}${(abs / 100 / 10_000).toFixed(2)}万`
  if (abs >= 10_000_00) return `${sign}${symbol}${(abs / 100 / 1000).toFixed(1)}k`
  return `${sign}${symbol}${Math.round(abs / 100)}`
}

/** 百分比：返回 0~∞ 的数值，保留 1 位小数；分母为 0 时返回 0 */
export function percent(part: number, total: number): number {
  if (!total) return 0
  return Math.round((part / total) * 1000) / 10
}

/** 求和，避免调用处写 reduce */
export function sumCents(values: Array<number | null | undefined>): number {
  return values.reduce<number>((acc, v) => acc + (v ?? 0), 0)
}

/** 按比例拆分金额，保证拆分后总和与被拆金额一致（余数给最后一项） */
export function splitCents(total: number, count: number): number[] {
  if (count <= 0) return []
  const base = Math.floor(total / count)
  const remainder = total - base * count
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? base + remainder : base))
}
