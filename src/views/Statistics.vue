<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import * as echarts from 'echarts/core'
import { BarChart, LineChart, PieChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import MonthSwitcher from '@/components/MonthSwitcher.vue'
import EmptyState from '@/components/EmptyState.vue'
import CategoryIcon from '@/components/CategoryIcon.vue'
import { useSettingsStore } from '@/stores/settingsStore'
import { useUiStore } from '@/stores/uiStore'
import {
  buildAnalysisLines,
  getCategoryStats,
  getDailySeries,
  getMonthComparison,
  getMonthlySeries,
  getPeriodSummary,
  getTopExpenses,
  getWeeklySeries,
  getYearlyOverview,
  type CategoryStat,
  type MonthComparison,
  type PeriodSummary,
  type TopExpenseItem,
  type TrendPoint,
  type YearlyOverview,
} from '@/services/analyticsService'
import {
  getFinancialDiagnostics,
  type DetectedSubscription,
  type FinancialDiagnostics,
} from '@/services/intelligenceService'
import { createRecurrence } from '@/services/recurrenceService'
import { currentMonthKey, formatFriendlyDate, todayKey } from '@/utils/date'
import { formatCents, percent } from '@/utils/money'
import type { MonthKey } from '@/types/models'

echarts.use([PieChart, BarChart, LineChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer])

type TrendMode = 'daily' | 'weekly' | 'monthly'
type PieType = 'expense' | 'income'
type ReportScope = 'month' | 'year'

const router = useRouter()
const settingsStore = useSettingsStore()
const uiStore = useUiStore()
const symbol = computed(() => settingsStore.currencySymbol)

const reportScope = ref<ReportScope>('month')
const month = ref<MonthKey>(currentMonthKey())
const year = ref<number>(Number(currentMonthKey().slice(0, 4)))
const trendMode = ref<TrendMode>('daily')
const pieType = ref<PieType>('expense')
const ready = ref(false)
const loadError = ref<string | null>(null)

const summary = ref<PeriodSummary | null>(null)
const expenseStats = ref<CategoryStat[]>([])
const incomeStats = ref<CategoryStat[]>([])
const topExpenses = ref<TopExpenseItem[]>([])
const comparison = ref<MonthComparison | null>(null)
const analysis = ref<string[]>([])
const diagnostics = ref<FinancialDiagnostics | null>(null)
const trend = ref<TrendPoint[]>([])
const yearly = ref<YearlyOverview | null>(null)
const selectedCategoryId = ref<string | null>(null)
const convertingSubKey = ref<string | null>(null)

async function convertSubscriptionToRecurrence(sub: DetectedSubscription): Promise<void> {
  if (convertingSubKey.value) return
  convertingSubKey.value = sub.key
  try {
    await createRecurrence({
      name: sub.name.slice(0, 16),
      type: 'expense',
      frequency: 'monthly',
      interval: 1,
      startDate: todayKey(),
      dayOfMonth: sub.typicalDay,
      amountCents: sub.amountCents,
      categoryId: sub.categoryId,
      note: sub.name,
    })
    uiStore.bumpDataVersion()
    uiStore.showToast(`已将「${sub.name}」设为每月 ${sub.typicalDay} 日周期账单`)
    await load()
  } catch (error) {
    uiStore.showToast(error instanceof Error ? error.message : String(error), { tone: 'danger' })
  } finally {
    convertingSubKey.value = null
  }
}

const pieEl = ref<HTMLDivElement | null>(null)
const trendEl = ref<HTMLDivElement | null>(null)
const yearChartEl = ref<HTMLDivElement | null>(null)
let pieChart: echarts.ECharts | null = null
let trendChart: echarts.ECharts | null = null
let yearChart: echarts.ECharts | null = null

const activeStats = computed(() => (pieType.value === 'expense' ? expenseStats.value : incomeStats.value))
const activeTotalCents = computed(() =>
  pieType.value === 'expense' ? summary.value?.expenseCents ?? 0 : summary.value?.incomeCents ?? 0,
)
const selectedCategory = computed(
  () => activeStats.value.find((item) => item.categoryId === selectedCategoryId.value) ?? null,
)
const hasPieData = computed(() => activeTotalCents.value > 0 && activeStats.value.length > 0)
const maxYearlyMonthExpense = computed(() =>
  Math.max(...(yearly.value?.months.map((m) => m.expenseCents) ?? [0]), 1),
)

const palette = ['#5E8C72', '#9BB8A7', '#6E8EA8', '#CF9342', '#9B8AB8', '#D46962', '#7BA6B3', '#9AA39D']

function fmt(cents: number): string {
  return uiStore.privacyHidden ? `${symbol.value}••••` : formatCents(cents, { symbol: symbol.value })
}

/** 读取当前 CSS 令牌颜色，确保深浅色模式图表都清晰和谐 */
function chartThemeColors() {
  const styles = getComputedStyle(document.documentElement)
  const get = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback
  return {
    divider: get('--color-divider', '#e6eae5'),
    muted: get('--color-text-muted', '#768079'),
    text: get('--color-text', '#252c28'),
    card: get('--color-card', '#ffffff'),
    primary: get('--color-primary', '#5e8c72'),
    warning: get('--color-warning', '#cf9342'),
    danger: get('--color-danger', '#d46962'),
  }
}

function formatAxis(cents: number): string {
  const yuan = cents / 100
  if (Math.abs(yuan) >= 10000) return `${(yuan / 10000).toFixed(1)}万`
  if (Math.abs(yuan) >= 1000) return `${(yuan / 1000).toFixed(1)}k`
  return String(Math.round(yuan))
}

function deltaChip(curr: number, prev: number): { text: string; tone: 'up' | 'down' | 'flat' } | null {
  if (prev <= 0 && curr <= 0) return null
  if (prev <= 0) return { text: '新增', tone: 'up' }
  const diff = curr - prev
  if (diff === 0) return { text: '持平', tone: 'flat' }
  const ratio = Math.round((Math.abs(diff) / prev) * 1000) / 10
  return { text: `${diff > 0 ? '+' : '-'}${ratio}%`, tone: diff > 0 ? 'up' : 'down' }
}

function renderPie(): void {
  if (!pieEl.value) {
    pieChart?.dispose()
    pieChart = null
    return
  }
  if (!pieChart) pieChart = echarts.init(pieEl.value)
  else pieChart.resize()

  const theme = chartThemeColors()
  const top = activeStats.value.slice(0, 6)
  const rest = activeStats.value.slice(6)
  const data = [
    ...top.map((item, index) => ({
      name: item.name,
      value: item.totalCents,
      itemStyle: { color: item.color || palette[index % palette.length] },
      categoryId: item.categoryId,
    })),
  ]
  if (rest.length) {
    data.push({
      name: '其他分类',
      value: rest.reduce((sum, item) => sum + item.totalCents, 0),
      itemStyle: { color: theme.muted },
      categoryId: '',
    })
  }

  pieChart.setOption(
    {
      tooltip: {
        trigger: 'item',
        backgroundColor: theme.card,
        borderColor: theme.divider,
        textStyle: { color: theme.text },
        valueFormatter: (value: unknown) => formatCents(Number(value), { symbol: symbol.value }),
      },
      series: [
        {
          type: 'pie',
          radius: ['54%', '78%'],
          avoidLabelOverlap: true,
          itemStyle: { borderColor: theme.card, borderWidth: 2, borderRadius: 4 },
          label: { show: false },
          data,
        },
      ],
    },
    true,
  )
  pieChart.off('click')
  pieChart.on('click', (params) => {
    const categoryId = (params.data as { categoryId?: string } | undefined)?.categoryId
    if (categoryId) selectedCategoryId.value = categoryId
  })
}

function trendOption(points: TrendPoint[], mode: TrendMode): echarts.EChartsCoreOption {
  const theme = chartThemeColors()
  const labels = points.map((p) => p.label)
  const isMonthly = mode === 'monthly'

  const series: echarts.EChartsCoreOption[] = [
    {
      name: '支出',
      type: isMonthly ? 'line' : 'bar',
      data: points.map((p) => p.expenseCents),
      itemStyle: { color: isMonthly ? theme.danger : theme.primary, borderRadius: [5, 5, 0, 0] },
      lineStyle: isMonthly ? { width: 2.5 } : undefined,
      barMaxWidth: 18,
      smooth: true,
      areaStyle: isMonthly ? { opacity: 0.1 } : undefined,
    },
  ]

  if (isMonthly) {
    series.unshift({
      name: '收入',
      type: 'line',
      data: points.map((p) => p.incomeCents),
      itemStyle: { color: theme.primary },
      lineStyle: { width: 2.5 },
      smooth: true,
      areaStyle: { opacity: 0.12 },
    })
  }

  return {
    tooltip: {
      trigger: 'axis',
      backgroundColor: theme.card,
      borderColor: theme.divider,
      textStyle: { color: theme.text },
      valueFormatter: (value: unknown) => formatCents(Number(value), { symbol: symbol.value }),
    },
    legend: isMonthly
      ? {
          top: 0,
          right: 4,
          textStyle: { color: theme.muted, fontSize: 11 },
          itemWidth: 12,
          itemHeight: 8,
        }
      : undefined,
    grid: { left: 8, right: 8, top: isMonthly ? 28 : 16, bottom: 4, containLabel: true },
    xAxis: {
      type: 'category',
      data: labels,
      axisLine: { lineStyle: { color: theme.divider } },
      axisLabel: { color: theme.muted, fontSize: 10, interval: mode === 'daily' ? 4 : 0 },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: theme.divider } },
      axisLabel: { color: theme.muted, formatter: (value: number) => formatAxis(value) },
    },
    series,
  }
}

