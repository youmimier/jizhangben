/**
 * 常用快捷记账模板服务（存入 db.meta，无需升级数据库版本且自动随 JSON 备份导出）。
 */

import { db } from '@/db/db'
import { newId } from '@/db/ids'
import { toPlain } from '@/utils/plain'

const TEMPLATES_META_KEY = 'quickTemplates'
const MAX_TEMPLATES = 12

export interface QuickTemplate {
  id: string
  label: string
  type: 'expense' | 'income'
  amountCents: number
  categoryId: string
  note: string
  createdAt: string
}

export async function listQuickTemplates(): Promise<QuickTemplate[]> {
  const row = await db.meta.get(TEMPLATES_META_KEY)
  if (!row?.value) return []
  try {
    const parsed = JSON.parse(row.value)
    return Array.isArray(parsed) ? (parsed as QuickTemplate[]) : []
  } catch {
    return []
  }
}

async function saveTemplates(list: QuickTemplate[]): Promise<void> {
  await db.meta.put({
    key: TEMPLATES_META_KEY,
    value: JSON.stringify(list.slice(0, MAX_TEMPLATES)),
    updatedAt: new Date().toISOString(),
  })
}

export async function addQuickTemplate(
  input: Omit<QuickTemplate, 'id' | 'createdAt'>,
): Promise<QuickTemplate> {
  const label = input.label.trim() || input.note.trim()
  if (!label) throw new Error('模板名称不能为空')
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    throw new Error('模板金额必须大于 0')
  }
  if (!input.categoryId) throw new Error('请选择分类')

  const list = await listQuickTemplates()
  // 去重：同名同类型更新而不是重复添加
  const filtered = list.filter((item) => !(item.label === label && item.type === input.type))
  const next: QuickTemplate = toPlain({
    id: newId(),
    label: label.slice(0, 16),
    type: input.type,
    amountCents: input.amountCents,
    categoryId: input.categoryId,
    note: input.note.trim().slice(0, 60),
    createdAt: new Date().toISOString(),
  })
  await saveTemplates([next, ...filtered])
  return next
}

export async function removeQuickTemplate(id: string): Promise<void> {
  const list = await listQuickTemplates()
  await saveTemplates(list.filter((item) => item.id !== id))
}
