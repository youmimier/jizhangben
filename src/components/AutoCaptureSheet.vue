<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppSheet from '@/components/AppSheet.vue'
import CsvImportSheet from '@/components/CsvImportSheet.vue'
import { useSettingsStore } from '@/stores/settingsStore'
import { useAccountStore } from '@/stores/accountStore'
import { useTransactionStore } from '@/stores/transactionStore'
import { useBudgetStore } from '@/stores/budgetStore'
import { usePlanningStore } from '@/stores/planningStore'
import { useUiStore } from '@/stores/uiStore'
import {
  clearAutoCaptureLogs,
  commitCapturedPayment,
  deleteAutoRule,
  listAutoCaptureLogs,
  listAutoRules,
  parseBatchNotifications,
  SAMPLE_NOTIFICATIONS,
  saveAutoRule,
  type AutoCaptureLogItem,
  type AutoCategoryRule,
  type ParsedPaymentNotification,
} from '@/services/autoCaptureService'
import { readClipboardSmart } from '@/services/androidBridge'
import { formatCents } from '@/utils/money'
import type { Category } from '@/types/models'

const router = useRouter()
const settingsStore = useSettingsStore()
const accountStore = useAccountStore()
const transactionStore = useTransactionStore()
const budgetStore = useBudgetStore()
const planningStore = usePlanningStore()
const uiStore = useUiStore()

const activeTab = ref<'parse' | 'rules'>('parse')
const rawInput = ref('')
const parsedItems = ref<ParsedPaymentNotification[]>([])
const rules = ref<AutoCategoryRule[]>([])
const logs = ref<AutoCaptureLogItem[]>([])
const committing = ref(false)
const csvOpen = ref(false)
const showAdvancedMacro = ref(false)
const ruleError = ref<string | null>(null)

const ruleForm = reactive({
  keyword: '',
  categoryId: '',
  accountId: '',
})

const symbol = computed(() => settingsStore.currencySymbol)
const origin = computed(() =>
  typeof window !== 'undefined' ? window.location.origin : 'https://youmimier.github.io',
)
const basePath = computed(() => {
  const b = import.meta.env.BASE_URL || '/'
  return b.endsWith('/') ? b : `${b}/`
})

const macroNotifyUrl = computed(
  () => `${origin.value}${basePath.value}?capture=1&auto=1&text={not_title}%20{not_text}`,
)
const filterRegex = '支付|付款|消费|支出|扣款|收款|入账|到账|转出'

const categoryMap = computed(() => {
  const map: Record<string, Category> = {}
  for (const cat of settingsStore.categories) map[cat.id] = cat
  return map
})

const allActiveCategories = computed(() => [
  ...settingsStore.expenseCategories,
  ...settingsStore.incomeCategories,
])

function categoriesFor(type: ParsedPaymentNotification['type']): Category[] {
  if (type === 'income') return settingsStore.incomeCategories
  return settingsStore.expenseCategories
}

function reloadLocalMeta(): void {
  rules.value = listAutoRules()
  logs.value = listAutoCaptureLogs()
}

function reparse(): void {
  if (!rawInput.value.trim()) {
    parsedItems.value = []
    return
  }
  parsedItems.value = parseBatchNotifications(
    rawInput.value,
    settingsStore.categories,
    accountStore.items,
  )
}

watch(
  () => uiStore.autoCaptureOpen,
  async (open) => {
    if (!open) return
    activeTab.value = uiStore.autoCaptureTab === 'rules' ? 'rules' : 'parse'
    showAdvancedMacro.value = uiStore.autoCaptureTab === 'android'
    await Promise.all([
      settingsStore.categories.length === 0 ? settingsStore.reload() : Promise.resolve(),
      accountStore.load(),
    ])
    reloadLocalMeta()
    reparse()
  },
)

watch(rawInput, reparse)

