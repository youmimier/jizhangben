/**
 * 数据库迁移登记处。
 *
 * 规则（对应需求「数据库升级」异常场景）：
 * 1. 永远不修改已发布的 version(n).stores()。
 * 2. 新增字段或索引时，追加 this.version(n+1).stores({...}).upgrade(tx => ...)。
 * 3. 不删除用户数据；需要的结构变化通过 upgrade 回调补齐默认值。
 * 4. 每次升级后跑一次一致性检查（见 services/consistency.ts，第二阶段实现）。
 *
 * 当前只有 v1，正式发布后请在此文件追加历史记录，便于回溯。
 */

import type { MoneyFlowDB } from './db'

export type MigrationHook = (db: MoneyFlowDB) => void

/** 版本历史（仅供人阅读） */
export const MIGRATION_HISTORY: Array<{ version: number; note: string; date: string }> = [
  { version: 1, note: '初始结构：账户、分类、账单、计划、预算、储蓄、设置', date: '2025-11-30' },
  { version: 2, note: '新增 savingsPending：固定储蓄计划的待确认存入', date: '2026-11-30' },
  { version: 3, note: '新增 backups：导入/清空/恢复前的本地快照', date: '2026-12-02' },
  { version: 4, note: '计划与周期规则新增 type：支持周期收入（工资）', date: '2026-12-02' },
]

/** 未来升级示例（暂不启用）：
 *
 * db.version(2)
 *   .stores({ plannedTransactions: 'id, status, plannedDate, month, categoryId, recurrenceId, [status+month], priority' })
 *   .upgrade(async (tx) => {
 *     await tx.table('plannedTransactions').toCollection().modify((p) => {
 *       p.priority = p.priority ?? 'normal'
 *     })
 *   })
 */
export const MIGRATION_HOOKS: MigrationHook[] = []