function renderTrend(): void {
  if (!trendEl.value) {
    trendChart?.dispose()
    trendChart = null
    return
  }
  if (!trendChart) trendChart = echarts.init(trendEl.value)
  else trendChart.resize()
  trendChart.setOption(trendOption(trend.value, trendMode.value), true)
}

function renderYearChart(): void {
  if (!yearChartEl.value || !yearly.value) {
    yearChart?.dispose()
    yearChart = null
    return
  }
  if (!yearChart) yearChart = echarts.init(yearChartEl.value)
  else yearChart.resize()
  const theme = chartThemeColors()
  yearChart.setOption(
    {
      tooltip: {
        trigger: 'axis',
        backgroundColor: theme.card,
        borderColor: theme.divider,
        textStyle: { color: theme.text },
        valueFormatter: (value: unknown) => formatCents(Number(value), { symbol: symbol.value }),
      },
      legend: {
        top: 0,
        right: 4,
        textStyle: { color: theme.muted, fontSize: 11 },
        itemWidth: 12,
        itemHeight: 8,
      },
      grid: { left: 8, right: 8, top: 28, bottom: 4, containLabel: true },
      xAxis: {
        type: 'category',
        data: yearly.value.months.map((m) => m.label),
        axisLine: { lineStyle: { color: theme.divider } },
        axisLabel: { color: theme.muted, fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: theme.divider } },
        axisLabel: { color: theme.muted, formatter: (value: number) => formatAxis(value) },
      },
      series: [
        {
          name: '收入',
          type: 'bar',
          data: yearly.value.months.map((m) => m.incomeCents),
          itemStyle: { color: theme.primary, borderRadius: [4, 4, 0, 0] },
          barMaxWidth: 14,
        },
        {
          name: '支出',
          type: 'bar',
          data: yearly.value.months.map((m) => m.expenseCents),
          itemStyle: { color: theme.danger, borderRadius: [4, 4, 0, 0] },
          barMaxWidth: 14,
        },
      ],
    },
    true,
  )
}