async function pasteFromClipboard(): Promise<void> {
  const text = await readClipboardSmart()
  if (!text) {
    uiStore.showToast('剪贴板为空或未授权，可在下方输入框长按粘贴', { tone: 'info' })
    return
  }
  rawInput.value = text
  const hits = parseBatchNotifications(text, settingsStore.categories, accountStore.items)
  if (hits.length === 0) {
    uiStore.showToast('已粘贴，但没识别出金额，可手动微调', { tone: 'warning' })
  } else {
    uiStore.showToast(`已识别 ${hits.length} 笔，核对无误点下方入账`)
  }
}

function appendSample(text: string): void {
  rawInput.value = rawInput.value.trim() ? `${rawInput.value.trim()}\n${text}` : text
}

function updateItemCategory(idx: number, categoryId: string): void {
  const item = parsedItems.value[idx]
  if (!item) return
  item.categoryId = categoryId
  item.categoryName = categoryMap.value[categoryId]?.name ?? null
}

function updateItemAccount(idx: number, accountId: string): void {
  const item = parsedItems.value[idx]
  if (!item) return
  item.accountId = accountId
  item.accountName = accountStore.accountMap[accountId]?.name ?? '默认账户'
}

function removeParsedItem(idx: number): void {
  parsedItems.value.splice(idx, 1)
}

function learnRuleFromItem(item: ParsedPaymentNotification): void {
  if (!item.merchant || !item.categoryId || item.type === 'transfer') return
  saveAutoRule({
    keyword: item.merchant,
    type: item.type,
    categoryId: item.categoryId,
    accountId: item.accountId,
  })
  reloadLocalMeta()
  uiStore.showToast(`已记住规则：「${item.merchant}」→ ${item.categoryName ?? '已选分类'}`)
}

async function refreshStores(): Promise<void> {
  await Promise.all([
    transactionStore.refresh(),
    budgetStore.refresh(),
    planningStore.reload(),
    accountStore.load(),
  ])
  uiStore.bumpDataVersion()
}

async function commitAllParsed(): Promise<void> {
  if (committing.value || parsedItems.value.length === 0) return
  committing.value = true
  try {
    let savedCount = 0
    let dupCount = 0
    for (const item of parsedItems.value) {
      const res = await commitCapturedPayment(item, { skipDedup: false })
      if (res.status === 'saved') savedCount += 1
      else dupCount += 1
    }
    await refreshStores()
    reloadLocalMeta()
    rawInput.value = ''
    parsedItems.value = []

    const msg =
      dupCount > 0
        ? `已自动入账 ${savedCount} 笔（跳过 ${dupCount} 笔重复通知）`
        : `已自动入账并分类 ${savedCount} 笔`
    uiStore.showToast(msg)
    uiStore.closeAutoCapture()
  } catch (error) {
    uiStore.showToast(error instanceof Error ? error.message : String(error), { tone: 'danger' })
  } finally {
    committing.value = false
  }
}

async function copyText(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    uiStore.showToast(`已复制${label}`)
  } catch {
    uiStore.showToast('请长按或手动复制上方链接', { tone: 'warning' })
  }
}

async function simulateAndroidPush(): Promise<void> {
  uiStore.closeAutoCapture()
  await router.push({
    path: '/',
    query: {
      capture: '1',
      auto: '1',
      text: '支付宝：向瑞幸咖啡付款19.90元，付款方式：余额宝',
      _t: String(Date.now()),
    },
  })
}

function addManualRule(): void {
  ruleError.value = null
  try {
    const cat = categoryMap.value[ruleForm.categoryId]
    if (!cat) throw new Error('请选择目标分类')
    saveAutoRule({
      keyword: ruleForm.keyword,
      type: cat.type,
      categoryId: cat.id,
      accountId: ruleForm.accountId || null,
    })
    ruleForm.keyword = ''
    ruleForm.categoryId = ''
    ruleForm.accountId = ''
    reloadLocalMeta()
    reparse()
    uiStore.showToast('自动分类规则已保存')
  } catch (error) {
    ruleError.value = error instanceof Error ? error.message : String(error)
  }
}

