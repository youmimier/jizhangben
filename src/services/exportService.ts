/**
 * 数据备份与恢复。
 *
 * - JSON：完整备份，包含所有表；导入前必须确认（会覆盖现有数据）。
 * - CSV：仅导出账单，方便在 Excel 里查看，金额以元为单位。
 * - 清空：清空用户数据后重新写入默认分类/账户/设置，保证应用仍可用。
 *
 * 安全：导入只接受本应用导出的结构，表名走白名单，未知表直接忽略。
 */

import { db } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import { saveNativeDownload } from '@/services/androidBridge'
import { formatCents } from '@/utils/money'
import type { BackupSnapshot, MonthKey, SnapshotReason } from '@/types/models'

export const BACKUP_APP_ID = 'money-flow'
export const BACKUP_SCHEMA_VERSION = 2

/** 上次成功导出完整备份的时间（meta 键） */
export const META_LAST_BACKUP_AT = 'lastBackupAt'

/** 本地快照最多保留几份（超出后删最旧的） */
export const MAX_SNAPSHOTS = 3

export const BACKUP_TABLES = [
  'accounts',
  'categories',
  'transactions',
  'plannedTransactions',
  'recurrences',
  'budgets',
  'categoryBudgets',
  'budgetChangeLogs',
  'monthlyPlans',
  'savingsGoals',
  'savingsRecords',
  'savingsPlans',
  'savingsPending',
  'monthClosings',
  'balanceAdjustments',
  'settings',
  'meta',
] as const

export type BackupTable = (typeof BACKUP_TABLES)[number]

export interface BackupFile {
  app: typeof BACKUP_APP_ID
  schemaVersion: number
  exportedAt: string
  data: Record<BackupTable, unknown[]>
}

export async function buildBackup(): Promise<BackupFile> {
  const data = {} as Record<BackupTable, unknown[]>
  for (const table of BACKUP_TABLES) {
    data[table] = await db.table(table).toArray()
  }
  return {
    app: BACKUP_APP_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data,
  }
}

export async function exportBackupJSON(): Promise<string> {
  return JSON.stringify(await buildBackup(), null, 2)
}

/* ------------------------------------------------------------------ */
/* 备份时间与本地快照                                                  */
/* ------------------------------------------------------------------ */

export async function markBackupDone(at = new Date().toISOString()): Promise<void> {
  await db.meta.put({ key: META_LAST_BACKUP_AT, value: at, updatedAt: at })
}

export async function getLastBackupAt(): Promise<string | null> {
  return (await db.meta.get(META_LAST_BACKUP_AT))?.value ?? null
}

/** 导出完整备份到文件，并记录「上次备份时间」。返回文件名。 */
export async function exportBackupToFile(): Promise<string> {
  const text = await exportBackupJSON()
  const filename = backupFilename()
  downloadText(text, filename, 'application/json')
  await markBackupDone()
  return filename
}

/** 快照列表项：不含 payload，避免把几 MB 的 JSON 读进页面 */
export type SnapshotSummary = Omit<BackupSnapshot, 'payload'>

const SNAPSHOT_REASON_LABEL: Record<SnapshotReason, string> = {
  'before-import': '导入前',
  'before-clear': '清空前',
  'before-restore': '恢复前',
  manual: '手动',
}

export function snapshotReasonLabel(reason: SnapshotReason): string {
  return SNAPSHOT_REASON_LABEL[reason] ?? reason
}

/** 有真实数据才值得快照；空库导入/清空不必留空快照 */
async function hasUserData(): Promise<boolean> {
  const counts = await Promise.all([
    db.transactions.count(),
    db.plannedTransactions.count(),
    db.budgets.count(),
    db.savingsGoals.count(),
    db.savingsRecords.count(),
    db.monthClosings.count(),
  ])
  return counts.some((count) => count > 0)
}

async function pruneSnapshots(): Promise<void> {
  const rows = await db.backups.orderBy('createdAt').reverse().toArray()
  const stale = rows.slice(MAX_SNAPSHOTS)
  if (stale.length) await db.backups.bulkDelete(stale.map((row) => row.id))
}

/**
 * 把当前数据存成本地快照。空库返回 null。
 * 快照与导出的 .json 结构完全一致，可直接恢复。
 */
export async function createSnapshot(reason: SnapshotReason): Promise<BackupSnapshot | null> {
  if (!(await hasUserData())) return null

  const backup = await buildBackup()
  const payload = JSON.stringify(backup)
  const snapshot: BackupSnapshot = {
    id: crypto.randomUUID(),
    createdAt: backup.exportedAt,
    reason,
    schemaVersion: backup.schemaVersion,
    payload,
    sizeBytes: new TextEncoder().encode(payload).length,
    transactionCount: backup.data.transactions.length,
    summary: `${backup.data.transactions.length} 笔账单 · ${backup.data.savingsGoals.length} 个目标`,
  }
  await db.backups.put(snapshot)
  await pruneSnapshots()
  return snapshot
}

export async function listSnapshots(): Promise<SnapshotSummary[]> {
  const rows = await db.backups.orderBy('createdAt').reverse().toArray()
  return rows.map(({ payload: _payload, ...rest }) => rest)
}