function renderAllCharts(): void {
  if (reportScope.value === 'year') {
    pieChart?.dispose()
    trendChart?.dispose()
    pieChart = null
    trendChart = null
    renderYearChart()
  } else {
    yearChart?.dispose()
    yearChart = null
    renderPie()
    renderTrend()
  }
}

async function loadTrend(): Promise<void> {
  if (trendMode.value === 'daily') trend.value = await getDailySeries(month.value)
  else if (trendMode.value === 'weekly') trend.value = await getWeeklySeries(month.value, settingsStore.settings.weekStart)
  else trend.value = await getMonthlySeries(month.value, 6)
  await nextTick()
  renderTrend()
}

function syncSelectedCategory(): void {
  const list = activeStats.value
  if (selectedCategoryId.value && list.some((s) => s.categoryId === selectedCategoryId.value)) return
  selectedCategoryId.value = list[0]?.categoryId ?? null
}

async function load(): Promise<void> {
  loadError.value = null
  ready.value = false
  try {
    if (settingsStore.categories.length === 0) await settingsStore.reload()
    const [summaryRow, expRow, incRow, topRow, comparisonRow, analysisRows, diagRow] = await Promise.all([
      getPeriodSummary(month.value),
      getCategoryStats(month.value, 'expense'),
      getCategoryStats(month.value, 'income'),
      getTopExpenses(month.value, 5),
      getMonthComparison(month.value),
      buildAnalysisLines(month.value, symbol.value),
      getFinancialDiagnostics(month.value),
    ])
    summary.value = summaryRow
    expenseStats.value = expRow
    incomeStats.value = incRow
    topExpenses.value = topRow
    comparison.value = comparisonRow
    analysis.value = analysisRows
    diagnostics.value = diagRow
    syncSelectedCategory()
    await loadTrend()
    await nextTick()
    renderAllCharts()
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : String(error)
  } finally {
    ready.value = true
  }
}

function jumpToCategoryBills(categoryId: string): void {
  void router.push({ path: '/transactions', query: { category: categoryId } })
}

async function shiftMonth(delta: number): Promise<void> {
  const [y, m] = month.value.split('-').map(Number)
  const date = new Date(y, m - 1 + delta, 1)
  month.value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
  await load()
}

async function resetMonth(): Promise<void> {
  month.value = currentMonthKey()
  await load()
}

async function loadYear(): Promise<void> {
  loadError.value = null
  ready.value = false
  try {
    if (settingsStore.categories.length === 0) await settingsStore.reload()
    yearly.value = await getYearlyOverview(year.value)
    await nextTick()
    renderAllCharts()
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : String(error)
  } finally {
    ready.value = true
  }
}

async function openMonthFromYear(targetMonth: MonthKey): Promise<void> {
  month.value = targetMonth
  reportScope.value = 'month'
  await load()
}

