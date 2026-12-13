<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import CategoryIcon from '@/components/CategoryIcon.vue'
import MonthSwitcher from '@/components/MonthSwitcher.vue'
import EmptyState from '@/components/EmptyState.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import PlansPanel from '@/components/PlansPanel.vue'
import RecurrencesPanel from '@/components/RecurrencesPanel.vue'
import CsvImportSheet from '@/components/CsvImportSheet.vue'
import { useTransactionStore } from '@/stores/transactionStore'
import { useBudgetStore } from '@/stores/budgetStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useAccountStore } from '@/stores/accountStore'
import { useUiStore } from '@/stores/uiStore'
import { db } from '@/db/db'
import { createSnapshot } from '@/services/exportService'
import { currentMonthKey, daysInMonth, formatFriendlyDate, todayKey, weekdayOf } from '@/utils/date'
import { hapticSuccess, hapticTap } from '@/utils/haptic'
import { formatCents, sumCents } from '@/utils/money'
import type { Category, DateKey, Transaction, TransactionType } from '@/types/models'

type TypeFilter = 'all' | TransactionType
type DisplayMode = 'list' | 'calendar'

const transactionStore = useTransactionStore()
const budgetStore = useBudgetStore()
const settingsStore = useSettingsStore()
const accountStore = useAccountStore()
const uiStore = useUiStore()

const viewTab = ref<'bills' | 'plans' | 'rules'>('bills')
const displayMode = ref<DisplayMode>('list')
const route = useRoute()
const router = useRouter()

const typeFilter = ref<TypeFilter>('all')
const categoryFilter = ref('')
const accountFilter = ref('')
const keyword = ref('')
const selectedDate = ref<DateKey | null>(null)

/** 渐进式披露：筛选区与更多工具默认收起，首屏直达账单 */
const filterOpen = ref(false)
const toolsOpen = ref(false)
const globalSearch = ref(false)
const allHistoryItems = ref<Transaction[]>([])

/** 批量管理 */
const batchMode = ref(false)
const selectedIds = ref<Set<string>>(new Set())
const batchCategoryId = ref('')
const batchDeleteConfirm = ref(false)
const batchBusy = ref(false)

/** 列表左滑快捷操作（再来一笔 / 1 秒撤销删除） */
const swipedTxId = ref<string | null>(null)
let touchStartX = 0
let touchStartY = 0

function onRowTouchStart(e: TouchEvent): void {
  if (batchMode.value) return
  touchStartX = e.touches[0]?.clientX ?? 0
  touchStartY = e.touches[0]?.clientY ?? 0
}

function onRowTouchEnd(txId: string, e: TouchEvent): void {
  if (batchMode.value) return
  const dx = (e.changedTouches[0]?.clientX ?? touchStartX) - touchStartX
  const dy = Math.abs((e.changedTouches[0]?.clientY ?? touchStartY) - touchStartY)
  if (dy > 40) return
  if (dx < -48) {
    hapticTap(10)
    swipedTxId.value = txId
  } else if (dx > 32 && swipedTxId.value === txId) {
    swipedTxId.value = null
  }
}

async function quickDuplicateTx(tx: Transaction): Promise<void> {
  swipedTxId.value = null
  hapticSuccess()
  await transactionStore.create({
    type: tx.type,
    amountCents: tx.amountCents,
    categoryId: tx.type === 'transfer' ? null : tx.categoryId,
    accountId: tx.accountId,
    toAccountId: tx.type === 'transfer' ? tx.toAccountId ?? null : null,
    date: todayKey(),
    note: tx.note,
    budgetImpact: tx.type === 'expense' ? tx.budgetImpact : false,
  })
  await Promise.all([transactionStore.refresh(), budgetStore.refresh(), accountStore.load()])
  uiStore.bumpDataVersion()
  uiStore.showToast(`已再记一笔「${tx.note || categoryMap.value[tx.categoryId ?? '']?.name || '账单'}」`)
}

async function quickDeleteTx(tx: Transaction): Promise<void> {
  swipedTxId.value = null
  hapticTap(14)
  const backup = {
    type: tx.type,
    amountCents: tx.amountCents,
    categoryId: tx.categoryId ?? null,
    accountId: tx.accountId,
    toAccountId: tx.toAccountId ?? null,
    date: tx.date,
    time: tx.time ?? null,
    note: tx.note,
    budgetImpact: tx.budgetImpact,
  }
  await transactionStore.remove(tx.id)
  await Promise.all([
    transactionStore.refresh(),
    budgetStore.refresh(),
    accountStore.load(),
    globalSearch.value ? loadAllHistory() : Promise.resolve(),
  ])
  uiStore.bumpDataVersion()
  const label = tx.note || categoryMap.value[tx.categoryId ?? '']?.name || '账单'
  uiStore.showToast(`已删除「${label}」`, {
    tone: 'warning',
    duration: 5000,
    actionLabel: '撤销',
    onAction: async () => {
      await transactionStore.create(backup)
      await Promise.all([
        transactionStore.refresh(),
        budgetStore.refresh(),
        accountStore.load(),
        globalSearch.value ? loadAllHistory() : Promise.resolve(),
      ])
      uiStore.bumpDataVersion()
      uiStore.showToast('已恢复')
    },
  })
}

