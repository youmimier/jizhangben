<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import AppSheet from '@/components/AppSheet.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import CategoryIcon from '@/components/CategoryIcon.vue'
import EmptyState from '@/components/EmptyState.vue'
import CsvImportSheet from '@/components/CsvImportSheet.vue'
import BalanceAdjustSheet from '@/components/BalanceAdjustSheet.vue'
import AccountSheet from '@/components/AccountSheet.vue'
import { useSettingsStore } from '@/stores/settingsStore'
import { useAccountStore } from '@/stores/accountStore'
import { useUiStore } from '@/stores/uiStore'
import { ACCOUNT_TYPE_LABELS, type AccountWithBalance } from '@/services/accountService'
import { isNativeAndroidApp } from '@/services/androidBridge'
import { formatCents } from '@/utils/money'
import {
  createCategory,
  deleteCategory,
  getCategoryUsage,
  setCategoryActive,
  updateCategory,
  type CategoryInput,
} from '@/services/categoryService'
import { CATEGORY_COLORS, ICON_NAMES } from '@/utils/icons'
import {
  clearAllData,
  deleteSnapshot,
  downloadText,
  exportBackupToFile,
  exportTransactionsCSV,
  getLastBackupAt,
  importBackupJSON,
  listSnapshots,
  MAX_SNAPSHOTS,
  restoreSnapshot,
  snapshotReasonLabel,
  type SnapshotSummary,
} from '@/services/exportService'
import { db } from '@/db/db'
import {
  repairConsistency,
  runConsistencyCheck,
  type ConsistencyIssue,
} from '@/services/consistencyService'
import { clearDemoData, isDemoLoaded, loadDemoData } from '@/services/demoService'
import { currentMonthKey } from '@/utils/date'
import type { Category, CategoryGroup, ThemeMode } from '@/types/models'

const settingsStore = useSettingsStore()
const accountStore = useAccountStore()
const uiStore = useUiStore()
const accountSheetOpen = ref(false)
const editingAccount = ref<AccountWithBalance | null>(null)
const isNative = isNativeAndroidApp()
const appVersion = computed(() =>
  isNative ? window.MoneyFlowNative?.getAppVersion?.() || '3.0.0' : '3.0.0 Web',
)

function openCreateAccount(): void {
  editingAccount.value = null
  accountSheetOpen.value = true
}

function openEditAccount(acc: AccountWithBalance): void {
  editingAccount.value = acc
  accountSheetOpen.value = true
}

const themes: Array<{ value: ThemeMode; label: string }> = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
]

const weekdays = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
  { value: 6, label: '周六' },
  { value: 7, label: '周日' },
]

const groups: Array<{ value: CategoryGroup; label: string }> = [
  { value: 'living', label: '生活' },
  { value: 'entertainment', label: '娱乐' },
  { value: 'shopping', label: '消费' },
  { value: 'other', label: '其他' },
]

const currencies = [
  { value: 'CNY', symbol: '¥', label: '人民币 CNY' },
  { value: 'USD', symbol: '$', label: '美元 USD' },
  { value: 'EUR', symbol: '€', label: '欧元 EUR' },
  { value: 'JPY', symbol: '¥', label: '日元 JPY' },
  { value: 'HKD', symbol: 'HK$', label: '港币 HKD' },
]

const flash = ref<string | null>(null)
const errorText = ref<string | null>(null)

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

/* ----------------------------- 分类 ----------------------------- */

const expenseCategories = computed(() =>
  settingsStore.categories.filter((c) => c.type === 'expense').sort((a, b) => a.sortOrder - b.sortOrder),
)
const incomeCategories = computed(() =>
  settingsStore.categories.filter((c) => c.type === 'income').sort((a, b) => a.sortOrder - b.sortOrder),
)

const sheetOpen = ref(false)
const editingId = ref<string | null>(null)
const saving = ref(false)
const form = reactive<CategoryInput>({
  name: '',
  type: 'expense',
  group: 'living',
  icon: 'utensils',
  color: CATEGORY_COLORS[0],
  includeInBudget: true,
})
const formError = ref<string | null>(null)

const isEditing = computed(() => Boolean(editingId.value))

function openCreate(type: 'expense' | 'income'): void {
  editingId.value = null
  form.name = ''
  form.type = type
  form.group = type === 'income' ? 'other' : 'living'
  form.icon = type === 'income' ? 'wallet' : 'utensils'
  form.color = CATEGORY_COLORS[0]
  form.includeInBudget = type === 'expense'
  formError.value = null
  sheetOpen.value = true
}