async function shiftYear(delta: number): Promise<void> {
  year.value += delta
  await loadYear()
}

function onResize(): void {
  pieChart?.resize()
  trendChart?.resize()
  yearChart?.resize()
}

watch(trendMode, () => {
  if (reportScope.value === 'month') void loadTrend()
})

watch(reportScope, async (scope) => {
  if (scope === 'year') {
    year.value = Number(month.value.slice(0, 4))
    await loadYear()
  } else {
    await load()
  }
})

watch(pieType, async () => {
  syncSelectedCategory()
  await nextTick()
  renderPie()
})

watch(
  () => settingsStore.settings.theme,
  async () => {
    await nextTick()
    renderAllCharts()
  },
)

watch(
  () => uiStore.dataVersion,
  () => {
    if (reportScope.value === 'year') void loadYear()
    else void load()
  },
)

onMounted(async () => {
  await load()
  window.addEventListener('resize', onResize)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  pieChart?.dispose()
  trendChart?.dispose()
  yearChart?.dispose()
  pieChart = null
  trendChart = null
  yearChart = null
})
</script>

<template>
  <section class="page" :data-ready="ready">
    <header class="page-header">
      <h1 class="page-title">统计</h1>
      <div class="header-controls">
        <div class="segmented" role="group" aria-label="统计维度">
          <button :class="{ active: reportScope === 'month' }" @click="reportScope = 'month'">按月</button>
          <button :class="{ active: reportScope === 'year' }" @click="reportScope = 'year'">年度</button>
        </div>
        <MonthSwitcher v-if="reportScope === 'month'" :month="month" @change="shiftMonth" @reset="resetMonth" />
        <div v-else class="year-switcher">
          <button type="button" class="icon-btn" aria-label="上一年" @click="shiftYear(-1)">‹</button>
          <span class="year-switcher__label">{{ year }}年</span>
          <button type="button" class="icon-btn" aria-label="下一年" @click="shiftYear(1)">›</button>
        </div>
      </div>
    </header>

    <p v-if="loadError" class="flash-error">{{ loadError }}</p>

    <template v-if="reportScope === 'month'">
    <div class="stats-hero summary-card">
      <div>
        <span class="stats-hero__label">总收入</span>
        <p class="money stats-hero__inc">+{{ fmt(summary?.incomeCents ?? 0) }}</p>
      </div>
      <div>
        <span class="stats-hero__label">总支出</span>
        <p class="money">-{{ fmt(summary?.expenseCents ?? 0) }}</p>
      </div>
      <div>
        <span class="stats-hero__label">储蓄转入</span>
        <p class="money">{{ fmt(summary?.savingsDepositCents ?? 0) }}</p>
      </div>
      <div>
        <span class="stats-hero__label">储蓄取出</span>
        <p class="money">{{ fmt(summary?.savingsWithdrawalCents ?? 0) }}</p>
      </div>
      <div>
        <span class="stats-hero__label">净现金流</span>
        <p class="money" :class="{ 'stats-hero__neg': (summary?.netCashFlowCents ?? 0) < 0 }">
          {{ fmt(summary?.netCashFlowCents ?? 0) }}
        </p>
      </div>
    </div>

    <!-- 智能财务诊断全景：健康评分 + 消费节奏 + 账户支出分布 + 异常与订阅雷达 -->
    <div v-if="diagnostics" class="card diag-card">
      <div class="diag-top">
        <div class="score-ring" :class="`score-ring--${diagnostics.health.tone}`">
          <strong class="money">{{ diagnostics.health.score }}</strong>
          <span>{{ diagnostics.health.grade }}</span>
        </div>
        <div class="diag-head-main">
          <div class="row row--between">
            <h2 class="section-title" style="margin: 0">智能财务诊断</h2>
            <span v-if="diagnostics.health.runwayDays !== null" class="muted text-small">
              安全垫约 {{ diagnostics.health.runwayDays }} 天
            </span>
          </div>
          <p class="diag-summary">{{ diagnostics.health.summary }}</p>
          <p class="muted text-small">
            消费节奏：{{ diagnostics.rhythm.ratioText }}
            <template v-if="diagnostics.rhythm.weekdayAvgCents > 0 && diagnostics.rhythm.weekendAvgCents > 0">
              （工作日均 {{ fmt(diagnostics.rhythm.weekdayAvgCents) }} / 周末均 {{ fmt(diagnostics.rhythm.weekendAvgCents) }}）
            </template>
          </p>
        </div>
      </div>

      <div v-if="diagnostics.accountShares.length > 1" class="diag-sec">
        <span class="diag-sec__title">多账户支出占比</span>
        <div class="acc-share-list">
          <div v-for="acc in diagnostics.accountShares" :key="acc.accountId" class="acc-share-row">
            <span class="acc-dot" :style="{ background: acc.color }" />
            <span class="acc-share-name">{{ acc.name }}</span>
            <div class="acc-share-track">
              <div class="acc-share-fill" :style="{ width: `${Math.max(acc.sharePercent, 4)}%`, background: acc.color }" />
            </div>
            <span class="muted text-small" style="width: 36px; text-align: right">{{ acc.sharePercent }}%</span>
            <strong class="money text-small">{{ fmt(acc.amountCents) }}</strong>
          </div>
        </div>
      </div>

      <div v-if="diagnostics.anomalies.length" class="diag-sec">
        <span class="diag-sec__title">异常大额消费提醒</span>
        <ul class="diag-alerts">
          <li v-for="item in diagnostics.anomalies" :key="item.transactionId" class="diag-alert-row">
            <span>
              <strong>{{ item.title }}</strong>（{{ item.categoryName }}）
              <span class="muted text-small">高于常规均值 {{ item.ratio }} 倍</span>
            </span>
            <strong class="money text-danger">-{{ fmt(item.amountCents) }}</strong>
          </li>
        </ul>
      </div>

      <div v-if="diagnostics.subscriptions.length" class="diag-sec">
        <span class="diag-sec__title">发现疑似每月固定订阅（一键转周期账单）</span>
        <ul class="diag-subs">
          <li v-for="sub in diagnostics.subscriptions" :key="sub.key" class="diag-sub-row">
            <div class="diag-sub-main">
              <strong>{{ sub.name }}</strong>
              <span class="muted text-small">
                连续 {{ sub.monthsCount }} 个月 · 每月 {{ sub.typicalDay }} 日约 {{ fmt(sub.amountCents) }}
              </span>
            </div>
            <button
              type="button"
              class="btn btn--soft btn--sm"
              :disabled="convertingSubKey === sub.key"
              @click="convertSubscriptionToRecurrence(sub)"
            >
              {{ convertingSubKey === sub.key ? '添加中…' : '设为周期' }}
            </button>
          </li>
        </ul>
      </div>
    </div>

    <div class="bento-grid stats-grid">
      <div class="bento-col">
        <!-- 分类占比（支出 / 收入切换） -->
        <div class="card chart-card">
          <div class="row row--between">
            <h2 class="section-title">分类占比</h2>
            <div class="segmented" role="group" aria-label="占比类型">
              <button :class="{ active: pieType === 'expense' }" @click="pieType = 'expense'">支出</button>
              <button :class="{ active: pieType === 'income' }" @click="pieType = 'income'">收入</button>
            </div>
          </div>

          <template v-if="hasPieData">
            <div ref="pieEl" class="chart chart--pie" />
            <div class="legend-list">
              <button
                v-for="item in activeStats.slice(0, 6)"
                :key="item.categoryId"
                type="button"
                class="legend-row"
                :class="{ active: selectedCategoryId === item.categoryId }"
                @click="selectedCategoryId = item.categoryId"
              >
                <CategoryIcon :icon="item.icon" :color="item.color" :size="22" />
                <span class="legend-row__name">{{ item.name }}</span>
                <span class="legend-row__pct muted">{{ percent(item.totalCents, activeTotalCents) }}%</span>
                <span class="money">{{ fmt(item.totalCents) }}</span>
              </button>
            </div>
          </template>
          <EmptyState
            v-else
            :title="pieType === 'expense' ? '本月还没有支出' : '本月还没有收入'"
            :description="pieType === 'expense' ? '记一笔支出后，这里会显示分类占比和消费明细。' : '记一笔收入后，这里会显示收入构成。'"
          >
            <button
              type="button"
              class="btn btn--soft btn--sm"
              @click="uiStore.openQuickRecord({ type: pieType })"
            >
              记一笔
            </button>
          </EmptyState>

          <div v-if="selectedCategory" class="category-detail">
            <div class="row row--between">
              <span class="category-detail__name">{{ selectedCategory.name }}明细 · {{ selectedCategory.count }} 笔</span>
              <button
                type="button"
                class="link-btn"
                @click="jumpToCategoryBills(selectedCategory.categoryId)"
              >
                查看账单 →
              </button>
            </div>
            <dl class="detail-grid">
              <div>
                <dt>{{ pieType === 'expense' ? '总支出' : '总收入' }}</dt>
                <dd class="money">{{ fmt(selectedCategory.totalCents) }}</dd>
              </div>
              <div v-if="pieType === 'expense'">
                <dt>分类预算</dt>
                <dd class="money">
                  {{ selectedCategory.budgetCents > 0 ? fmt(selectedCategory.budgetCents) : '未设置' }}
                </dd>
              </div>
              <div v-if="pieType === 'expense'">
                <dt>预算剩余</dt>
                <dd
                  class="money"
                  :class="{ 'text-danger': selectedCategory.budgetCents > 0 && selectedCategory.remainingCents < 0 }"
                >
                  {{ selectedCategory.budgetCents > 0 ? fmt(selectedCategory.remainingCents) : '—' }}
                </dd>
              </div>
              <div>
                <dt>单笔平均</dt>
                <dd class="money">{{ fmt(selectedCategory.averageCents) }}</dd>
              </div>
            </dl>
          </div>
        </div>

        <!-- 本月大额支出 TOP 5（有支出时显示，不占空白） -->
        <div v-if="topExpenses.length" class="card">
          <div class="row row--between">
            <h2 class="section-title">大额支出</h2>
            <span class="muted text-small">TOP {{ topExpenses.length }}</span>
          </div>
          <ul class="top-list">
            <li v-for="(item, idx) in topExpenses" :key="item.id" class="top-row">
              <span class="top-rank" :class="{ 'top-rank--gold': idx === 0 }">{{ idx + 1 }}</span>
              <CategoryIcon :icon="item.icon" :color="item.color" :size="30" />
              <div class="top-main">
                <span class="top-title">{{ item.note || item.categoryName }}</span>
                <span class="muted text-small">{{ formatFriendlyDate(item.date) }} · {{ item.categoryName }}</span>
              </div>
              <span class="money top-amount">-{{ fmt(item.amountCents) }}</span>
            </li>
          </ul>
        </div>
      </div>

      <div class="bento-col">
        <!-- 消费趋势（近 6 月含收支双曲线） -->
        <div class="card chart-card">
          <div class="row row--between">
            <h2 class="section-title">收支趋势</h2>
            <div class="segmented" role="group" aria-label="趋势粒度">
              <button :class="{ active: trendMode === 'daily' }" @click="trendMode = 'daily'">每日</button>
              <button :class="{ active: trendMode === 'weekly' }" @click="trendMode = 'weekly'">每周</button>
              <button :class="{ active: trendMode === 'monthly' }" @click="trendMode = 'monthly'">近 6 月</button>
            </div>
          </div>
          <div ref="trendEl" class="chart chart--trend" />
        </div>

        <!-- 与上月对比（带涨跌幅度胶囊） -->
        <div class="card">
          <h2 class="section-title">与上月对比</h2>
          <ul class="compare-list">
            <li>
              <span>总支出</span>
              <span class="money">{{ fmt(comparison?.current.expenseCents ?? 0) }}</span>
              <span class="compare-prev">
                <span
                  v-if="deltaChip(comparison?.current.expenseCents ?? 0, comparison?.previous.expenseCents ?? 0)"
                  class="delta-chip"
                  :class="`delta-chip--${deltaChip(comparison?.current.expenseCents ?? 0, comparison?.previous.expenseCents ?? 0)?.tone}`"
                >
                  {{ deltaChip(comparison?.current.expenseCents ?? 0, comparison?.previous.expenseCents ?? 0)?.text }}
                </span>
                <span class="muted text-small">上月 {{ fmt(comparison?.previous.expenseCents ?? 0) }}</span>
              </span>
            </li>
            <li>
              <span>总收入</span>
              <span class="money">{{ fmt(comparison?.current.incomeCents ?? 0) }}</span>
              <span class="compare-prev">
                <span class="muted text-small">上月 {{ fmt(comparison?.previous.incomeCents ?? 0) }}</span>
              </span>
            </li>
            <li>
              <span>生活消费</span>
              <span class="money">{{ fmt(comparison?.current.livingCents ?? 0) }}</span>
              <span class="compare-prev">
                <span class="muted text-small">上月 {{ fmt(comparison?.previous.livingCents ?? 0) }}</span>
              </span>
            </li>
            <li>
              <span>娱乐消费</span>
              <span class="money">{{ fmt(comparison?.current.entertainmentCents ?? 0) }}</span>
              <span class="compare-prev">
                <span class="muted text-small">上月 {{ fmt(comparison?.previous.entertainmentCents ?? 0) }}</span>
              </span>
            </li>
            <li>
              <span>储蓄金额</span>
              <span class="money">{{ fmt(comparison?.current.savingsDepositCents ?? 0) }}</span>
              <span class="compare-prev">
                <span class="muted text-small">上月 {{ fmt(comparison?.previous.savingsDepositCents ?? 0) }}</span>
              </span>
            </li>
            <li>
              <span>预算执行率</span>
              <span class="money">{{ comparison?.current.budgetUsagePercent ?? 0 }}%</span>
              <span class="compare-prev">
                <span class="muted text-small">上月 {{ comparison?.previous.budgetUsagePercent ?? 0 }}%</span>
              </span>
            </li>
          </ul>
        </div>

        <!-- 自动分析 -->
        <div class="card">
          <h2 class="section-title">消费分析</h2>
          <ul class="placeholder-list analysis-list">
            <li v-for="line in analysis" :key="line">{{ line }}</li>
          </ul>
        </div>
      </div>
    </div>
    </template>

    <!-- 年度全景报告 -->
    <template v-else>
      <div class="stats-hero summary-card">
        <div>
          <span class="stats-hero__label">全年收入</span>
          <p class="money stats-hero__inc">+{{ fmt(yearly?.incomeCents ?? 0) }}</p>
        </div>
        <div>
          <span class="stats-hero__label">全年支出</span>
          <p class="money">-{{ fmt(yearly?.expenseCents ?? 0) }}</p>
        </div>
        <div>
          <span class="stats-hero__label">全年净结余</span>
          <p class="money" :class="{ 'stats-hero__neg': (yearly?.netCashFlowCents ?? 0) < 0 }">
            {{ fmt(yearly?.netCashFlowCents ?? 0) }}
          </p>
        </div>
        <div>
          <span class="stats-hero__label">年度结余率</span>
          <p class="money stats-hero__inc">{{ yearly?.savingsRatePercent ?? 0 }}%</p>
        </div>
        <div>
          <span class="stats-hero__label">月均支出</span>
          <p class="money">{{ fmt(yearly?.avgMonthlyExpenseCents ?? 0) }}</p>
        </div>
      </div>

      <div class="bento-grid stats-grid">
        <div class="bento-col">
          <div class="card chart-card">
            <div class="row row--between">
              <h2 class="section-title">{{ year }}年 12 个月收支对比</h2>
              <span class="muted text-small">有记账 {{ yearly?.activeMonths ?? 0 }} 个月</span>
            </div>
            <div ref="yearChartEl" class="chart chart--trend" />
          </div>

          <div class="card">
            <h2 class="section-title">年度消费分类榜</h2>
            <ul v-if="yearly?.categories.length" class="legend-list">
              <li v-for="item in yearly.categories.slice(0, 8)" :key="item.categoryId" class="legend-row">
                <CategoryIcon :icon="item.icon" :color="item.color" :size="24" />
                <span class="legend-row__name">{{ item.name }}（{{ item.count }} 笔）</span>
                <span class="legend-row__pct muted">{{ percent(item.totalCents, yearly.expenseCents) }}%</span>
                <span class="money">{{ fmt(item.totalCents) }}</span>
              </li>
            </ul>
            <p v-else class="muted text-small">{{ year }}年还没有支出记录。</p>
          </div>
        </div>

        <div class="bento-col">
          <div class="card">
            <div class="row row--between">
              <h2 class="section-title">各月明细（点击进入该月）</h2>
              <span class="muted text-small">收入 / 支出 / 净额</span>
            </div>
            <ul class="year-month-list">
              <li v-for="row in yearly?.months ?? []" :key="row.month">
                <button type="button" class="year-month-row" @click="openMonthFromYear(row.month)">
                  <span class="year-month-row__label">{{ row.label }}</span>
                  <span class="money amount-income text-small">+{{ fmt(row.incomeCents) }}</span>
                  <span class="money text-small">-{{ fmt(row.expenseCents) }}</span>
                  <span class="money text-small" :class="{ 'text-danger': row.netCents < 0 }">
                    {{ fmt(row.netCents) }}
                  </span>
                  <span v-if="row.expenseCents > 0" class="year-month-bar">
                    <i :style="{ width: `${Math.max((row.expenseCents / maxYearlyMonthExpense) * 100, 4)}%` }" />
                  </span>
                </button>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin: var(--space-1) 0 var(--space-3);
  padding-right: 88px;
  flex-wrap: wrap;
}

