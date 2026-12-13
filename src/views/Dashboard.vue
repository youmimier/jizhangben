<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import MoneyCard from '@/components/MoneyCard.vue'
import BudgetProgress from '@/components/BudgetProgress.vue'
import CategoryIcon from '@/components/CategoryIcon.vue'
import MonthSwitcher from '@/components/MonthSwitcher.vue'
import PlanConfirmSheet from '@/components/PlanConfirmSheet.vue'
import BalanceAdjustSheet from '@/components/BalanceAdjustSheet.vue'
import AccountSheet from '@/components/AccountSheet.vue'
import AppSheet from '@/components/AppSheet.vue'
import { useBudgetStore } from '@/stores/budgetStore'
import { useTransactionStore } from '@/stores/transactionStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { usePlanningStore } from '@/stores/planningStore'
import { useAccountStore } from '@/stores/accountStore'
import { useUiStore } from '@/stores/uiStore'
import { ACCOUNT_TYPE_LABELS, type AccountWithBalance } from '@/services/accountService'
import {
  commitCapturedPayment,
  parseBatchNotifications,
  setupQuickAccountKit,
} from '@/services/autoCaptureService'
import {
  getNativeCaptureStatus,
  openAndroidAccessibilitySettings,
  openAndroidAppDetails,
  openAndroidAutoStartSettings,
  openAndroidListenerSettings,
  readClipboardSmart,
  requestAndroidBatteryExemption,
  requestAndroidPostNotifications,
  requestAndroidSmsPermission,
  syncRecentBankSms,
  type NativeCaptureStatus,
} from '@/services/androidBridge'
import { getFinancialDiagnostics, type FinancialDiagnostics } from '@/services/intelligenceService'
import { getPeriodInsight, type PeriodInsight, type SummaryPeriod } from '@/services/summaryService'
import {
  buildLazyQuickChips,
  computeSafeToSpend,
  formatCompactYuan,
  matchAccountByHint,
  type LazyQuickChip,
} from '@/services/autopilotService'
import { parseSmartEntry } from '@/utils/smartInput'
import { confirmPlanned } from '@/services/plannedService'
import { setMonthlyBudget } from '@/services/budgetService'
import { hapticSuccess, hapticTap } from '@/utils/haptic'
import { isDemoLoaded } from '@/services/demoService'
import { exportBackupToFile, getLastBackupAt } from '@/services/exportService'
import { db } from '@/db/db'
import { currentMonthKey, daysInMonth, formatFriendlyDate, todayKey } from '@/utils/date'
import { formatCents, percent } from '@/utils/money'
import type { Category, PlannedTransaction, Transaction } from '@/types/models'

const router = useRouter()
const budgetStore = useBudgetStore()
const transactionStore = useTransactionStore()
const settingsStore = useSettingsStore()
const planningStore = usePlanningStore()
const accountStore = useAccountStore()
const uiStore = useUiStore()

const loadError = ref<string | null>(null)
const ready = ref(false)
const demoLoaded = ref(false)
const planSheetOpen = ref(false)
const selectedPlan = ref<PlannedTransaction | null>(null)
const balanceSheetOpen = ref(false)
const accountSheetOpen = ref(false)
const editingAccount = ref<AccountWithBalance | null>(null)
const customizeOpen = ref(false)
const forecastExpanded = ref(false)

/** 当月全部流水（用于 Wallet 现金流、趋势折线、消费结构、按账户即时筛选） */
const monthTransactions = ref<Transaction[]>([])
/** 最近全部流水（含跨月，供按账户筛选最近记录） */
const recentPool = ref<Transaction[]>([])

const lastBackupAt = ref<string | null>(null)
const hasData = ref(false)
const backupBusy = ref(false)
const backupMessage = ref<string | null>(null)
const backupDismissed = ref(false)

const BACKUP_REMIND_DAYS = 7
const WIDGETS_KEY = 'moneyflow:wallet-widgets:v1'

interface WidgetPrefs {
  summary: boolean
  cashflow: boolean
  trend: boolean
  structure: boolean
  recent: boolean
  planning: boolean
}

function loadWidgetPrefs(): WidgetPrefs {
  const defaults: WidgetPrefs = {
    summary: true,
    cashflow: true,
    trend: true,
    structure: true,
    recent: true,
    planning: true,
  }
  try {
    const raw = localStorage.getItem(WIDGETS_KEY)
    if (!raw) return defaults
    return { ...defaults, ...(JSON.parse(raw) as Partial<WidgetPrefs>) }
  } catch {
    return defaults
  }
}

const widgets = reactive<WidgetPrefs>(loadWidgetPrefs())

watch(
  widgets,
  (val) => {
    try {
      localStorage.setItem(WIDGETS_KEY, JSON.stringify(val))
    } catch {
      // ignore storage errors
    }
  },
  { deep: true },
)

const backupDays = computed(() => {
  if (!lastBackupAt.value) return null
  const last = new Date(lastBackupAt.value)
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  const startOfLast = new Date(last)
  startOfLast.setHours(0, 0, 0, 0)
  return Math.max(0, Math.round((startOfToday.getTime() - startOfLast.getTime()) / 86400000))
})

const showBackupHint = computed(() => {
  if (!hasData.value || backupMessage.value || backupDismissed.value) return false
  if (lastBackupAt.value === null) return true
  return (backupDays.value ?? 0) >= BACKUP_REMIND_DAYS
})

async function quickBackup(): Promise<void> {
  if (backupBusy.value) return
  backupBusy.value = true
  try {
    await exportBackupToFile()
    lastBackupAt.value = new Date().toISOString()
    backupMessage.value = '备份已导出'
    uiStore.showToast('备份已导出')
  } catch (error) {
    backupMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    backupBusy.value = false
  }
}

const symbol = computed(() => settingsStore.currencySymbol)
const overview = computed(() => budgetStore.overview)
const isCurrentMonth = computed(() => budgetStore.month === currentMonthKey())
const hasBudget = computed(() => (overview.value?.monthBudgetCents ?? 0) > 0)

function fmt(cents: number, withSymbol = true): string {
  const text = formatCents(cents, { symbol: symbol.value, withSymbol })
  return uiStore.privacyHidden ? (withSymbol ? `${symbol.value}••••` : '••••') : text
}

const budgetRatio = computed(() => {
  const budget = overview.value?.monthBudgetCents ?? 0
  if (budget <= 0) return 0
  return (overview.value?.actualExpenseCents ?? 0) / budget
})

const budgetLevel = computed<'normal' | 'warning' | 'danger' | 'over'>(() => {
  if (!hasBudget.value) return 'normal'
  const pct = budgetRatio.value * 100
  const th = settingsStore.settings.thresholds
  if (pct > th.dangerMax) return 'over'
  if (pct > th.warnMax) return 'danger'
  if (pct > th.normalMax) return 'warning'
  return 'normal'
})

const categoryMap = computed(() => {
  const map: Record<string, Category> = {}
  for (const category of settingsStore.categories) map[category.id] = category
  return map
})

const forecast = computed(() => planningStore.forecast)
const upcomingPlans = computed(() => planningStore.upcoming)
const week = computed(() => budgetStore.currentWeek)
const activeAccount = computed(() => accountStore.selectedAccount)

/** 根据当前是否点击了某个账户卡片，筛选当月流水 */
const scopedMonthTx = computed(() => {
  const accId = accountStore.selectedAccountId
  if (!accId) return monthTransactions.value
  return monthTransactions.value.filter(
    (tx) => tx.accountId === accId || tx.toAccountId === accId,
  )
})

/* ----------------------------- Wallet 现金流对比 ----------------------------- */

const cashFlow = computed(() => {
  const accId = accountStore.selectedAccountId
  let incomeCents = 0
  let expenseCents = 0
  for (const tx of scopedMonthTx.value) {
    if (tx.type === 'income') {
      incomeCents += tx.amountCents
    } else if (tx.type === 'expense') {
      expenseCents += tx.amountCents
    } else if (tx.type === 'transfer' && accId) {
      // 查看单个账户时，转账计入该账户流入/流出；查看全部账户时转账内部抵消不计入
      if (tx.toAccountId === accId) incomeCents += tx.amountCents
      else if (tx.accountId === accId) expenseCents += tx.amountCents
    }
  }
  const maxVal = Math.max(incomeCents, expenseCents, 1)
  return {
    incomeCents,
    expenseCents,
    netCents: incomeCents - expenseCents,
    incomeWidth: incomeCents > 0 ? Math.max(6, Math.round((incomeCents / maxVal) * 100)) : 0,
    expenseWidth: expenseCents > 0 ? Math.max(6, Math.round((expenseCents / maxVal) * 100)) : 0,
  }
})

/* ----------------------------- Wallet 支出趋势折线 ----------------------------- */