/** CSV 导入弹层 */
const csvImportOpen = ref(false)

const symbol = computed(() => settingsStore.currencySymbol)
const categoryMap = computed(() => {
  const map: Record<string, Category> = {}
  for (const category of settingsStore.categories) map[category.id] = category
  return map
})

function fmt(cents: number, withSymbol = true): string {
  const text = formatCents(cents, { symbol: symbol.value, withSymbol })
  return uiStore.privacyHidden ? (withSymbol ? `${symbol.value}••••` : '••••') : text
}

const sourceItems = computed(() => (globalSearch.value ? allHistoryItems.value : transactionStore.items))

const activeFilterCount = computed(() => {
  let n = 0
  if (typeFilter.value !== 'all') n += 1
  if (categoryFilter.value) n += 1
  if (accountFilter.value) n += 1
  if (globalSearch.value) n += 1
  if (selectedDate.value) n += 1
  return n
})

const hasActiveFilter = computed(() => Boolean(activeFilterCount.value > 0 || keyword.value.trim()))

function accountName(id?: string | null): string {
  if (!id) return ''
  return accountStore.accountMap[id]?.name ?? ''
}

const filtered = computed(() => {
  const text = keyword.value.trim().toLowerCase()
  return sourceItems.value.filter((tx) => {
    if (typeFilter.value !== 'all' && tx.type !== typeFilter.value) return false
    if (categoryFilter.value && tx.categoryId !== categoryFilter.value) return false
    if (accountFilter.value && tx.accountId !== accountFilter.value && tx.toAccountId !== accountFilter.value) {
      return false
    }
    if (!globalSearch.value && selectedDate.value && tx.date !== selectedDate.value) return false
    if (text) {
      const categoryName = tx.categoryId ? categoryMap.value[tx.categoryId]?.name ?? '' : ''
      const accNames = `${accountName(tx.accountId)}${accountName(tx.toAccountId)}`
      if (!`${tx.note}${categoryName}${accNames}${tx.date}`.toLowerCase().includes(text)) return false
    }
    return true
  })
})

const filteredExpenseCents = computed(() =>
  sumCents(filtered.value.filter((t) => t.type === 'expense').map((t) => t.amountCents)),
)
const filteredIncomeCents = computed(() =>
  sumCents(filtered.value.filter((t) => t.type === 'income').map((t) => t.amountCents)),
)

const groups = computed(() => {
  const map = new Map<string, Transaction[]>()
  for (const tx of filtered.value) {
    const list = map.get(tx.date) ?? []
    list.push(tx)
    map.set(tx.date, list)
  }
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([date, items]) => ({
      date,
      items,
      expense: items.filter((t) => t.type === 'expense').reduce((sum, t) => sum + t.amountCents, 0),
      income: items.filter((t) => t.type === 'income').reduce((sum, t) => sum + t.amountCents, 0),
    }))
})

const quickFilterCategories = computed(() => {
  const pool =
    typeFilter.value === 'income'
      ? settingsStore.incomeCategories
      : typeFilter.value === 'expense'
        ? settingsStore.expenseCategories
        : [...settingsStore.expenseCategories, ...settingsStore.incomeCategories]
  const usedIds = new Set(sourceItems.value.map((t) => t.categoryId).filter(Boolean))
  return [...pool].sort((a, b) => {
    const aUsed = usedIds.has(a.id) ? 1 : 0
    const bUsed = usedIds.has(b.id) ? 1 : 0
    if (aUsed !== bUsed) return bUsed - aUsed
    return a.sortOrder - b.sortOrder
  })
})

async function loadAllHistory(): Promise<void> {
  allHistoryItems.value = await db.transactions.orderBy('date').reverse().toArray()
}

async function toggleGlobalSearch(): Promise<void> {
  globalSearch.value = !globalSearch.value
  if (globalSearch.value) {
    displayMode.value = 'list'
    selectedDate.value = null
    await loadAllHistory()
  }
}

function toggleCalendarMode(): void {
  toolsOpen.value = false
  if (displayMode.value === 'calendar') {
    displayMode.value = 'list'
    selectedDate.value = null
  } else {
    globalSearch.value = false
    displayMode.value = 'calendar'
  }
}

