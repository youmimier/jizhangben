<script setup lang="ts">
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import BottomNavigation from '@/components/BottomNavigation.vue'
import QuickRecordSheet from '@/components/QuickRecordSheet.vue'
import AutoCaptureSheet from '@/components/AutoCaptureSheet.vue'
import ToastHost from '@/components/ToastHost.vue'
import { useUiStore } from '@/stores/uiStore'
import { useTransactionStore } from '@/stores/transactionStore'
import { useBudgetStore } from '@/stores/budgetStore'
import { useAccountStore } from '@/stores/accountStore'
import { usePlanningStore } from '@/stores/planningStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { commitCapturedPayment, parseCaptureFromQuery, setupQuickAccountKit } from '@/services/autoCaptureService'
import {
  drainNativeCapturedPayments,
  getNativeCaptureStatus,
  isNativeAndroidApp,
  silentAutoCaptureNativeClipboard,
  syncRecentBankSms,
} from '@/services/androidBridge'
import { createSnapshot } from '@/services/exportService'
import { db } from '@/db/db'
import { formatCents } from '@/utils/money'

const route = useRoute()
const router = useRouter()
const uiStore = useUiStore()
const transactionStore = useTransactionStore()
const budgetStore = useBudgetStore()
const accountStore = useAccountStore()
const planningStore = usePlanningStore()
const settingsStore = useSettingsStore()

let handlingCapture = false

function readQueryStr(val: unknown): string | undefined {
  if (typeof val === 'string') return val
  if (Array.isArray(val) && typeof val[0] === 'string') return val[0]
  return undefined
}

async function handleUrlAutoCapture(): Promise<void> {
  if (handlingCapture) return
  const flag = readQueryStr(route.query.capture)
  const sharedText = readQueryStr(route.query.text)
  if (flag !== '1' && flag !== 'true' && !sharedText) return

  handlingCapture = true
  const rawQuery = {
    text: readQueryStr(route.query.text),
    amount: readQueryStr(route.query.amount),
    merchant: readQueryStr(route.query.merchant),
    note: readQueryStr(route.query.note),
    account: readQueryStr(route.query.account),
    toAccount: readQueryStr(route.query.toAccount),
    type: readQueryStr(route.query.type),
    date: readQueryStr(route.query.date),
    auto: readQueryStr(route.query.auto) !== '0',
  }

  // 立即清理 URL 参数，避免刷新页面重复入账
  const cleanQuery = { ...route.query }
  delete cleanQuery.capture
  delete cleanQuery.text
  delete cleanQuery.amount
  delete cleanQuery.merchant
  delete cleanQuery.note
  delete cleanQuery.account
  delete cleanQuery.toAccount
  delete cleanQuery.type
  delete cleanQuery.date
  delete cleanQuery.auto
  delete cleanQuery._t
  await router.replace({ path: route.path, query: cleanQuery })

  try {
    const parsed = await parseCaptureFromQuery(rawQuery)
    if (!parsed) {
      uiStore.openAutoCapture('parse')
      uiStore.showToast('未识别出有效金额，请在自动记账中心核对', { tone: 'warning' })
      return
    }

    if (!rawQuery.auto) {
      uiStore.openQuickRecord({
        type: parsed.type,
        amount: String(parsed.amountCents / 100),
        categoryId: parsed.categoryId,
        accountId: parsed.accountId,
        date: parsed.date,
        note: parsed.note,
      })
      return
    }

    const res = await commitCapturedPayment(parsed)
    if (res.status === 'duplicate') {
      uiStore.showToast('检测到重复支付通知，已自动跳过', { tone: 'info' })
      return
    }

    await Promise.all([
      transactionStore.refresh(),
      budgetStore.refresh(),
      planningStore.reload(),
      accountStore.load(),
    ])
    uiStore.bumpDataVersion()

    const sym = settingsStore.currencySymbol
    const sign = parsed.type === 'income' ? '+' : parsed.type === 'transfer' ? '' : '-'
    const amtText = `${sign}${formatCents(parsed.amountCents, { symbol: sym })}`
    const tag = parsed.categoryName ? `${parsed.categoryName} · ${parsed.accountName}` : parsed.accountName
    const createdTx = res.transaction
    const createdId = createdTx?.id

    uiStore.showToast(`已自动记 · ${parsed.note} ${amtText}（${tag}）`, {
      duration: 5500,
      secondaryActionLabel: createdTx ? '改' : undefined,
      onSecondaryAction: createdTx
        ? () => {
            uiStore.openEditTransaction(createdTx)
          }
        : undefined,
      actionLabel: createdId ? '撤销' : undefined,
      onAction: createdId
        ? async () => {
            await transactionStore.remove(createdId)
            await Promise.all([
              transactionStore.refresh(),
              budgetStore.refresh(),
              planningStore.reload(),
              accountStore.load(),
            ])
            uiStore.bumpDataVersion()
            uiStore.showToast('已撤销自动记账', { tone: 'info' })
          }
        : undefined,
    })
  } catch (error) {
    uiStore.showToast(error instanceof Error ? error.message : String(error), { tone: 'danger' })
  } finally {
    handlingCapture = false
  }
}

