import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import {
  createCategory,
  deleteCategory,
  getCategoryUsage,
  setCategoryActive,
  updateCategory,
} from '@/services/categoryService'
import { createTransaction } from '@/services/transactionService'

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('分类新增与修改', () => {
  it('同名分类（同类型）不允许重复', async () => {
    await expect(
      createCategory({ name: '餐饮', type: 'expense', group: 'living', icon: 'utensils', color: '#729B83' }),
    ).rejects.toThrow('已存在同名分类')

    // 不同类型可以同名
    const income = await createCategory({
      name: '餐饮',
      type: 'income',
      group: 'other',
      icon: 'wallet',
      color: '#729B83',
    })
    expect(income.type).toBe('income')
  })

  it('名称与颜色会做基础校验', async () => {
    await expect(
      createCategory({ name: '   ', type: 'expense', group: 'living', icon: 'dots', color: '#729B83' }),
    ).rejects.toThrow('请输入分类名称')

    await expect(
      createCategory({ name: '咖啡', type: 'expense', group: 'living', icon: 'dots', color: 'green' }),
    ).rejects.toThrow('颜色格式不正确')
  })

  it('修改后名称生效，类型不变', async () => {
    const updated = await updateCategory('category-1', {
      name: '吃饭',
      type: 'income', // 传入也会被忽略，保持原类型
      group: 'living',
      icon: 'utensils',
      color: '#D6A15B',
      includeInBudget: true,
    })
    expect(updated.name).toBe('吃饭')
    expect(updated.type).toBe('expense')
    expect(updated.color).toBe('#D6A15B')
  })
})

describe('停用与删除', () => {
  it('已被账单使用的分类只能停用，不能删除', async () => {
    await createTransaction({
      type: 'expense',
      amountCents: 1000,
      categoryId: 'category-1',
      date: '2025-11-10',
    })
    const usage = await getCategoryUsage('category-1')
    expect(usage.transactions).toBe(1)

    const result = await deleteCategory('category-1')
    expect(result.deleted).toBe(false)
    expect(result.reason).toBe('used')
    expect(await db.categories.get('category-1')).toBeTruthy()
  })

  it('停用后不能再用它记新账，历史账单仍在', async () => {
    await createTransaction({
      type: 'expense',
      amountCents: 1000,
      categoryId: 'category-1',
      date: '2025-11-10',
    })
    await setCategoryActive('category-1', false)

    await expect(
      createTransaction({ type: 'expense', amountCents: 500, categoryId: 'category-1', date: '2025-11-11' }),
    ).rejects.toThrow('该分类已停用')

    expect((await db.transactions.where('categoryId').equals('category-1').count())).toBe(1)
  })

  it('从未使用的分类可以物理删除', async () => {
    const created = await createCategory({
      name: '宠物',
      type: 'expense',
      group: 'other',
      icon: 'dots',
      color: '#9AA39D',
    })
    const result = await deleteCategory(created.id)
    expect(result.deleted).toBe(true)
    expect(await db.categories.get(created.id)).toBeUndefined()
  })
})
