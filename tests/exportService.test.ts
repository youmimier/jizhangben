import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import {
  BACKUP_SCHEMA_VERSION,
  buildBackup,
  clearAllData,
  exportBackupJSON,
  exportTransactionsCSV,
  importBackupJSON,
} from '@/services/exportService'
import { createTransaction } from '@/services/transactionService'
import { createSavingsGoal } from '@/services/savingsService'
import { setMonthlyBudget } from '@/services/budgetService'

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

async function seedUserData(): Promise<void> {
  await createTransaction({
    type: 'expense',
    amountCents: 12345,
    categoryId: 'category-1',
    date: '2026-11-15',
    note: '含,逗号与"引号"',
  })
  await createSavingsGoal({ name: '旅行基金', targetAmountCents: 1000000 })
  await setMonthlyBudget('2026-11', 600000)
}

describe('JSON 备份', () => {
  it('导出包含所有表和版本信息', async () => {
    await seedUserData()
    const backup = await buildBackup()
    expect(backup.app).toBe('money-flow')
    expect(backup.schemaVersion).toBe(BACKUP_SCHEMA_VERSION)
    expect(backup.data.transactions).toHaveLength(1)
    expect(backup.data.categories.length).toBe(23)
    expect(backup.data.budgets.length).toBeGreaterThan(0)
  })

  it('导入后数据完整恢复（覆盖当前数据）', async () => {
    await seedUserData()
    const json = await exportBackupJSON()

    await db.transactions.clear()
    await db.savingsGoals.clear()
    await db.budgets.clear()
    expect(await db.transactions.count()).toBe(0)

    const result = await importBackupJSON(json)
    expect(result.imported.transactions).toBe(1)
    expect(await db.transactions.count()).toBe(1)
    expect(await db.savingsGoals.count()).toBe(1)
    expect((await db.categories.toArray()).length).toBe(23)
    expect((await db.settings.get('app'))?.weekStart).toBe(1)
  })

  it('拒绝非本应用或更高版本的备份，且不改动现有数据', async () => {
    await seedUserData()
    await expect(importBackupJSON(JSON.stringify({ app: 'other', schemaVersion: 1, data: {} }))).rejects.toThrow(
      '不是 Money Flow 的备份文件',
    )
    await expect(
      importBackupJSON(
        JSON.stringify({ app: 'money-flow', schemaVersion: BACKUP_SCHEMA_VERSION + 1, data: {} }),
      ),
    ).rejects.toThrow('更高版本')
    expect(await db.transactions.count()).toBe(1)
  })

  it('拒绝无效 JSON', async () => {
    await expect(importBackupJSON('{not json')).rejects.toThrow('不是有效的 JSON')
  })

  it('导入时会清空备份里缺失的表，避免旧数据残留', async () => {
    await seedUserData()
    await db.savingsPending.put({
      id: 'pending-1',
      planId: null,
      goalId: 'goal-x',
      amountCents: 1000,
      dueDate: '2026-11-01',
      month: '2026-11',
      status: 'pending',
      recordId: null,
      note: '',
      createdAt: '2026-11-01T00:00:00.000Z',
      confirmedAt: null,
    })

    const backup = await buildBackup()
    const partial = JSON.parse(JSON.stringify(backup)) as { data: Record<string, unknown> }
    delete partial.data.savingsPending

    await importBackupJSON(JSON.stringify(partial))
    expect(await db.savingsPending.count()).toBe(0)
    expect(await db.transactions.count()).toBe(1)
  })
})

describe('CSV 导出', () => {
  it('包含表头、金额元和转义后的备注', async () => {
    await seedUserData()
    const csv = await exportTransactionsCSV('2026-11')
    expect(csv.startsWith('﻿')).toBe(true)
    expect(csv).toContain('日期,类型,金额,分类,备注,计入预算')
    expect(csv).toContain('123.45')
    expect(csv).toContain('"含,逗号与""引号"""')
    expect(csv).toContain('餐饮')
  })
})

describe('清空数据', () => {
  it('清空用户数据但保留默认分类、账户与设置', async () => {
    await seedUserData()
    await clearAllData()
    expect(await db.transactions.count()).toBe(0)
    expect(await db.savingsGoals.count()).toBe(0)
    expect(await db.budgets.count()).toBe(0)
    expect(await db.categories.count()).toBe(23)
    expect(await db.accounts.count()).toBe(1)
    expect((await db.settings.get('app'))?.id).toBe('app')
  })
})