function triggerShortcutAction(action: string): void {
  if (action === 'expense' || action === 'income' || action === 'transfer') {
    uiStore.openQuickRecord({ type: action })
  } else if (action === 'capture') {
    uiStore.openAutoCapture('parse')
  }
}

watch(
  () => [route.query.capture, route.query.text, route.query.shortcut],
  async () => {
    const shortcut = readQueryStr(route.query.shortcut)
    if (shortcut) {
      const clean = { ...route.query }
      delete clean.shortcut
      await router.replace({ path: route.path, query: clean })
      triggerShortcutAction(shortcut)
      return
    }
    void handleUrlAutoCapture()
  },
  { immediate: true },
)

/** 设置页自身就是入口，不再显示右上角设置按钮 */
const showSettingsEntry = computed(() => route.name !== 'settings')
/** 仅在记账页显示右下角悬浮 + 按钮，其余页面彻底消除遮挡，改为顶栏轻入口 */
const showFloatingFab = computed(() => route.name === 'transactions')
const showTopAddBtn = computed(() => route.name !== 'transactions' && route.name !== 'settings' && route.name !== 'dashboard')

function onGlobalKeydown(event: KeyboardEvent): void {
  if (event.metaKey || event.ctrlKey || event.altKey) return
  const target = event.target as HTMLElement | null
  const tag = target?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return
  if (event.key === 'n' || event.key === 'N') {
    if (!uiStore.quickRecordOpen) {
      event.preventDefault()
      uiStore.openQuickRecord({ type: 'expense' })
    }
  }
}

let drainingNative = false
let syncingAutoSms = false

const AUTO_KIT_KEY = 'moneyflow:auto-kit-done:v1'
const AUTO_SMS_TS_KEY = 'moneyflow:auto-sms-sync-ts:v1'
const AUTO_SNAPSHOT_TS_KEY = 'moneyflow:auto-snapshot-ts:v1'
const AUTO_SMS_INTERVAL_MS = 5 * 60 * 1000
const AUTO_SNAPSHOT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000

async function runAutoBackgroundTasks(forceSms = false): Promise<void> {
  // 1. 全自动 7 天滚动本地快照（有 >= 5 笔数据时静默保护，最多保留 3 份）
  try {
    const lastSnap = Number(localStorage.getItem(AUTO_SNAPSHOT_TS_KEY) || '0')
    if (Date.now() - lastSnap > AUTO_SNAPSHOT_INTERVAL_MS) {
      const count = await db.transactions.count()
      if (count >= 5) {
        await createSnapshot('manual')
        localStorage.setItem(AUTO_SNAPSHOT_TS_KEY, String(Date.now()))
      }
    }
  } catch {
    // ignore background snapshot errors
  }

  if (!isNativeAndroidApp()) return

  // 2. Android 原生首次打开自动配齐「支付宝 / 微信零钱 / 银行卡」
  try {
    if (!localStorage.getItem(AUTO_KIT_KEY)) {
      const added = await setupQuickAccountKit()
      localStorage.setItem(AUTO_KIT_KEY, '1')
      if (added > 0) {
        await accountStore.load()
        uiStore.bumpDataVersion()
      }
    }
  } catch {
    // ignore
  }

  // 3. 已授权短信时全自动补扫近 30 天遗漏的银行短信（自动去重，即使曾被杀后台也零漏记）
  const status = getNativeCaptureStatus()
  if (status.smsGranted && !syncingAutoSms) {
    const lastSmsTs = Number(localStorage.getItem(AUTO_SMS_TS_KEY) || '0')
    if (forceSms || Date.now() - lastSmsTs > AUTO_SMS_INTERVAL_MS) {
      syncingAutoSms = true
      try {
        const res = await syncRecentBankSms(30)
        localStorage.setItem(AUTO_SMS_TS_KEY, String(Date.now()))
        if (res.imported > 0) {
          await Promise.all([
            transactionStore.refresh(),
            budgetStore.refresh(),
            planningStore.reload(),
            accountStore.load(),
          ])
          uiStore.bumpDataVersion()
          uiStore.showToast(`已自动同步 ${res.imported} 笔银行卡短信账单并分类`, { duration: 4000 })
        }
      } finally {
        syncingAutoSms = false
      }
    }
  }
}