const sparkline = computed(() => {
  const month = budgetStore.month || currentMonthKey()
  const totalDays = daysInMonth(month)
  const today = todayKey()
  const todayDay = Number(today.slice(8, 10)) || totalDays
  let maxExpenseDay = 1
  for (const tx of scopedMonthTx.value) {
    if (tx.type !== 'expense') continue
    const day = Number(tx.date.slice(8, 10))
    if (day > maxExpenseDay && day <= totalDays) maxExpenseDay = day
  }
  const cutoffDay =
    month === currentMonthKey() ? Math.min(totalDays, Math.max(todayDay, maxExpenseDay)) : totalDays

  const daily = new Array<number>(cutoffDay).fill(0)
  for (const tx of scopedMonthTx.value) {
    if (tx.type !== 'expense') continue
    const day = Number(tx.date.slice(8, 10))
    if (day >= 1 && day <= cutoffDay) daily[day - 1] += tx.amountCents
  }

  // 累计支出曲线（Wallet 经典的阶梯上升趋势感，更直观）
  const cumulative: number[] = []
  let running = 0
  for (const val of daily) {
    running += val
    cumulative.push(running)
  }

  const maxY = Math.max(running, 1)
  const width = 280
  const height = 68
  const padX = 4
  const padY = 6
  const usableW = width - padX * 2
  const usableH = height - padY * 2

  const pts = cumulative.map((val, idx) => {
    const x = cumulative.length === 1 ? width - padX : padX + (idx / (cumulative.length - 1)) * usableW
    const y = height - padY - (val / maxY) * usableH
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) }
  })

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ')
  const areaPath =
    pts.length > 0
      ? `${linePath} L${pts[pts.length - 1].x},${height - padY} L${pts[0].x},${height - padY} Z`
      : ''
  const lastPt = pts[pts.length - 1] ?? { x: width - padX, y: height - padY }
  const avgDailyCents = cutoffDay > 0 ? Math.round(running / cutoffDay) : 0

  return {
    totalCents: running,
    avgDailyCents,
    cutoffDay,
    hasExpense: running > 0,
    linePath,
    areaPath,
    lastPt,
  }
})

/* ----------------------------- Wallet 消费结构环形 ----------------------------- */

interface StructureSlice {
  categoryId: string
  name: string
  color: string
  totalCents: number
  share: number
  dash: string
  offset: number
}

const spendingStructure = computed<{ totalCents: number; slices: StructureSlice[] }>(() => {
  const totals = new Map<string, number>()
  let totalCents = 0
  for (const tx of scopedMonthTx.value) {
    if (tx.type !== 'expense' || !tx.categoryId) continue
    totals.set(tx.categoryId, (totals.get(tx.categoryId) ?? 0) + tx.amountCents)
    totalCents += tx.amountCents
  }
  if (totalCents === 0) return { totalCents: 0, slices: [] }

  const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1])
  const top = sorted.slice(0, 4)
  const otherCents = sorted.slice(4).reduce((s, [, v]) => s + v, 0)
  const items: Array<{ id: string; name: string; color: string; cents: number }> = top.map(([id, cents]) => {
    const cat = categoryMap.value[id]
    return {
      id,
      name: cat?.name ?? '未分类',
      color: cat?.color ?? '#8b98a8',
      cents,
    }
  })
  if (otherCents > 0) {
    items.push({ id: '__other__', name: '其他', color: '#CBD5E1', cents: otherCents })
  }

  const r = 30
  const circumference = 2 * Math.PI * r
  let acc = 0
  const slices: StructureSlice[] = items.map((item) => {
    const ratio = item.cents / totalCents
    const segLen = Math.max(2, ratio * circumference)
    const slice: StructureSlice = {
      categoryId: item.id,
      name: item.name,
      color: item.color,
      totalCents: item.cents,
      share: percent(item.cents, totalCents),
      dash: `${segLen.toFixed(1)} ${(circumference - segLen).toFixed(1)}`,
      offset: -acc,
    }
    acc += segLen
    return slice
  })

  return { totalCents, slices }
})

/* ----------------------------- 最近记录 ----------------------------- */

const displayedRecent = computed<Transaction[]>(() => {
  const accId = accountStore.selectedAccountId
  if (!accId) return transactionStore.recent.slice(0, 5)
  return recentPool.value
    .filter((tx) => tx.accountId === accId || tx.toAccountId === accId)
    .slice(0, 5)
})

function categoryOf(tx: Transaction): Category | undefined {
  return tx.categoryId ? categoryMap.value[tx.categoryId] : undefined
}

function accountName(id?: string | null): string {
  if (!id) return ''
  return accountStore.accountMap[id]?.name ?? ''
}

function txTitle(tx: Transaction): string {
  if (tx.type === 'transfer') {
    const from = accountName(tx.accountId) || '账户'
    const to = accountName(tx.toAccountId) || '账户'
    return tx.note || `${from} → ${to}`
  }
  return tx.note || categoryOf(tx)?.name || (tx.type === 'income' ? '收入' : '支出')
}

function txMeta(tx: Transaction): string {
  const dateStr = formatFriendlyDate(tx.date)
  if (tx.type === 'transfer') {
    const from = accountName(tx.accountId) || '账户'
    const to = accountName(tx.toAccountId) || '账户'
    return `${dateStr} · 转账 · ${from} → ${to}`
  }
  const cat = categoryOf(tx)?.name ?? '未分类'
  const acc = accountStore.items.length > 1 ? accountName(tx.accountId) : ''
  return acc ? `${dateStr} · ${cat} · ${acc}` : `${dateStr} · ${cat}`
}

function openCreateAccount(): void {
  editingAccount.value = null
  accountSheetOpen.value = true
}

function openEditAccount(acc: AccountWithBalance): void {
  editingAccount.value = acc
  accountSheetOpen.value = true
}

const quickKitBusy = ref(false)
async function applyQuickAccountKit(): Promise<void> {
  if (quickKitBusy.value) return
  quickKitBusy.value = true
  try {
    const count = await setupQuickAccountKit()
    await accountStore.load()
    uiStore.bumpDataVersion()
    uiStore.showToast(count > 0 ? `已一键配齐 ${count} 个常用账户（支付宝 / 微信零钱 / 银行卡）` : '常用账户已配齐')
  } finally {
    quickKitBusy.value = false
  }
}

/** 一键读取剪贴板里的银行短信/支付宝/微信付款文本并自动分类入账；未命中则直接打开自动识账面板 */
async function oneTapClipboardCapture(): Promise<void> {
  try {
    const clipText = await readClipboardSmart()
    if (clipText) {
      const parsedList = parseBatchNotifications(clipText, settingsStore.categories, accountStore.items)
      if (parsedList.length > 0) {
        let saved = 0
        let lastTxId: string | undefined
        for (const item of parsedList) {
          const res = await commitCapturedPayment(item)
          if (res.status === 'saved') {
            saved += 1
            lastTxId = res.transaction?.id
          }
        }
        if (saved > 0) {
          await Promise.all([
            transactionStore.refresh(),
            budgetStore.refresh(),
            planningStore.reload(),
            accountStore.load(),
          ])
          uiStore.bumpDataVersion()
          hapticSuccess()
          const first = parsedList[0]
          const msg =
            saved === 1
              ? `剪贴板自动入账 · ${first.note} ${first.type === 'income' ? '+' : '-'}${fmt(first.amountCents)}（${first.categoryName ?? '已分类'} · ${first.accountName}）`
              : `已从剪贴板自动入账 ${saved} 笔`
          uiStore.showToast(msg, {
            duration: 5000,
            actionLabel: saved === 1 && lastTxId ? '撤销' : undefined,
            onAction:
              saved === 1 && lastTxId
                ? async () => {
                    await transactionStore.remove(lastTxId!)
                    await Promise.all([
                      transactionStore.refresh(),
                      budgetStore.refresh(),
                      planningStore.reload(),
                      accountStore.load(),
                    ])
                    uiStore.bumpDataVersion()
                    uiStore.showToast('已撤销', { tone: 'info' })
                  }
                : undefined,
          })
          return
        }
      }
    }
  } catch {
    // 浏览器未授权剪贴板时，平滑退回到粘贴面板
  }
  uiStore.openAutoCapture('parse')
}

function openCategoryBills(categoryId: string): void {
  if (!categoryId || categoryId === '__other__') {
    void router.push('/statistics')
    return
  }
  hapticTap(8)
  void router.push({ path: '/transactions', query: { category: categoryId } })
}

/** 智能周期总结（今日 / 本周 / 本月）与财务健康诊断 */
const summaryPeriod = ref<SummaryPeriod>('month')
const summaryInsight = ref<PeriodInsight | null>(null)
const diagnostics = ref<FinancialDiagnostics | null>(null)

async function loadSummaryInsight(): Promise<void> {
  const [insight, diag] = await Promise.all([
    getPeriodInsight(summaryPeriod.value, {
      weekStart: settingsStore.settings.weekStart,
      symbol: symbol.value,
    }),
    getFinancialDiagnostics(budgetStore.month || currentMonthKey()),
  ])
  summaryInsight.value = insight
  diagnostics.value = diag
}

const quickBudgetBusy = ref(false)
const batchConfirmBusy = ref(false)
const nativeSetupExpanded = ref(false)
const nativeSetupDismissed = ref(false)

/* ----------------------------- 懒人自动驾驶：科学今日安心花 + 1秒直记 + 语音记账 ----------------------------- */

const todaySpentCents = computed(() => {
  const today = todayKey()
  let sum = 0
  for (const tx of monthTransactions.value) {
    if (tx.type === 'expense' && tx.date === today) sum += tx.amountCents
  }
  return sum
})

const safeToSpend = computed(() =>
  computeSafeToSpend({
    month: budgetStore.month || currentMonthKey(),
    monthBudgetCents: overview.value?.monthBudgetCents ?? 0,
    actualExpenseCents: overview.value?.actualExpenseCents ?? 0,
    plannedPendingCents: overview.value?.plannedPendingCents ?? 0,
    availableToSpendCents: overview.value?.availableToSpendCents ?? 0,
    monthIncomeCents: cashFlow.value.incomeCents,
    todaySpentCents: todaySpentCents.value,
    projectedExpenseCents: forecast.value?.projectedExpenseCents ?? 0,
    symbol: symbol.value,
  }),
)

const lazyChips = computed<LazyQuickChip[]>(() =>
  buildLazyQuickChips(recentPool.value, settingsStore.categories, accountStore.items),
)