export async function deleteSnapshot(id: string): Promise<void> {
  await db.backups.delete(id)
}

/** 从快照恢复：恢复前先把当前数据也存一份，保证可反悔 */
export async function restoreSnapshot(id: string): Promise<ImportResult> {
  const snapshot = await db.backups.get(id)
  if (!snapshot) throw new Error('快照不存在，可能已被清理')
  await createSnapshot('before-restore')
  return importBackupJSON(snapshot.payload, { snapshot: false })
}

function escapeCsvField(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

/** 账单 CSV（包含表头，带 BOM 方便 Excel 识别中文） */
export async function exportTransactionsCSV(month?: MonthKey): Promise<string> {
  const rows = month
    ? await db.transactions.where('month').equals(month).toArray()
    : await db.transactions.toArray()
  const categories = await db.categories.toArray()
  const categoryMap = new Map(categories.map((c) => [c.id, c.name]))

  rows.sort((a, b) => (a.date === b.date ? a.createdAt.localeCompare(b.createdAt) : a.date.localeCompare(b.date)))

  const header = ['日期', '类型', '金额', '分类', '备注', '计入预算']
  const lines = rows.map((tx) =>
    [
      tx.date,
      tx.type === 'income' ? '收入' : tx.type === 'transfer' ? '转账' : '支出',
      formatCents(tx.amountCents, { withSymbol: false }),
      tx.categoryId ? (categoryMap.get(tx.categoryId) ?? '') : '',
      tx.note,
      tx.type === 'expense' ? (tx.budgetImpact ? '是' : '否') : '',
    ]
      .map((field) => escapeCsvField(String(field)))
      .join(','),
  )
  return `﻿${[header.join(','), ...lines].join('\r\n')}`
}

export function downloadText(content: string, filename: string, mime: string): void {
  // Android 原生 WebView 忽略 blob: 下载，直接走 MediaStore 保存到 Download/MoneyFlow
  if (saveNativeDownload(filename, content, mime)) {
    return
  }
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
  } finally {
    // 给浏览器一点时间开始下载
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

export function backupFilename(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `money-flow-backup-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.json`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export interface ImportResult {
  imported: Partial<Record<BackupTable, number>>
  skippedTables: string[]
}

export interface ImportOptions {
  /** 导入前是否自动存一份本地快照（默认 true，恢复快照时传 false 避免重复） */
  snapshot?: boolean
}

/**
 * 导入备份：先校验结构，再在一个事务里清空并写入全部表。
 * 结构不合法时不会改动任何现有数据。
 * 校验通过后、覆盖之前会自动存一份本地快照，误导入可回滚。
 */
export async function importBackupJSON(text: string, options: ImportOptions = {}): Promise<ImportResult> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('文件不是有效的 JSON')
  }
  if (!isRecord(parsed) || parsed.app !== BACKUP_APP_ID) {
    throw new Error('这不是 Money Flow 的备份文件')
  }
  if (typeof parsed.schemaVersion !== 'number' || parsed.schemaVersion < 1) {
    throw new Error('备份文件缺少版本信息')
  }
  if (parsed.schemaVersion > BACKUP_SCHEMA_VERSION) {
    throw new Error('备份来自更高版本的应用，请先升级再导入')
  }
  if (!isRecord(parsed.data)) throw new Error('备份文件缺少 data 字段')

  const data = parsed.data
  const known = new Set<string>(BACKUP_TABLES)
  const skippedTables = Object.keys(data).filter((key) => !known.has(key))
  const tablesToWrite = BACKUP_TABLES.filter((table) => Array.isArray(data[table]))

  if (!tablesToWrite.length) throw new Error('备份文件里没有可导入的数据')

  const imported: Partial<Record<BackupTable, number>> = {}

  // 覆盖之前先留一份当前数据；「上次备份时间」属于本机状态，导入后保留
  const lastBackupAt = await getLastBackupAt()
  if (options.snapshot !== false) await createSnapshot('before-import')

  await db.transaction('rw', BACKUP_TABLES.map((table) => db.table(table)), async () => {
    // 先清空所有已知表：备份里没有的表也要清掉，否则旧数据（例如旧版本没有的 savingsPending）会残留
    for (const table of BACKUP_TABLES) {
      await db.table(table).clear()
    }
    for (const table of tablesToWrite) {
      const rows = data[table] as unknown[]
      if (rows.length) {
        await db.table(table).bulkPut(rows)
        imported[table] = rows.length
      } else {
        imported[table] = 0
      }
    }
  })

  // 事务外补默认值：备份里没有分类/设置时，保证应用仍然可用
  await ensureSeeded()
  if (lastBackupAt) await markBackupDone(lastBackupAt)

  return { imported, skippedTables }
}

/** 清空所有用户数据，并恢复默认分类/账户/设置。清空前自动存一份快照。 */
export async function clearAllData(): Promise<void> {
  const lastBackupAt = await getLastBackupAt()
  await createSnapshot('before-clear')
  await db.transaction('rw', BACKUP_TABLES.map((table) => db.table(table)), async () => {
    for (const table of BACKUP_TABLES) {
      await db.table(table).clear()
    }
  })
  await ensureSeeded()
  if (lastBackupAt) await markBackupDone(lastBackupAt)
}
