/**
 * IndexedDB 表结构（Dexie schema 字符串）。
 *
 * 约定：
 * - 第一项为主键；`&` 唯一；`[a+b]` 复合索引；`*` 多值索引。
 * - 主键统一为字符串 id（crypto.randomUUID），settings 为固定 'app'。
 * - 日期以 YYYY-MM-DD 字符串存储，可直接做范围查询（between）。
 * - 月度字段 month = YYYY-MM 冗余存储，作为高频查询入口。
 *
 * ⚠️ IndexedDB 的合法键只有 number / string / Date / ArrayBuffer / array。
 *    boolean 不是合法键：给布尔字段建索引不会报错，但该字段永远不会被索引，
 *    查询会静默返回空。因此本项目布尔字段（isActive、enabled、budgetImpact 等）
 *    一律不建索引，改为按已索引的维度取出后内存过滤（单人数据量足够）。
 *
 * 升级数据库时：不要修改已有的 version(1)，新增 this.version(2).stores({...}).upgrade(...)。
 */

export const DB_NAME = 'money-flow'

export const TABLE_SCHEMA_V1 = {
  /** 账户：V1 默认一个「个人总资金账户」 */
  accounts: 'id',

  /** 分类：停用而非删除 */
  categories: 'id, type, group, sortOrder',

  /** 真实账单 */
  transactions: 'id, type, date, month, categoryId, accountId, sourcePlanId, [type+month]',

  /** 计划支出（占预算、不占资金） */
  plannedTransactions: 'id, status, plannedDate, month, categoryId, recurrenceId, [status+month]',

  /** 周期性账单规则（只生成 pending 计划） */
  recurrences: 'id, nextDate, categoryId',

  /** 月预算 / 周预算（同一张表，periodType 区分） */
  budgets: 'id, periodType, periodStart, month, [periodType+periodStart], [periodType+month]',

  /** 分类预算：月预算的子预算 */
  categoryBudgets: 'id, budgetId, month, categoryId, [budgetId+categoryId], [month+categoryId]',

  /** 预算调整审计 */
  budgetChangeLogs: 'id, budgetId, month, changedAt',

  /** 月度收入与智能推荐方案（id = YYYY-MM） */
  monthlyPlans: 'id, updatedAt',

  /** 储蓄目标 */
  savingsGoals: 'id, createdAt',

  /** 储蓄流水（存入 / 取出） */
  savingsRecords: 'id, goalId, date, month, type, monthClosingId, [goalId+date]',

  /** 固定储蓄计划 */
  savingsPlans: 'id, goalId, nextDate',

  /** v2 新增：固定储蓄计划生成的待确认存入（确认后才动余额） */
  savingsPending: 'id, status, dueDate, month, planId, goalId',

  /** 月底结余报告与转存记录（id = YYYY-MM，可重新查看） */
  monthClosings: 'id, month',

  /** 手动资金调整（必须填原因） */
  balanceAdjustments: 'id, date, month',

  /** 全局设置（单例 id='app'） */
  settings: 'id',

  /** 内部元信息：数据库标记、演示数据来源等 */
  meta: 'key',
} as const

export type TableName = keyof typeof TABLE_SCHEMA_V1

/**
 * v3 新增：本地快照（导入 / 清空 / 恢复前自动保存）。
 * 刻意**不放进 BACKUP_TABLES**：快照不随备份文件导出，导入和清空也不会删掉它，
 * 这样误导入、误清空之后还能从快照回滚。
 */
export const TABLE_SCHEMA_V3 = {
  backups: 'id, createdAt',
} as const

/** 需要在事务中成对写入的表组合，集中声明便于审查一致性 */
export const TRANSACTIONAL_GROUPS = {
  /** 计划支出确认：写真实账单 + 更新计划状态 */
  confirmPlanned: ['transactions', 'plannedTransactions'],
  /** 储蓄存取：写流水 + 更新目标余额 */
  savingsMovement: ['savingsRecords', 'savingsGoals'],
  /** 月底结余转存：写报告 + 写储蓄流水 + 更新目标余额 */
  monthClosing: ['monthClosings', 'savingsRecords', 'savingsGoals'],
  /** 周期账单推进：写待确认计划 + 推进规则 nextDate */
  recurrenceTick: ['plannedTransactions', 'recurrences'],
} as const
