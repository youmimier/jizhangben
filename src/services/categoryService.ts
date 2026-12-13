/**
 * 分类管理。
 *
 * 抛错策略（对应需求「删除已有历史关联的分类」）：
 * - 从未被使用的分类：可以物理删除
 * - 已被账单 / 计划支出 / 分类预算引用的分类：拒绝删除，只能停用
 * 停用后历史账单照常统计，新建账单时不再出现在选择列表。
 */

import { db } from '@/db/db'
import { newId } from '@/db/ids'
import { toPlain } from '@/utils/plain'
import type { Category, CategoryGroup } from '@/types/models'

export interface CategoryInput {
  name: string
  type: 'expense' | 'income'
  group: CategoryGroup
  icon: string
  color: string
  includeInBudget?: boolean
}

const nowIso = () => new Date().toISOString()

function normalize(input: CategoryInput): CategoryInput {
  const name = input.name.trim()
  if (!name) throw new Error('请输入分类名称')
  if (name.length > 12) throw new Error('分类名称最多 12 个字')
  if (!/^#[0-9a-fA-F]{6}$/.test(input.color)) throw new Error('颜色格式不正确')
  if (!input.icon) throw new Error('请选择图标')
  return { ...input, name, includeInBudget: input.type === 'expense' ? input.includeInBudget !== false : false }
}

async function assertNameUnique(name: string, type: Category['type'], exceptId?: string): Promise<void> {
  const rows = await db.categories.where('type').equals(type).toArray()
  const duplicated = rows.find((c) => c.name === name && c.id !== exceptId)
  if (duplicated) throw new Error(`已存在同名分类「${name}」`)
}

export async function listCategories(includeInactive = true): Promise<Category[]> {
  const rows = await db.categories.orderBy('sortOrder').toArray()
  return includeInactive ? rows : rows.filter((c) => c.isActive)
}

export async function createCategory(input: CategoryInput): Promise<Category> {
  const clean = normalize(input)
  await assertNameUnique(clean.name, clean.type)

  const all = await db.categories.toArray()
  const sameType = all.filter((c) => c.type === clean.type)
  const sortOrder = sameType.length ? Math.max(...sameType.map((c) => c.sortOrder)) + 1 : 0

  const stamp = nowIso()
  const record: Category = {
    id: newId(),
    name: clean.name,
    icon: clean.icon,
    color: clean.color,
    group: clean.group,
    type: clean.type,
    isActive: true,
    includeInBudget: Boolean(clean.includeInBudget),
    sortOrder,
    createdAt: stamp,
    updatedAt: stamp,
  }
  await db.categories.add(toPlain(record))
  return record
}

export async function updateCategory(id: string, input: CategoryInput): Promise<Category> {
  const existing = await db.categories.get(id)
  if (!existing) throw new Error('分类不存在')
  const clean = normalize({ ...input, type: existing.type })
  await assertNameUnique(clean.name, existing.type, id)

  const next: Category = {
    ...existing,
    name: clean.name,
    icon: clean.icon,
    color: clean.color,
    group: clean.group,
    includeInBudget: Boolean(clean.includeInBudget),
    updatedAt: nowIso(),
  }
  await db.categories.put(toPlain(next))
  return next
}

export async function setCategoryActive(id: string, isActive: boolean): Promise<void> {
  const existing = await db.categories.get(id)
  if (!existing) throw new Error('分类不存在')
  await db.categories.put(toPlain({ ...existing, isActive, updatedAt: nowIso() }))
}

export interface DeleteCategoryResult {
  deleted: boolean
  reason?: 'used'
  usedBy: { transactions: number; planned: number; budgets: number }
}

/** 统计引用次数，决定是否允许删除 */
export async function getCategoryUsage(id: string): Promise<DeleteCategoryResult['usedBy']> {
  const [transactions, planned, budgets] = await Promise.all([
    db.transactions.where('categoryId').equals(id).count(),
    db.plannedTransactions.where('categoryId').equals(id).count(),
    db.categoryBudgets.where('categoryId').equals(id).count(),
  ])
  return { transactions, planned, budgets }
}

export async function deleteCategory(id: string): Promise<DeleteCategoryResult> {
  const usedBy = await getCategoryUsage(id)
  if (usedBy.transactions > 0 || usedBy.planned > 0) {
    return { deleted: false, reason: 'used', usedBy }
  }
  // 仅被预算引用（还没有账单）时，连带清掉该分类的预算行，避免留下孤立数据
  if (usedBy.budgets > 0) {
    const rows = await db.categoryBudgets.where('categoryId').equals(id).toArray()
    await db.transaction('rw', [db.categoryBudgets, db.categories], async () => {
      await db.categoryBudgets.bulkDelete(rows.map((r) => r.id))
      await db.categories.delete(id)
    })
  } else {
    await db.categories.delete(id)
  }
  return { deleted: true, usedBy }
}

/** 调整排序（上移/下移），保持 sortOrder 连续 */
export async function moveCategory(id: string, direction: -1 | 1): Promise<void> {
  const all = await db.categories.orderBy('sortOrder').toArray()
  const index = all.findIndex((c) => c.id === id)
  const target = index + direction
  if (index < 0 || target < 0 || target >= all.length) return
  const reordered = [...all]
  ;[reordered[index], reordered[target]] = [reordered[target], reordered[index]]
  await db.transaction('rw', db.categories, async () => {
    await db.categories.bulkPut(
      reordered.map((c, i) => toPlain({ ...c, sortOrder: i, updatedAt: nowIso() })),
    )
  })
}