function removeRule(id: string): void {
  deleteAutoRule(id)
  reloadLocalMeta()
  reparse()
}

function clearLogs(): void {
  clearAutoCaptureLogs()
  reloadLocalMeta()
}

function openCsvImporter(): void {
  csvOpen.value = true
}

async function onCsvImported(): Promise<void> {
  await refreshStores()
  uiStore.closeAutoCapture()
}
</script>

<template>
  <AppSheet :open="uiStore.autoCaptureOpen" title="自动识账" :width="480" @close="uiStore.closeAutoCapture()">
    <div class="ac-wrap">
      <div class="segmented ac-tabs" role="tablist">
        <button type="button" role="tab" :class="{ active: activeTab === 'parse' }" @click="activeTab = 'parse'">
          一键识账
        </button>
        <button type="button" role="tab" :class="{ active: activeTab === 'rules' }" @click="activeTab = 'rules'">
          分类规则 ({{ rules.length }})
        </button>
      </div>

      <!-- Tab 1: 零配置直接可用（剪贴板 + 系统分享 + 支付宝/微信 CSV 导入） -->
      <div v-if="activeTab === 'parse'" class="ac-panel">
        <div class="quick-bar">
          <button type="button" class="btn btn--primary btn--sm" @click="pasteFromClipboard">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="8" y="2" width="8" height="4" rx="1" />
              <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
            </svg>
            读剪贴板识账
          </button>
          <button type="button" class="btn btn--soft btn--sm" @click="openCsvImporter">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
            </svg>
            导入支付宝/微信账单
          </button>
        </div>

        <p class="zero-tip">
          零配置用法：手机上复制银行短信/支付账单点上方按钮；把网页「添加到主屏幕」后，也可直接用安卓<b>系统分享 → Money Flow</b>自动记账。
        </p>

        <textarea
          v-model="rawInput"
          class="textarea ac-textarea"
          rows="3"
          placeholder="直接粘贴银行短信、支付宝或微信付款记录（支持多条批量）…"
          aria-label="支付通知文本"
        />

        <div class="sample-row">
          <span class="field__hint">点样例体验：</span>
          <button
            v-for="sample in SAMPLE_NOTIFICATIONS"
            :key="sample.label"
            type="button"
            class="sample-chip"
            @click="appendSample(sample.text)"
          >
            + {{ sample.label }}
          </button>
        </div>

        <div v-if="parsedItems.length" class="preview-list">
          <div v-for="(item, idx) in parsedItems" :key="`${idx}-${item.amountCents}`" class="preview-card">
            <div class="preview-card__head">
              <div class="row" style="min-width: 0">
                <span class="src-badge">{{ item.sourceLabel }}</span>
                <strong class="preview-merchant">{{ item.note }}</strong>
                <span v-if="item.matchedRuleKeyword" class="rule-badge">规则</span>
              </div>
              <div class="row">
                <strong
                  class="money"
                  :class="item.type === 'income' ? 'amount-income' : item.type === 'transfer' ? 'amount-transfer' : ''"
                >
                  {{ item.type === 'income' ? '+' : item.type === 'transfer' ? '' : '-' }}{{ formatCents(item.amountCents, { symbol }) }}
                </strong>
                <button type="button" class="mini-close" aria-label="移除" @click="removeParsedItem(idx)">×</button>
              </div>
            </div>

            <div class="preview-card__controls">
              <select
                v-if="item.type !== 'transfer'"
                class="select select--compact"
                :value="item.categoryId ?? ''"
                aria-label="选择分类"
                @change="updateItemCategory(idx, ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="cat in categoriesFor(item.type)" :key="cat.id" :value="cat.id">
                  {{ cat.name }}
                </option>
              </select>

              <select
                class="select select--compact"
                :value="item.accountId"
                aria-label="选择账户"
                @change="updateItemAccount(idx, ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="acc in accountStore.items" :key="acc.id" :value="acc.id">
                  {{ acc.name }}
                </option>
              </select>

              <button
                v-if="item.type !== 'transfer' && item.merchant"
                type="button"
                class="btn btn--ghost btn--sm"
                title="下次遇到该商户自动套用此分类和账户"
                @click="learnRuleFromItem(item)"
              >
                记住规则
              </button>
            </div>
          </div>

          <button
            type="button"
            class="btn btn--primary btn--block"
            :disabled="committing"
            @click="commitAllParsed"
          >
            {{ committing ? '入账中…' : `一键全部入账（${parsedItems.length} 笔）` }}
          </button>
        </div>

        <p v-else-if="rawInput.trim()" class="field__hint">
          未检测到有效金额，请确认文本中包含消费/收款金额（如 38.50元）。
        </p>

        <!-- 进阶全自动监听默认收起，保持极简 -->
        <details class="adv-macro" :open="showAdvancedMacro">
          <summary class="adv-macro__summary">进阶：付款弹出通知自动入账（可选 MacroDroid）▾</summary>
          <div class="guide-card">
            <p class="muted text-small">
              在 MacroDroid 新建宏：触发器选「通知 → 收到通知（支付宝/微信/短信）」，过滤正则：
            </p>
            <div class="code-box">
              <code>{{ filterRegex }}</code>
              <button type="button" class="link-btn" @click="copyText(filterRegex, '过滤正则')">复制</button>
            </div>
            <p class="muted text-small">动作选「打开网站 / URL」，粘贴：</p>
            <div class="code-box">
              <code>{{ macroNotifyUrl }}</code>
              <button type="button" class="link-btn" @click="copyText(macroNotifyUrl, '自动记账链接')">复制</button>
            </div>
            <button type="button" class="btn btn--soft btn--sm" @click="simulateAndroidPush">
              现场模拟一次通知自动入账
            </button>
          </div>
        </details>

        <div v-if="logs.length" class="logs-box">
          <div class="row row--between">
            <span class="text-small muted">最近自动入账（{{ logs.length }}）</span>
            <button type="button" class="link-btn" @click="clearLogs">清空</button>
          </div>
          <ul class="log-list">
            <li v-for="log in logs.slice(0, 4)" :key="log.id" class="log-row">
              <div class="log-main">
                <strong>{{ log.merchant }}</strong>
                <span class="muted text-small">{{ log.sourceLabel }} · {{ log.categoryName }} · {{ log.accountName }}</span>
              </div>
              <strong class="money" :class="log.type === 'income' ? 'amount-income' : ''">
                {{ log.type === 'income' ? '+' : '-' }}{{ formatCents(log.amountCents, { symbol }) }}
              </strong>
            </li>
          </ul>
        </div>
      </div>

      <!-- Tab 2: 自定义商户自动分类规则库 -->
      <div v-else class="ac-panel">
        <form class="rule-form" @submit.prevent="addManualRule">
          <input
            v-model="ruleForm.keyword"
            class="input"
            maxlength="24"
            placeholder="商户/关键词（如：星巴克、电费、山姆）"
            aria-label="规则关键词"
          />
          <div class="rule-form__row">
            <select v-model="ruleForm.categoryId" class="select" aria-label="规则分类">
              <option value="">选择分类…</option>
              <option v-for="cat in allActiveCategories" :key="cat.id" :value="cat.id">
                {{ cat.type === 'income' ? '收 · ' : '' }}{{ cat.name }}
              </option>
            </select>
            <select v-model="ruleForm.accountId" class="select" aria-label="规则账户">
              <option value="">自动识别账户</option>
              <option v-for="acc in accountStore.items" :key="acc.id" :value="acc.id">
                {{ acc.name }}
              </option>
            </select>
          </div>
          <p v-if="ruleError" class="field__error">{{ ruleError }}</p>
          <button type="submit" class="btn btn--primary btn--sm">添加自动分类规则</button>
        </form>

        <ul v-if="rules.length" class="rule-list">
          <li v-for="rule in rules" :key="rule.id" class="rule-row">
            <div class="rule-main">
              <strong>{{ rule.keyword }}</strong>
              <span class="muted text-small">
                → {{ categoryMap[rule.categoryId]?.name ?? '已删分类' }}
                <template v-if="rule.accountId && accountStore.accountMap[rule.accountId]">
                  · {{ accountStore.accountMap[rule.accountId].name }}
                </template>
              </span>
            </div>
            <button type="button" class="mini-close" aria-label="删除规则" @click="removeRule(rule.id)">×</button>
          </li>
        </ul>
        <p v-else class="muted text-small" style="padding: 8px 0">
          暂无自定义规则。系统已内置 150+ 常见消费关键词，添加专属商户规则后将优先命中。
        </p>
      </div>
    </div>
  </AppSheet>

  <CsvImportSheet
    :open="csvOpen"
    @close="csvOpen = false"
    @imported="onCsvImported"
  />