const lazyInput = ref('')
const lazyBusy = ref(false)
const voiceListening = ref(false)

interface BrowserSpeechRecognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: (() => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
}

const SpeechRecCtor = computed<((new () => BrowserSpeechRecognition) | null)>(() => {
  if (typeof window === 'undefined') return null
  const w = window as unknown as Record<string, unknown>
  return ((w.SpeechRecognition || w.webkitSpeechRecognition) as (new () => BrowserSpeechRecognition) | undefined) ?? null
})

let activeSpeechRec: BrowserSpeechRecognition | null = null

const lazyPreview = computed(() => {
  const raw = lazyInput.value.trim()
  if (!raw) return null
  return parseSmartEntry(raw, settingsStore.categories, todayKey())
})

async function commitLazyExpense(params: {
  type: 'expense' | 'income'
  amountCents: number
  categoryId: string
  accountId?: string
  date?: string
  note: string
}): Promise<void> {
  if (lazyBusy.value) return
  lazyBusy.value = true
  try {
    const created = await transactionStore.create({
      type: params.type,
      amountCents: params.amountCents,
      categoryId: params.categoryId,
      accountId: params.accountId ?? accountStore.selectedAccountId ?? accountStore.defaultAccount?.id,
      date: params.date ?? todayKey(),
      note: params.note,
      budgetImpact: params.type === 'expense',
    })
    const targetMonth = budgetStore.month || currentMonthKey()
    await Promise.all([
      budgetStore.refresh(),
      transactionStore.loadRecent(5),
      planningStore.reload(),
      accountStore.load(),
      loadMonthExtras(targetMonth),
    ])
    hasData.value = true
    uiStore.bumpDataVersion()
    hapticSuccess()

    const catName = categoryMap.value[created.categoryId ?? '']?.name ?? (created.type === 'income' ? '收入' : '支出')
    const sign = created.type === 'income' ? '+' : '-'
    const amtText = `${sign}${formatCompactYuan(created.amountCents, symbol.value)}`
    uiStore.showToast(`已记 · ${created.note || catName} ${amtText}（${catName}）`, {
      duration: 5500,
      secondaryActionLabel: '改',
      onSecondaryAction: () => {
        uiStore.openEditTransaction(created)
      },
      actionLabel: '撤销',
      onAction: async () => {
        await transactionStore.remove(created.id)
        await Promise.all([
          budgetStore.refresh(),
          transactionStore.loadRecent(5),
          planningStore.reload(),
          accountStore.load(),
          loadMonthExtras(targetMonth),
        ])
        uiStore.bumpDataVersion()
        uiStore.showToast('已撤销', { tone: 'info' })
      },
    })
  } finally {
    lazyBusy.value = false
  }
}

async function tapLazyChip(chip: LazyQuickChip): Promise<void> {
  hapticTap(10)
  await commitLazyExpense({
    type: 'expense',
    amountCents: chip.amountCents,
    categoryId: chip.categoryId,
    accountId: accountStore.selectedAccountId ?? chip.accountId,
    note: chip.note,
  })
}

async function submitLazyInput(): Promise<void> {
  const parsed = lazyPreview.value
  if (!parsed || !parsed.categoryId) {
    if (lazyInput.value.trim()) {
      uiStore.showToast('试试输入「午饭 28」或「瑞幸 19.9」', { tone: 'info' })
    }
    return
  }
  const matchedAccountId = matchAccountByHint(
    parsed.accountHint,
    accountStore.items,
    accountStore.selectedAccountId,
  )
  const note = parsed.note
  lazyInput.value = ''
  await commitLazyExpense({
    type: parsed.type,
    amountCents: parsed.amountCents,
    categoryId: parsed.categoryId,
    accountId: matchedAccountId,
    date: parsed.date,
    note,
  })
}

function toggleVoiceRecord(): void {
  if (!SpeechRecCtor.value) {
    uiStore.showToast('当前环境暂不支持语音识别，直接打字如「午饭 25」回车即可', { tone: 'info' })
    return
  }
  if (voiceListening.value && activeSpeechRec) {
    activeSpeechRec.stop()
    voiceListening.value = false
    return
  }
  try {
    const rec = new SpeechRecCtor.value()
    rec.lang = 'zh-CN'
    rec.continuous = false
    rec.interimResults = false
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim()
      if (transcript) {
        lazyInput.value = transcript
        const parsed = parseSmartEntry(transcript, settingsStore.categories, todayKey())
        if (parsed && parsed.categoryId) {
          void submitLazyInput()
        } else {
          uiStore.showToast(`听到「${transcript}」，补充金额即可入账`, { tone: 'info' })
        }
      }
    }
    rec.onerror = () => {
      voiceListening.value = false
    }
    rec.onend = () => {
      voiceListening.value = false
      activeSpeechRec = null
    }
    activeSpeechRec = rec
    voiceListening.value = true
    hapticTap(10)
    rec.start()
  } catch {
    voiceListening.value = false
  }
}

async function applySmartAutoBudget(): Promise<void> {
  const yuan = Math.round(safeToSpend.value.recommendedBudgetCents / 100)
  await applyQuickBudget(yuan)
}

async function confirmAllUpcomingPlans(): Promise<void> {
  if (batchConfirmBusy.value || upcomingPlans.value.length === 0) return
  batchConfirmBusy.value = true
  try {
    const list = [...upcomingPlans.value]
    for (const plan of list) {
      await confirmPlanned(plan.id)
    }
    await afterPlanConfirmed()
    hapticSuccess()
    uiStore.showToast(`已一键确认 ${list.length} 笔到期计划入账`)
  } finally {
    batchConfirmBusy.value = false
  }
}

async function applyQuickBudget(yuan: number): Promise<void> {
  if (quickBudgetBusy.value) return
  quickBudgetBusy.value = true
  try {
    const targetMonth = budgetStore.month || currentMonthKey()
    await setMonthlyBudget(targetMonth, yuan * 100, settingsStore.settings.weekStart)
    await Promise.all([budgetStore.refresh(), loadSummaryInsight()])
    hapticSuccess()
    uiStore.showToast(`本月预算已设为 ${formatCents(yuan * 100, { symbol: symbol.value })}（已自动分配周预算）`)
  } finally {
    quickBudgetBusy.value = false
  }
}

async function copySummaryBrief(): Promise<void> {
  if (!summaryInsight.value) return
  hapticTap(10)
  const lines = [
    `【Money Flow · ${summaryInsight.value.label}财务简报】`,
    summaryInsight.value.headline,
    ...summaryInsight.value.bullets.map((b) => `· ${b}`),
  ]
  if (diagnostics.value) {
    lines.push(`· 财务健康分：${diagnostics.value.health.score} 分（${diagnostics.value.health.grade}）`)
  }
  try {
    await navigator.clipboard.writeText(lines.join('\n'))
    uiStore.showToast('已复制财务简报，可直接粘贴分享')
  } catch {
    uiStore.showToast('当前浏览器不支持自动复制', { tone: 'warning' })
  }
}

async function selectSummaryPeriod(period: SummaryPeriod): Promise<void> {
  hapticTap(8)
  summaryPeriod.value = period
  await loadSummaryInsight()
}

async function loadMonthExtras(targetMonth: string): Promise<void> {
  const [mTx, recent] = await Promise.all([
    db.transactions.where('month').equals(targetMonth).toArray(),
    db.transactions.orderBy('date').reverse().limit(40).toArray(),
    loadSummaryInsight(),
  ])
  monthTransactions.value = mTx
  recentPool.value = recent
}

async function load(): Promise<void> {
  loadError.value = null
  try {
    const targetMonth = budgetStore.month || currentMonthKey()
    const [, , , , , demo, lastBackup, txCount] = await Promise.all([
      budgetStore.load(targetMonth),
      transactionStore.loadRecent(5),
      planningStore.load(targetMonth),
      accountStore.load(),
      settingsStore.categories.length ? Promise.resolve() : settingsStore.reload(),
      isDemoLoaded(),
      getLastBackupAt(),
      db.transactions.count(),
      loadMonthExtras(targetMonth),
    ])
    demoLoaded.value = demo
    lastBackupAt.value = lastBackup
    hasData.value = txCount > 0
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : String(error)
  } finally {
    ready.value = true
  }
}

function openPlan(plan: PlannedTransaction): void {
  selectedPlan.value = plan
  planSheetOpen.value = true
}

async function afterPlanConfirmed(): Promise<void> {
  const targetMonth = budgetStore.month || currentMonthKey()
  await Promise.all([
    budgetStore.refresh(),
    transactionStore.loadRecent(5),
    planningStore.reload(),
    accountStore.load(),
    loadMonthExtras(targetMonth),
  ])
  hasData.value = (await db.transactions.count()) > 0
  uiStore.showToast('已确认入账')
}

async function changeMonth(delta: number): Promise<void> {
  await budgetStore.shiftMonth(delta)
  await Promise.all([
    planningStore.load(budgetStore.month),
    loadMonthExtras(budgetStore.month),
  ])
}

async function resetMonth(): Promise<void> {
  const m = currentMonthKey()
  await budgetStore.load(m)
  await Promise.all([planningStore.load(m), loadMonthExtras(m)])
}

watch(
  () => uiStore.dataVersion,
  async () => {
    const targetMonth = budgetStore.month || currentMonthKey()
    const [txCount] = await Promise.all([
      db.transactions.count(),
      accountStore.load(),
      loadMonthExtras(targetMonth),
    ])
    hasData.value = txCount > 0
  },
)

const nativeStatus = ref<NativeCaptureStatus>(getNativeCaptureStatus())
const syncingSms = ref(false)

