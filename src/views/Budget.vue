<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import MonthSwitcher from '@/components/MonthSwitcher.vue'
import BudgetProgress from '@/components/BudgetProgress.vue'
import CategoryIcon from '@/components/CategoryIcon.vue'
import EmptyState from '@/components/EmptyState.vue'
import RecommendationSheet from '@/components/RecommendationSheet.vue'
import { useBudgetStore } from '@/stores/budgetStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useUiStore } from '@/stores/uiStore'
import { getWeekProgress, listBudgetChangeLogs } from '@/services/budgetService'
import { getCategoryStats } from '@/services/analyticsService'
import { addMonths, currentMonthKey, formatMonthLabel, todayKey } from '@/utils/date'
import { formatCents, percent, toCents, toYuanString } from '@/utils/money'
import type { BudgetChangeLog, WeekBudgetProgress } from '@/types/models'

type Tab = 'monthly' | 'weekly' | 'category'

const budgetStore = useBudgetStore()
const settingsStore = useSettingsStore()
const uiStore = useUiStore()
const route = useRoute()

const symbol = computed(() => settingsStore.currencySymbol)
const tab = ref<Tab>('monthly')
const flash = ref<string | null>(null)
const errorText = ref<string | null>(null)
const saving = ref(false)

const monthlyDraft = ref('')
const recommendOpen = ref(false)
const weekDrafts = reactive<Record<string, string>>({})
const weekProgressMap = reactive<Record<string, WeekBudgetProgress>>({})
const categoryDrafts = reactive<Record<string, string>>({})
const logs = ref<BudgetChangeLog[]>([])
const showAllCategories = ref(false)
const today = todayKey()

const expenseCategories = computed(() => settingsStore.expenseCategories)

const visibleCategories = computed(() => {
  if (showAllCategories.value) return expenseCategories.value
  const active = expenseCategories.value.filter((c) => budgetOf(c.id) > 0 || spentOf(c.id) > 0)
  return active.length >= 3 ? active : expenseCategories.value
})
const hiddenCategoryCount = computed(() => expenseCategories.value.length - visibleCategories.value.length)
const monthlyAmount = computed(() => budgetStore.monthly?.totalAmountCents ?? 0)
const spent = computed(() => budgetStore.overview?.actualExpenseCents ?? 0)
const plannedPending = computed(() => budgetStore.overview?.plannedPendingCents ?? 0)
const remaining = computed(() => monthlyAmount.value - spent.value)
const categoryTotal = computed(() => budgetStore.categoryBudgetTotal)
const unallocatedCategoryCents = computed(() => monthlyAmount.value - categoryTotal.value)
const oversubscribed = computed(() => monthlyAmount.value > 0 && categoryTotal.value > monthlyAmount.value)

const monthlyRatio = computed(() => (monthlyAmount.value > 0 ? spent.value / monthlyAmount.value : 0))
const monthlyLevel = computed<'normal' | 'warning' | 'danger' | 'over'>(() => {
  if (monthlyAmount.value <= 0) return 'normal'
  const pct = monthlyRatio.value * 100
  const th = settingsStore.settings.thresholds
  if (pct > th.dangerMax) return 'over'
  if (pct > th.warnMax) return 'danger'
  if (pct > th.normalMax) return 'warning'
  return 'normal'
})

function fmt(cents: number): string {
  return uiStore.privacyHidden ? `${symbol.value}••••` : formatCents(cents, { symbol: symbol.value })
}

function syncDrafts(): void {
  monthlyDraft.value = monthlyAmount.value > 0 ? toYuanString(monthlyAmount.value) : ''
  for (const week of budgetStore.weeks) {
    weekDrafts[week.periodStart] = week.budget ? toYuanString(week.budget.totalAmountCents) : ''
  }
  for (const category of expenseCategories.value) {
    const row = budgetStore.categoryBudgets.find((b) => b.categoryId === category.id)
    categoryDrafts[category.id] = row ? toYuanString(row.amountCents) : ''
  }
}

async function loadWeekDetails(): Promise<void> {
  const entries = await Promise.all(
    budgetStore.weeks.map(async (w) => {
      const progress = await getWeekProgress(w.periodStart, w.periodEnd)
      return [w.periodStart, progress] as const
    }),
  )
  for (const [start, progress] of entries) {
    weekProgressMap[start] = progress
  }
}

function notify(message: string, isError = false): void {
  if (isError) {
    errorText.value = message
    flash.value = null
  } else {
    flash.value = message
    errorText.value = null
  }
  window.setTimeout(() => {
    if (flash.value === message) flash.value = null
    if (errorText.value === message) errorText.value = null
  }, 2600)
}

