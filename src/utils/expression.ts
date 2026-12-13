/**
 * 极速记账内置计算器表达式引擎（支持加减运算，全部在整数分域计算，无浮点误差）。
 *
 * 示例：
 *   "18.5+12"       -> { cents: 3050, hasOperator: true, valid: true }
 *   "100-23.5+6.5"  -> { cents: 8300, hasOperator: true, valid: true }
 *   "32.5"          -> { cents: 3250, hasOperator: false, valid: true }
 *   "18.5+"         -> { cents: 1850, hasOperator: true, valid: true } (尾部运算符安全容错)
 */

import { MAX_AMOUNT_CENTS, toCents, toYuanString } from './money'

export interface ExpressionResult {
  /** 计算结果（分），非法或超出范围时为 null */
  cents: number | null
  /** 是否包含加减运算符 */
  hasOperator: boolean
  /** 结果是否合法（> 0 且 <= MAX_AMOUNT_CENTS） */
  valid: boolean
}

/** 清理表达式字符，只保留数字、小数点、+、- */
export function sanitizeExpression(input: string): string {
  return input
    .replace(/[，,\s¥￥]/g, '')
    .replace(/＋/g, '+')
    .replace(/[－—–]/g, '-')
    .replace(/[^0-9.+-]/g, '')
}

/**
 * 解析并计算加减表达式，返回整数分。
 * 允许末尾暂留一个 `+` 或 `-`（用户输入途中实时预览用）。
 */
export function evaluateAmountExpression(input: string): ExpressionResult {
  const cleaned = sanitizeExpression(input)
  if (!cleaned) {
    return { cents: null, hasOperator: false, valid: false }
  }

  // 去掉末尾尚未输入完的运算符
  const trimmed = cleaned.replace(/[+-]+$/, '')
  if (!trimmed) {
    return { cents: null, hasOperator: /[+-]/.test(cleaned), valid: false }
  }

  // 纯单数字快速通道（保留 toCents 的两位小数校验）
  const hasOperator = /[+-]/.test(trimmed.slice(1)) || /[+-]$/.test(cleaned)
  if (!hasOperator) {
    const cents = toCents(trimmed)
    const valid = cents !== null && cents > 0 && cents <= MAX_AMOUNT_CENTS
    return { cents, hasOperator: false, valid }
  }

  // 拆分为带符号项：第一项允许无符号，后续每项以 + 或 - 开头
  const tokens = trimmed.match(/[+-]?[^+-]+/g)
  if (!tokens || tokens.length === 0) {
    return { cents: null, hasOperator: true, valid: false }
  }

  let totalCents = 0
  for (const token of tokens) {
    const sign = token.startsWith('-') ? -1 : 1
    const rawNum = token.replace(/^[+-]/, '')
    if (!rawNum || !/^\d*(\.\d{0,2})?$/.test(rawNum) || rawNum === '.') {
      return { cents: null, hasOperator: true, valid: false }
    }
    const partCents = toCents(rawNum)
    if (partCents === null) {
      return { cents: null, hasOperator: true, valid: false }
    }
    totalCents += sign * partCents
  }

  if (!Number.isSafeInteger(totalCents)) {
    return { cents: null, hasOperator: true, valid: false }
  }

  const valid = totalCents > 0 && totalCents <= MAX_AMOUNT_CENTS
  return { cents: totalCents, hasOperator: true, valid }
}

/**
 * 向表达式末尾追加计算器按键：'0'-'9' | '.' | '+' | '-' | 'backspace' | 'clear' | 'eval'
 */
export function applyKeypadKey(current: string, key: string): string {
  const expr = sanitizeExpression(current)

  if (key === 'clear') return ''
  if (key === 'backspace') return expr.slice(0, -1)

  if (key === 'eval') {
    const res = evaluateAmountExpression(expr)
    if (res.cents !== null && res.cents > 0 && res.cents <= MAX_AMOUNT_CENTS) {
      return toYuanString(res.cents).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')
    }
    return expr
  }

  if (key === '+' || key === '-') {
    if (!expr) return ''
    // 如果末尾已经是运算符，直接替换
    if (/[+-]$/.test(expr)) {
      return expr.slice(0, -1) + key
    }
    // 如果末尾是小数点，去掉孤立小数点再加运算符
    const base = expr.endsWith('.') ? expr.slice(0, -1) : expr
    if (!base) return ''
    return base + key
  }

  // 获取当前正在输入的操作数（最后一个运算符之后的部分）
  const lastOpIdx = Math.max(expr.lastIndexOf('+'), expr.lastIndexOf('-'))
  const currentPart = lastOpIdx >= 0 ? expr.slice(lastOpIdx + 1) : expr

  if (key === '.') {
    if (currentPart.includes('.')) return expr
    return currentPart === '' ? `${expr}0.` : `${expr}.`
  }

  if (/^[0-9]$/.test(key)) {
    // 限制小数点后最多 2 位
    const dotIdx = currentPart.indexOf('.')
    if (dotIdx >= 0 && currentPart.length - dotIdx > 2) return expr
    // 限制单个操作数整数部分最多 9 位
    if (dotIdx < 0 && currentPart.length >= 9) return expr
    // 避免前导 00
    if (currentPart === '0' && key === '0') return expr
    if (currentPart === '0' && key !== '0') {
      return (lastOpIdx >= 0 ? expr.slice(0, lastOpIdx + 1) : '') + key
    }
    return expr + key
  }

  return expr
}