async function runSmsBackfill(): Promise<void> {
  if (syncingSms.value) return
  syncingSms.value = true
  try {
    const res = await syncRecentBankSms(30)
    if (res.imported > 0) {
      await Promise.all([
        budgetStore.refresh(),
        transactionStore.refresh(),
        planningStore.reload(),
        accountStore.load(),
      ])
      uiStore.bumpDataVersion()
      uiStore.showToast(`已从近 30 天银行短信自动补录 ${res.imported} 笔并分类！`, { duration: 4500 })
    } else {
      uiStore.showToast('近 30 天银行短信已全部同步，无新增账单', { tone: 'info' })
    }
  } finally {
    syncingSms.value = false
  }
}

const nativeAllReady = computed(
  () =>
    nativeStatus.value.accessibilityOn &&
    nativeStatus.value.notificationOn &&
    nativeStatus.value.smsGranted &&
    nativeStatus.value.batteryExempt,
)

const nativeActiveLabels = computed(() => {
  const list: string[] = []
  if (nativeStatus.value.accessibilityOn) list.push('全软件识屏')
  if (nativeStatus.value.notificationOn) list.push('全软件通知')
  if (nativeStatus.value.smsGranted) list.push('银行短信')
  return list.join(' · ')
})

function refreshNativeStatus(): void {
  nativeStatus.value = getNativeCaptureStatus()
}

onMounted(() => {
  void load()
  window.addEventListener('focus', refreshNativeStatus)
  window.addEventListener('moneyflow-native-status', refreshNativeStatus)
  document.addEventListener('visibilitychange', refreshNativeStatus)
})

onBeforeUnmount(() => {
  window.removeEventListener('focus', refreshNativeStatus)
  window.removeEventListener('moneyflow-native-status', refreshNativeStatus)
  document.removeEventListener('visibilitychange', refreshNativeStatus)
})
</script>