function openCsvImport(): void {
  toolsOpen.value = false
  csvImportOpen.value = true
}

function toggleBatchMode(): void {
  toolsOpen.value = false
  batchMode.value = !batchMode.value
  selectedIds.value = new Set()
  batchCategoryId.value = ''
}

function toggleRowSelect(id: string): void {
  const next = new Set(selectedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selectedIds.value = next
}

function toggleSelectAllFiltered(): void {
  if (selectedIds.value.size === filtered.value.length && filtered.value.length > 0) {
    selectedIds.value = new Set()
  } else {
    selectedIds.value = new Set(filtered.value.map((t) => t.id))
  }
}

const selectedTransactions = computed(() =>
  filtered.value.filter((t) => selectedIds.value.has(t.id)),
)

const batchCategoryOptions = computed(() => {
  const types = new Set(selectedTransactions.value.map((t) => t.type))
  if (types.size === 1 && types.has('income')) return settingsStore.incomeCategories
  if (types.size === 1 && types.has('expense')) return settingsStore.expenseCategories
  return [...settingsStore.expenseCategories, ...settingsStore.incomeCategories]
})

async function applyBatchCategory(): Promise<void> {
  if (!batchCategoryId.value || selectedIds.value.size === 0 || batchBusy.value) return
  const targetCat = categoryMap.value[batchCategoryId.value]
  if (!targetCat) return
  batchBusy.value = true
  try {
    const ids = [...selectedIds.value]
    const stamp = new Date().toISOString()
    let updated = 0
    await db.transaction('rw', db.transactions, async () => {
      for (const id of ids) {
        const tx = await db.transactions.get(id)
        if (!tx || tx.type !== targetCat.type) continue
        await db.transactions.update(id, { categoryId: targetCat.id, updatedAt: stamp })
        updated += 1
      }
    })
    await Promise.all([
      transactionStore.refresh(),
      budgetStore.refresh(),
      accountStore.load(),
      globalSearch.value ? loadAllHistory() : Promise.resolve(),
    ])
    uiStore.bumpDataVersion()
    uiStore.showToast(`已改为「${targetCat.name}」（${updated} 笔）`)
    selectedIds.value = new Set()
    batchCategoryId.value = ''
    batchMode.value = false
  } finally {
    batchBusy.value = false
  }
}

async function confirmBatchDelete(): Promise<void> {
  if (selectedIds.value.size === 0 || batchBusy.value) return
  batchBusy.value = true
  try {
    const ids = [...selectedIds.value]
    await createSnapshot('manual')
    await db.transaction('rw', db.transactions, async () => {
      await db.transactions.bulkDelete(ids)
    })
    await Promise.all([
      transactionStore.refresh(),
      budgetStore.refresh(),
      accountStore.load(),
      globalSearch.value ? loadAllHistory() : Promise.resolve(),
    ])
    uiStore.bumpDataVersion()
    batchDeleteConfirm.value = false
    selectedIds.value = new Set()
    batchMode.value = false
    uiStore.showToast(`已删除 ${ids.length} 笔（已存快照）`, { tone: 'warning' })
  } finally {
    batchBusy.value = false
  }
}

/* ----------------------------- 日历热力视图 ----------------------------- */

const WEEKDAY_HEADERS = ['一', '二', '三', '四', '五', '六', '日']

interface CalendarCell {
  date: DateKey | null
  day: number
  expenseCents: number
  incomeCents: number
  intensity: 0 | 1 | 2 | 3
  isToday: boolean
}

const calendarCells = computed<CalendarCell[]>(() => {
  const m = transactionStore.month || currentMonthKey()
  const totalDays = daysInMonth(m)
  const firstDate = `${m}-01`
  const offset = weekdayOf(firstDate) - 1
  const today = todayKey()

  const dayTotals = new Map<string, { expense: number; income: number }>()
  let maxExpense = 0
  for (const tx of transactionStore.items) {
    const entry = dayTotals.get(tx.date) ?? { expense: 0, income: 0 }
    if (tx.type === 'expense') {
      entry.expense += tx.amountCents
      if (entry.expense > maxExpense) maxExpense = entry.expense
    } else if (tx.type === 'income') {
      entry.income += tx.amountCents
    }
    dayTotals.set(tx.date, entry)
  }

  const cells: CalendarCell[] = []
  for (let i = 0; i < offset; i++) {
    cells.push({ date: null, day: 0, expenseCents: 0, incomeCents: 0, intensity: 0, isToday: false })
  }
  for (let d = 1; d <= totalDays; d++) {
    const date = `${m}-${String(d).padStart(2, '0')}`
    const totals = dayTotals.get(date) ?? { expense: 0, income: 0 }
    let intensity: 0 | 1 | 2 | 3 = 0
    if (totals.expense > 0 && maxExpense > 0) {
      const ratio = totals.expense / maxExpense
      intensity = ratio > 0.66 ? 3 : ratio > 0.25 ? 2 : 1
    }
    cells.push({
      date,
      day: d,
      expenseCents: totals.expense,
      incomeCents: totals.income,
      intensity,
      isToday: date === today,
    })
  }
  return cells
})

function toggleCalendarDate(date: DateKey | null): void {
  if (!date) return
  selectedDate.value = selectedDate.value === date ? null : date
}

function formatMiniAmount(cents: number): string {
  if (uiStore.privacyHidden) return '••'
  const yuan = cents / 100
  if (yuan >= 10000) return `${(yuan / 10000).toFixed(1)}w`
  if (yuan >= 1000) return `${(yuan / 1000).toFixed(1)}k`
  return yuan % 1 === 0 ? String(yuan) : yuan.toFixed(1)
}

function clearFilters(): void {
  typeFilter.value = 'all'
  categoryFilter.value = ''
  accountFilter.value = ''
  keyword.value = ''
  selectedDate.value = null
  globalSearch.value = false
}

async function changeMonth(delta: number): Promise<void> {
  selectedDate.value = null
  await transactionStore.load(shiftMonthKey(transactionStore.month, delta))
}

async function resetMonth(): Promise<void> {
  selectedDate.value = null
  await transactionStore.load(currentMonthKey())
}

function shiftMonthKey(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const date = new Date(y, m - 1 + delta, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

async function load(): Promise<void> {
  if (settingsStore.categories.length === 0) await settingsStore.reload()
  await Promise.all([
    transactionStore.load(transactionStore.month || currentMonthKey()),
    accountStore.load(),
  ])
}

function handleQuery(): void {
  const flag = route.query.new
  if (flag === 'expense' || flag === 'income' || flag === 'transfer') {
    viewTab.value = 'bills'
    uiStore.openQuickRecord({ type: flag })
    void router.replace({ query: {} })
  }
  const tab = route.query.tab
  if (tab === 'plans' || tab === 'rules') {
    viewTab.value = tab
    void router.replace({ query: {} })
  }
  const cat = route.query.category
  if (typeof cat === 'string' && cat) {
    viewTab.value = 'bills'
    categoryFilter.value = cat
    void router.replace({ query: {} })
  }
}

async function onPlanChanged(): Promise<void> {
  await Promise.all([transactionStore.refresh(), budgetStore.refresh(), accountStore.load()])
}

watch(() => [route.query.new, route.query.tab, route.query.category], handleQuery)
watch(
  () => uiStore.dataVersion,
  () => {
    if (globalSearch.value) void loadAllHistory()
  },
)

onMounted(async () => {
  handleQuery()
  await load()
})
</script>

<template>
  <section class="page">
    <header class="page-header">
      <h1 class="page-title">记账</h1>
      <MonthSwitcher :month="transactionStore.month" @change="changeMonth" @reset="resetMonth" />
    </header>

    <div class="segmented segmented--tabs" role="tablist">
      <button role="tab" :aria-selected="viewTab === 'bills'" :class="{ active: viewTab === 'bills' }" @click="viewTab = 'bills'">
        账单
      </button>
      <button role="tab" :aria-selected="viewTab === 'plans'" :class="{ active: viewTab === 'plans' }" @click="viewTab = 'plans'">
        计划
      </button>
      <button role="tab" :aria-selected="viewTab === 'rules'" :class="{ active: viewTab === 'rules' }" @click="viewTab = 'rules'">
        周期
      </button>
    </div>

    <template v-if="viewTab === 'bills'">
      <!-- 极简汇总 + 按需展开搜索/筛选/更多 -->
      <div class="summary-bar">
        <div class="summary-nums">
          <span>支 <strong class="money">{{ fmt(transactionStore.expenseCents) }}</strong></span>
          <span>收 <strong class="money amount-income">{{ fmt(transactionStore.incomeCents) }}</strong></span>
        </div>

        <div class="row">
          <button
            type="button"
            class="icon-btn"
            :class="{ 'is-on': filterOpen || hasActiveFilter }"
            aria-label="筛选"
            title="搜索与筛选"
            @click="filterOpen = !filterOpen"
          >
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7">
              <circle cx="11" cy="11" r="7" />
              <path d="M16.2 16.2 21 21" stroke-linecap="round" />
            </svg>
          </button>

          <div class="menu-wrap">
            <button
              type="button"
              class="icon-btn"
              :class="{ 'is-on': toolsOpen || displayMode === 'calendar' || batchMode }"
              aria-label="更多工具"
              @click="toolsOpen = !toolsOpen"
            >
              ⋯
            </button>
            <div v-if="toolsOpen" class="menu-backdrop" @click="toolsOpen = false" />
            <div v-if="toolsOpen" class="tool-menu" role="menu">
              <button type="button" role="menuitem" @click="toggleCalendarMode">
                {{ displayMode === 'calendar' ? '切回列表' : '日历视图' }}
              </button>
              <button type="button" role="menuitem" @click="toggleBatchMode">
                {{ batchMode ? '退出批量' : '批量管理' }}
              </button>
              <button type="button" role="menuitem" @click="openCsvImport">
                导入微信 / 支付宝 CSV
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 按需展开的搜索与筛选抽屉（平时彻底隐藏） -->
      <div v-if="filterOpen" class="card filter-drawer">
        <div class="search-row">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M16.2 16.2 21 21" />
          </svg>
          <input
            v-model="keyword"
            class="search-input"
            type="search"
            :placeholder="globalSearch ? '搜全部历史账单…' : '搜备注或分类…'"
          />
          <button v-if="keyword" type="button" class="search-clear" aria-label="清空" @click="keyword = ''">×</button>
        </div>

        <div class="row row--between" style="flex-wrap: wrap">
          <div class="segmented" role="group" aria-label="类型筛选">
            <button :class="{ active: typeFilter === 'all' }" @click="typeFilter = 'all'">全部</button>
            <button :class="{ active: typeFilter === 'expense' }" @click="typeFilter = 'expense'">支出</button>
            <button :class="{ active: typeFilter === 'income' }" @click="typeFilter = 'income'">收入</button>
            <button :class="{ active: typeFilter === 'transfer' }" @click="typeFilter = 'transfer'">转账</button>
          </div>
          <button
            type="button"
            class="scope-chip"
            :class="{ active: globalSearch }"
            @click="toggleGlobalSearch"
          >
            {{ globalSearch ? '全部月份' : '跨月搜全部' }}
          </button>
        </div>

        <div v-if="accountStore.items.length > 1" class="category-pills" role="group" aria-label="账户筛选">
          <button type="button" class="pill" :class="{ active: accountFilter === '' }" @click="accountFilter = ''">
            全部账户
          </button>
          <button
            v-for="acc in accountStore.items"
            :key="acc.id"
            type="button"
            class="pill"
            :class="{ active: accountFilter === acc.id }"
            @click="accountFilter = accountFilter === acc.id ? '' : acc.id"
          >
            <span class="pill__dot" :style="{ background: acc.color }" />
            {{ acc.name }}
          </button>
        </div>

        <div v-if="typeFilter !== 'transfer'" class="category-pills" role="group" aria-label="分类筛选">
          <button type="button" class="pill" :class="{ active: categoryFilter === '' }" @click="categoryFilter = ''">
            全部
          </button>
          <button
            v-for="cat in quickFilterCategories"
            :key="cat.id"
            type="button"
            class="pill"
            :class="{ active: categoryFilter === cat.id }"
            @click="categoryFilter = categoryFilter === cat.id ? '' : cat.id"
          >
            <span class="pill__dot" :style="{ background: cat.color }" />
            {{ cat.name }}
          </button>
        </div>
      </div>

      <!-- 批量操作控制条 -->
      <div v-if="batchMode" class="card batch-bar">
        <div class="row row--between" style="flex-wrap: wrap">
          <div class="row">
            <button type="button" class="btn btn--ghost btn--sm" @click="toggleSelectAllFiltered">
              {{ selectedIds.size === filtered.length && filtered.length > 0 ? '取消全选' : '全选' }}
            </button>
            <span class="text-small">已选 <strong>{{ selectedIds.size }}</strong> 笔</span>
          </div>
          <div class="row" style="flex-wrap: wrap">
            <select v-model="batchCategoryId" class="select select--batch" aria-label="批量修改分类">
              <option value="">改分类…</option>
              <option v-for="cat in batchCategoryOptions" :key="cat.id" :value="cat.id">
                {{ cat.name }}
              </option>
            </select>
            <button type="button" class="btn btn--soft btn--sm" :disabled="!batchCategoryId || selectedIds.size === 0 || batchBusy" @click="applyBatchCategory">
              应用
            </button>
            <button type="button" class="btn btn--danger btn--sm" :disabled="selectedIds.size === 0 || batchBusy" @click="batchDeleteConfirm = true">
              删除
            </button>
            <button type="button" class="btn btn--ghost btn--sm" @click="toggleBatchMode">完成</button>
          </div>
        </div>
      </div>

      <!-- 收支日历视图（按需开启） -->
      <div v-if="displayMode === 'calendar' && !globalSearch" class="card calendar-card">
        <div class="calendar-weekdays">
          <span v-for="w in WEEKDAY_HEADERS" :key="w">{{ w }}</span>
        </div>
        <div class="calendar-grid">
          <button
            v-for="(cell, idx) in calendarCells"
            :key="cell.date ?? `empty-${idx}`"
            type="button"
            class="cal-cell"
            :class="[
              cell.date ? `cal-cell--heat-${cell.intensity}` : 'cal-cell--empty',
              { 'is-today': cell.isToday, 'is-selected': cell.date && selectedDate === cell.date },
            ]"
            :disabled="!cell.date"
            @click="toggleCalendarDate(cell.date)"
          >
            <template v-if="cell.date">
              <span class="cal-cell__day">{{ cell.day }}</span>
              <span v-if="cell.expenseCents > 0" class="cal-cell__exp money">-{{ formatMiniAmount(cell.expenseCents) }}</span>
              <span v-if="cell.incomeCents > 0" class="cal-cell__inc money">+{{ formatMiniAmount(cell.incomeCents) }}</span>
            </template>
          </button>
        </div>

        <div v-if="selectedDate" class="calendar-bar">
          <span class="text-small">{{ formatFriendlyDate(selectedDate) }}</span>
          <div class="row">
            <button type="button" class="btn btn--soft btn--sm" @click="uiStore.openQuickRecord({ type: 'expense', date: selectedDate })">
              记这天
            </button>
            <button type="button" class="btn btn--ghost btn--sm" @click="selectedDate = null">整月</button>
          </div>
        </div>
      </div>

      <!-- 实时筛选结果条 -->
      <div v-if="hasActiveFilter" class="filter-summary">
        <span class="text-small">
          <template v-if="globalSearch">全部历史 · </template>
          共 <strong>{{ filtered.length }}</strong> 笔
          <template v-if="filteredExpenseCents > 0"> · 支出 <strong class="money">{{ fmt(filteredExpenseCents) }}</strong></template>
          <template v-if="filteredIncomeCents > 0"> · 收入 <strong class="money amount-income">{{ fmt(filteredIncomeCents) }}</strong></template>
        </span>
        <button type="button" class="link-reset" @click="clearFilters">重置</button>
      </div>

      <!-- iOS 原生分组圆角卡片账单列表 -->
      <div v-if="groups.length" class="tx-groups">
        <section v-for="group in groups" :key="group.date" class="tx-group">
          <header class="tx-group__header">
            <span class="tx-group__date">{{ globalSearch ? group.date : formatFriendlyDate(group.date) }}</span>
            <span class="muted">
              <template v-if="group.expense">支 {{ fmt(group.expense) }}</template>
              <template v-if="group.expense && group.income"> · </template>
              <template v-if="group.income">收 {{ fmt(group.income) }}</template>
            </span>
          </header>
          <ul class="tx-card-list">
            <li
              v-for="tx in group.items"
              :key="tx.id"
              class="swipe-row"
              :class="{ 'is-swiped': !batchMode && swipedTxId === tx.id }"
              @touchstart.passive="onRowTouchStart"
              @touchend="onRowTouchEnd(tx.id, $event)"
            >
              <button
                type="button"
                class="list-item tx-row-item"
                :class="{ 'is-selected': batchMode && selectedIds.has(tx.id) }"
                @click="
                  batchMode
                    ? toggleRowSelect(tx.id)
                    : swipedTxId === tx.id
                      ? (swipedTxId = null)
                      : uiStore.openEditTransaction(tx)
                "
              >
                <input
                  v-if="batchMode"
                  type="checkbox"
                  class="batch-check"
                  :checked="selectedIds.has(tx.id)"
                  tabindex="-1"
                  aria-label="选择账单"
                  @click.stop="toggleRowSelect(tx.id)"
                />
                <span v-if="tx.type === 'transfer'" class="tx-transfer-avatar" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M7 16V4m0 0L3 8m4-4 4 4M17 8v12m0 0 4-4m-4 4-4-4" />
                  </svg>
                </span>
                <CategoryIcon
                  v-else
                  :icon="tx.categoryId ? categoryMap[tx.categoryId]?.icon : undefined"
                  :color="tx.categoryId ? categoryMap[tx.categoryId]?.color : undefined"
                  :size="38"
                />
                <div class="list-item__main">
                  <span class="list-item__title">
                    <template v-if="tx.type === 'transfer'">
                      {{ tx.note || `${accountName(tx.accountId) || '账户'} → ${accountName(tx.toAccountId) || '账户'}` }}
                    </template>
                    <template v-else>
                      {{ tx.note || categoryMap[tx.categoryId ?? '']?.name || '未备注' }}
                    </template>
                  </span>
                  <span class="list-item__meta">
                    <template v-if="tx.type === 'transfer'">
                      转账 · {{ accountName(tx.accountId) || '账户' }} → {{ accountName(tx.toAccountId) || '账户' }}
                    </template>
                    <template v-else>
                      {{ categoryMap[tx.categoryId ?? '']?.name ?? '未分类' }}
                      <template v-if="accountStore.items.length > 1 && accountName(tx.accountId)"> · {{ accountName(tx.accountId) }}</template>
                    </template>
                    <template v-if="tx.time"> · {{ tx.time }}</template>
                    <template v-if="tx.type === 'expense' && !tx.budgetImpact"> · 不计预算</template>
                  </span>
                </div>
                <span
                  class="list-item__amount"
                  :class="
                    tx.type === 'income'
                      ? 'amount-income'
                      : tx.type === 'transfer'
                        ? 'amount-transfer'
                        : 'amount-expense'
                  "
                >
                  {{ tx.type === 'income' ? '+' : tx.type === 'transfer' ? '' : '-' }}{{ fmt(tx.amountCents, false) }}
                </span>
              </button>
              <div v-if="!batchMode" class="swipe-actions">
                <button type="button" class="swipe-btn swipe-btn--dup" @click.stop="quickDuplicateTx(tx)">
                  再来一笔
                </button>
                <button type="button" class="swipe-btn swipe-btn--del" @click.stop="quickDeleteTx(tx)">
                  删除
                </button>
              </div>
            </li>
          </ul>
        </section>
      </div>

      <EmptyState v-else title="还没有账单" description="点右下角 + 记一笔。">
        <button v-if="hasActiveFilter" type="button" class="btn btn--ghost btn--sm" @click="clearFilters">清除筛选</button>
      </EmptyState>
    </template>

    <PlansPanel v-else-if="viewTab === 'plans'" :month="transactionStore.month" @changed="onPlanChanged" />
    <RecurrencesPanel v-else @changed="onPlanChanged" />

    <CsvImportSheet
      :open="csvImportOpen"
      @close="csvImportOpen = false"
      @imported="load(); globalSearch && loadAllHistory()"
    />

    <ConfirmDialog
      :open="batchDeleteConfirm"
      :title="`删除这 ${selectedIds.size} 笔账单？`"
      message="删除前会自动存一份本地快照。"
      confirm-text="删除"
      danger
      @cancel="batchDeleteConfirm = false"
      @confirm="confirmBatchDelete"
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
  padding-right: 44px;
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

.summary-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 2px 4px 10px;
}

.summary-nums {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: var(--font-xs);
  color: var(--color-text-muted);
}

.summary-nums strong {
  color: var(--color-text);
  font-size: var(--font-sm);
  margin-left: 3px;
}

.icon-btn.is-on {
  color: var(--color-primary);
  background: var(--color-primary-wash);
}

.search-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  background: var(--color-bg);
  border-radius: var(--radius-sm);
  color: var(--color-text-muted);
}

