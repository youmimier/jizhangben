/**
 * 周期性账单。
 *
 * 只会生成「待确认的计划支出」，绝对不会自动记账、不会自动扣钱。
 * 同一规则同一天只生成一条（按 recurrenceId + plannedDate 去重），
 * 重复打开应用不会产生重复计划。
 */

import { db } from '@/db/db'
import { newId } from '@/db/ids'
import { addDays, addMonthClamped, monthKeyOf, monthRange, todayKey } from '@/utils/date'
import { toPlain } from '@/utils/plain'
import { isValidDateKey } from '@/utils/validation'
import type { DateKey, PlannedTransaction, Recurrence, RecurrenceFrequency } from '@/types/models'

const nowIso = () => new Date().toISOString()
const MAX_GENERATE_PER_RUN = 36

export interface RecurrenceInput {
  name: string
  /** 默认支出；收入用于工资、房租收入等固定进账 */
  type?: 'expense' | 'income'
  frequency: RecurrenceFrequency
  interval: number
  startDate: DateKey
  endDate?: DateKey | null
  dayOfMonth?: number | null
  weekday?: number | null
  amountCents: number
  categoryId: string
  note?: string
}

function normalize(input: RecurrenceInput): RecurrenceInput {
  const name = input.name.trim()
  if (!name) throw new Error('请填写账单名称')
  if (name.length > 16) throw new Error('名称最多 16 个字')
  // 服务层入参已经是「分」
  const amountCents = Math.round(input.amountCents)
  if (!Number.isFinite(amountCents) || amountCents <= 0) throw new Error('金额必须大于 0')
  if (!isValidDateKey(input.startDate)) throw new Error('请选择开始日期')
  if (input.endDate && !isValidDateKey(input.endDate)) throw new Error('结束日期不正确')
  if (input.endDate && input.endDate < input.startDate) throw new Error('结束日期不能早于开始日期')
  if (!Number.isInteger(input.interval) || input.interval < 1) throw new Error('间隔至少为 1')
  if (!input.categoryId) throw new Error('请选择分类')
  return { ...input, name, amountCents, type: input.type ?? 'expense', note: (input.note ?? '').trim() }
}

export async function createRecurrence(input: RecurrenceInput): Promise<Recurrence> {
  const clean = normalize(input)
  const category = await db.categories.get(clean.categoryId)
  if (!category) throw new Error('分类不存在')
  if (category.type !== clean.type) {
    throw new Error(clean.type === 'income' ? '周期收入只能使用收入分类' : '周期账单只能使用支出分类')
  }

  const stamp = nowIso()
  const record: Recurrence = {
    id: newId(),
    name: clean.name,
    type: clean.type,
    frequency: clean.frequency,
    interval: clean.interval,
    startDate: clean.startDate,
    endDate: clean.endDate ?? null,
    dayOfMonth: clean.dayOfMonth ?? null,
    weekday: clean.weekday ?? null,
    amountCents: clean.amountCents,
    categoryId: clean.categoryId,
    note: clean.note ?? '',
    enabled: true,
    nextDate: clean.startDate,
    createdAt: stamp,
    updatedAt: stamp,
  }
  await db.recurrences.add(toPlain(record))
  return record
}

export async function updateRecurrence(id: string, input: RecurrenceInput): Promise<Recurrence> {
  const existing = await db.recurrences.get(id)
  if (!existing) throw new Error('周期账单不存在')
  const clean = normalize(input)

  const next: Recurrence = {
    ...existing,
    name: clean.name,
    type: clean.type ?? 'expense',
    frequency: clean.frequency,
    interval: clean.interval,
    startDate: clean.startDate,
    endDate: clean.endDate ?? null,
    dayOfMonth: clean.dayOfMonth ?? null,
    weekday: clean.weekday ?? null,
    amountCents: clean.amountCents,
    categoryId: clean.categoryId,
    note: clean.note ?? '',
    // 规则改动只影响未来：下一次触发日不早于今天，避免补生成一堆历史计划
    nextDate: existing.nextDate < todayKey() ? todayKey() : existing.nextDate,
    updatedAt: nowIso(),
  }
  await db.recurrences.put(toPlain(next))
  return next
}