function openEdit(category: Category): void {
  editingId.value = category.id
  form.name = category.name
  form.type = category.type
  form.group = category.group
  form.icon = category.icon
  form.color = category.color
  form.includeInBudget = category.includeInBudget
  formError.value = null
  sheetOpen.value = true
}

async function saveCategory(): Promise<void> {
  if (saving.value) return
  saving.value = true
  formError.value = null
  try {
    if (editingId.value) await updateCategory(editingId.value, { ...form })
    else await createCategory({ ...form })
    await settingsStore.reload()
    sheetOpen.value = false
    notify(editingId.value ? '分类已更新' : '分类已创建')
  } catch (error) {
    formError.value = error instanceof Error ? error.message : String(error)
  } finally {
    saving.value = false
  }
}

async function toggleActive(category: Category): Promise<void> {
  try {
    await setCategoryActive(category.id, !category.isActive)
    await settingsStore.reload()
    notify(category.isActive ? '分类已停用' : '分类已启用')
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  }
}

const confirmOpen = ref(false)
const confirmMode = ref<'delete' | 'deactivate'>('delete')
const pendingCategory = ref<Category | null>(null)

async function askRemove(category: Category): Promise<void> {
  const usage = await getCategoryUsage(category.id)
  pendingCategory.value = category
  confirmMode.value = usage.transactions > 0 || usage.planned > 0 ? 'deactivate' : 'delete'
  confirmOpen.value = true
}

function requestRemoveEditing(): void {
  const category = settingsStore.categories.find((c) => c.id === editingId.value)
  if (category) void askRemove(category)
}

async function confirmRemove(): Promise<void> {
  const category = pendingCategory.value
  if (!category) return
  try {
    if (confirmMode.value === 'deactivate') {
      await setCategoryActive(category.id, false)
      notify('分类已停用，历史账单保持原样')
    } else {
      const result = await deleteCategory(category.id)
      if (!result.deleted) {
        await setCategoryActive(category.id, false)
        notify('该分类已有历史数据，已改为停用')
      } else {
        notify('分类已删除')
      }
    }
    await settingsStore.reload()
    confirmOpen.value = false
    sheetOpen.value = false
    pendingCategory.value = null
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  }
}

/* ----------------------------- 预算阈值 ----------------------------- */

const thresholdDraft = reactive({ normal: '', warn: '', danger: '' })

function syncThresholds(): void {
  thresholdDraft.normal = String(settingsStore.settings.thresholds.normalMax)
  thresholdDraft.warn = String(settingsStore.settings.thresholds.warnMax)
  thresholdDraft.danger = String(settingsStore.settings.thresholds.dangerMax)
}

async function saveThresholds(): Promise<void> {
  const normal = Number(thresholdDraft.normal)
  const warn = Number(thresholdDraft.warn)
  const danger = Number(thresholdDraft.danger)
  if (![normal, warn, danger].every((n) => Number.isInteger(n) && n >= 0 && n <= 100)) {
    notify('阈值必须是 0~100 的整数', true)
    return
  }
  if (!(normal < warn && warn < danger)) {
    notify('阈值需要满足：正常 < 提醒 < 接近上限', true)
    return
  }
  await settingsStore.updateSettings({ thresholds: { normalMax: normal, warnMax: warn, dangerMax: danger } })
  notify('提醒阈值已保存')
}

async function updateReminders(event: Event): Promise<void> {
  const enabled = (event.target as HTMLInputElement).checked
  await settingsStore.updateSettings({ remindersEnabled: enabled })
  notify(enabled ? '预算提醒已开启' : '预算提醒已关闭')
}

async function updateSavingsDay(event: Event): Promise<void> {
  const raw = Number((event.target as HTMLInputElement).value)
  const day = Number.isFinite(raw) ? Math.min(Math.max(Math.round(raw), 1), 31) : 1
  await settingsStore.updateSettings({ monthlySavingsDay: day })
  ;(event.target as HTMLInputElement).value = String(day)
  notify(`默认储蓄日期已设为每月 ${day} 日`)
}

async function changeCurrency(code: string): Promise<void> {
  const option = currencies.find((c) => c.value === code)
  if (!option) return
  await settingsStore.updateSettings({ currency: option.value, currencySymbol: option.symbol })
  notify('默认货币已更新')
}