<template>
  <section class="page" :data-ready="ready">
    <!-- 顶栏：月份切换 + 隐私掩码 + 自定义首页卡片 -->
    <header class="topbar">
      <MonthSwitcher :month="budgetStore.month" @change="changeMonth" @reset="resetMonth" />
      <div class="row">
        <button
          type="button"
          class="icon-btn"
          aria-label="自动记账"
          title="自动记账与 Android 通知监听"
          @click="uiStore.openAutoCapture('parse')"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
          </svg>
        </button>
        <button
          type="button"
          class="icon-btn"
          aria-label="自定义首页卡片"
          title="自定义首页卡片"
          @click="customizeOpen = true"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
            <path d="M4 6h16M4 12h16M4 18h16" />
            <circle cx="9" cy="6" r="2" fill="var(--color-card)" />
            <circle cx="15" cy="12" r="2" fill="var(--color-card)" />
            <circle cx="10" cy="18" r="2" fill="var(--color-card)" />
          </svg>
        </button>
        <button
          type="button"
          class="icon-btn"
          :aria-label="uiStore.privacyHidden ? '显示金额' : '隐藏金额'"
          @click="uiStore.togglePrivacy()"
        >
          <svg v-if="!uiStore.privacyHidden" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
            <path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          <svg v-else viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
            <path d="M3 3l18 18M10.6 10.6a3 3 0 0 0 4.2 4.2M9.9 5.2A10.7 10.7 0 0 1 12 5.5c6.2 0 10 6.5 10 6.5a18.2 18.2 0 0 1-3.3 4M6.5 6.8C4 8.6 2 12 2 12s3.8 6.5 10 6.5a10.4 10.4 0 0 0 3.7-.7" />
          </svg>
        </button>
      </div>
    </header>

    <RouterLink v-if="demoLoaded" to="/settings" class="slim-notice">
      含演示数据 · 去设置清除
    </RouterLink>

    <div v-if="showBackupHint" class="slim-notice backup-card">
      <span>{{ lastBackupAt ? `${backupDays} 天未备份` : '还没有备份过数据' }}</span>
      <div class="row">
        <button type="button" class="link-btn" :disabled="backupBusy" @click="quickBackup">
          {{ backupBusy ? '导出中…' : '立即备份' }}
        </button>
        <button type="button" class="dismiss-btn" aria-label="关闭" @click="backupDismissed = true">×</button>
      </div>
    </div>
    <p v-if="backupMessage" class="backup-done">{{ backupMessage }}</p>
    <p v-if="loadError" class="slim-notice text-danger">{{ loadError }}</p>

    <!-- 原生 Android APK 内专属：全软件付款自动记账三保险状态胶囊 -->
    <div v-if="nativeStatus.isNative && !nativeAllReady && !nativeSetupDismissed" class="native-compact">
      <div class="native-compact__bar">
        <div class="native-compact__text">
          <span class="live-dot live-dot--warn" />
          <span>
            {{
              !nativeStatus.accessibilityOn
                ? '开启「全软件付款自动记账」'
                : '可补充开启短信/通知，防漏记'
            }}
          </span>
        </div>
        <div class="row" style="gap: 6px">
          <button
            v-if="!nativeStatus.accessibilityOn"
            type="button"
            class="btn btn--primary btn--sm"
            @click="requestAndroidPostNotifications(); openAndroidAccessibilitySettings()"
          >
            去开启
          </button>
          <button
            v-else-if="!nativeStatus.notificationOn"
            type="button"
            class="btn btn--primary btn--sm"
            @click="openAndroidListenerSettings"
          >
            开通知监听
          </button>
          <button
            v-else-if="!nativeStatus.smsGranted"
            type="button"
            class="btn btn--primary btn--sm"
            @click="requestAndroidSmsPermission"
          >
            开短信同步
          </button>
          <button
            type="button"
            class="link-btn"
            @click="nativeSetupExpanded = !nativeSetupExpanded"
          >
            {{ nativeSetupExpanded ? '收起' : '全部开关' }}
          </button>
          <button type="button" class="dismiss-btn" aria-label="稍后提醒" @click="nativeSetupDismissed = true">×</button>
        </div>
      </div>

      <div v-if="nativeSetupExpanded" class="native-compact__body">
        <div class="native-row">
          <div class="native-row__main">
            <strong>1. 全软件付款页实时识屏（最核心）</strong>
            <span>微信/支付宝/拼多多/抖音/美团/滴滴/银行等任意软件付款成功秒记</span>
          </div>
          <span v-if="nativeStatus.accessibilityOn" class="native-ok">已开启</span>
          <button
            v-else
            type="button"
            class="btn btn--primary btn--sm"
            @click="requestAndroidPostNotifications(); openAndroidAccessibilitySettings()"
          >
            开启识屏
          </button>
        </div>

        <div class="native-row">
          <div class="native-row__main">
            <strong>2. 全软件支付通知栏监听（免密/自动扣费兜底）</strong>
            <span>后台免密支付、自动续费、App 扣款通知也能秒抓</span>
          </div>
          <span v-if="nativeStatus.notificationOn" class="native-ok">已开启</span>
          <button v-else type="button" class="btn btn--soft btn--sm" @click="openAndroidListenerSettings">
            开启通知
          </button>
        </div>

        <div class="native-row">
          <div class="native-row__main">
            <strong>3. 银行卡短信直读（锁屏刷卡兜底）</strong>
            <span>点允许即自动同步银行卡支出、退款与工资入账</span>
          </div>
          <button
            v-if="nativeStatus.smsGranted"
            type="button"
            class="btn btn--soft btn--sm"
            :disabled="syncingSms"
            @click="runSmsBackfill"
          >
            {{ syncingSms ? '补录中…' : '补录30天' }}
          </button>
          <button v-else type="button" class="btn btn--soft btn--sm" @click="requestAndroidSmsPermission">
            允许短信
          </button>
        </div>

        <div class="native-row">
          <div class="native-row__main">
            <strong>4. 小米后台保活（自启动 + 忽略电池优化）</strong>
            <span>防止澎湃 OS / MIUI 杀后台导致停止监听</span>
          </div>
          <div class="row" style="gap: 6px">
            <button type="button" class="btn btn--soft btn--sm" @click="openAndroidAutoStartSettings">
              自启动
            </button>
            <button
              v-if="!nativeStatus.batteryExempt"
              type="button"
              class="btn btn--soft btn--sm"
              @click="requestAndroidBatteryExemption"
            >
              无限制
            </button>
          </div>
        </div>

        <button
          v-if="!nativeStatus.accessibilityOn || !nativeStatus.notificationOn"
          type="button"
          class="native-unlock-link"
          @click="openAndroidAppDetails"
        >
          小米手机提示「受限制的设置」灰掉点不了？点此进应用信息 → 右上角 ⋮ 允许受限制的设置 ›
        </button>
      </div>
    </div>
    <div v-else-if="nativeStatus.isNative && nativeAllReady" class="native-banner native-banner--live">
      <div class="row" style="min-width: 0">
        <span class="live-dot" />
        <span>全软件自动记账守护中（{{ nativeActiveLabels }}）</span>
      </div>
      <button type="button" class="link-btn" :disabled="syncingSms" @click="runSmsBackfill">
        {{ syncingSms ? '同步中…' : '同步短信' }}
      </button>
    </div>

    <!-- Wallet 标志性顶部多账户彩卡区 -->
    <section class="accounts-section" aria-label="账户列表">
      <div class="accounts-strip">
        <div
          v-for="acc in accountStore.items"
          :key="acc.id"
          class="account-tile"
          :class="{ 'is-active': accountStore.selectedAccountId === acc.id }"
          :style="{ '--acc-color': acc.color }"
          role="button"
          tabindex="0"
          :aria-pressed="accountStore.selectedAccountId === acc.id"
          @click="accountStore.selectAccount(acc.id)"
          @dblclick.stop="uiStore.openQuickRecord({ type: 'expense', accountId: acc.id })"
          @keydown.enter.prevent="accountStore.selectAccount(acc.id)"
        >
          <div class="account-tile__top">
            <span class="account-tile__type">{{ ACCOUNT_TYPE_LABELS[acc.type] }}</span>
            <button
              type="button"
              class="account-tile__edit"
              :aria-label="`编辑账户 ${acc.name}`"
              title="编辑账户"
              @click.stop="openEditAccount(acc)"
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
            </button>
          </div>
          <span class="account-tile__name">{{ acc.name }}</span>
          <strong class="account-tile__amount money">{{ fmt(acc.balanceCents) }}</strong>
        </div>

        <button
          v-if="accountStore.items.length <= 1"
          type="button"
          class="account-tile account-tile--kit"
          :disabled="quickKitBusy"
          @click="applyQuickAccountKit"
        >
          <span class="account-tile__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
            </svg>
          </span>
          <span class="account-tile__add-label">一键配齐</span>
          <span class="account-tile__sub">支付宝 · 微信 · 银行卡</span>
        </button>

        <button type="button" class="account-tile account-tile--add" @click="openCreateAccount">
          <span class="account-tile__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </span>
          <span class="account-tile__add-label">添加账户</span>
        </button>
      </div>

      <div v-if="activeAccount" class="scope-banner">
        <span>
          <span class="scope-dot" :style="{ background: activeAccount.color }" />
          正在筛选账户：<strong>{{ activeAccount.name }}</strong>
        </span>
        <button type="button" class="link-btn" @click="accountStore.selectAccount(null)">查看全部</button>
      </div>
    </section>

    <div class="home-flow">
      <!-- 核心决策卡：科学零焦虑大数字 + 1秒语音/文字直记 + 4个时段1点即记胶囊 -->
      <div class="card core-card">
        <div class="hero-top">
          <MoneyCard
            :label="hasBudget ? '本月可自由支配' : '本月已花'"
            :amount-cents="hasBudget ? (overview?.availableToSpendCents ?? 0) : (overview?.actualExpenseCents ?? 0)"
            :negative-tone="hasBudget"
            :symbol="symbol"
          />
          <span
            v-if="!uiStore.privacyHidden"
            class="pace-pill"
            :class="`pace-pill--${safeToSpend.tone}`"
          >
            {{ safeToSpend.badge }}
          </span>
        </div>

        <p v-if="!uiStore.privacyHidden" class="pace-verdict">
          <span>{{ safeToSpend.headline }}</span>
          <button
            v-if="!hasBudget"
            type="button"
            class="pace-adopt"
            :disabled="quickBudgetBusy"
            @click="applySmartAutoBudget"
          >
            1键智能预算 {{ formatCompactYuan(safeToSpend.recommendedBudgetCents, symbol) }}
          </button>
        </p>

        <BudgetProgress v-if="hasBudget" :ratio="budgetRatio" :level="budgetLevel" :height="5" />

        <!-- 懒人 0.5 秒极速直记：直接打/说一句回车入账 + 时段智能 1-Tap 胶囊 -->
        <div class="lazy-dock">
          <div class="lazy-bar">
            <span class="lazy-bar__icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z" />
              </svg>
            </span>
            <input
              v-model="lazyInput"
              type="text"
              class="lazy-bar__input"
              placeholder="说或写一句直接记，如 瑞幸 19.9"
              aria-label="一句话快速记账"
              @keydown.enter.prevent="submitLazyInput"
            />
            <button
              v-if="lazyPreview"
              type="button"
              class="lazy-bar__go"
              :disabled="lazyBusy"
              @click="submitLazyInput"
            >
              记
            </button>
            <button
              v-else
              type="button"
              class="lazy-bar__mic"
              :class="{ 'is-listening': voiceListening }"
              :aria-label="voiceListening ? '停止语音记账' : '语音说一句记账'"
              title="说话直接记账（如：瑞幸十九块九）"
              @click="toggleVoiceRecord"
            >
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8" />
              </svg>
            </button>
          </div>

          <div v-if="lazyPreview" class="lazy-preview">
            <span class="lazy-preview__tag">{{ lazyPreview.categoryName ?? (lazyPreview.type === 'income' ? '收入' : '支出') }}</span>
            <span class="lazy-preview__note">{{ lazyPreview.note }}</span>
            <strong class="money" :class="lazyPreview.type === 'income' ? 'amount-income' : ''">
              {{ lazyPreview.type === 'income' ? '+' : '-' }}{{ formatCompactYuan(lazyPreview.amountCents, symbol) }}
            </strong>
            <span class="muted">回车直接记</span>
          </div>

          <div v-if="lazyChips.length" class="lazy-chips" role="group" aria-label="1点即记常用消费">
            <button
              v-for="chip in lazyChips"
              :key="chip.id"
              type="button"
              class="lazy-chip"
              :disabled="lazyBusy"
              @click="tapLazyChip(chip)"
            >
              <span class="lazy-chip__label">{{ chip.label }}</span>
              <span class="lazy-chip__amt money">{{ formatCompactYuan(chip.amountCents, symbol) }}</span>
            </button>
          </div>
        </div>

        <dl class="core-grid">
          <div v-if="hasBudget">
            <dt>本月预算</dt>
            <dd class="money">{{ fmt(overview?.monthBudgetCents ?? 0) }}</dd>
          </div>
          <div v-else>
            <dt>今日已花</dt>
            <dd class="money">{{ fmt(todaySpentCents) }}</dd>
          </div>
          <div>
            <dt>实际支出</dt>
            <dd class="money">{{ fmt(overview?.actualExpenseCents ?? 0) }}</dd>
          </div>
          <div>
            <dt>计划支出</dt>
            <dd class="money">{{ fmt(overview?.plannedPendingCents ?? 0) }}</dd>
          </div>
          <div v-if="hasBudget">
            <dt>预算剩余</dt>
            <dd class="money" :class="{ 'text-danger': (overview?.budgetRemainingCents ?? 0) < 0 }">
              {{ fmt(overview?.budgetRemainingCents ?? 0) }}
            </dd>
          </div>
          <div v-else>
            <dt>本月收入</dt>
            <dd class="money amount-income">{{ fmt(cashFlow.incomeCents) }}</dd>
          </div>
        </dl>

        <div class="core-actions">
          <button
            type="button"
            class="btn btn--primary core-actions__main"
            @click="uiStore.openQuickRecord({ type: 'expense', accountId: accountStore.selectedAccountId ?? undefined })"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            记一笔
          </button>
          <button
            type="button"
            class="btn btn--soft"
            title="一键读取剪贴板短信/支付宝自动识账"
            @click="oneTapClipboardCapture"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
            </svg>
            识账
          </button>
          <button
            type="button"
            class="btn btn--transfer"
            @click="uiStore.openQuickRecord({ type: 'transfer', accountId: accountStore.selectedAccountId ?? undefined })"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M7 16V4m0 0L3 8m4-4 4 4M17 8v12m0 0 4-4m-4 4-4-4" />
            </svg>
            转账
          </button>
        </div>

        <div class="assets-row">
          <button type="button" class="assets-btn muted text-small" @click="balanceSheetOpen = true">
            可用资金 <strong class="money">{{ fmt(overview?.cashBalanceCents ?? 0) }}</strong>
          </button>
          <RouterLink to="/savings" class="muted text-small">
            储蓄 <strong class="money">{{ fmt(overview?.savingsBalanceCents ?? 0) }}</strong>
          </RouterLink>
        </div>
      </div>

      <!-- Widget: 智能消费总结（今日 / 本周 / 本月） -->
      <div v-if="widgets.summary && summaryInsight" class="card summary-insight-card">
        <div class="widget-head">
          <div class="row">
            <span class="section-title" style="margin: 0">智能总结</span>
            <span
              v-if="diagnostics && !uiStore.privacyHidden"
              class="health-pill"
              :class="`health-pill--${diagnostics.health.tone}`"
            >
              健康 {{ diagnostics.health.score }} 分
            </span>
          </div>
          <div class="mini-seg" role="tablist" aria-label="总结周期">
            <button
              type="button"
              role="tab"
              :class="{ active: summaryPeriod === 'today' }"
              @click="selectSummaryPeriod('today')"
            >
              今日
            </button>
            <button
              type="button"
              role="tab"
              :class="{ active: summaryPeriod === 'week' }"
              @click="selectSummaryPeriod('week')"
            >
              本周
            </button>
            <button
              type="button"
              role="tab"
              :class="{ active: summaryPeriod === 'month' }"
              @click="selectSummaryPeriod('month')"
            >
              本月
            </button>
          </div>
        </div>

        <p class="insight-headline">{{ uiStore.privacyHidden ? `${summaryInsight.label}共 ${summaryInsight.txCount} 笔记录` : summaryInsight.headline }}</p>

        <ul v-if="summaryInsight.bullets.length && !uiStore.privacyHidden" class="insight-bullets">
          <li v-for="line in summaryInsight.bullets" :key="line">{{ line }}</li>
        </ul>

        <RouterLink
          v-if="!uiStore.privacyHidden && diagnostics && (diagnostics.anomalies.length || diagnostics.subscriptions.length)"
          to="/statistics"
          class="radar-strip"
        >
          <span>
            <template v-if="diagnostics.anomalies.length">
              发现 {{ diagnostics.anomalies.length }} 笔异常大额支出
            </template>
            <template v-if="diagnostics.anomalies.length && diagnostics.subscriptions.length"> · </template>
            <template v-if="diagnostics.subscriptions.length">
              发现 {{ diagnostics.subscriptions.length }} 项疑似月度订阅
            </template>
          </span>
          <span>去查看 ›</span>
        </RouterLink>

        <div class="insight-foot">
          <button type="button" class="link-btn" @click="uiStore.openAutoCapture('parse')">
            一键识账 / 导入账单 ›
          </button>
          <div class="row" style="gap: 12px">
            <button type="button" class="link-btn" @click="copySummaryBrief">复制简报</button>
            <RouterLink to="/statistics" class="link-btn">深度诊断</RouterLink>
          </div>
        </div>
      </div>

      <!-- Wallet 双列概览小组件网格（桌面并排、手机清爽单列） -->
      <div v-if="widgets.cashflow || widgets.trend" class="widget-grid">
        <!-- Widget: Wallet 现金流横条对比 -->
        <div v-if="widgets.cashflow" class="card widget-card cashflow-card">
          <div class="widget-head">
            <span class="section-title" style="margin: 0">现金流</span>
            <span class="widget-badge">{{ activeAccount ? activeAccount.name : '本月' }}</span>
          </div>

          <div class="cashflow-net">
            <span class="text-small muted">净现金流</span>
            <strong
              class="cashflow-net__val money"
              :class="cashFlow.netCents > 0 ? 'amount-income' : cashFlow.netCents < 0 ? 'text-danger' : ''"
            >
              {{ cashFlow.netCents > 0 ? '+' : '' }}{{ fmt(cashFlow.netCents) }}
            </strong>
          </div>

          <div class="cf-bars">
            <div class="cf-row">
              <div class="cf-row__meta">
                <span>收入</span>
                <strong class="money amount-income">{{ fmt(cashFlow.incomeCents) }}</strong>
              </div>
              <div class="cf-track">
                <div class="cf-fill cf-fill--income" :style="{ width: `${cashFlow.incomeWidth}%` }" />
              </div>
            </div>

            <div class="cf-row">
              <div class="cf-row__meta">
                <span>支出</span>
                <strong class="money text-danger">{{ fmt(cashFlow.expenseCents) }}</strong>
              </div>
              <div class="cf-track">
                <div class="cf-fill cf-fill--expense" :style="{ width: `${cashFlow.expenseWidth}%` }" />
              </div>
            </div>
          </div>
        </div>

        <!-- Widget: Wallet 支出累计趋势折线 -->
        <div v-if="widgets.trend" class="card widget-card trend-card">
          <div class="widget-head">
            <span class="section-title" style="margin: 0">支出趋势</span>
            <span class="widget-badge">日均 {{ fmt(sparkline.avgDailyCents) }}</span>
          </div>

          <div class="trend-summary">
            <strong class="trend-summary__val money">{{ fmt(sparkline.totalCents) }}</strong>
            <span class="text-small muted">截至 {{ sparkline.cutoffDay }} 日累计</span>
          </div>

          <div class="sparkline-wrap" aria-hidden="true">
            <svg viewBox="0 0 280 68" preserveAspectRatio="none" class="sparkline-svg">
              <defs>
                <linearGradient id="walletSparkGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="var(--color-primary)" stop-opacity="0.26" />
                  <stop offset="100%" stop-color="var(--color-primary)" stop-opacity="0" />
                </linearGradient>
              </defs>
              <path v-if="sparkline.areaPath" :d="sparkline.areaPath" fill="url(#walletSparkGrad)" />
              <path
                v-if="sparkline.linePath"
                :d="sparkline.linePath"
                fill="none"
                stroke="var(--color-primary)"
                stroke-width="2.2"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
              <circle
                v-if="sparkline.hasExpense"
                :cx="sparkline.lastPt.x"
                :cy="sparkline.lastPt.y"
                r="3.5"
                fill="var(--color-primary)"
              />
            </svg>
          </div>
        </div>
      </div>

      <!-- Widget: Wallet 消费结构环形图（有支出时呈现） -->
      <div v-if="widgets.structure && spendingStructure.slices.length" class="card structure-card">
        <div class="widget-head">
          <span class="section-title" style="margin: 0">消费结构</span>
          <RouterLink to="/statistics" class="link-btn">详细统计</RouterLink>
        </div>

        <div class="structure-body">
          <div class="donut-wrap" aria-hidden="true">
            <svg viewBox="0 0 80 80" class="donut-svg">
              <circle cx="40" cy="40" r="30" fill="none" stroke="var(--color-divider)" stroke-width="10" />
              <circle
                v-for="slice in spendingStructure.slices"
                :key="slice.categoryId"
                cx="40"
                cy="40"
                r="30"
                fill="none"
                :stroke="slice.color"
                stroke-width="10"
                :stroke-dasharray="slice.dash"
                :stroke-dashoffset="slice.offset"
                transform="rotate(-90 40 40)"
              />
            </svg>
            <span class="donut-center money">{{ spendingStructure.slices[0]?.share ?? 0 }}%</span>
          </div>

          <ul class="structure-legend">
            <li v-for="slice in spendingStructure.slices" :key="slice.categoryId">
              <button type="button" class="legend-row legend-row--btn" @click="openCategoryBills(slice.categoryId)">
                <span class="legend-dot" :style="{ background: slice.color }" />
                <span class="legend-name">{{ slice.name }}</span>
                <span class="legend-pct muted">{{ slice.share }}%</span>
                <strong class="legend-amt money">{{ fmt(slice.totalCents) }}</strong>
              </button>
            </li>
          </ul>
        </div>
      </div>

      <!-- Widget: 最近记录 -->
      <div v-if="widgets.recent" class="card">
        <div class="row row--between" style="margin-bottom: 6px">
          <span class="section-title" style="margin: 0">
            最近账单
            <span v-if="activeAccount" class="muted" style="font-weight: 400"> · {{ activeAccount.name }}</span>
          </span>
          <RouterLink to="/transactions" class="link-btn">全部</RouterLink>
        </div>

        <ul v-if="displayedRecent.length" class="grouped-list">
          <li v-for="tx in displayedRecent" :key="tx.id">
            <button type="button" class="recent-btn" @click="uiStore.openEditTransaction(tx)">
              <span v-if="tx.type === 'transfer'" class="transfer-avatar" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M7 16V4m0 0L3 8m4-4 4 4M17 8v12m0 0 4-4m-4 4-4-4" />
                </svg>
              </span>
              <CategoryIcon v-else :icon="categoryOf(tx)?.icon" :color="categoryOf(tx)?.color" :size="34" />

              <div class="recent-list__main">
                <span class="recent-list__title">{{ txTitle(tx) }}</span>
                <span class="recent-list__meta">{{ txMeta(tx) }}</span>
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
          </li>
        </ul>
        <p v-else class="muted text-small" style="padding: 8px 0">暂无账单</p>
      </div>

      <!-- Widget: 计划与预测（保留全部核心语义） -->
      <div v-if="widgets.planning" class="card card--grouped">
        <div
          v-if="isCurrentMonth && week && (week.budgetCents > 0 || week.spentCents > 0)"
          class="grouped-sec week-card"
        >
          <div class="row row--between">
            <span class="text-small muted">{{ week.budgetCents > 0 ? '本周预算' : '本周已花' }}</span>
            <span
              v-if="week.budgetCents > 0"
              class="money text-small"
              :class="week.availableToSpendCents < 0 ? 'text-danger' : ''"
            >
              余 {{ fmt(week.availableToSpendCents) }} / {{ fmt(week.budgetCents) }}
            </span>
            <span v-else class="money text-small">
              {{ fmt(week.spentCents) }}
            </span>
          </div>
        </div>

        <div class="grouped-sec">
          <div class="row row--between">
            <span class="text-small muted">即将到期</span>
            <div class="row" style="gap: 10px">
              <button
                v-if="upcomingPlans.length >= 2"
                type="button"
                class="link-btn"
                :disabled="batchConfirmBusy"
                @click="confirmAllUpcomingPlans"
              >
                {{ batchConfirmBusy ? '确认中…' : '全部确认' }}
              </button>
              <RouterLink to="/transactions?tab=plans" class="link-btn">管理</RouterLink>
            </div>
          </div>
          <ul v-if="upcomingPlans.length" class="grouped-list" style="margin-top: 6px">
            <li v-for="plan in upcomingPlans" :key="plan.id" class="upcoming-row">
              <div class="recent-list__main">
                <span class="recent-list__title">{{ plan.note || categoryMap[plan.categoryId]?.name }}</span>
                <span class="recent-list__meta">{{ formatFriendlyDate(plan.plannedDate) }}</span>
              </div>
              <span class="list-item__amount money" :class="plan.type === 'income' ? 'amount-income' : ''">
                {{ plan.type === 'income' ? '+' : '-' }}{{ fmt(plan.amountCents, false) }}
              </span>
              <button type="button" class="btn btn--soft btn--sm" @click="openPlan(plan)">确认</button>
            </li>
          </ul>
          <p v-else class="muted text-small" style="margin-top: 4px">没有待确认的计划支出</p>
        </div>

        <div class="grouped-sec forecast-card">
          <button type="button" class="forecast-head" @click="forecastExpanded = !forecastExpanded">
            <span class="text-small muted">
              {{ hasBudget ? '预计月底结余（估算值）' : '预计月底支出（估算值）' }}
            </span>
            <span
              class="money text-small"
              :class="{ 'text-danger': hasBudget && (forecast?.projectedSurplusCents ?? 0) < 0 }"
            >
              {{ fmt(hasBudget ? (forecast?.projectedSurplusCents ?? 0) : (forecast?.projectedExpenseCents ?? 0)) }}
              {{ forecastExpanded ? '▴' : '▾' }}
            </span>
          </button>
          <dl v-if="forecastExpanded" class="forecast-grid">
            <div>
              <dt>日均</dt>
              <dd class="money">{{ fmt(forecast?.dailyAverageCents ?? 0) }}</dd>
            </div>
            <div>
              <dt>剩余</dt>
              <dd class="money">{{ forecast?.daysRemaining ?? 0 }} 天</dd>
            </div>
            <div>
              <dt>预计支出</dt>
              <dd class="money">{{ fmt(forecast?.projectedExpenseCents ?? 0) }}</dd>
            </div>
            <div>
              <dt>待确认计划</dt>
              <dd class="money">{{ fmt(forecast?.pendingPlannedCents ?? 0) }}</dd>
            </div>
          </dl>
        </div>
      </div>
    </div>

    <!-- 自定义首页小组件开关 -->
    <AppSheet :open="customizeOpen" title="自定义首页卡片" :width="400" @close="customizeOpen = false">
      <div class="customize-list">
        <label class="toggle-item">
          <span>智能消费总结</span>
          <input v-model="widgets.summary" type="checkbox" class="w-switch" />
        </label>
        <label class="toggle-item">
          <span>现金流对比</span>
          <input v-model="widgets.cashflow" type="checkbox" class="w-switch" />
        </label>
        <label class="toggle-item">
          <span>本月支出趋势</span>
          <input v-model="widgets.trend" type="checkbox" class="w-switch" />
        </label>
        <label class="toggle-item">
          <span>消费结构环形图</span>
          <input v-model="widgets.structure" type="checkbox" class="w-switch" />
        </label>
        <label class="toggle-item">
          <span>最近账单</span>
          <input v-model="widgets.recent" type="checkbox" class="w-switch" />
        </label>
        <label class="toggle-item">
          <span>本周预算与计划预测</span>
          <input v-model="widgets.planning" type="checkbox" class="w-switch" />
        </label>
      </div>
    </AppSheet>

    <AccountSheet
      :open="accountSheetOpen"
      :account="editingAccount"
      @close="accountSheetOpen = false"
      @saved="load"
    />

    <PlanConfirmSheet
      :open="planSheetOpen"
      :plan="selectedPlan"
      @close="planSheetOpen = false"
      @confirmed="afterPlanConfirmed"
    />

    <BalanceAdjustSheet
      :open="balanceSheetOpen"
      @close="balanceSheetOpen = false"
      @updated="load"
    />
  </section>
