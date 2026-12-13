<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppSheet from '@/components/AppSheet.vue'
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
import { formatCents } from '@/utils/money'
import type { Category } from '@/types/models'

const router = useRouter()
const settingsStore = useSettingsStore()
const accountStore = useAccountStore()
const transactionStore = useTransactionStore()
const budgetStore = useBudgetStore()
const planningStore = usePlanningStore()
const uiStore = useUiStore()

const activeTab = ref<'parse' | 'android' | 'rules'>('parse')
const rawInput = ref('')
const parsedItems = ref<ParsedPaymentNotification[]>([])
const rules = ref<AutoCategoryRule[]>([])
const logs = ref<AutoCaptureLogItem[]>([])
const committing = ref(false)
const ruleError = ref<string | null>(null)

const ruleForm = reactive({
  keyword: '',
  categoryId: '',
  accountId: '',
})

const symbol = computed(() => settingsStore.currencySymbol)
const origin = computed(() => (typeof window !== 'undefined' ? window.location.origin : 'https://main.money-flow-adj-ct3.pages.dev'))
const basePath = computed(() => {
  const b = import.meta.env.BASE_URL || '/'
  return b.endsWith('/') ? b : `${b}/`
})

const macroNotifyUrl = computed(() => `${origin.value}${basePath.value}?capture=1&auto=1&text={not_title}%20{not_text}`)
const macroSmsUrl = computed(() => `${origin.value}${basePath.value}?capture=1&auto=1&text={sms_message}`)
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
    activeTab.value = uiStore.autoCaptureTab
    await Promise.all([
      settingsStore.categories.length === 0 ? settingsStore.reload() : Promise.resolve(),
      accountStore.load(),
    ])
    reloadLocalMeta()
    reparse()
  },
)

watch(rawInput, reparse)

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
</script>

<template>
  <AppSheet :open="uiStore.autoCaptureOpen" title="自动记账中心" :width="500" @close="uiStore.closeAutoCapture()">
    <div class="ac-wrap">
      <div class="segmented ac-tabs" role="tablist">
        <button type="button" role="tab" :class="{ active: activeTab === 'parse' }" @click="activeTab = 'parse'">
          通知识别
        </button>
        <button type="button" role="tab" :class="{ active: activeTab === 'android' }" @click="activeTab = 'android'">
          Android 监听
        </button>
        <button type="button" role="tab" :class="{ active: activeTab === 'rules' }" @click="activeTab = 'rules'">
          分类规则 ({{ rules.length }})
        </button>
      </div>

      <!-- Tab 1: 粘贴短信 / 支付宝 / 微信通知批量识别入账 -->
      <div v-if="activeTab === 'parse'" class="ac-panel">
        <div class="sample-row">
          <span class="field__hint">试试样例：</span>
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

        <textarea
          v-model="rawInput"
          class="textarea ac-textarea"
          rows="3"
          placeholder="粘贴银行消费短信、支付宝或微信付款通知（支持多行批量识别，自动匹配账户与分类）…"
          aria-label="支付通知文本"
        />

        <div v-if="parsedItems.length" class="preview-list">
          <div v-for="(item, idx) in parsedItems" :key="`${idx}-${item.amountCents}`" class="preview-card">
            <div class="preview-card__head">
              <div class="row" style="min-width: 0">
                <span class="src-badge">{{ item.sourceLabel }}</span>
                <strong class="preview-merchant">{{ item.note }}</strong>
                <span v-if="item.matchedRuleKeyword" class="rule-badge">命中规则</span>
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
      </div>

      <!-- Tab 2: Android MacroDroid / Tasker 实时监听配置向导 -->
      <div v-else-if="activeTab === 'android'" class="ac-panel">
        <div class="guide-card">
          <div class="guide-step">
            <span class="step-num">1</span>
            <div class="step-body">
              <strong>安装 MacroDroid（安卓免费）并新建宏</strong>
              <p class="muted text-small">
                触发器选「通知 → 收到通知」，勾选 <b>支付宝</b>、<b>微信</b>、<b>短信 / 银行 App</b>，文本正则填：
              </p>
              <div class="code-box">
                <code>{{ filterRegex }}</code>
                <button type="button" class="link-btn" @click="copyText(filterRegex, '过滤正则')">复制</button>
              </div>
            </div>
          </div>

          <div class="guide-step">
            <span class="step-num">2</span>
            <div class="step-body">
              <strong>动作选「打开网站 / URL」，粘贴下方自动记账链接</strong>
              <p class="muted text-small">收到支付通知后自动解析商户、匹配银行卡/支付宝账户并入账（内置 2 分钟防重）：</p>
              <div class="code-box">
                <code class="code-url">{{ macroNotifyUrl }}</code>
                <button type="button" class="link-btn" @click="copyText(macroNotifyUrl, '通知监听链接')">复制</button>
              </div>
              <div class="code-box" style="margin-top: 6px">
                <code class="code-url">{{ macroSmsUrl }}</code>
                <button type="button" class="link-btn" @click="copyText(macroSmsUrl, '短信监听链接')">复制短信版</button>
              </div>
            </div>
          </div>

          <div class="guide-step">
            <span class="step-num">3</span>
            <div class="step-body">
              <strong>立刻体验一次实时自动入账</strong>
              <button type="button" class="btn btn--soft btn--sm" style="margin-top: 6px" @click="simulateAndroidPush">
                模拟收到支付宝付款通知
              </button>
            </div>
          </div>
        </div>

        <div v-if="logs.length" class="logs-box">
          <div class="row row--between">
            <span class="text-small muted">最近自动入账记录（{{ logs.length }}）</span>
            <button type="button" class="link-btn" @click="clearLogs">清空记录</button>
          </div>
          <ul class="log-list">
            <li v-for="log in logs.slice(0, 5)" :key="log.id" class="log-row">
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

      <!-- Tab 3: 自定义商户自动分类规则库 -->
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
</template>

<style scoped>
.ac-wrap {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}

.ac-tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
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
  gap: 12px;
}

.sample-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.sample-chip {
  font-size: 11px;
  padding: 3px 9px;
  border-radius: var(--radius-pill);
  background: var(--color-primary-wash);
  color: var(--color-primary);
  font-weight: 500;
}

.ac-textarea {
  min-height: 82px;
  font-size: var(--font-sm);
}

.preview-list {
  display: grid;
  gap: 10px;
}

.preview-card {
  display: grid;
  gap: 8px;
  padding: 11px 12px;
  border-radius: var(--radius-md);
  background: var(--color-bg);
  border: 1px solid var(--color-divider);
}

.preview-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.src-badge {
  font-size: 10px;
  padding: 2px 6px;
  border-radius: var(--radius-pill);
  background: var(--color-card);
  border: 1px solid var(--color-divider);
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

/* Android 向导 */
.guide-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  padding: 14px;
  border-radius: var(--radius-md);
  background: var(--color-bg);
  overflow: hidden;
}

.guide-step {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  min-width: 0;
}

.step-num {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--color-primary);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  display: grid;
  place-items: center;
  flex: none;
  margin-top: 1px;
}

.step-body {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
}

.step-body strong {
  font-size: var(--font-sm);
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
  color: var(--color-primary);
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