/* ----------------------------- 数据自检 ----------------------------- */

const checking = ref(false)
const checked = ref(false)
const issues = ref<ConsistencyIssue[]>([])

async function runCheck(): Promise<void> {
  if (checking.value) return
  checking.value = true
  try {
    issues.value = await runConsistencyCheck()
    checked.value = true
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  } finally {
    checking.value = false
  }
}

async function doRepair(): Promise<void> {
  if (checking.value) return
  checking.value = true
  try {
    const result = await repairConsistency()
    await refreshCounts()
    issues.value = await runConsistencyCheck()
    notify(`已修复 ${result.transactionMonths} 笔账单月份、${result.savingsGoals} 个储蓄余额`)
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  } finally {
    checking.value = false
  }
}

/* ----------------------------- 数据备份 ----------------------------- */

const csvMonth = ref(currentMonthKey())
const demoLoaded = ref(false)
const demoBusy = ref(false)
const csvImportOpen = ref(false)
const balanceSheetOpen = ref(false)

const lastBackupAt = ref<string | null>(null)
const snapshots = ref<SnapshotSummary[]>([])
const restoreTarget = ref<SnapshotSummary | null>(null)

const pendingImportText = ref<string | null>(null)
const importConfirmOpen = ref(false)
const clearConfirmOpen = ref(false)
const busy = ref(false)
const dataCounts = ref({ transactions: 0, goals: 0, plans: 0 })
const fileInput = ref<HTMLInputElement | null>(null)

function formatStamp(iso: string): string {
  const date = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

async function refreshBackupState(): Promise<void> {
  const [last, list] = await Promise.all([getLastBackupAt(), listSnapshots()])
  lastBackupAt.value = last
  snapshots.value = list
}

async function refreshCounts(): Promise<void> {
  const [transactions, goals, plans] = await Promise.all([
    db.transactions.count(),
    db.savingsGoals.count(),
    db.plannedTransactions.count(),
  ])
  dataCounts.value = { transactions, goals, plans }
}

async function exportJson(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await exportBackupToFile()
    await refreshBackupState()
    notify('完整备份已开始下载')
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  } finally {
    busy.value = false
  }
}

async function exportCsv(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const month = csvMonth.value || undefined
    const csv = await exportTransactionsCSV(month)
    downloadText(csv, `money-flow-transactions-${month ?? 'all'}.csv`, 'text/csv;charset=utf-8')
    notify(month ? `${month} 账单 CSV 已开始下载` : '全部账单 CSV 已开始下载')
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  } finally {
    busy.value = false
  }
}

async function importDemo(): Promise<void> {
  if (demoBusy.value) return
  demoBusy.value = true
  try {
    await loadDemoData()
    demoLoaded.value = true
    await refreshCounts()
    notify('演示数据已导入（备注带「演示」标记，可一键清除）')
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  } finally {
    demoBusy.value = false
  }
}

async function clearDemo(): Promise<void> {
  if (demoBusy.value) return
  demoBusy.value = true
  try {
    await clearDemoData()
    demoLoaded.value = false
    await refreshCounts()
    notify('演示数据已清除，真实数据未受影响')
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  } finally {
    demoBusy.value = false
  }
}

function pickFile(): void {
  fileInput.value?.click()
}

async function onFilePicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    pendingImportText.value = await file.text()
    importConfirmOpen.value = true
  } catch {
    notify('无法读取文件', true)
  }
}

async function doImport(): Promise<void> {
  if (!pendingImportText.value || busy.value) return
  busy.value = true
  try {
    const result = await importBackupJSON(pendingImportText.value)
    importConfirmOpen.value = false
    pendingImportText.value = null
    const total = Object.values(result.imported).reduce((sum, value) => sum + (value ?? 0), 0)
    notify(`已导入 ${total} 条记录，页面即将刷新`)
    window.setTimeout(() => window.location.reload(), 900)
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
    importConfirmOpen.value = false
  } finally {
    busy.value = false
  }
}

async function doClear(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await clearAllData()
    clearConfirmOpen.value = false
    notify('数据已清空，页面即将刷新')
    window.setTimeout(() => window.location.reload(), 900)
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  } finally {
    busy.value = false
  }
}

function askRestore(snapshot: SnapshotSummary): void {
  restoreTarget.value = snapshot
}