</template>

<style scoped>
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin: 0 0 14px;
  padding-right: 44px;
}

@media (min-width: 960px) {
  .topbar {
    padding-right: 0;
  }
}

.slim-notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  font-size: var(--font-xs);
  color: var(--color-text-muted);
  background: var(--color-card);
  border-radius: var(--radius-md);
  padding: 9px 14px;
  margin-bottom: 12px;
}

.link-btn {
  font-size: var(--font-xs);
  font-weight: 600;
  color: var(--color-transfer);
}

.dismiss-btn {
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  color: var(--color-text-muted);
  font-size: 16px;
}

.backup-done {
  font-size: var(--font-xs);
  color: var(--color-primary);
  margin-bottom: 10px;
}

.native-card {
  display: grid;
  gap: 10px;
  padding: 13px 14px;
  border-radius: var(--radius-md);
  background: var(--color-card);
  border: 1px solid color-mix(in srgb, var(--color-primary) 26%, var(--color-divider));
  margin-bottom: 12px;
}

.native-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--font-sm);
}

.native-live-chip {
  font-size: 11px;
  color: var(--color-primary);
  background: var(--color-primary-wash);
  padding: 2px 8px;
  border-radius: var(--radius-pill);
}

.native-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--color-hairline);
}

.native-row__main {
  display: grid;
  gap: 2px;
  font-size: var(--font-xs);
}