.search-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  font-size: var(--font-sm);
  min-height: 26px;
}

.search-input:focus {
  outline: none;
}

.search-clear {
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  color: var(--color-text-muted);
  font-size: 16px;
}

.tool-pill {
  flex: none;
  min-height: 36px;
  padding: 0 12px;
  border-radius: var(--radius-pill);
  background: var(--color-card);
  border: 1px solid var(--color-divider);
  font-size: var(--font-xs);
  color: var(--color-text-muted);
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.tool-pill.active {
  border-color: var(--color-primary);
  background: var(--color-primary-wash);
  color: var(--color-primary);
  font-weight: 600;
}

.badge {
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: var(--radius-pill);
  background: var(--color-primary);
  color: #fff;
  font-size: 10px;
  display: inline-grid;
  place-items: center;
}

.menu-wrap {
  position: relative;
}

.menu-backdrop {
  position: fixed;
  inset: 0;
  z-index: 24;
}

.tool-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 25;
  min-width: 170px;
  padding: 6px;
  border-radius: var(--radius-md);
  background: var(--color-card);
  border: 1px solid var(--color-divider);
  box-shadow: var(--shadow-float);
  display: grid;
  gap: 2px;
}

.tool-menu button {
  text-align: left;
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  font-size: var(--font-sm);
  color: var(--color-text);
}

