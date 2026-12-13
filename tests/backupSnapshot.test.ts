import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import {
  buildBackup,
  clearAllData,
  createSnapshot,
  exportBackupJSON,
  getLastBackupAt,
  importBackupJSON,
  listSnapshots,
  markBackupDone,
  MAX_SNAPSHOTS,
  restoreSnapshot,
} from '@/services/exportService'
import { createTransaction } from '@/services/transactionService'
import { setMonthlyBudget } from '@/services/budgetService'

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

async function seedUserData(note = '原始账单'): Promise<void> {
  await createTransaction({
    type: 'expense',
    amountCents: 12345,
    categoryId: 'category-1',
    date: '2026-11-15',
    note,
  })
  await setMonthlyBudget('2026-11', 600000)
}

describe('本地快照', () => {
  it('导入前自动存快照，快照里是导入前的数据', async () => {
    await seedUserData('导入前')
    const json = await exportBackupJSON()

    await db.transactions.clear()
    await createTransaction({
      type: 'expense',
      amountCents: 500,
      categoryId: 'category-1',
      date: '2026-11-20',
      note: '导入前的新数据',
    })

    await importBackupJSON(json)

    const snapshots = await listSnapshots()
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0].reason).toBe('before-import')
    expect(snapshots[0].transactionCount).toBe(1)
    expect(snapshots[0].summary).toContain('1 笔账单')

    const stored = await db.backups.get(snapshots[0].id)
    expect(stored?.payload).toContain('导入前的新数据')
  })

  it('恢复快照可以回到旧数据，且恢复前也会存一份', async () => {
    await seedUserData('旧数据')
    const snapshot = await createSnapshot('manual')
    expect(snapshot).not.toBeNull()

    await db.transactions.clear()
    await createTransaction({
      type: 'expense',
      amountCents: 999,
      categoryId: 'category-1',
      date: '2026-11-21',
      note: '新数据',
    })

    await restoreSnapshot(snapshot!.id)

    const rows = await db.transactions.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0].note).toBe('旧数据')

    const reasons = (await listSnapshots()).map((item) => item.reason)
    expect(reasons).toContain('before-restore')
  })

  it('清空前自动存快照，清空后快照仍然保留', async () => {
    await seedUserData('清空前')
    await clearAllData()

    expect(await db.transactions.count()).toBe(0)
    const snapshots = await listSnapshots()
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0].reason).toBe('before-clear')
    expect(snapshots[0].transactionCount).toBe(1)
  })

  it('空库导入不会产生空快照', async () => {
    await importBackupJSON(await exportBackupJSON())
    expect(await db.backups.count()).toBe(0)
  })

  it(`最多保留 ${MAX_SNAPSHOTS} 份，超出删最旧的`, async () => {
    await seedUserData()
    for (let index = 0; index < MAX_SNAPSHOTS + 2; index += 1) {
      await createSnapshot('manual')
    }
    expect(await db.backups.count()).toBe(MAX_SNAPSHOTS)
  })

  it('快照不写进备份文件，避免备份越滚越大', async () => {
    await seedUserData()
    await createSnapshot('manual')
    const backup = await buildBackup()
    expect('backups' in backup.data).toBe(false)
  })
})

describe('上次备份时间', () => {
  it('导出后记录时间，导入与清空后仍然保留', async () => {
    await seedUserData()
    await markBackupDone('2026-12-01T08:00:00.000Z')
    const json = await exportBackupJSON()

    await markBackupDone('2026-12-02T09:30:00.000Z')
    await importBackupJSON(json)
    expect(await getLastBackupAt()).toBe('2026-12-02T09:30:00.000Z')

    await clearAllData()
    expect(await getLastBackupAt()).toBe('2026-12-02T09:30:00.000Z')
  })
})
