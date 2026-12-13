import Dexie, { type Table } from 'dexie'
import { DB_NAME, TABLE_SCHEMA_V1, TABLE_SCHEMA_V3 } from './schema'
import type {
  Account,
  AppSettings,
  BackupSnapshot,
  BalanceAdjustment,
  Budget,
  BudgetChangeLog,
  Category,
  CategoryBudget,
  MetaRecord,
  MonthClosing,
  MonthlyPlan,
  PlannedTransaction,
  Recurrence,
  SavingsGoal,
  SavingsPendingDeposit,
  SavingsPlan,
  SavingsRecord,
  Transaction,
} from '@/types/models'

/**
 * 数据库入口。所有写操作都通过 db.transaction() 包在事务里，
 * 由各 service 负责，UI 不直接调用 db。
 */
export class MoneyFlowDB extends Dexie {
  accounts!: Table<Account, string>
  categories!: Table<Category, string>
  transactions!: Table<Transaction, string>
  plannedTransactions!: Table<PlannedTransaction, string>
  recurrences!: Table<Recurrence, string>
  budgets!: Table<Budget, string>
  categoryBudgets!: Table<CategoryBudget, string>
  budgetChangeLogs!: Table<BudgetChangeLog, string>
  monthlyPlans!: Table<MonthlyPlan, string>
  savingsGoals!: Table<SavingsGoal, string>
  savingsRecords!: Table<SavingsRecord, string>
  savingsPlans!: Table<SavingsPlan, string>
  savingsPending!: Table<SavingsPendingDeposit, string>
  monthClosings!: Table<MonthClosing, string>
  balanceAdjustments!: Table<BalanceAdjustment, string>
  settings!: Table<AppSettings, string>
  meta!: Table<MetaRecord, string>
  backups!: Table<BackupSnapshot, string>

  constructor() {
    super(DB_NAME)
    this.version(1).stores({ ...TABLE_SCHEMA_V1 })
    // v2：新增 savingsPending（固定储蓄计划的待确认存入），老数据原地升级，无需迁移
    this.version(2).stores({ savingsPending: 'id, status, dueDate, month, planId, goalId' })
    // v3：新增 backups（本地快照），纯新增表，老数据不受影响
    this.version(3).stores({ ...TABLE_SCHEMA_V3 })
    // v4：计划与周期规则支持收入类型；老数据一律按支出处理
    this.version(4).upgrade(async (tx) => {
      await tx
        .table('plannedTransactions')
        .toCollection()
        .modify((plan: { type?: string }) => {
          plan.type = plan.type ?? 'expense'
        })
      await tx
        .table('recurrences')
        .toCollection()
        .modify((rule: { type?: string }) => {
          rule.type = rule.type ?? 'expense'
        })
    })
  }
}

export const db = new MoneyFlowDB()

/** 仅供测试 / 调试使用，生产环境不要调用 */
export async function resetDatabase(): Promise<void> {
  await db.delete()
  await db.open()
}