async function reload(): Promise<void> {
  await budgetStore.load(budgetStore.month || currentMonthKey())
  syncDrafts()
  const [logList] = await Promise.all([listBudgetChangeLogs(budgetStore.month), loadWeekDetails()])
  logs.value = logList
}

async function saveMonthly(): Promise<void> {
  if (saving.value) return
  saving.value = true
  try {
    const cents = toCents(monthlyDraft.value)
    if (cents === null || cents < 0) throw new Error('请输入有效金额')
    await budgetStore.saveMonthlyBudget(cents)
    await reload()
    notify('本月预算已保存')
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  } finally {
    saving.value = false
  }
}

async function copyPrevious(): Promise<void> {
  if (saving.value) return
  saving.value = true
  try {
    await budgetStore.copyPreviousMonthBudget()
    await reload()
    notify('已复制上月预算')
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  } finally {
    saving.value = false
  }
}

async function redistribute(): Promise<void> {
  if (saving.value) return
  saving.value = true
  try {
    await budgetStore.redistributeWeeks()
    await reload()
    notify('已按本月天数重新分配到各周')
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  } finally {
    saving.value = false
  }
}

/** 按上月真实分类支出，一键填入本月分类预算 */
async function fillCategoriesFromLastMonth(): Promise<void> {
  if (saving.value) return
  saving.value = true
  try {
    const prevMonth = addMonths(budgetStore.month, -1)
    const prevStats = await getCategoryStats(prevMonth, 'expense')
    if (!prevStats.length) {
      notify('上月还没有支出记录，无法参考填充', true)
      return
    }
    for (const stat of prevStats) {
      // 向上取整到 10 元，更贴近日常预算习惯
      const roundedCents = Math.ceil(stat.totalCents / 1000) * 1000
      await budgetStore.saveCategoryBudget(stat.categoryId, roundedCents)
    }
    await reload()
    notify(`已参考上月消费填充 ${prevStats.length} 个分类预算`)
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  } finally {
    saving.value = false
  }
}

async function saveWeek(periodStart: string): Promise<void> {
  const raw = weekDrafts[periodStart] ?? ''
  const cents = raw.trim() === '' ? 0 : toCents(raw)
  if (cents === null || cents < 0) {
    notify('周预算金额无效', true)
    return
  }
  try {
    await budgetStore.saveWeeklyBudget(periodStart, cents)
    await reload()
    notify('周预算已保存')
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  }
}

async function saveCategory(categoryId: string): Promise<void> {
  const raw = categoryDrafts[categoryId] ?? ''
  const cents = raw.trim() === '' ? 0 : toCents(raw)
  if (cents === null || cents < 0) {
    notify('分类预算金额无效', true)
    return
  }
  try {
    await budgetStore.saveCategoryBudget(categoryId, cents)
    await reload()
    notify('分类预算已保存')
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  }
}

function weekLabel(start: string, end: string): string {
  return `${start.slice(5).replace('-', '/')} – ${end.slice(5).replace('-', '/')}`
}

function isCurrentWeekRange(start: string, end: string): boolean {
  return today >= start && today <= end
}

function spentOf(categoryId: string): number {
  return budgetStore.spendingMap[categoryId] ?? 0
}

function budgetOf(categoryId: string): number {
  return budgetStore.categoryBudgets.find((b) => b.categoryId === categoryId)?.amountCents ?? 0
}

async function changeMonth(delta: number): Promise<void> {
  await budgetStore.shiftMonth(delta)
  syncDrafts()
  const [logList] = await Promise.all([listBudgetChangeLogs(budgetStore.month), loadWeekDetails()])
  logs.value = logList
}

async function resetMonth(): Promise<void> {
  await budgetStore.load(currentMonthKey())
  syncDrafts()
  const [logList] = await Promise.all([listBudgetChangeLogs(budgetStore.month), loadWeekDetails()])
  logs.value = logList
}

watch(
  () => uiStore.dataVersion,
  () => {
    void reload()
  },
)

onMounted(async () => {
  if (settingsStore.categories.length === 0) await settingsStore.reload()
  const queryTab = route.query.tab
  if (queryTab === 'weekly' || queryTab === 'category') tab.value = queryTab
  await reload()
})
</script>

