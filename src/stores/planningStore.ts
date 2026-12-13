import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  cancelPlanned,
  confirmPlanned,
  createPlanned,
  listPlannedByMonth,
  listUpcomingPlans,
  openPlans,
  refreshOverduePlans,
  updatePlanned,
  type ConfirmOptions,
  type PlannedInput,
} from '@/services/plannedService'
import {
  createRecurrence,
  deleteRecurrence,
  generateDuePlans,
  listRecurrences,
  setRecurrenceEnabled,
  updateRecurrence,
  type RecurrenceInput,
} from '@/services/recurrenceService'
import { getMonthForecast } from '@/services/forecastService'
import { currentMonthKey } from '@/utils/date'
import type { MonthForecast, MonthKey, PlannedTransaction, Recurrence } from '@/types/models'

/**
 * 计划支出 / 周期账单 / 月底预测。
 * 每次 load 都会：生成到期的周期计划（幂等）→ 标记过期计划 → 重新读取，
 * 保证「打开应用就能看到该处理的计划」，且重复打开不会产生重复数据。
 */
export const usePlanningStore = defineStore('planning', () => {
  const month = ref<MonthKey>(currentMonthKey())
  const plans = ref<PlannedTransaction[]>([])
  const upcoming = ref<PlannedTransaction[]>([])
  const recurrences = ref<Recurrence[]>([])
  const forecast = ref<MonthForecast | null>(null)
  const loading = ref(false)
  const lastGenerated = ref(0)

  const openCount = computed(() => openPlans(plans.value).length)
  /** 待确认支出占用的预算（收入计划不占预算） */
  const pendingOccupiedCents = computed(() =>
    openPlans(plans.value)
      .filter((plan) => plan.type !== 'income')
      .reduce((sum, plan) => sum + plan.amountCents, 0),
  )
  /** 待确认收入合计 */
  const pendingIncomeCents = computed(() =>
    openPlans(plans.value)
      .filter((plan) => plan.type === 'income')
      .reduce((sum, plan) => sum + plan.amountCents, 0),
  )
  const overdueCount = computed(() => plans.value.filter((p) => p.status === 'overdue').length)

  async function load(targetMonth = month.value): Promise<void> {
    loading.value = true
    try {
      month.value = targetMonth
      lastGenerated.value = await generateDuePlans()
      await refreshOverduePlans()
      const [monthPlans, upcomingPlans, rules, monthForecast] = await Promise.all([
        listPlannedByMonth(targetMonth),
        listUpcomingPlans(5),
        listRecurrences(),
        getMonthForecast(targetMonth),
      ])
      plans.value = monthPlans
      upcoming.value = upcomingPlans
      recurrences.value = rules
      forecast.value = monthForecast
    } finally {
      loading.value = false
    }
  }

  async function reload(): Promise<void> {
    await load(month.value)
  }

  async function addPlan(input: PlannedInput): Promise<void> {
    await createPlanned(input)
    await reload()
  }

  async function editPlan(id: string, input: PlannedInput): Promise<void> {
    await updatePlanned(id, input)
    await reload()
  }

  async function cancelPlan(id: string): Promise<void> {
    await cancelPlanned(id)
    await reload()
  }

  async function confirmPlan(id: string, options: ConfirmOptions = {}): Promise<void> {
    await confirmPlanned(id, options)
    await reload()
  }

  async function addRecurrence(input: RecurrenceInput): Promise<void> {
    await createRecurrence(input)
    await generateDuePlans()
    await reload()
  }

  async function editRecurrence(id: string, input: RecurrenceInput): Promise<void> {
    await updateRecurrence(id, input)
    await reload()
  }

  async function toggleRecurrence(id: string, enabled: boolean): Promise<void> {
    await setRecurrenceEnabled(id, enabled)
    if (enabled) await generateDuePlans()
    await reload()
  }

  async function removeRecurrence(id: string): Promise<void> {
    await deleteRecurrence(id)
    await reload()
  }

  return {
    month,
    plans,
    upcoming,
    recurrences,
    forecast,
    loading,
    lastGenerated,
    openCount,
    pendingOccupiedCents,
    pendingIncomeCents,
    overdueCount,
    load,
    reload,
    addPlan,
    editPlan,
    cancelPlan,
    confirmPlan,
    addRecurrence,
    editRecurrence,
    toggleRecurrence,
    removeRecurrence,
  }
})
