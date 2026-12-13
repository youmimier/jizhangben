import type { PlannedStatus, Recurrence, RecurrenceFrequency } from '@/types/models'

export const PLAN_STATUS_LABELS: Record<PlannedStatus, string> = {
  pending: '待执行',
  overdue: '已过期',
  confirmed: '已确认',
  cancelled: '已取消',
}

export const PLAN_STATUS_CLASS: Record<PlannedStatus, string> = {
  pending: 'chip',
  overdue: 'chip chip--warn',
  confirmed: 'chip',
  cancelled: 'chip',
}

export const FREQUENCY_LABELS: Record<RecurrenceFrequency, string> = {
  daily: '每天',
  weekly: '每周',
  monthly: '每月',
  yearly: '每年',
  custom: '自定义',
}

export function recurrenceLabel(rule: Pick<Recurrence, 'frequency' | 'interval' | 'dayOfMonth' | 'weekday'>): string {
  const base = FREQUENCY_LABELS[rule.frequency] ?? '自定义'
  const interval = rule.interval > 1 ? `每 ${rule.interval} ` : ''
  if (rule.frequency === 'monthly' && rule.dayOfMonth) return `${interval}${base} ${rule.dayOfMonth} 日`
  if (rule.frequency === 'weekly' && rule.weekday) return `${interval}${base}周${rule.weekday}`
  if (rule.frequency === 'custom') return `每 ${rule.interval} 天`
  return `${interval}${base}`
}
