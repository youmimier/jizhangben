/**
 * 校验工具：返回结构化结果，UI 负责展示，service 负责拒绝非法数据。
 * 原则：预算不足不阻止记账，只给出 warning；数据非法才给出 error。
 */

import { MAX_AMOUNT_CENTS, toCents } from '@/utils/money'
import { parseDateKey, toDateKey, todayKey } from '@/utils/date'
import type { DateKey } from '@/types/models'

export type ValidationLevel = 'error' | 'warning'

export interface ValidationIssue {
  level: ValidationLevel
  field: string
  message: string
}

export interface ValidationResult<T = void> {
  ok: boolean
  value?: T
  issues: ValidationIssue[]
}

export const error = (field: string, message: string): ValidationIssue => ({ level: 'error', field, message })
export const warning = (field: string, message: string): ValidationIssue => ({ level: 'warning', field, message })

export function validateAmountInput(
  input: string | number | null | undefined,
  field = 'amount',
): ValidationResult<number> {
  const issues: ValidationIssue[] = []
  if (input === null || input === undefined || String(input).trim() === '') {
    return { ok: false, issues: [error(field, '请输入金额')] }
  }
  const raw = String(input).trim()
  if (raw.startsWith('-')) {
    return { ok: false, issues: [error(field, '金额必须大于 0')] }
  }
  const cents = toCents(raw)
  if (cents === null) {
    return { ok: false, issues: [error(field, '金额格式不正确，最多两位小数')] }
  }
  if (cents <= 0) {
    issues.push(error(field, '金额必须大于 0'))
  }
  if (cents > MAX_AMOUNT_CENTS) {
    issues.push(error(field, '金额超出可记录范围'))
  }
  return { ok: issues.every((i) => i.level !== 'error'), value: cents, issues }
}

/** 校验 YYYY-MM-DD 是否是真实存在的日期（拒绝 2025-02-30） */
export function isValidDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = parseDateKey(value)
  // 用本地日期回写比对，不能用 toISOString()：它按 UTC，东八区会整体差一天
  return !Number.isNaN(date.getTime()) && toDateKey(date) === value
}

export function validateDateInput(value: string, field = 'date', allowFuture = true): ValidationResult<DateKey> {
  const issues: ValidationIssue[] = []
  if (!isValidDateKey(value)) {
    return { ok: false, issues: [error(field, '请选择有效日期')] }
  }
  if (!allowFuture && value > todayKey()) {
    issues.push(error(field, '不能选择未来日期'))
  }
  return { ok: issues.length === 0, value, issues }
}

/** 计划支出金额高于当前剩余预算：允许，但提示 */
export function planBudgetHint(amountCents: number, remainingCents: number): ValidationIssue | null {
  if (amountCents > Math.max(remainingCents, 0)) {
    return warning('amount', '该计划金额已超过当前剩余预算，保存后会显示超预算提醒')
  }
  return null
}

/** 储蓄取出金额超过目标余额：阻止（需求明确要求不能取出超过余额） */
export function validateWithdrawal(amountCents: number, goalBalanceCents: number): ValidationResult<number> {
  if (amountCents <= 0) return { ok: false, issues: [error('amount', '取出金额必须大于 0')] }
  if (amountCents > goalBalanceCents) {
    return { ok: false, issues: [error('amount', '取出金额超过该储蓄目标当前余额')] }
  }
  return { ok: true, value: amountCents, issues: [] }
}

export function mergeIssues(...groups: Array<ValidationIssue[] | undefined>): ValidationIssue[] {
  return groups.flatMap((g) => g ?? [])
}

export function hasError(issues: ValidationIssue[]): boolean {
  return issues.some((i) => i.level === 'error')
}