async function doRestore(): Promise<void> {
  if (!restoreTarget.value || busy.value) return
  busy.value = true
  try {
    await restoreSnapshot(restoreTarget.value.id)
    restoreTarget.value = null
    notify('已从快照恢复，页面即将刷新')
    window.setTimeout(() => window.location.reload(), 900)
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
    restoreTarget.value = null
  } finally {
    busy.value = false
  }
}

async function removeSnapshot(snapshot: SnapshotSummary): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await deleteSnapshot(snapshot.id)
    await refreshBackupState()
    notify('快照已删除')
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  } finally {
    busy.value = false
  }
}

onMounted(async () => {
  if (settingsStore.categories.length === 0) await settingsStore.reload()
  syncThresholds()
  demoLoaded.value = await isDemoLoaded()
  await Promise.all([refreshCounts(), refreshBackupState(), accountStore.load()])
})
</script>

<template>
  <section class="page">
    <header class="page-header">
      <h1 class="page-title">设置</h1>
    </header>

    <p v-if="flash" class="flash-flash">{{ flash }}</p>
    <p v-if="errorText" class="flash-error">{{ errorText }}</p>

    <div class="card group">
      <div class="row row--between">
        <h2 class="section-title">基础设置</h2>
      </div>

      <div class="setting-row">
        <span>主题模式</span>
        <div class="segmented" role="group" aria-label="主题模式">
          <button
            v-for="theme in themes"
            :key="theme.value"
            type="button"
            :class="{ active: settingsStore.settings.theme === theme.value }"
            @click="settingsStore.updateSettings({ theme: theme.value })"
          >
            {{ theme.label }}
          </button>
        </div>
      </div>

      <div class="setting-row">
        <span>默认货币</span>
        <select
          class="select select--inline"
          :value="settingsStore.settings.currency"
          @change="changeCurrency(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="currency in currencies" :key="currency.value" :value="currency.value">
            {{ currency.label }}
          </option>
        </select>
      </div>

      <div class="setting-row">
        <span>账户余额与初始资金</span>
        <button type="button" class="btn btn--soft btn--sm" @click="balanceSheetOpen = true">
          校准余额
        </button>
      </div>

      <div class="setting-row">
        <span>Android 自动记账与分类规则</span>
        <button type="button" class="btn btn--soft btn--sm" @click="uiStore.openAutoCapture('android')">
          配置自动记账
        </button>
      </div>

      <details class="adv-settings">
        <summary class="adv-settings__summary">高级预算与储蓄规则 ▾</summary>
        <div class="adv-settings__body">
          <div class="setting-row">
            <span>每周起始日</span>
            <select
              class="select select--inline"
              :value="settingsStore.settings.weekStart"
              @change="settingsStore.updateSettings({ weekStart: Number(($event.target as HTMLSelectElement).value) })"
            >
              <option v-for="day in weekdays" :key="day.value" :value="day.value">{{ day.label }}</option>
            </select>
          </div>

          <div class="setting-row">
            <span>每月固定储蓄日期</span>
            <div class="inline-field">
              <input
                class="input input--tiny"
                inputmode="numeric"
                :value="settingsStore.settings.monthlySavingsDay"
                aria-label="每月固定储蓄日期"
                @change="updateSavingsDay"
              />
              <span class="muted text-small">日</span>
            </div>
          </div>

          <label class="setting-row">
            <span>预算提醒（首页提示）</span>
            <input
              type="checkbox"
              class="switch"
              :checked="settingsStore.settings.remindersEnabled"
              aria-label="预算提醒"
              @change="updateReminders"
            />
          </label>

          <div class="setting-row setting-row--stack">
            <span>预算提醒阈值（%）</span>
            <div class="threshold-row">
              <label>
                <span class="field__hint">正常 ≤</span>
                <input v-model="thresholdDraft.normal" class="input input--tiny" inputmode="numeric" />
              </label>
              <label>
                <span class="field__hint">提醒 ≤</span>
                <input v-model="thresholdDraft.warn" class="input input--tiny" inputmode="numeric" />
              </label>
              <label>
                <span class="field__hint">接近上限 ≤</span>
                <input v-model="thresholdDraft.danger" class="input input--tiny" inputmode="numeric" />
              </label>
              <button type="button" class="btn btn--ghost btn--sm" @click="saveThresholds">保存</button>
            </div>
          </div>
        </div>
      </details>
    </div>

    <div class="card group">
      <div class="row row--between">
        <h2 class="section-title">资金账户</h2>
        <button type="button" class="btn btn--soft btn--sm" @click="openCreateAccount">添加账户</button>
      </div>
      <ul class="accounts-settings-list">
        <li v-for="acc in accountStore.items" :key="acc.id">
          <button type="button" class="acc-setting-row" @click="openEditAccount(acc)">
            <span class="acc-swatch" :style="{ background: acc.color }" />
            <div class="acc-setting-main">
              <strong>{{ acc.name }}</strong>
              <span class="muted text-small">{{ ACCOUNT_TYPE_LABELS[acc.type] }}</span>
            </div>
            <strong class="money">{{ formatCents(acc.balanceCents, { symbol: settingsStore.currencySymbol }) }}</strong>
          </button>
        </li>
      </ul>
    </div>

    <div class="card group">
      <div class="row row--between">
        <h2 class="section-title">支出分类</h2>
        <button type="button" class="btn btn--soft btn--sm" @click="openCreate('expense')">新增</button>
      </div>
      <ul class="category-list">
        <li v-for="category in expenseCategories" :key="category.id" class="category-item" :class="{ 'is-off': !category.isActive }">
          <button type="button" class="category-row" @click="openEdit(category)">
            <CategoryIcon :icon="category.icon" :color="category.color" :size="26" />
            <span class="category-row__name">{{ category.name }}</span>
          </button>
          <button
            v-if="!category.isActive"
            type="button"
            class="enable-link"
            @click="toggleActive(category)"
          >
            启用
          </button>
        </li>
      </ul>
    </div>

    <div class="card group">
      <div class="row row--between">
        <h2 class="section-title">收入分类</h2>
        <button type="button" class="btn btn--soft btn--sm" @click="openCreate('income')">新增</button>
      </div>
      <ul class="category-list">
        <li v-for="category in incomeCategories" :key="category.id" class="category-item" :class="{ 'is-off': !category.isActive }">
          <button type="button" class="category-row" @click="openEdit(category)">
            <CategoryIcon :icon="category.icon" :color="category.color" :size="26" />
            <span class="category-row__name">{{ category.name }}</span>
          </button>
          <button
            v-if="!category.isActive"
            type="button"
            class="enable-link"
            @click="toggleActive(category)"
          >
            启用
          </button>
        </li>
      </ul>
      <EmptyState v-if="!incomeCategories.length" title="没有收入分类" description="点右上角新增。" />
    </div>

    <div class="card group">
      <div class="row row--between">
        <h2 class="section-title">数据备份</h2>
        <span class="muted text-small">{{ dataCounts.transactions }} 笔账单 · {{ dataCounts.goals }} 个目标</span>
      </div>
      <p class="backup-status" :class="{ 'backup-status--warn': !lastBackupAt }">
        <template v-if="lastBackupAt">上次导出备份：{{ formatStamp(lastBackupAt) }}</template>
        <template v-else>尚未备份 · 数据仅保存在本机</template>
      </p>
      <div class="data-actions">
        <button type="button" class="btn btn--soft btn--sm" :disabled="busy" @click="csvImportOpen = true">
          导入微信/支付宝 CSV
        </button>
        <button type="button" class="btn btn--ghost btn--sm" :disabled="busy" @click="exportJson">导出 JSON</button>
        <button type="button" class="btn btn--ghost btn--sm" :disabled="busy" @click="pickFile">导入备份</button>
        <button type="button" class="btn btn--ghost btn--sm btn--danger-text" :disabled="busy" @click="clearConfirmOpen = true">
          清空数据
        </button>
      </div>

      <div class="csv-row">
        <label class="inline-field">
          <span class="field__hint">CSV 月份</span>
          <input v-model="csvMonth" type="month" class="input input--month" aria-label="CSV 月份" />
        </label>
        <button type="button" class="btn btn--ghost btn--sm" :disabled="busy" @click="exportCsv">
          导出 CSV{{ csvMonth ? '' : '（全部）' }}
        </button>
        <button
          v-if="!demoLoaded"
          type="button"
          class="btn btn--ghost btn--sm"
          :disabled="demoBusy"
          @click="importDemo"
        >
          导入演示数据
        </button>
        <button
          v-else
          type="button"
          class="btn btn--ghost btn--sm btn--danger-text"
          :disabled="demoBusy"
          @click="clearDemo"
        >
          清除演示数据
        </button>
      </div>

      <div v-if="snapshots.length" class="snapshot-block">
        <p class="field__hint">本地快照（最多 {{ MAX_SNAPSHOTS }} 份）</p>
        <ul class="snapshot-list">
          <li v-for="snapshot in snapshots" :key="snapshot.id">
            <div class="snapshot-main">
              <strong>{{ snapshotReasonLabel(snapshot.reason) }} · {{ formatStamp(snapshot.createdAt) }}</strong>
              <span class="muted text-small">{{ snapshot.summary }} · {{ formatSize(snapshot.sizeBytes) }}</span>
            </div>
            <button type="button" class="btn btn--ghost btn--sm" :disabled="busy" @click="askRestore(snapshot)">
              恢复
            </button>
            <button
              type="button"
              class="btn btn--ghost btn--sm btn--danger-text"
              :disabled="busy"
              @click="removeSnapshot(snapshot)"
            >
              删除
            </button>
          </li>
        </ul>
      </div>
      <input ref="fileInput" type="file" accept="application/json,.json" class="sr-only" @change="onFilePicked" />
    </div>

    <div class="card group">
      <div class="row row--between">
        <h2 class="section-title" style="margin: 0">数据自检</h2>
        <button type="button" class="btn btn--ghost btn--sm" :disabled="checking" @click="runCheck">
          {{ checking ? '检查中…' : '运行自检' }}
        </button>
      </div>

      <ul v-if="issues.length" class="issue-list">
        <li v-for="issue in issues" :key="issue.code" :class="issue.level === 'error' ? 'issue issue--error' : 'issue issue--warn'">
          <strong>{{ issue.title }}</strong>
          <span>{{ issue.detail }}</span>
        </li>
      </ul>
      <p v-else-if="checked" class="ok-text">没有发现数据问题。</p>

      <button
        v-if="issues.some((item) => item.fixable)"
        type="button"
        class="btn btn--soft btn--sm"
        :disabled="checking"
        @click="doRepair"
      >
        修复可自动修复的问题（账单月份、储蓄余额）
      </button>
    </div>

    <footer class="about-footer">
      <span class="muted text-small">Money Flow v{{ appVersion }} · 数据仅存本机</span>
      <a
        href="https://github.com/youmimier/jizhangben/releases/download/android-latest/MoneyFlow.apk"
        target="_blank"
        rel="noopener"
        class="about-link"
      >
        {{ isNative ? '检查 / 下载新版 APK ›' : '下载安卓原生 APK ›' }}
      </a>
    </footer>

    <ConfirmDialog
      :open="importConfirmOpen"
      title="导入备份并覆盖当前数据？"
      message="导入会先清空当前的分类、账单、预算、计划与储蓄数据，再写入备份内容。建议先导出一份 JSON 备份。"
      confirm-text="导入并覆盖"
      danger
      @cancel="importConfirmOpen = false"
      @confirm="doImport"
    />

    <ConfirmDialog
      :open="clearConfirmOpen"
      title="清空所有数据？"
      message="将删除全部账单、预算、计划支出、储蓄目标与流水，只保留默认分类和设置。清空前会自动存一份本地快照，可在「数据备份」里恢复。"
      confirm-text="清空"
      danger
      @cancel="clearConfirmOpen = false"
      @confirm="doClear"
    />

    <ConfirmDialog
      :open="Boolean(restoreTarget)"
      title="用这份快照覆盖当前数据？"
      message="恢复会先清空当前数据，再写入快照内容。恢复前会自动把当前数据也存一份快照，所以可以再切回来。"
      confirm-text="恢复"
      danger
      @cancel="restoreTarget = null"
      @confirm="doRestore"
    />

    <CsvImportSheet
      :open="csvImportOpen"
      @close="csvImportOpen = false"
      @imported="refreshCounts(); refreshBackupState()"
    />

    <BalanceAdjustSheet
      :open="balanceSheetOpen"
      @close="balanceSheetOpen = false"
      @updated="accountStore.load()"
    />

    <AccountSheet
      :open="accountSheetOpen"
      :account="editingAccount"
      @close="accountSheetOpen = false"
      @saved="accountStore.load()"
    />

    <AppSheet :open="sheetOpen" :title="isEditing ? '编辑分类' : '新增分类'" @close="sheetOpen = false">
      <form class="form" @submit.prevent="saveCategory">
        <label class="field">
          <span class="field__label">名称</span>
          <input v-model="form.name" class="input" maxlength="12" placeholder="例如：餐饮" />
        </label>

        <div class="field">
          <span class="field__label">类型</span>
          <div class="segmented segmented--wide">
            <button type="button" :class="{ active: form.type === 'expense' }" :disabled="isEditing" @click="form.type = 'expense'">
              支出
            </button>
            <button type="button" :class="{ active: form.type === 'income' }" :disabled="isEditing" @click="form.type = 'income'">
              收入
            </button>
          </div>
          <p v-if="isEditing" class="field__hint">类型创建后不可修改，避免历史账单分类错乱。</p>
        </div>

        <div v-if="form.type === 'expense'" class="field">
          <span class="field__label">分组</span>
          <div class="segmented segmented--wide">
            <button
              v-for="group in groups"
              :key="group.value"
              type="button"
              :class="{ active: form.group === group.value }"
              @click="form.group = group.value"
            >
              {{ group.label }}
            </button>
          </div>
        </div>

        <div class="field">
          <span class="field__label">图标</span>
          <div class="icon-grid">
            <button
              v-for="icon in ICON_NAMES"
              :key="icon"
              type="button"
              :class="{ active: form.icon === icon }"
              :aria-label="icon"
              @click="form.icon = icon"
            >
              <CategoryIcon :icon="icon" :color="form.color" :size="34" :bare="form.icon !== icon" />
            </button>
          </div>
        </div>

        <div class="field">
          <span class="field__label">颜色</span>
          <div class="color-grid">
            <button
              v-for="color in CATEGORY_COLORS"
              :key="color"
              type="button"
              class="color-dot"
              :class="{ active: form.color === color }"
              :style="{ background: color }"
              :aria-label="color"
              @click="form.color = color"
            />
          </div>
        </div>

        <label v-if="form.type === 'expense'" class="toggle-row">
          <span>
            <span class="toggle-row__title">计入预算</span>
            <span class="field__hint">关闭后该分类的支出不占用预算</span>
          </span>
          <input v-model="form.includeInBudget" type="checkbox" class="switch" />
        </label>

        <p v-if="formError" class="field__error">{{ formError }}</p>

        <div class="form__actions">
          <button v-if="isEditing" type="button" class="btn btn--ghost btn--danger-text" @click="requestRemoveEditing">
            停用 / 删除
          </button>
          <button type="submit" class="btn btn--primary" :disabled="saving">
            {{ saving ? '保存中…' : '保存' }}
          </button>
        </div>
      </form>
    </AppSheet>

    <ConfirmDialog
      :open="confirmOpen"
      :title="confirmMode === 'deactivate' ? '改为停用这个分类？' : '删除这个分类？'"
      :message="
        confirmMode === 'deactivate'
          ? '该分类已有历史账单，不能直接删除。停用后历史数据保持不变，新建账单时不再出现。'
          : '该分类还没有被任何账单使用，删除后不可恢复。'
      "
      :confirm-text="confirmMode === 'deactivate' ? '停用' : '删除'"
      danger
      @cancel="confirmOpen = false"
      @confirm="confirmRemove"
    />
  </section>