@media (min-width: 960px) {
  .page-header {
    padding-right: 0;
  }
}

.flash-error {
  font-size: var(--font-sm);
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 12%, transparent);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  margin-bottom: var(--space-3);
}

.stats-hero {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-3) var(--space-2);
  padding: 18px;
  border-radius: var(--radius-lg);
  background: var(--color-card);
  box-shadow: var(--shadow-card);
  margin-bottom: var(--space-3);
}

@media (min-width: 640px) {
  .stats-hero {
    grid-template-columns: repeat(5, 1fr);
  }
}

.stats-hero__label {
  font-size: 11px;
  color: var(--color-text-muted);
}

.stats-hero p {
  margin: 3px 0 0;
  font-size: var(--font-md);
  font-weight: 600;
  color: var(--color-text);
}

.stats-hero__inc {
  color: var(--color-primary) !important;
}

.stats-hero__neg {
  color: var(--color-danger) !important;
}

.stats-grid {
  margin-top: var(--space-3);
}

.chart-card {
  display: grid;
  gap: var(--space-2);
}

.chart {
  width: 100%;
}

.chart--pie {
  height: 220px;
}

.chart--trend {
  height: 240px;
}

.legend-list {
  display: grid;
  gap: 2px;
}

.legend-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 6px var(--space-2);
  border-radius: var(--radius-sm);
  font-size: var(--font-sm);
  text-align: left;
  transition: background var(--transition-fast);
}

