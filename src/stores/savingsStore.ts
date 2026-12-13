import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  archiveSavingsGoal,
  confirmMonthClosing,
  confirmPendingDeposit,
  createSavingsGoal,
  createSavingsPlan,
  deleteSavingsPlan,
  depositToGoal,
  generateDueSavingsDeposits,
  getSavingsOverview,
  listGoals,
  listMonthClosings,
  listPendingDeposits,
  listSavingsPlans,
  listSavingsRecords,
  setSavingsPlanEnabled,
  skipPendingDeposit,
  updateSavingsGoal,
  updateSavingsPlan,
  withdrawFromGoal,
  type DepositOptions,
  type SavingsGoalInput,
  type SavingsPlanInput,
} from '@/services/savingsService'
import type {
  MonthClosing,
  MonthClosingAllocation,
  MonthKey,
  SavingsGoal,
  SavingsPendingDeposit,
  SavingsPlan,
  SavingsRecord,
} from '@/types/models'
import { currentMonthKey } from '@/utils/date'

/**
 * 储蓄状态。所有金额变动都通过 service 的事务完成，store 只负责触发与刷新。
 */
export const useSavingsStore = defineStore('savings', () => {
  const month = ref<MonthKey>(currentMonthKey())
  const goals = ref<SavingsGoal[]>([])
  const plans = ref<SavingsPlan[]>([])
  const pending = ref<SavingsPendingDeposit[]>([])
  const records = ref<SavingsRecord[]>([])
  const closings = ref<MonthClosing[]>([])
  const overview = ref<Awaited<ReturnType<typeof getSavingsOverview>> | null>(null)
  const loading = ref(false)

  const activeGoals = computed(() => goals.value.filter((g) => g.status !== 'archived'))
  const pendingTotalCents = computed(() => pending.value.reduce((sum, p) => sum + p.amountCents, 0))

  async function load(targetMonth = month.value): Promise<void> {
    loading.value = true
    try {
      month.value = targetMonth
      await generateDueSavingsDeposits()
      const [goalRows, overviewRow, recordRows, planRows, pendingRows, closingRows] = await Promise.all([
        listGoals(true),
        getSavingsOverview(targetMonth),
        listSavingsRecords({ limit: 12 }),
        listSavingsPlans(),
        listPendingDeposits(),
        listMonthClosings(),
      ])
      goals.value = goalRows
      overview.value = overviewRow
      records.value = recordRows
      plans.value = planRows
      pending.value = pendingRows
      closings.value = closingRows
    } finally {
      loading.value = false
    }
  }

  async function reload(): Promise<void> {
    await load(month.value)
  }

  async function addGoal(input: SavingsGoalInput): Promise<void> {
    await createSavingsGoal(input)
    await reload()
  }

  async function editGoal(id: string, input: SavingsGoalInput): Promise<void> {
    await updateSavingsGoal(id, input)
    await reload()
  }

  async function archiveGoal(id: string): Promise<void> {
    await archiveSavingsGoal(id)
    await reload()
  }

  async function deposit(goalId: string, amountCents: number, options: DepositOptions = {}): Promise<void> {
    await depositToGoal(goalId, amountCents, options)
    await reload()
  }

  async function withdraw(goalId: string, amountCents: number, note: string): Promise<void> {
    await withdrawFromGoal(goalId, amountCents, note)
    await reload()
  }

  async function addPlan(input: SavingsPlanInput): Promise<void> {
    await createSavingsPlan(input)
    await generateDueSavingsDeposits()
    await reload()
  }

  async function editPlan(id: string, input: SavingsPlanInput): Promise<void> {
    await updateSavingsPlan(id, input)
    await reload()
  }

  async function togglePlan(id: string, enabled: boolean): Promise<void> {
    await setSavingsPlanEnabled(id, enabled)
    if (enabled) await generateDueSavingsDeposits()
    await reload()
  }

  async function removePlan(id: string): Promise<void> {
    await deleteSavingsPlan(id)
    await reload()
  }

  async function confirmPending(id: string, amountCents?: number): Promise<void> {
    await confirmPendingDeposit(id, amountCents ? { amountCents } : {})
    await reload()
  }

  async function skipPending(id: string): Promise<void> {
    await skipPendingDeposit(id)
    await reload()
  }

  async function confirmClosing(monthKey: MonthKey, allocations: MonthClosingAllocation[]): Promise<MonthClosing> {
    const closing = await confirmMonthClosing(monthKey, allocations)
    await reload()
    return closing
  }

  return {
    month,
    goals,
    plans,
    pending,
    records,
    closings,
    overview,
    loading,
    activeGoals,
    pendingTotalCents,
    load,
    reload,
    addGoal,
    editGoal,
    archiveGoal,
    deposit,
    withdraw,
    addPlan,
    editPlan,
    togglePlan,
    removePlan,
    confirmPending,
    skipPending,
    confirmClosing,
  }
})
