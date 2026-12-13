import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  createTransaction,
  deleteTransaction,
  listRecentTransactions,
  listTransactionsByMonth,
  updateTransaction,
  type TransactionInput,
} from '@/services/transactionService'
import { getMonthIncomeCents, getMonthSpendingCents } from '@/services/budgetService'
import { currentMonthKey } from '@/utils/date'
import { sumCents } from '@/utils/money'
import type { MonthKey, Transaction } from '@/types/models'

/**
 * 账单列表状态。
 * 只缓存「当前查看月份」的列表，写入后重新查询，避免任何本地加减导致的漂移。
 */
export const useTransactionStore = defineStore('transactions', () => {
  const month = ref<MonthKey>(currentMonthKey())
  const items = ref<Transaction[]>([])
  const recent = ref<Transaction[]>([])
  const loading = ref(false)

  /** 页面汇总：真实收入 / 真实支出（含不计预算的） */
  const incomeCents = computed(() => sumCents(items.value.filter((t) => t.type === 'income').map((t) => t.amountCents)))
  const expenseCents = computed(() =>
    sumCents(items.value.filter((t) => t.type === 'expense').map((t) => t.amountCents)),
  )
  const netCents = computed(() => incomeCents.value - expenseCents.value)

  async function load(targetMonth = month.value): Promise<void> {
    loading.value = true
    try {
      month.value = targetMonth
      items.value = await listTransactionsByMonth(targetMonth)
    } finally {
      loading.value = false
    }
  }

  async function loadRecent(limit = 5): Promise<void> {
    recent.value = await listRecentTransactions(limit)
  }

  async function refresh(): Promise<void> {
    await Promise.all([load(month.value), loadRecent()])
  }

  /** 记账页需要区分「计入预算」的支出与全部支出，避免和首页口径混淆 */
  async function loadTotals(targetMonth = month.value): Promise<{ income: number; spending: number }> {
    const [income, spending] = await Promise.all([getMonthIncomeCents(targetMonth), getMonthSpendingCents(targetMonth)])
    return { income, spending }
  }

  async function create(input: TransactionInput): Promise<Transaction> {
    const record = await createTransaction(input)
    await refresh()
    return record
  }

  async function update(id: string, input: TransactionInput): Promise<Transaction> {
    const record = await updateTransaction(id, input)
    await refresh()
    return record
  }

  async function remove(id: string): Promise<void> {
    await deleteTransaction(id)
    await refresh()
  }

  return {
    month,
    items,
    recent,
    loading,
    incomeCents,
    expenseCents,
    netCents,
    load,
    loadRecent,
    loadTotals,
    refresh,
    create,
    update,
    remove,
  }
})