.legend-row:hover,
.legend-row.active {
  background: var(--color-primary-wash);
}

.legend-row__name {
  flex: 1;
}

.legend-row__pct {
  font-size: var(--font-xs);
  font-variant-numeric: tabular-nums;
}

.category-detail {
  border-top: 1px solid var(--color-divider);
  padding-top: var(--space-3);
  display: grid;
  gap: var(--space-2);
}

.category-detail__name {
  font-size: var(--font-sm);
  font-weight: 600;
}

.link-btn {
  font-size: var(--font-xs);
  color: var(--color-primary);
  font-weight: 600;
}

.detail-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: var(--space-2);
  margin: 0;
}

@media (min-width: 480px) {
  .detail-grid {
    grid-template-columns: repeat(4, 1fr);
  }
}

.detail-grid dt {
  font-size: var(--font-xs);
  color: var(--color-text-muted);
}

.detail-grid dd {
  margin: 2px 0 0;
  font-size: var(--font-sm);
  font-weight: 600;
}

.top-list {
  display: grid;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.top-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.top-rank {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 700;
  background: var(--color-bg);
  color: var(--color-text-muted);
  flex: none;
}

.top-rank--gold {
  background: color-mix(in srgb, var(--color-warning) 22%, transparent);
  color: var(--color-warning);
}

.top-main {
  flex: 1;
  min-width: 0;
  display: grid;
}

.top-title {
  font-size: var(--font-sm);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.top-amount {
  font-size: var(--font-sm);
  font-weight: 600;
}

.compare-list {
  display: grid;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.compare-list li {
  display: grid;
  grid-template-columns: 1fr auto auto;
  gap: var(--space-3);
  font-size: var(--font-sm);
  align-items: center;
}

.compare-prev {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.delta-chip {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
}

.delta-chip--up {
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 12%, transparent);
}

.delta-chip--down {
  color: var(--color-primary);
  background: var(--color-primary-wash);
}

.delta-chip--flat {
  color: var(--color-text-muted);
  background: var(--color-bg);
}

.analysis-list {
  margin-top: var(--space-2);
}

.header-controls {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.year-switcher {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 6px;
  background: var(--color-card);
  border: 1px solid var(--color-divider);
  border-radius: var(--radius-pill);
}

.year-switcher__label {
  font-size: var(--font-sm);
  font-weight: 600;
  min-width: 60px;
  text-align: center;
}

.year-month-list {
  display: grid;
  gap: 2px;
  margin-top: var(--space-2);
}

.year-month-row {
  width: 100%;
  display: grid;
  grid-template-columns: 44px 1fr 1fr 1fr;
  gap: 6px;
  align-items: center;
  text-align: right;
  padding: 8px 6px;
  border-radius: var(--radius-sm);
  transition: background var(--transition-fast);
}

.year-month-row:hover {
  background: var(--color-primary-wash);
}

.year-month-row__label {
  text-align: left;
  font-size: var(--font-sm);
  font-weight: 600;
}

.year-month-bar {
  grid-column: 1 / -1;
  height: 3px;
  border-radius: var(--radius-pill);
  background: var(--color-divider);
  overflow: hidden;
}

.year-month-bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--color-primary);
}

/* 智能财务诊断卡 */
.diag-card {
  display: grid;
  gap: 14px;
  margin-bottom: var(--space-3);
}

.diag-top {
  display: flex;
  align-items: center;
  gap: 14px;
}

.score-ring {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: none;
  border: 3.5px solid var(--color-primary);
  background: var(--color-primary-wash);
  color: var(--color-primary);
}

.score-ring strong {
  font-size: 20px;
  line-height: 1;
  font-weight: 700;
}

.score-ring span {
  font-size: 10px;
  margin-top: 2px;
  font-weight: 600;
}

.score-ring--warning {
  border-color: var(--color-warning);
  background: color-mix(in srgb, var(--color-warning) 14%, transparent);
  color: var(--color-warning);
}

.score-ring--danger {
  border-color: var(--color-danger);
  background: var(--color-danger-wash);
  color: var(--color-danger);
}

.diag-head-main {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 4px;
}

.diag-summary {
  font-size: var(--font-sm);
  font-weight: 500;
  color: var(--color-text);
}

.diag-sec {
  display: grid;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--color-hairline);
}

.diag-sec__title {
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-muted);
}

.acc-share-list,
.diag-alerts,
.diag-subs {
  display: grid;
  gap: 7px;
}

.acc-share-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--font-xs);
}

.acc-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
}

.acc-share-name {
  width: 72px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.acc-share-track {
  flex: 1;
  height: 7px;
  border-radius: var(--radius-pill);
  background: var(--color-bg);
  overflow: hidden;
}

.acc-share-fill {
  height: 100%;
  border-radius: var(--radius-pill);
}

.diag-alert-row,
.diag-sub-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  font-size: var(--font-xs);
}

.diag-sub-main {
  display: grid;
  gap: 2px;
  min-width: 0;
}
</style>