.native-row__main strong {
  color: var(--color-text);
  font-weight: 600;
}

.native-row__main span {
  color: var(--color-text-muted);
  font-size: 11px;
}

.native-ok {
  font-size: var(--font-xs);
  font-weight: 600;
  color: var(--color-primary);
  white-space: nowrap;
}

.native-unlock-link {
  text-align: left;
  font-size: 11px;
  color: var(--color-transfer);
  padding-top: 6px;
  border-top: 1px solid var(--color-hairline);
}

.native-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-radius: var(--radius-md);
  margin-bottom: 12px;
  font-size: var(--font-xs);
}

.native-banner--live {
  justify-content: space-between;
  background: var(--color-card);
  color: var(--color-primary);
  font-weight: 500;
}

.live-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-primary);
  flex: none;
}

/* ----------------------------- Wallet 顶部账户彩卡条 ----------------------------- */

.accounts-section {
  margin-bottom: 14px;
}

.accounts-strip {
  display: flex;
  gap: 10px;
  overflow-x: auto;
  padding: 2px 2px 6px;
  scrollbar-width: none;
}

.accounts-strip::-webkit-scrollbar {
  display: none;
}

.account-tile {
  position: relative;
  overflow: hidden;
  flex: 0 0 152px;
  min-height: 88px;
  padding: 12px 14px;
  border-radius: 20px;
  background: linear-gradient(
    145deg,
    color-mix(in srgb, var(--acc-color, #24a148) 92%, #ffffff) 0%,
    var(--acc-color, #24a148) 52%,
    color-mix(in srgb, var(--acc-color, #24a148) 84%, #000) 100%
  );
  color: #fff;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 5px;
  cursor: pointer;
  user-select: none;
  box-shadow: 0 6px 18px color-mix(in srgb, var(--acc-color, #24a148) 22%, transparent);
  transition: transform var(--transition-fast), box-shadow var(--transition-fast);
}

.account-tile::before {
  content: '';
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 12% 8%, rgba(255, 255, 255, 0.24), transparent 55%);
  pointer-events: none;
}

@media (min-width: 640px) {
  .account-tile {
    flex: 0 0 168px;
  }
}

.account-tile:active {
  transform: scale(0.96);
}

.account-tile.is-active {
  box-shadow: 0 0 0 2.5px var(--color-bg), 0 0 0 4.5px var(--acc-color, #24a148);
}

.account-tile__icon {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: var(--color-fill);
  display: grid;
  place-items: center;
  margin-bottom: 2px;
}

.account-tile__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.account-tile__type {
  font-size: 10px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.2);
  color: rgba(255, 255, 255, 0.95);
}

.account-tile__edit {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  color: rgba(255, 255, 255, 0.85);
  background: rgba(255, 255, 255, 0.14);
}

.account-tile__edit:hover {
  background: rgba(255, 255, 255, 0.28);
  color: #fff;
}

.account-tile__name {
  font-size: var(--font-xs);
  font-weight: 500;
  opacity: 0.92;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-tile__amount {
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.015em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-tile--kit {
  flex: 0 0 138px;
  background: var(--color-card);
  color: var(--color-text);
  box-shadow: var(--shadow-card);
  align-items: center;
  justify-content: center;
  gap: 3px;
}

.account-tile--kit::before,
.account-tile--add::before {
  display: none;
}

.account-tile--kit .account-tile__icon {
  background: var(--color-transfer-wash);
  color: var(--color-transfer);
}

.account-tile__sub {
  font-size: 10px;
  color: var(--color-text-muted);
  white-space: nowrap;
}

.account-tile--add {
  flex: 0 0 98px;
  background: var(--color-card);
  color: var(--color-text-muted);
  box-shadow: var(--shadow-card);
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.account-tile--add:hover {
  color: var(--color-text);
}

.account-tile__plus {
  font-size: 22px;
  line-height: 1;
  font-weight: 400;
}

.account-tile__add-label {
  font-size: 11px;
  font-weight: 500;
}

.scope-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 8px;
  padding: 7px 12px;
  border-radius: var(--radius-sm);
  background: var(--color-primary-wash);
  font-size: var(--font-xs);
  color: var(--color-text);
}

.scope-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-right: 6px;
}

/* ----------------------------- 主内容卡片流 ----------------------------- */

.home-flow {
  display: grid;
  gap: 16px;
}

.core-card {
  display: grid;
  gap: 16px;
  padding: 22px 20px 18px;
}

.hero-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.pace-pill {
  flex: none;
  margin-top: 2px;
  font-size: 11px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  white-space: nowrap;
}

.pace-pill--calm {
  background: var(--color-primary-wash);
  color: var(--color-primary);
}

.pace-pill--watch {
  background: color-mix(in srgb, var(--color-warning) 14%, transparent);
  color: var(--color-warning);
}

.pace-pill--alert {
  background: var(--color-danger-wash);
  color: var(--color-danger);
}

.pace-verdict {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  font-size: var(--font-xs);
  color: var(--color-text-muted);
  line-height: 1.45;
  margin-top: -6px;
}

.pace-adopt {
  flex: none;
  font-size: 11px;
  font-weight: 600;
  color: var(--color-transfer);
  background: var(--color-transfer-wash);
  padding: 3px 10px;
  border-radius: var(--radius-pill);
  transition: transform var(--transition-fast), background var(--transition-fast);
}

.pace-adopt:active {
  transform: scale(0.96);
}

/* 懒人 0.5 秒语音/一句话直记 + 4个时段1点即记胶囊 */
.lazy-dock {
  display: grid;
  gap: 9px;
}

.lazy-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 6px 5px 13px;
  border-radius: var(--radius-pill);
  background: var(--color-fill);
  transition: box-shadow var(--transition-fast);
}

.lazy-bar:focus-within {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-transfer) 32%, transparent);
}

.lazy-bar__icon {
  display: grid;
  place-items: center;
  color: var(--color-transfer);
  flex: none;
}

.lazy-bar__input {
  flex: 1;
  width: 0;
  min-width: 0;
  border: none;
  background: transparent;
  font-size: var(--font-sm);
  color: var(--color-text);
  min-height: 32px;
}

.lazy-bar__input::placeholder {
  color: var(--color-text-muted);
}

.lazy-bar__input:focus {
  outline: none;
}

.lazy-bar__mic {
  flex: none;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  color: var(--color-text-muted);
  background: var(--color-card);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
  transition: transform var(--transition-fast), color var(--transition-fast), background var(--transition-fast);
}

.lazy-bar__mic:active {
  transform: scale(0.92);
}

.lazy-bar__mic.is-listening {
  background: var(--color-danger);
  color: #fff;
}

.lazy-bar__go {
  flex: none;
  height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-pill);
  background: var(--color-ink-cta);
  color: var(--color-ink-cta-text);
  font-size: var(--font-xs);
  font-weight: 600;
}

.lazy-preview {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: var(--radius-sm);
  background: var(--color-primary-wash);
  font-size: var(--font-xs);
}

.lazy-preview__tag {
  font-weight: 600;
  color: var(--color-primary);
}

.lazy-preview__note {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lazy-chips {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.lazy-chip {
  display: grid;
  gap: 1px;
  padding: 7px 6px;
  border-radius: 13px;
  background: var(--color-fill);
  text-align: center;
  transition: transform var(--transition-fast), background var(--transition-fast);
}

.lazy-chip:hover {
  background: var(--color-fill-strong);
}

.lazy-chip:active {
  transform: scale(0.95);
}

.lazy-chip__label {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lazy-chip__amt {
  font-size: 11px;
  color: var(--color-text-muted);
}

.native-compact {
  display: grid;
  gap: 10px;
  margin-bottom: 12px;
  padding: 10px 14px;
  border-radius: var(--radius-md);
  background: var(--color-card);
  box-shadow: var(--shadow-card);
}

.native-compact__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.native-compact__text {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: var(--font-xs);
  font-weight: 600;
  color: var(--color-text);
  min-width: 0;
}

.live-dot--warn {
  background: var(--color-warning);
}

.native-compact__body {
  display: grid;
  gap: 8px;
  padding-top: 8px;
  border-top: 0.5px solid var(--color-hairline);
}

.core-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
  margin: 0;
}

@media (min-width: 480px) {
  .core-grid {
    grid-template-columns: repeat(4, 1fr);
  }
}

.core-grid div {
  display: grid;
  gap: 2px;
}

.core-grid dt {
  font-size: 11px;
  color: var(--color-text-muted);
}

.core-grid dd {
  margin: 0;
  font-size: var(--font-sm);
  font-weight: 600;
}

.core-actions {
  display: flex;
  gap: 10px;
}

.core-actions__main {
  flex: 1;
}

.btn--transfer {
  background: var(--color-fill);
  color: var(--color-transfer);
  font-weight: 600;
}

.btn--transfer:hover {
  background: var(--color-transfer-wash);
}

.quick-budget-wrap {
  display: grid;
  gap: 8px;
}

.quick-budget-pills {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
}

.qb-pill {
  padding: 6px 4px;
  border-radius: var(--radius-sm);
  background: var(--color-primary-wash);
  color: var(--color-primary);
  font-size: var(--font-xs);
  font-weight: 600;
  text-align: center;
}

.qb-pill:hover {
  background: var(--color-primary);
  color: #fff;
}

.assets-row {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
  padding-top: 12px;
  border-top: 1px solid var(--color-hairline);
}

.assets-row strong {
  color: var(--color-text);
  font-weight: 600;
}

/* ----------------------------- Wallet 双列概览小组件 ----------------------------- */

.widget-grid {
  display: grid;
  gap: 14px;
}

@media (min-width: 720px) {
  .widget-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

.widget-card {
  display: grid;
  gap: 12px;
  align-content: start;
}

.widget-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.widget-badge {
  font-size: 11px;
  color: var(--color-text-muted);
  background: var(--color-bg);
  padding: 2px 8px;
  border-radius: var(--radius-pill);
}

/* 智能总结卡片 */
.summary-insight-card {
  display: grid;
  gap: 10px;
}

.mini-seg {
  display: inline-flex;
  background: var(--color-fill);
  border-radius: var(--radius-pill);
  padding: 2px;
  gap: 2px;
}

.mini-seg button {
  font-size: 11px;
  padding: 3px 9px;
  border-radius: var(--radius-pill);
  color: var(--color-text-muted);
  transition: background var(--transition-fast), color var(--transition-fast);
}

.mini-seg button.active {
  background: var(--color-card);
  color: var(--color-text);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08), 0 1px 1px rgba(0, 0, 0, 0.04);
}

.insight-headline {
  font-size: var(--font-md);
  font-weight: 600;
  color: var(--color-text);
}

.insight-bullets {
  display: grid;
  gap: 5px;
  font-size: var(--font-xs);
  color: var(--color-text-muted);
}

.insight-bullets li {
  position: relative;
  padding-left: 12px;
}

.insight-bullets li::before {
  content: '';
  position: absolute;
  left: 0;
  top: 7px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--color-primary);
}

.insight-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 8px;
  border-top: 1px solid var(--color-hairline);
}

.health-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
}

.health-pill--normal {
  background: var(--color-primary-wash);
  color: var(--color-primary);
}

.health-pill--warning {
  background: color-mix(in srgb, var(--color-warning) 16%, transparent);
  color: var(--color-warning);
}

.health-pill--danger {
  background: var(--color-danger-wash);
  color: var(--color-danger);
}

.radar-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-warning) 12%, transparent);
  color: var(--color-warning);
  font-size: 11px;
  font-weight: 600;
}

