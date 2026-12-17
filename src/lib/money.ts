/**
 * 金额工具（所有数据库金额统一 BIGINT 分，前端序列化统一安全整数 number 分）
 */

export function toNumberCents(val: bigint | number | string | null | undefined): number {
  if (val === null || val === undefined) return 0
  if (typeof val === 'bigint') return Number(val)
  if (typeof val === 'number') return Math.round(val)
  const n = Number(val)
  return Number.isFinite(n) ? Math.round(n) : 0
}

export function yuanToCents(input: string | number): number {
  const num = typeof input === 'number' ? input : Number(String(input).replace(/[,¥￥\s]/g, ''))
  if (!Number.isFinite(num)) return 0
  return Math.round(num * 100)
}

export function centsToYuanString(cents: number | bigint): string {
  const n = toNumberCents(cents)
  return (n / 100).toFixed(2)
}

export function formatCNY(
  cents: number | bigint,
  options?: { withSymbol?: boolean; compact?: boolean; signed?: boolean },
): string {
  const n = toNumberCents(cents)
  const withSymbol = options?.withSymbol ?? true
  const compact = options?.compact ?? false
  const signed = options?.signed ?? false

  const abs = Math.abs(n)
  const yuan = abs / 100
  const formatted = yuan.toLocaleString('zh-CN', {
    minimumFractionDigits: compact && abs % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })

  const sign = n < 0 ? '-' : signed && n > 0 ? '+' : ''
  return `${sign}${withSymbol ? '¥' : ''}${formatted}`
}