<template>
  <section class="page">
    <header class="page-header">
      <h1 class="page-title">预算</h1>
      <MonthSwitcher :month="budgetStore.month" @change="changeMonth" @reset="resetMonth" />
    </header>

    <div class="segmented segmented--tabs" role="tablist">
      <button role="tab" :aria-selected="tab === 'monthly'" :class="{ active: tab === 'monthly' }" @click="tab = 'monthly'">
        月度
      </button>
      <button role="tab" :aria-selected="tab === 'weekly'" :class="{ active: tab === 'weekly' }" @click="tab = 'weekly'">
        周度
      </button>
      <button role="tab" :aria-selected="tab === 'category'" :class="{ active: tab === 'category' }" @click="tab = 'category'">
        分类
      </button>
    </div>

    <p v-if="flash" class="flash-flash">{{ flash }}</p>
    <p v-if="errorText" class="flash-error">{{ errorText }}</p>

    <!-- 月度 -->
    <template v-if="tab === 'monthly'">
      <div class="bento-grid">
        <div class="bento-col">
          <div class="card monthly-card">
            <h2 class="section-title">{{ formatMonthLabel(budgetStore.month) }}总预算</h2>
            <div class="amount-row">
              <span class="amount-row__symbol">{{ symbol }}</span>
              <input
                v-model="monthlyDraft"
                class="input input--amount"
                inputmode="decimal"
                placeholder="0.00"
                aria-label="本月预算"
                @keydown.enter.prevent="saveMonthly"
              />
            </div>

            <div class="quick-row">
              <button class="btn btn--primary btn--sm" :disabled="saving" @click="saveMonthly">保存月预算</button>
              <button class="btn btn--soft btn--sm" @click="recommendOpen = true">智能推荐</button>
              <button class="btn btn--ghost btn--sm" :disabled="saving" @click="copyPrevious">复制上月</button>
              <button class="btn btn--ghost btn--sm" :disabled="saving || monthlyAmount === 0" @click="redistribute">
                分配到各周
              </button>
            </div>

            <BudgetProgress v-if="monthlyAmount > 0" :ratio="monthlyRatio" :level="monthlyLevel" :height="8" />

            <dl class="metric-grid">
              <div>
                <dt>本月预算</dt>
                <dd class="money">{{ fmt(monthlyAmount) }}</dd>
              </div>
              <div>
                <dt>已支出</dt>
                <dd class="money">{{ fmt(spent) }}</dd>
              </div>
              <div>
                <dt>计划占用</dt>
                <dd class="money">{{ fmt(plannedPending) }}</dd>
              </div>
              <div>
                <dt>预算剩余</dt>
                <dd class="money" :class="{ 'text-danger': remaining < 0 }">{{ fmt(remaining) }}</dd>
              </div>
            </dl>

            <p class="hint">
              分类预算合计 {{ fmt(categoryTotal) }}
              <template v-if="monthlyAmount > 0">（占月预算 {{ percent(categoryTotal, monthlyAmount) }}%）</template>
            </p>
            <p v-if="oversubscribed" class="hint hint--warn">
              分类预算合计已超过月预算，超出部分不会自动增加总额度，也不会阻止你继续记账。
            </p>
          </div>
        </div>

        <div class="bento-col">
          <details class="card log-details">
            <summary class="log-summary">
              <span class="section-title" style="margin: 0">预算调整记录</span>
              <span class="muted text-small">{{ logs.length }} 条 ▾</span>
            </summary>
            <ul v-if="logs.length" class="log-list" style="margin-top: 12px">
              <li v-for="log in logs.slice(0, 10)" :key="log.id" class="log-item">
                <div class="row row--between">
                  <strong>{{ log.reason }}</strong>
                  <span class="muted">{{ log.changedAt.slice(5, 16).replace('T', ' ') }}</span>
                </div>
                <span class="muted money">
                  {{ fmt(log.beforeCents) }} → {{ fmt(log.afterCents) }}
                </span>
              </li>
            </ul>
            <p v-else class="muted text-small" style="margin-top: 10px">暂无调整记录</p>
          </details>
        </div>
      </div>
    </template>

    <!-- 周度 -->
    <template v-else-if="tab === 'weekly'">
      <div class="row row--between" style="margin-bottom: 10px">
        <span class="muted text-small">按周分配月预算节奏</span>
        <button class="btn btn--soft btn--sm" :disabled="saving || monthlyAmount === 0" @click="redistribute">
          按天数自动分配
        </button>
      </div>

      <div class="week-list">
        <div
          v-for="week in budgetStore.weeks"
          :key="week.periodStart"
          class="card week-item"
          :class="{ 'is-current': isCurrentWeekRange(week.periodStart, week.periodEnd) }"
        >
          <div class="row row--between">
            <div class="row">
              <span class="week-item__label">{{ weekLabel(week.periodStart, week.periodEnd) }}</span>
              <span v-if="isCurrentWeekRange(week.periodStart, week.periodEnd)" class="chip chip--current">本周</span>
              <span class="chip">{{ week.budget?.mode === 'manual' ? '手动' : '自动' }}</span>
            </div>
            <span class="muted text-small">{{ week.daysInMonth }} 天在本月</span>
          </div>

          <div class="week-item__row">
            <div class="amount-input">
              <span class="amount-input__symbol">{{ symbol }}</span>
              <input
                v-model="weekDrafts[week.periodStart]"
                class="input input--amount input--compact"
                inputmode="decimal"
                placeholder="0.00"
                :aria-label="`${weekLabel(week.periodStart, week.periodEnd)} 预算`"
                @blur="saveWeek(week.periodStart)"
                @keydown.enter.prevent="saveWeek(week.periodStart)"
              />
            </div>
          </div>

          <template v-if="weekProgressMap[week.periodStart]">
            <BudgetProgress
              :ratio="
                weekProgressMap[week.periodStart].budgetCents > 0
                  ? weekProgressMap[week.periodStart].spentCents / weekProgressMap[week.periodStart].budgetCents
                  : 0
              "
              :level="
                weekProgressMap[week.periodStart].budgetCents > 0 &&
                weekProgressMap[week.periodStart].spentCents > weekProgressMap[week.periodStart].budgetCents
                  ? 'over'
                  : 'normal'
              "
              :height="5"
            />
            <div class="row row--between muted text-small">
              <span>已支出 {{ fmt(weekProgressMap[week.periodStart].spentCents) }}</span>
              <span :class="{ 'text-danger': weekProgressMap[week.periodStart].availableToSpendCents < 0 }">
                可自由支配 {{ fmt(weekProgressMap[week.periodStart].availableToSpendCents) }}
              </span>
            </div>
          </template>
        </div>
      </div>
    </template>

    <!-- 分类 -->
    <template v-else>
      <div class="card">
        <div class="row row--between">
          <h2 class="section-title">分类预算分配</h2>
          <button
            type="button"
            class="btn btn--soft btn--sm"
            :disabled="saving"
            @click="fillCategoriesFromLastMonth"
          >
            参考上月支出填充
          </button>
        </div>
        <div v-if="monthlyAmount > 0" class="alloc-bar">
          <div class="row row--between text-small">
            <span>已分配 <strong class="money">{{ fmt(categoryTotal) }}</strong></span>
            <span :class="unallocatedCategoryCents < 0 ? 'text-danger' : 'muted'">
              {{ unallocatedCategoryCents >= 0 ? `未分配 ${fmt(unallocatedCategoryCents)}` : `超出总预算 ${fmt(-unallocatedCategoryCents)}` }}
            </span>
          </div>
          <BudgetProgress
            :ratio="categoryTotal / monthlyAmount"
            :level="oversubscribed ? 'warning' : 'normal'"
            :height="6"
          />
        </div>
        <p v-if="oversubscribed" class="hint hint--warn">
          分类预算合计 {{ fmt(categoryTotal) }} 已超过月预算 {{ fmt(monthlyAmount) }}。
        </p>
      </div>

      <ul class="category-budget-list">
        <li v-for="category in visibleCategories" :key="category.id" class="card category-budget-item">
          <div class="row">
            <CategoryIcon :icon="category.icon" :color="category.color" :size="34" />
            <div class="category-budget-item__main">
              <span class="category-budget-item__name">{{ category.name }}</span>
              <span class="muted text-small">
                已花 {{ fmt(spentOf(category.id)) }} · 剩余
                <span :class="{ 'text-danger': budgetOf(category.id) > 0 && budgetOf(category.id) - spentOf(category.id) < 0 }">
                  {{ fmt(budgetOf(category.id) - spentOf(category.id)) }}
                </span>
              </span>
            </div>
            <div class="amount-input amount-input--small">
              <span class="amount-input__symbol">{{ symbol }}</span>
              <input
                v-model="categoryDrafts[category.id]"
                class="input input--compact"
                inputmode="decimal"
                placeholder="0"
                :aria-label="`${category.name}预算`"
                @blur="saveCategory(category.id)"
                @keydown.enter.prevent="saveCategory(category.id)"
              />
            </div>
          </div>
          <BudgetProgress
            v-if="budgetOf(category.id) > 0"
            :ratio="spentOf(category.id) / budgetOf(category.id)"
            :level="spentOf(category.id) > budgetOf(category.id) ? 'over' : 'normal'"
          />
        </li>
      </ul>
      <button
        v-if="hiddenCategoryCount > 0"
        type="button"
        class="btn btn--ghost btn--block show-all"
        @click="showAllCategories = true"
      >
        显示其余 {{ hiddenCategoryCount }} 个分类
      </button>
      <button
        v-else-if="showAllCategories && expenseCategories.length > 3"
        type="button"
        class="btn btn--ghost btn--block show-all"
        @click="showAllCategories = false"
      >
        只看已设置预算的分类
      </button>
      <EmptyState
        v-if="!expenseCategories.length"
        title="没有可用的支出分类"
        description="去设置里新增支出分类后，就能为它设置预算。"
      />
    </template>

    <RecommendationSheet
      :open="recommendOpen"
      :month="budgetStore.month"
      @close="recommendOpen = false"
      @saved="reload().then(() => notify('已按推荐方案更新预算'))"
    />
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