/* Cash Flow 横条 */
.cashflow-net {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.cashflow-net__val {
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.cf-bars {
  display: grid;
  gap: 10px;
}

.cf-row {
  display: grid;
  gap: 5px;
}

.cf-row__meta {
  display: flex;
  justify-content: space-between;
  font-size: var(--font-xs);
  color: var(--color-text-muted);
}

.cf-track {
  height: 8px;
  border-radius: var(--radius-pill);
  background: var(--color-bg);
  overflow: hidden;
}

.cf-fill {
  height: 100%;
  border-radius: var(--radius-pill);
  transition: width 300ms cubic-bezier(0.22, 1, 0.36, 1);
}

.cf-fill--income {
  background: var(--color-primary);
}

.cf-fill--expense {
  background: var(--color-danger);
}

/* 趋势折线 */
.trend-summary {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.trend-summary__val {
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.sparkline-wrap {
  height: 68px;
  width: 100%;
}

.sparkline-svg {
  width: 100%;
  height: 100%;
  display: block;
}

/* 消费结构环形 */
.structure-card {
  display: grid;
  gap: 12px;
}

.structure-body {
  display: flex;
  align-items: center;
  gap: 18px;
}

.donut-wrap {
  position: relative;
  width: 82px;
  height: 82px;
  flex: none;
}

.donut-svg {
  width: 100%;
  height: 100%;
}

.donut-center {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: var(--font-sm);
  font-weight: 700;
}

.structure-legend {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 6px;
}

.legend-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--font-xs);
}

.legend-row--btn {
  width: 100%;
  text-align: left;
  padding: 3px 4px;
  border-radius: var(--radius-sm);
  transition: background var(--transition-fast);
}

.legend-row--btn:hover {
  background: var(--color-primary-wash);
}

.legend-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
}

.legend-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.legend-pct {
  width: 34px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.legend-amt {
  font-weight: 600;
}

/* ----------------------------- 列表与分组 ----------------------------- */

.transfer-avatar {
  width: 34px;
  height: 34px;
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

.card--grouped {
  padding: 0 18px;
}

.grouped-sec {
  padding: 13px 0;
}

.grouped-sec + .grouped-sec {
  border-top: 1px solid var(--color-hairline);
}

.grouped-list {
  display: grid;
}

.grouped-list li + li {
  position: relative;
}

.grouped-list li + li::before {
  content: '';
  position: absolute;
  top: 0;
  left: 46px;
  right: 0;
  height: 0.5px;
  background: var(--color-hairline);
}

.recent-btn {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  text-align: left;
  padding: 11px 0;
}

.upcoming-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 0;
}

.recent-list__main {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}

.recent-list__title {
  font-size: var(--font-sm);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-list__meta {
  font-size: var(--font-xs);
  color: var(--color-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.forecast-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  text-align: left;
}

.forecast-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  margin: 12px 0 0;
  padding-top: 12px;
  border-top: 1px solid var(--color-hairline);
}

.forecast-grid dt {
  font-size: 11px;
  color: var(--color-text-muted);
}

.forecast-grid dd {
  margin: 2px 0 0;
  font-size: var(--font-xs);
  font-weight: 600;
}

/* 自定义首页开关 */
.customize-list {
  display: grid;
  gap: 4px;
}

.toggle-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 2px;
  border-bottom: 1px solid var(--color-hairline);
  font-size: var(--font-sm);
  cursor: pointer;
}

.toggle-item:last-child {
  border-bottom: none;
}

.w-switch {
  appearance: none;
  width: 40px;
  height: 22px;
  border-radius: var(--radius-pill);
  background: var(--color-divider);
  position: relative;
  cursor: pointer;
  flex: none;
}

.w-switch::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  transition: transform var(--transition-fast);
}

.w-switch:checked {
  background: var(--color-primary);
}

.w-switch:checked::after {
  transform: translateX(18px);
}
</style>