async function syncNativePayments(): Promise<void> {
  if (!isNativeAndroidApp() || drainingNative) return
  drainingNative = true
  try {
    const [queueRes, clipRes] = await Promise.all([
      drainNativeCapturedPayments(),
      silentAutoCaptureNativeClipboard(),
    ])
    const saved = [...queueRes.saved, ...clipRes.saved]
    const txs = [...queueRes.transactions, ...clipRes.transactions]
    if (saved.length === 0) return

    await Promise.all([
      transactionStore.refresh(),
      budgetStore.refresh(),
      planningStore.reload(),
      accountStore.load(),
    ])
    uiStore.bumpDataVersion()
    const sym = settingsStore.currencySymbol
    if (saved.length === 1) {
      const first = saved[0]
      const firstTx = txs[0]
      const sign = first.type === 'income' ? '+' : first.type === 'transfer' ? '' : '-'
      uiStore.showToast(
        `已自动收账 · ${first.note} ${sign}${formatCents(first.amountCents, { symbol: sym })}（${first.categoryName ?? '已分类'}）`,
        {
          duration: 5500,
          secondaryActionLabel: firstTx ? '改' : undefined,
          onSecondaryAction: firstTx ? () => uiStore.openEditTransaction(firstTx) : undefined,
          actionLabel: firstTx ? '撤销' : undefined,
          onAction: firstTx
            ? async () => {
                await transactionStore.remove(firstTx.id)
                await Promise.all([
                  transactionStore.refresh(),
                  budgetStore.refresh(),
                  planningStore.reload(),
                  accountStore.load(),
                ])
                uiStore.bumpDataVersion()
                uiStore.showToast('已撤销自动收账', { tone: 'info' })
              }
            : undefined,
        },
      )
    } else {
      uiStore.showToast(`已静默自动收账并分类 ${saved.length} 笔`, { duration: 4500 })
    }
  } finally {
    drainingNative = false
  }
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') {
    void syncNativePayments()
    void runAutoBackgroundTasks(false)
  }
}

function onNativeStatusChanged(): void {
  void syncNativePayments()
  void runAutoBackgroundTasks(true)
}

onMounted(() => {
  window.addEventListener('keydown', onGlobalKeydown)
  window.addEventListener('moneyflow-native-status', onNativeStatusChanged)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.__onAndroidPaymentCaptured = () => {
    void syncNativePayments()
  }
  window.__onAndroidShortcut = (action: string) => {
    triggerShortcutAction(action)
  }
  void syncNativePayments()
  void runAutoBackgroundTasks(false)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown)
  window.removeEventListener('moneyflow-native-status', onNativeStatusChanged)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  delete window.__onAndroidPaymentCaptured
  delete window.__onAndroidShortcut
})
</script>

<template>
  <div class="app-shell">
    <BottomNavigation />

    <div class="app-main">
      <!-- PWA 新版本更新提示条 -->
      <div v-if="uiStore.updateAvailable" class="update-banner" role="status">
        <span>发现新版本，刷新即可体验最新优化</span>
        <button type="button" class="btn btn--primary btn--sm" @click="uiStore.applyAppUpdate()">
          立即更新
        </button>
      </div>

      <RouterView />
    </div>

    <!-- 移动端右上角轻量操作组（无遮挡） -->
    <div v-if="showSettingsEntry" class="mobile-corner">
      <button
        v-if="showTopAddBtn"
        type="button"
        class="corner-btn corner-btn--primary"
        aria-label="记一笔"
        @click="uiStore.openQuickRecord({ type: 'expense' })"
      >
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
      <RouterLink to="/settings" class="corner-btn" aria-label="设置">
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6">
          <circle cx="12" cy="12" r="3.2" />
          <path
            d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.3a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09A1.7 1.7 0 0 0 21 10.09H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1.03z"
          />
        </svg>
      </RouterLink>
    </div>

    <!-- 仅在记账页显示悬浮记一笔按钮，彻底避免遮挡首页/统计/存钱金额 -->
    <button
      v-if="showFloatingFab"
      type="button"
      class="fab global-fab"
      aria-label="记一笔"
      @click="uiStore.openQuickRecord({ type: 'expense' })"
    >
      <svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
        <path d="M12 5v14M5 12h14" />
      </svg>
    </button>

    <QuickRecordSheet />
    <AutoCaptureSheet />
    <ToastHost />
  </div>
</template>

<style scoped>
.update-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 10px var(--space-4);
  background: var(--color-primary-wash);
  border-bottom: 1px solid var(--color-divider);
  font-size: var(--font-sm);
  color: var(--color-text);
}

.mobile-corner {
  position: fixed;
  top: calc(var(--safe-top) + 18px);
  right: 14px;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 8px;
}

.corner-btn {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--color-card) 86%, transparent);
  -webkit-backdrop-filter: saturate(180%) blur(18px);
  backdrop-filter: saturate(180%) blur(18px);
  color: var(--color-text);
  box-shadow: var(--shadow-card);
  transition: color var(--transition-fast), transform var(--transition-fast);
}

.corner-btn--primary {
  background: var(--color-ink-cta);
  color: var(--color-ink-cta-text);
}

.corner-btn:active {
  transform: scale(0.92);
}

.global-fab {
  position: fixed;
  right: 18px;
  bottom: calc(var(--nav-height) + var(--safe-bottom) + 16px);
  width: 52px;
  height: 52px;
  border-radius: var(--radius-pill);
  background: var(--color-ink-cta);
  color: var(--color-ink-cta-text);
  display: grid;
  place-items: center;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.22);
  z-index: 25;
  transition: transform var(--transition-fast), opacity var(--transition-fast);
}

.global-fab:active {
  transform: scale(0.92);
}

@media (min-width: 960px) {
  .mobile-corner,
  .global-fab {
    display: none;
  }
}
</style>
