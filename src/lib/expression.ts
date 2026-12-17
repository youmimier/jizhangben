/**
 * 安全金额算式求值器（支持 + / -，如 "38.5+12" -> 5050 分、"100-15.5" -> 8450 分）
 */
export function evaluateMoneyExpression(raw: string): {
  valid: boolean
  cents: number | null
  hasOperator: boolean
} {
  const normalized = raw
    .replace(/[,¥￥\s]/g, '')
    .replace(/＋/g, '+')
    .replace(/[－−]/g, '-')

  if (!normalized) return { valid: false, cents: null, hasOperator: false }
  if (!/^[+-]?\d+(?:\.\d{0,2})?(?:[+-]\d+(?:\.\d{0,2})?)*$/.test(normalized)) {
    return { valid: false, cents: null, hasOperator: /[+-]/.test(normalized.slice(1)) }
  }

  const tokens = normalized.match(/[+-]?\d+(?:\.\d{1,2})?/g)
  if (!tokens || tokens.length === 0) {
    return { valid: false, cents: null, hasOperator: false }
  }

  let totalCents = 0
  for (const token of tokens) {
    const val = Number(token)
    if (!Number.isFinite(val)) return { valid: false, cents: null, hasOperator: tokens.length > 1 }
    totalCents += Math.round(val * 100)
  }

  return {
    valid: totalCents > 0,
    cents: totalCents > 0 ? totalCents : null,
    hasOperator: tokens.length > 1,
  }
}