</template>

<style scoped>
.page-header {
  display: grid;
  gap: var(--space-1);
  margin: var(--space-2) 0 var(--space-4);
  padding-right: 44px;
}

.group {
  display: grid;
  gap: var(--space-3);
}

.group + .group {
  margin-top: var(--space-3);
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  font-size: var(--font-sm);
}

.setting-row--stack {
  align-items: flex-start;
  flex-direction: column;
}

.threshold-row {
  display: flex;
  align-items: flex-end;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.threshold-row label {
  display: grid;
  gap: 2px;
}

.input--tiny {
  width: 64px;
  min-height: 34px;
  text-align: center;
  padding: 4px;
}

.input--month {
  width: 136px;
  min-height: 34px;
  padding: 4px 8px;
  font-size: var(--font-xs);
}

.inline-field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.select--inline {
  width: auto;
  min-height: 34px;
  padding: 4px 10px;
  font-size: var(--font-sm);
}

.segmented button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.category-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
  gap: 8px;
}

.category-item {
  display: flex;
  align-items: center;
  gap: 4px;
  background: var(--color-bg);
  border-radius: var(--radius-sm);
  padding: 2px 4px;
}

.category-item.is-off {
  opacity: 0.5;
}

.category-row {
  display: flex;
  align-items: center;
  gap: 7px;
  flex: 1;
  min-width: 0;
  text-align: left;
  padding: 6px 4px;
  border-radius: var(--radius-sm);
}