.tool-menu button:hover {
  background: var(--color-primary-wash);
  color: var(--color-primary);
}

.filter-drawer {
  display: grid;
  gap: var(--space-3);
  margin-bottom: var(--space-3);
}

.category-pills {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--color-divider);
  background: var(--color-bg);
  font-size: var(--font-xs);
  color: var(--color-text-muted);
}

.pill.active {
  border-color: var(--color-primary);
  background: var(--color-primary-wash);
  color: var(--color-primary);
  font-weight: 600;
}

.pill__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.scope-chip {
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  font-size: var(--font-xs);
  border: 1px solid var(--color-divider);
  color: var(--color-text-muted);
}

.scope-chip.active {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: #fff;
  font-weight: 600;
}

.batch-bar {
  margin-bottom: var(--space-3);
  border-color: var(--color-primary-soft);
  background: var(--color-primary-wash);
}

.select--batch {
  width: auto;
  min-height: 32px;
  padding: 2px 10px;
  font-size: var(--font-xs);
}

.batch-check {
  width: 17px;
  height: 17px;
  accent-color: var(--color-primary);
  flex: none;
}

.list-item.is-selected {
  border-color: var(--color-primary);
  background: var(--color-primary-wash);
}

.calendar-card {
  margin-bottom: var(--space-3);
  display: grid;
  gap: var(--space-2);
}

