import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { useSettingsStore } from './settingsStore'
import {
  autoDistributeWeeks,
  copyBudgetFromPreviousMonth,
  getCategoryProgressList,
  getCategorySpendingMap,
  getDashboardOverview,
  getMonthlyBudget,
  getWeekProgress,
  listCategoryBudgets,
  listWeeksOfMonth,
  setCategoryBudget,
  setMonthlyBudget,
  setWeeklyBudget,
  type DashboardOverview,
} from '@/services/budgetService'
import { addMonths, currentMonthKey, todayKey, weekRangeOf } from '@/utils/date'
import type {
  Budget,
  CategoryBudget,
  CategoryBudgetProgress,
  MonthKey,
  WeekBudgetProgress,
} from '@/types/models'

export interface WeekRow {
  periodStart: string
  periodEnd: string
  clippedStart: string
  clippedEnd: string
  daysInMonth: number
  budget: Budget | null
}

/**
 * 预算与首页聚合状态。所有数字来自 service，store 只负责编排与刷新。
 */
export const useBudgetStore = defineStore('budget', () => {
  const settingsStore = useSettingsStore()

  const month = ref<MonthKey>('')
  const monthly = ref<Budget | null>(null)
  const weeks = ref<WeekRow[]>([])
  const categoryBudgets = ref<CategoryBudget[]>([])
  const categoryProgress = ref<CategoryBudgetProgress[]>([])
  const overview = ref<DashboardOverview | null>(null)
  const currentWeek = ref<WeekBudgetProgress | null>(null)
  /** 本月每个分类的实际支出（含未设预算的分类），用于分类预算页 */
  const spendingMap = ref<Record<string, number>>({})
  const loading = ref(false)

  const thresholds = computed(() => settingsStore.settings.thresholds)
  const weekStart = computed(() => settingsStore.settings.weekStart)
  const categoryBudgetTotal = computed(() =>
    categoryBudgets.value.reduce((sum, row) => sum + row.amountCents, 0),
  )
  const hasMonthlyBudget = computed(() => (monthly.value?.totalAmountCents ?? 0) > 0)

  async function load(targetMonth: MonthKey): Promise<void> {
    loading.value = true
    try {
      month.value = targetMonth
      const { periodStart, periodEnd } = weekRangeOf(todayKey(), weekStart.value)
      const [monthlyRow, weekRows, catRows, progress, overviewRow, weekRow, spending] = await Promise.all([
        getMonthlyBudget(targetMonth),
        listWeeksOfMonth(targetMonth, weekStart.value),
        listCategoryBudgets(targetMonth),
        getCategoryProgressList(targetMonth, thresholds.value),
        getDashboardOverview(targetMonth),
        getWeekProgress(periodStart, periodEnd),
        getCategorySpendingMap(targetMonth),
      ])
      monthly.value = monthlyRow
      weeks.value = weekRows
      categoryBudgets.value = catRows
      categoryProgress.value = progress
      overview.value = overviewRow
      currentWeek.value = weekRow
      spendingMap.value = spending
    } finally {
      loading.value = false
    }
  }

  async function saveMonthlyBudget(amountCents: number): Promise<void> {
    await setMonthlyBudget(month.value, amountCents, weekStart.value)
    await load(month.value)
  }

  async function saveWeeklyBudget(periodStart: string, amountCents: number): Promise<void> {
    await setWeeklyBudget(month.value, periodStart, amountCents)
    await load(month.value)
  }

  async function redistributeWeeks(): Promise<void> {
    await autoDistributeWeeks(month.value, weekStart.value)
    await load(month.value)
  }

  async function saveCategoryBudget(categoryId: string, amountCents: number): Promise<void> {
    await setCategoryBudget(month.value, categoryId, amountCents)
    await load(month.value)
  }

  async function copyPreviousMonthBudget(): Promise<void> {
    const previous = addMonths(month.value, -1)
    await copyBudgetFromPreviousMonth(month.value, previous, weekStart.value)
    await load(month.value)
  }

  /** 切换到上/下个月，返回新的月份 */
  async function shiftMonth(delta: number): Promise<void> {
    await load(addMonths(month.value || currentMonthKey(), delta))
  }

  async function refresh(): Promise<void> {
    if (month.value) await load(month.value)
  }

  return {
    month,
    monthly,
    weeks,
    categoryBudgets,
    categoryProgress,
    overview,
    currentWeek,
    spendingMap,
    loading,
    thresholds,
    weekStart,
    categoryBudgetTotal,
    hasMonthlyBudget,
    load,
    saveMonthlyBudget,
    saveWeeklyBudget,
    redistributeWeeks,
    saveCategoryBudget,
    copyPreviousMonthBudget,
    shiftMonth,
    refresh,
  }
})