.category-row:hover {
  background: var(--color-primary-wash);
}

.category-row__name {
  font-size: var(--font-xs);
  font-weight: 500;
  color: var(--color-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.enable-link {
  font-size: 11px;
  color: var(--color-primary);
  padding: 0 4px;
  flex: none;
}

.form {
  display: grid;
  gap: var(--space-3);
}

.segmented--wide {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
}

.segmented--wide button {
  text-align: center;
}

.icon-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(44px, 1fr));
  gap: 4px;
  max-height: 180px;
  overflow-y: auto;
  padding: 2px;
}

.icon-grid button {
  display: grid;
  place-items: center;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
}

.icon-grid button.active {
  border-color: var(--color-primary);
  background: var(--color-primary-wash);
}

.color-grid {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.color-dot {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 2px solid transparent;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.4);
}

.color-dot.active {
  border-color: var(--color-text);
}

.toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  font-size: var(--font-sm);
}

.toggle-row__title {
  display: block;
  font-weight: 500;
}

.switch {
  appearance: none;
  width: 50px;
  height: 30px;
  border-radius: var(--radius-pill);
  background: var(--color-fill-strong);
  position: relative;
  cursor: pointer;
  transition: background var(--transition-fast);
  flex: none;
}

.switch::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: #fff;
  transition: transform 240ms cubic-bezier(0.32, 0.72, 0, 1);
  box-shadow: 0 3px 8px rgba(0, 0, 0, 0.15), 0 1px 1px rgba(0, 0, 0, 0.08);
}