.segmented--tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  width: 100%;
  margin-bottom: var(--space-3);
}

.segmented--tabs button {
  text-align: center;
}

.flash-flash,
.flash-error {
  font-size: var(--font-sm);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  margin-bottom: var(--space-3);
}

.flash-flash {
  color: var(--color-primary);
  background: var(--color-primary-wash);
}

.flash-error {
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 12%, transparent);
}

.card + .card {
  margin-top: var(--space-3);
}

.monthly-card {
  display: grid;
  gap: var(--space-3);
}

.monthly-hero {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}

.monthly-hero__main {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: var(--space-2);
}

.amount-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  background: var(--color-bg);
  border: 1.5px solid var(--color-divider);
  border-radius: var(--radius-md);
  padding-left: var(--space-3);
}

.amount-row:focus-within {
  border-color: var(--color-primary);
}

.amount-row__symbol {
  color: var(--color-text-muted);
  font-size: var(--font-lg);
}

.amount-row .input {
  border: none;
  background: transparent;
}

.preset-chips {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.chip--clickable {
  border: 1px solid var(--color-divider);
  background: transparent;
  cursor: pointer;
  padding: 4px 10px;
}

.chip--clickable:hover {
  border-color: var(--color-primary-soft);
  color: var(--color-primary);
}

.chip--current {
  background: var(--color-primary);
  color: #fff;
  font-weight: 600;
}

.quick-row {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.metric-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: var(--space-2);
  margin: 0;
}

@media (min-width: 480px) {
  .metric-grid {
    grid-template-columns: repeat(4, 1fr);
  }
}

.metric-grid dt {
  font-size: var(--font-xs);
  color: var(--color-text-muted);
}

.metric-grid dd {
  margin: 2px 0 0;
  font-weight: 600;
}

.hint {
  font-size: var(--font-xs);
  color: var(--color-text-muted);
  line-height: 1.6;
}

.hint--warn {
  color: var(--color-warning);
}

.alloc-bar {
  display: grid;
  gap: 6px;
  margin: var(--space-2) 0;
}

.log-list {
  display: grid;
  gap: var(--space-2);
  font-size: var(--font-xs);
}

.log-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
  list-style: none;
}