export async function setRecurrenceEnabled(id: string, enabled: boolean): Promise<void> {
  const existing = await db.recurrences.get(id)
  if (!existing) throw new Error('周期账单不存在')
  await db.recurrences.put(toPlain({ ...existing, enabled, updatedAt: nowIso() }))
}

/** 删除规则但保留已生成的计划（解除关联，避免悬空引用） */
export async function deleteRecurrence(id: string): Promise<void> {
  await db.transaction('rw', [db.recurrences, db.plannedTransactions], async () => {
    const plans = await db.plannedTransactions.where('recurrenceId').equals(id).toArray()
    if (plans.length) {
      const stamp = nowIso()
      await db.plannedTransactions.bulkPut(
        toPlain(plans.map((p) => ({ ...p, recurrenceId: null, updatedAt: stamp }))),
      )
    }
    await db.recurrences.delete(id)
  })
}

export async function listRecurrences(): Promise<Recurrence[]> {
  const rows = await db.recurrences.toArray()
  return rows.sort((a, b) => a.startDate.localeCompare(b.startDate))
}

/** 下一次触发日期 */
export function advanceRecurrence(date: DateKey, recurrence: Pick<Recurrence, 'frequency' | 'interval' | 'dayOfMonth'>): DateKey {
  switch (recurrence.frequency) {
    case 'daily':
      return addDays(date, recurrence.interval)
    case 'weekly':
      return addDays(date, 7 * recurrence.interval)
    case 'monthly':
      return clampToMonth(addMonthClamped(date, recurrence.interval), recurrence.dayOfMonth)
    case 'yearly':
      return clampToMonth(addMonthClamped(date, 12 * recurrence.interval), recurrence.dayOfMonth)
    case 'custom':
      return addDays(date, recurrence.interval)
    default:
      return addMonthClamped(date, 1)
  }
}

function clampToMonth(date: DateKey, dayOfMonth?: number | null): DateKey {
  if (!dayOfMonth) return date
  const month = monthKeyOf(date)
  const { days } = monthRange(month)
  const day = Math.min(Math.max(dayOfMonth, 1), days)
  return `${month}-${String(day).padStart(2, '0')}`
}

/**
 * 生成所有到期（nextDate <= today）的待确认计划，并推进 nextDate。
 * 返回本次生成的条数；重复调用不会重复生成。
 */
export async function generateDuePlans(today = todayKey()): Promise<number> {
  const recurrences = (await db.recurrences.toArray()).filter((r) => r.enabled)
  let created = 0

  for (const rule of recurrences) {
    const existingRows = await db.plannedTransactions.where('recurrenceId').equals(rule.id).toArray()
    const existingDates = new Set(existingRows.map((p) => p.plannedDate))

    const newPlans: PlannedTransaction[] = []
    let cursor = rule.nextDate
    let guard = 0

    while (cursor <= today && guard < MAX_GENERATE_PER_RUN) {
      if (rule.endDate && cursor > rule.endDate) break
      if (!existingDates.has(cursor)) {
        const stamp = nowIso()
        newPlans.push({
          id: newId(),
          type: rule.type ?? 'expense',
          amountCents: rule.amountCents,
          categoryId: rule.categoryId,
          plannedDate: cursor,
          month: monthKeyOf(cursor),
          note: rule.note,
          status: 'pending',
          recurrenceId: rule.id,
          confirmedTransactionId: null,
          confirmedAt: null,
          createdAt: stamp,
          updatedAt: stamp,
        })
      }
      cursor = advanceRecurrence(cursor, rule)
      guard += 1
    }

    const expired = Boolean(rule.endDate && cursor > rule.endDate)
    if (newPlans.length || cursor !== rule.nextDate || expired) {
      await db.transaction('rw', [db.plannedTransactions, db.recurrences], async () => {
        if (newPlans.length) {
          await db.plannedTransactions.bulkPut(toPlain(newPlans))
        }
        await db.recurrences.put(
          toPlain({
            ...rule,
            nextDate: cursor,
            enabled: expired ? false : rule.enabled,
            updatedAt: nowIso(),
          }),
        )
      })
      created += newPlans.length
    }
  }

  return created
}