.switch:checked {
  background: var(--color-primary);
}

.switch:checked::after {
  transform: translateX(20px);
}

.form__actions {
  display: flex;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.form__actions .btn--primary {
  flex: 1;
}

.btn--danger-text {
  color: var(--color-danger);
}

.data-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.csv-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.demo-block {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  padding-top: var(--space-2);
  border-top: 0.5px solid var(--color-divider);
}

.backup-status {
  font-size: var(--font-xs);
  color: var(--color-text-muted);
  line-height: 1.6;
}

.backup-status--warn {
  color: var(--color-warning);
}

.snapshot-block {
  display: grid;
  gap: var(--space-2);
  padding-top: var(--space-2);
  border-top: 0.5px solid var(--color-divider);
}

.snapshot-list {
  display: grid;
  gap: var(--space-2);
}

.snapshot-list li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--color-surface-muted, color-mix(in srgb, var(--color-text) 4%, transparent));
}

.snapshot-main {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}

.snapshot-main strong {
  font-size: var(--font-xs);
  font-weight: 600;
}

.issue-list {
  display: grid;
  gap: var(--space-2);
}

.issue {
  display: grid;
  gap: 2px;
  font-size: var(--font-xs);
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  border-left: 3px solid transparent;
  line-height: 1.6;
}