.log-summary::-webkit-details-marker {
  display: none;
}

.log-item {
  display: grid;
  gap: 2px;
  padding-bottom: var(--space-2);
  border-bottom: 1px solid var(--color-divider);
}

.log-item:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.week-list {
  display: grid;
  gap: var(--space-2);
  margin-top: var(--space-3);
}

@media (min-width: 960px) {
  .week-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-3);
  }
}

.week-item {
  display: grid;
  gap: var(--space-2);
}

.week-item.is-current {
  border-color: var(--color-primary-soft);
  background: linear-gradient(160deg, var(--color-primary-wash), var(--color-card) 45%);
}

.week-item__label {
  font-size: var(--font-sm);
  font-weight: 600;
}

.week-item__row {
  display: flex;
}

.amount-input {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  background: var(--color-bg);
  border: 1px solid var(--color-divider);
  border-radius: var(--radius-sm);
  padding-left: var(--space-2);
  width: 100%;
}

.amount-input:focus-within {
  border-color: var(--color-primary);
}

.amount-input--small {
  width: 132px;
  flex: none;
}

.amount-input__symbol {
  color: var(--color-text-muted);
}

.amount-input .input {
  border: none;
  background: transparent;
  min-height: 38px;
  text-align: right;
  padding-right: var(--space-3);
}

.input--compact {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.category-budget-list {
  display: grid;
  gap: var(--space-2);
  margin-top: var(--space-3);
}

@media (min-width: 960px) {
  .category-budget-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-3);
  }
}

.category-budget-item {
  display: grid;
  gap: var(--space-2);
}

.category-budget-item__main {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}

.category-budget-item__name {
  font-size: var(--font-sm);
  font-weight: 500;
}

.show-all {
  margin-top: var(--space-3);
}
</style>