.calendar-weekdays {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  text-align: center;
  font-size: 11px;
  color: var(--color-text-muted);
}

.calendar-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 4px;
}

.cal-cell {
  min-height: 48px;
  padding: 4px 2px;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  background: var(--color-bg);
}

.cal-cell--empty {
  background: transparent;
  cursor: default;
}

.cal-cell--heat-1 {
  background: color-mix(in srgb, var(--color-primary) 8%, var(--color-bg));
}

.cal-cell--heat-2 {
  background: color-mix(in srgb, var(--color-warning) 14%, var(--color-bg));
}

.cal-cell--heat-3 {
  background: color-mix(in srgb, var(--color-danger) 15%, var(--color-bg));
}

.cal-cell.is-today {
  border-color: var(--color-primary-soft);
}

.cal-cell.is-selected {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 1px var(--color-primary);
}

.cal-cell__day {
  font-size: var(--font-xs);
  font-weight: 600;
}

.cal-cell__exp {
  font-size: 10px;
  color: var(--color-text-muted);
}

.cal-cell__inc {
  font-size: 10px;
  color: var(--color-primary);
}

.calendar-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding-top: var(--space-2);
  border-top: 1px solid var(--color-divider);
}

.filter-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 8px 12px;
  margin-bottom: var(--space-3);
  border-radius: var(--radius-md);
  background: var(--color-primary-wash);
}