</template>

<style scoped>
.ac-wrap {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}

.ac-tabs {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  width: 100%;
}

.ac-tabs button {
  text-align: center;
  padding: 6px 8px;
  font-size: var(--font-xs);
}

.ac-panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 11px;
}

.quick-bar {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.zero-tip {
  font-size: 11px;
  line-height: 1.5;
  color: var(--color-text-muted);
  background: var(--color-bg);
  padding: 8px 10px;
  border-radius: var(--radius-sm);
}

.sample-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.sample-chip {
  font-size: 11px;
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  background: var(--color-fill);
  color: var(--color-text);
  font-weight: 500;
  transition: background var(--transition-fast), color var(--transition-fast);
}

.sample-chip:hover {
  background: var(--color-transfer-wash);
  color: var(--color-transfer);
}

.ac-textarea {
  min-height: 76px;
  font-size: var(--font-sm);
  resize: none;
}

.preview-list {
  display: grid;
  gap: 10px;
}

.preview-card {
  display: grid;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 16px;
  background: var(--color-bg);
  border: none;
}

.preview-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.src-badge {
  font-size: 10px;
  padding: 2px 7px;
  border-radius: var(--radius-pill);
  background: var(--color-card);
  border: none;
  color: var(--color-text-muted);
  white-space: nowrap;
}

.rule-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--color-primary-wash);
  color: var(--color-primary);
  white-space: nowrap;
}