.issue strong {
  font-size: var(--font-sm);
}

.issue--error {
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 8%, transparent);
  border-left-color: var(--color-danger);
}

.issue--warn {
  color: var(--color-warning);
  background: color-mix(in srgb, var(--color-warning) 10%, transparent);
  border-left-color: var(--color-warning);
}

.ok-text {
  font-size: var(--font-sm);
  color: var(--color-primary);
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

.adv-settings {
  border-top: 1px solid var(--color-divider);
  padding-top: var(--space-2);
}

.adv-settings__summary {
  font-size: var(--font-xs);
  color: var(--color-text-muted);
  cursor: pointer;
  list-style: none;
  padding: 4px 0;
}

.adv-settings__summary::-webkit-details-marker {
  display: none;
}

.adv-settings__body {
  display: grid;
  gap: var(--space-3);
  margin-top: var(--space-3);
}

.accounts-settings-list {
  display: grid;
  gap: 6px;
}

.acc-setting-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--color-bg);
  text-align: left;
  transition: background var(--transition-fast);
}

.acc-setting-row:hover {
  background: var(--color-primary-wash);
}

.acc-swatch {
  width: 10px;
  height: 28px;
  border-radius: var(--radius-pill);
  flex: none;
}

.acc-setting-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.acc-setting-main strong {
  font-size: var(--font-sm);
  font-weight: 600;
}

.about-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 4px 12px;
}

.about-link {
  font-size: var(--font-xs);
  font-weight: 600;
  color: var(--color-transfer);
}
</style>