.link-reset {
  font-size: var(--font-xs);
  font-weight: 600;
  color: var(--color-primary);
}

.tx-groups {
  display: grid;
  gap: var(--space-4);
}

.tx-group__header {
  display: flex;
  justify-content: space-between;
  font-size: var(--font-xs);
  color: var(--color-text-muted);
  padding: 0 var(--space-2);
  margin-bottom: 6px;
}

.tx-group__date {
  font-weight: 600;
  color: var(--color-text);
}

.tx-card-list {
  background: var(--color-card);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-card);
  overflow: hidden;
}

.tx-card-list li + li {
  position: relative;
}

.tx-card-list li + li::before {
  content: '';
  position: absolute;
  top: 0;
  left: 66px;
  right: 0;
  height: 0.5px;
  background: var(--color-hairline);
  z-index: 2;
}

.tx-row-item {
  border: none;
  border-radius: 0;
  background: transparent;
  padding: 13px 16px;
}

.tx-row-item:hover {
  background: var(--color-bg);
}

.tx-row-item.is-selected {
  background: var(--color-primary-wash);
}

.tx-transfer-avatar {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  background: var(--color-transfer-wash);
  color: var(--color-transfer);
  display: grid;
  place-items: center;
  flex: none;
}

.amount-transfer {
  color: var(--color-transfer);
}

/* 左滑快捷操作 */
.swipe-row {
  position: relative;
  overflow: hidden;
}

.swipe-row .tx-row-item {
  position: relative;
  z-index: 1;
  background: var(--color-card);
  transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1), background var(--transition-fast);
}

.swipe-row.is-swiped .tx-row-item {
  transform: translateX(-132px);
}

.swipe-actions {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 132px;
  display: grid;
  grid-template-columns: 74px 58px;
}

.swipe-btn {
  height: 100%;
  font-size: var(--font-xs);
  font-weight: 600;
  color: #fff;
  display: grid;
  place-items: center;
}

.swipe-btn--dup {
  background: var(--color-transfer);
}

.swipe-btn--del {
  background: var(--color-danger);
}
</style>