.preview-merchant {
  font-size: var(--font-sm);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-card__controls {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.select--compact {
  flex: 1;
  min-width: 96px;
  min-height: 32px;
  padding: 4px 8px;
  font-size: var(--font-xs);
  background: var(--color-card);
}

.mini-close {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  color: var(--color-text-muted);
  font-size: 16px;
}

.mini-close:hover {
  background: var(--color-danger-wash);
  color: var(--color-danger);
}

/* 可折叠进阶配置 */
.adv-macro {
  border-top: 1px solid var(--color-hairline);
  padding-top: 8px;
}

.adv-macro__summary {
  font-size: var(--font-xs);
  color: var(--color-text-muted);
  cursor: pointer;
  list-style: none;
  padding: 4px 0;
}

.adv-macro__summary::-webkit-details-marker {
  display: none;
}

.guide-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  margin-top: 8px;
  padding: 12px;
  border-radius: var(--radius-md);
  background: var(--color-bg);
  overflow: hidden;
}

.code-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-card);
  border: 1px solid var(--color-divider);
}

.code-box code {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--color-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.link-btn {
  font-size: var(--font-xs);
  font-weight: 600;
  color: var(--color-transfer);
  white-space: nowrap;
}

.logs-box {
  display: grid;
  gap: 8px;
}

.log-list,
.rule-list {
  display: grid;
  gap: 6px;
}

.log-row,
.rule-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.log-main,
.rule-main {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.log-main strong,
.rule-main strong {
  font-size: var(--font-sm);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rule-form {
  display: grid;
  gap: 8px;
  padding: 12px;
  border-radius: var(--radius-md);
  background: var(--color-bg);
}

.rule-form__row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.amount-transfer {
  color: var(--color-transfer);
}
</style>
