<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import AppSheet from '@/components/AppSheet.vue'
import AccountSheet from '@/components/AccountSheet.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import CategoryIcon from '@/components/CategoryIcon.vue'
import { useTransactionStore } from '@/stores/transactionStore'
import { useBudgetStore } from '@/stores/budgetStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { usePlanningStore } from '@/stores/planningStore'
import { useAccountStore } from '@/stores/accountStore'
import { useUiStore } from '@/stores/uiStore'
import { listRecentTransactions } from '@/services/transactionService'
import { addDays, formatFriendlyDate, todayKey } from '@/utils/date'
import { formatCents, toYuanString } from '@/utils/money'
import { applyKeypadKey, evaluateAmountExpression } from '@/utils/expression'
import { matchCategoryByText } from '@/utils/smartInput'
import { parsePaymentNotification, saveAutoRule } from '@/services/autoCaptureService'
import { hapticSuccess, hapticTap } from '@/utils/haptic'
import type { Category, Transaction, TransactionType } from '@/types/models'

const transactionStore = useTransactionStore()
const budgetStore = useBudgetStore()
const settingsStore = useSettingsStore()
const planningStore = usePlanningStore()
const accountStore = useAccountStore()
const uiStore = useUiStore()

const symbol = computed(() => settingsStore.currencySymbol)

interface FormState {
  type: TransactionType
  amount: string
  categoryId: string
  accountId: string
  toAccountId: string
  date: string
  time: string
  note: string
  budgetImpact: boolean
}

const form = reactive<FormState>({
  type: 'expense',
  amount: '',
  categoryId: '',
  accountId: 'account-default',
  toAccountId: '',
  date: todayKey(),
  time: '',
  note: '',
  budgetImpact: true,
})

const submitting = ref(false)
const formError = ref<string | null>(null)
const showKeypad = ref(false)
const showMore = ref(false)
const noteFocused = ref(false)
const manualCategoryPicked = ref(false)
const addAccountOpen = ref(false)
const flashText = ref('')
const amountInputEl = ref<HTMLInputElement | null>(null)
const historyTx = ref<Transaction[]>([])

const flashParsed = computed(() => {
  const txt = flashText.value.trim()
  if (!txt) return null
  return parsePaymentNotification(txt, settingsStore.categories, accountStore.items)
})

/** 最近高频消费 1 键复用胶囊（最多 3 个，点一下立即填入全部字段） */
const recentHabits = computed(() => {
  if (isEditing.value) return []
  const seen = new Set<string>()
  const out: Array<{ key: string; label: string; tx: Transaction }> = []
  for (const tx of historyTx.value) {
    if (tx.type !== 'expense' && tx.type !== 'income') continue
    const title = tx.note.trim() || (tx.categoryId ? categoryNameMap.value[tx.categoryId] ?? '' : '')
    if (!title || title.startsWith('演示')) continue
    const key = `${tx.type}|${title}|${tx.amountCents}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      key,
      label: `${title} ${formatCents(tx.amountCents, { symbol: symbol.value })}`,
      tx,
    })
    if (out.length >= 3) break
  }
  return out
})

function applyHabit(tx: Transaction): void {
  hapticTap(10)
  form.type = tx.type
  form.amount = toYuanString(tx.amountCents)
  form.categoryId = tx.categoryId ?? ''
  form.accountId = tx.accountId || form.accountId
  form.note = tx.note
  manualCategoryPicked.value = Boolean(tx.categoryId)
}

async function submitFlashEntry(): Promise<void> {
  const parsed = flashParsed.value
  if (!parsed || submitting.value) return
  submitting.value = true
  formError.value = null
  try {
    await transactionStore.create({
      type: parsed.type,
      amountCents: parsed.amountCents,
      categoryId: parsed.type === 'transfer' ? null : parsed.categoryId,
      accountId: parsed.accountId,
      toAccountId: parsed.type === 'transfer' ? parsed.toAccountId : null,
      date: parsed.date,
      time: parsed.time,
      note: parsed.note,
      budgetImpact: parsed.type === 'expense',
    })
    await refreshAllStores()
    hapticSuccess()
    flashText.value = ''
    uiStore.closeQuickRecord()
    const sign = parsed.type === 'income' ? '+' : parsed.type === 'transfer' ? '' : '-'
    uiStore.showToast(
      `已闪记 · ${parsed.note} ${sign}${formatCents(parsed.amountCents, { symbol: symbol.value })}（${parsed.categoryName ?? '转账'} · ${parsed.accountName}）`,
    )
  } catch (error) {
    formError.value = error instanceof Error ? error.message : String(error)
  } finally {
    submitting.value = false
  }
}

const editingTx = computed(() => uiStore.editingTransaction)
const isEditing = computed(() => Boolean(editingTx.value))
const sheetTitle = computed(() => (isEditing.value ? '编辑账单' : '记一笔'))

const expressionResult = computed(() => evaluateAmountExpression(form.amount))
const amountCents = computed(() => expressionResult.value.cents ?? 0)

const stageClass = computed(() => `stage--${form.type}`)
const amountPrefix = computed(() => {
  if (form.type === 'income') return `+${symbol.value}`
  if (form.type === 'transfer') return symbol.value
  return `−${symbol.value}`
})

const accounts = computed(() => accountStore.items)
const hasMultipleAccounts = computed(() => accounts.value.length >= 2)

/** 高频分类自动靠前 */
const sortedCategories = computed<Category[]>(() => {
  if (form.type === 'transfer') return []
  const base = form.type === 'expense' ? settingsStore.expenseCategories : settingsStore.incomeCategories
  const counts = new Map<string, number>()
  for (const tx of historyTx.value) {
    if (tx.type !== form.type || !tx.categoryId) continue
    counts.set(tx.categoryId, (counts.get(tx.categoryId) ?? 0) + 1)
  }
  return [...base].sort((a, b) => {
    const diff = (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0)
    return diff !== 0 ? diff : a.sortOrder - b.sortOrder
  })
})

const categoryNameMap = computed(() => {
  const map: Record<string, string> = {}
  for (const cat of settingsStore.categories) map[cat.id] = cat.name
  return map
})

const DEFAULT_NOTE_HINTS: Record<string, string[]> = {
  餐饮: ['午饭', '晚饭', '咖啡', '外卖'],
  交通: ['地铁', '打车', '加油'],
  购物: ['日用品', '超市', '网购'],
  娱乐: ['电影', '会员', '聚会'],
  房租: ['房租', '水电'],
  工资: ['工资', '奖金'],
}

/** 仅在聚焦备注时轻量提示 4 条常用备注，平时不占空间 */
const noteSuggestions = computed<string[]>(() => {
  if (form.type === 'transfer') return ['还款', '零花钱', '资金归集']
  const seen = new Set<string>()
  const result: string[] = []
  for (const tx of historyTx.value) {
    if (tx.type !== form.type) continue
    if (form.categoryId && tx.categoryId !== form.categoryId) continue
    const clean = tx.note.trim()
    if (!clean || clean.startsWith('演示') || seen.has(clean)) continue
    seen.add(clean)
    result.push(clean)
    if (result.length >= 4) return result
  }
  const catName = form.categoryId ? categoryNameMap.value[form.categoryId] ?? '' : ''
  const presets =
    DEFAULT_NOTE_HINTS[catName] ?? (form.type === 'income' ? ['工资', '报销'] : ['午饭', '咖啡', '日用品'])
  for (const item of presets) {
    if (!seen.has(item)) {
      seen.add(item)
      result.push(item)
      if (result.length >= 4) break
    }
  }
  return result
})

const today = computed(() => todayKey())
const yesterday = computed(() => addDays(today.value, -1))

function pickDefaultTransferTarget(fromId: string): string {
  const other = accounts.value.find((a) => a.id !== fromId)
  return other?.id ?? ''
}

async function loadHistory(): Promise<void> {
  await Promise.all([
    settingsStore.categories.length === 0 ? settingsStore.reload() : Promise.resolve(),
    accountStore.load(),
    listRecentTransactions(120).then((rows) => {
      historyTx.value = rows
    }),
  ])
}

function initFormFromStore(): void {
  formError.value = null
  noteFocused.value = false
  manualCategoryPicked.value = false
  flashText.value = ''
  const edit = uiStore.editingTransaction
  const dup = uiStore.duplicateSource
  const fallbackAcc = accountStore.selectedAccountId || accountStore.defaultAccount?.id || 'account-default'

  if (edit) {
    form.type = edit.type
    form.amount = toYuanString(edit.amountCents)
    form.categoryId = edit.categoryId ?? ''
    form.accountId = edit.accountId || fallbackAcc
    form.toAccountId = edit.toAccountId ?? pickDefaultTransferTarget(form.accountId)
    form.date = edit.date
    form.time = edit.time ?? ''
    form.note = edit.note
    form.budgetImpact = edit.budgetImpact
    showMore.value = Boolean(edit.time || (edit.type === 'expense' && !edit.budgetImpact))
    return
  }

  if (dup) {
    form.type = dup.type
    form.amount = toYuanString(dup.amountCents)
    form.categoryId = dup.categoryId ?? ''
    form.accountId = dup.accountId || fallbackAcc
    form.toAccountId = dup.toAccountId ?? pickDefaultTransferTarget(form.accountId)
    form.date = todayKey()
    form.time = ''
    form.note = dup.note
    form.budgetImpact = dup.budgetImpact
    showMore.value = false
    return
  }

  form.type = uiStore.quickRecordType
  form.amount = uiStore.quickRecordAmount || ''
  form.categoryId = uiStore.quickRecordCategoryId ?? ''
  form.accountId = uiStore.quickRecordAccountId ?? fallbackAcc
  form.toAccountId = pickDefaultTransferTarget(form.accountId)
  form.date = uiStore.quickRecordDate ?? todayKey()
  form.time = ''
  form.note = uiStore.quickRecordNote || ''
  form.budgetImpact = true
  showMore.value = false
}

watch(
  () => uiStore.quickRecordOpen,
  async (open) => {
    if (!open) return
    await loadHistory()
    initFormFromStore()
    showKeypad.value = false
    await nextTick()
    if (window.innerWidth >= 768) {
      amountInputEl.value?.focus()
    }
  },
)

watch(
  () => form.type,
  (type) => {
    formError.value = null
    if (type === 'transfer') {
      if (!form.toAccountId || form.toAccountId === form.accountId) {
        form.toAccountId = pickDefaultTransferTarget(form.accountId)
      }
      return
    }
    const valid = (type === 'expense' ? settingsStore.expenseCategories : settingsStore.incomeCategories).some(
      (c) => c.id === form.categoryId,
    )
    if (!valid) {
      form.categoryId = ''
      manualCategoryPicked.value = false
    }
  },
)

watch(
  () => form.accountId,
  (nextFrom) => {
    if (form.type === 'transfer' && form.toAccountId === nextFrom) {
      form.toAccountId = pickDefaultTransferTarget(nextFrom)
    }
  },
)

/** 写备注时自动智能匹配分类（若用户尚未手动指定） */
watch(
  () => form.note,
  (val) => {
    if (form.type === 'transfer' || manualCategoryPicked.value || isEditing.value) return
    const trimmed = val.trim()
    if (!trimmed) return
    const matched = matchCategoryByText(trimmed, form.type, settingsStore.categories)
    if (matched && !matched.name.includes('其他')) {
      form.categoryId = matched.id
    }
  },
)

function selectCategory(id: string): void {
  form.categoryId = id
  manualCategoryPicked.value = true
}

function swapTransferAccounts(): void {
  if (!form.toAccountId) return
  const prevFrom = form.accountId
  form.accountId = form.toAccountId
  form.toAccountId = prevFrom
}

async function onAccountCreated(): Promise<void> {
  await accountStore.load()
  if (form.type === 'transfer' && (!form.toAccountId || form.toAccountId === form.accountId)) {
    form.toAccountId = pickDefaultTransferTarget(form.accountId)
  }
}

const displayDateLabel = computed(() => formatFriendlyDate(form.date))

function pressKey(key: string): void {
  form.amount = applyKeypadKey(form.amount, key)
}

function evaluateInline(): void {
  if (!expressionResult.value.hasOperator) return
  form.amount = applyKeypadKey(form.amount, 'eval')
}

function pickNote(tip: string): void {
  form.note = tip
  noteFocused.value = false
}

async function refreshAllStores(): Promise<void> {
  await Promise.all([
    transactionStore.refresh(),
    budgetStore.refresh(),
    planningStore.reload(),
    accountStore.load(),
  ])
  uiStore.bumpDataVersion()
}

async function saveRecord(keepOpen: boolean): Promise<void> {
  if (submitting.value) return
  submitting.value = true
  formError.value = null
  try {
    const evaluated = evaluateAmountExpression(form.amount)
    if (!evaluated.valid || evaluated.cents === null) throw new Error('请输入金额')

    if (form.type === 'transfer') {
      if (!hasMultipleAccounts.value || !form.toAccountId) {
        throw new Error('请先添加至少两个账户再进行转账')
      }
      if (form.accountId === form.toAccountId) {
        throw new Error('转出账户和转入账户不能相同')
      }
    } else if (!form.categoryId) {
      throw new Error('请选择分类')
    }

    const payload = {
      type: form.type,
      amountCents: evaluated.cents,
      categoryId: form.type === 'transfer' ? null : form.categoryId,
      accountId: form.accountId,
      toAccountId: form.type === 'transfer' ? form.toAccountId : null,
      date: form.date,
      time: form.time || null,
      note: form.note,
      budgetImpact: form.type === 'expense' ? form.budgetImpact : false,
    }

    const fromName = accountStore.accountMap[form.accountId]?.name ?? '账户'
    const toName = accountStore.accountMap[form.toAccountId]?.name ?? '账户'
    const summaryLabel =
      form.type === 'transfer'
        ? `${fromName} → ${toName} ${formatCents(evaluated.cents, { symbol: symbol.value })}`
        : `${categoryNameMap.value[form.categoryId] ?? (form.type === 'income' ? '收入' : '支出')} ${
            form.type === 'income' ? '+' : '-'
          }${formatCents(evaluated.cents, { symbol: symbol.value })}`

    if (editingTx.value) {
      const prevCat = editingTx.value.categoryId
      const prevAcc = editingTx.value.accountId
      const learnKeyword = form.note.trim()
      const canLearn =
        form.type !== 'transfer' &&
        learnKeyword.length >= 2 &&
        Boolean(form.categoryId) &&
        (prevCat !== form.categoryId || prevAcc !== form.accountId)

      await transactionStore.update(editingTx.value.id, payload)
      await refreshAllStores()
      hapticSuccess()
      uiStore.closeQuickRecord()
      uiStore.showToast(`已更新 · ${summaryLabel}`, {
        duration: canLearn ? 5000 : 2800,
        actionLabel: canLearn ? `记住「${learnKeyword.slice(0, 6)}」` : undefined,
        onAction: canLearn
          ? () => {
              saveAutoRule({
                keyword: learnKeyword,
                type: form.type === 'income' ? 'income' : 'expense',
                categoryId: form.categoryId,
                accountId: form.accountId,
              })
              uiStore.showToast(`已记住规则：以后「${learnKeyword}」自动归入该分类与账户`)
            }
          : undefined,
      })
    } else {
      await transactionStore.create(payload)
      await refreshAllStores()
      hapticSuccess()
      await loadHistory()

      if (keepOpen) {
        form.amount = ''
        form.note = ''
        formError.value = null
        uiStore.showToast(`已记 · ${summaryLabel}`)
        await nextTick()
        if (window.innerWidth >= 768) amountInputEl.value?.focus()
      } else {
        uiStore.closeQuickRecord()
        uiStore.showToast(`已记 · ${summaryLabel}`)
      }
    }
  } catch (error) {
    formError.value = error instanceof Error ? error.message : String(error)
  } finally {
    submitting.value = false
  }
}

/* ----------------------------- 删除 / 复制 ----------------------------- */

const confirmOpen = ref(false)
const deleting = ref(false)

function askDelete(): void {
  if (!editingTx.value) return
  confirmOpen.value = true
}

function duplicateCurrent(): void {
  if (!editingTx.value) return
  const snapshot = { ...editingTx.value }
  uiStore.openDuplicateTransaction(snapshot)
  initFormFromStore()
}

async function confirmDelete(): Promise<void> {
  const target = editingTx.value
  if (!target || deleting.value) return
  deleting.value = true
  try {
    const backup = {
      type: target.type,
      amountCents: target.amountCents,
      categoryId: target.categoryId ?? null,
      accountId: target.accountId,
      toAccountId: target.toAccountId ?? null,
      date: target.date,
      time: target.time ?? null,
      note: target.note,
      budgetImpact: target.budgetImpact,
    }
    const label =
      target.type === 'transfer'
        ? '转账'
        : target.categoryId
          ? categoryNameMap.value[target.categoryId] ?? '账单'
          : '账单'
    await transactionStore.remove(target.id)
    await refreshAllStores()
    confirmOpen.value = false
    uiStore.closeQuickRecord()

    const canUndo = target.type === 'transfer' ? Boolean(backup.toAccountId) : Boolean(backup.categoryId)
    uiStore.showToast(`已删除「${target.note || label}」`, {
      tone: 'warning',
      duration: 5000,
      actionLabel: canUndo ? '撤销' : undefined,
      onAction: canUndo
        ? async () => {
            await transactionStore.create(backup)
            await refreshAllStores()
            uiStore.showToast('已恢复')
          }
        : undefined,
    })
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <AppSheet :open="uiStore.quickRecordOpen" :title="sheetTitle" :width="460" @close="uiStore.closeQuickRecord()">
    <form class="qr" :class="stageClass" @submit.prevent="saveRecord(false)">
      <!-- 一句话智能闪记（支持小米输入法语音转文字，回车 1 秒自动分类+匹配账户入账） -->
      <div v-if="!isEditing" class="flash-bar">
        <div class="flash-input-wrap">
          <span class="flash-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
            </svg>
          </span>
          <input
            v-model="flashText"
            class="flash-input"
            type="text"
            placeholder="说/写一句直接记：如 瑞幸 19.9 支付宝"
            aria-label="一句话智能记账"
            @keydown.enter.prevent="submitFlashEntry"
          />
          <button
            v-if="flashParsed"
            type="button"
            class="flash-go"
            :disabled="submitting"
            @click="submitFlashEntry"
          >
            闪记
          </button>
        </div>
        <div v-if="flashParsed" class="flash-preview">
          <span>{{ flashParsed.note }}</span>
          <span class="muted">· {{ flashParsed.categoryName ?? '转账' }} · {{ flashParsed.accountName }}</span>
          <strong class="money" :class="flashParsed.type === 'income' ? 'amount-income' : ''">
            {{ flashParsed.type === 'income' ? '+' : '-' }}{{ formatCents(flashParsed.amountCents, { symbol }) }}
          </strong>
        </div>
        <div v-else-if="recentHabits.length" class="habit-row" aria-label="常记一键填入">
          <button
            v-for="item in recentHabits"
            :key="item.key"
            type="button"
            class="habit-pill"
            @click="applyHabit(item.tx)"
          >
            {{ item.label }}
          </button>
        </div>
      </div>

      <!-- Wallet 标志性三态染色头部（支出珊瑚红 / 收入翡翠绿 / 转账海蓝） -->
      <div class="wallet-stage">
        <div class="stage-tabs" role="group" aria-label="记录类型">
          <button type="button" :class="{ active: form.type === 'expense' }" @click="form.type = 'expense'">支出</button>
          <button type="button" :class="{ active: form.type === 'income' }" @click="form.type = 'income'">收入</button>
          <button type="button" :class="{ active: form.type === 'transfer' }" @click="form.type = 'transfer'">转账</button>
        </div>

        <div class="stage-amount">
          <span class="stage-amount__sym">{{ amountPrefix }}</span>
          <input
            ref="amountInputEl"
            v-model="form.amount"
            class="stage-amount__input money"
            inputmode="decimal"
            placeholder="0.00"
            autocomplete="off"
            aria-label="金额"
            @keydown.enter.exact.prevent="expressionResult.hasOperator ? evaluateInline() : saveRecord(false)"
          />
          <button
            type="button"
            class="stage-calc-btn"
            :class="{ active: showKeypad }"
            aria-label="计算器"
            title="展开计算器（支持 + -）"
            @click="showKeypad = !showKeypad"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8">
              <rect x="4" y="3" width="16" height="18" rx="3" />
              <path d="M8 7h8M8 12h2M14 12h2M8 16h2M14 16h2" stroke-linecap="round" />
            </svg>
          </button>
        </div>

        <div v-if="expressionResult.hasOperator && expressionResult.valid" class="stage-expr-row">
          <button type="button" class="stage-expr-pill money" @click="evaluateInline">
            = {{ formatCents(amountCents, { symbol }) }}
          </button>
        </div>
      </div>

      <!-- 按需展开的计算器键盘 -->
      <div v-if="showKeypad" class="keypad" role="group" aria-label="计算器键盘">
        <button type="button" class="key" @click="pressKey('7')">7</button>
        <button type="button" class="key" @click="pressKey('8')">8</button>
        <button type="button" class="key" @click="pressKey('9')">9</button>
        <button type="button" class="key key--op" aria-label="退格" @click="pressKey('backspace')">⌫</button>

        <button type="button" class="key" @click="pressKey('4')">4</button>
        <button type="button" class="key" @click="pressKey('5')">5</button>
        <button type="button" class="key" @click="pressKey('6')">6</button>
        <button type="button" class="key key--op" @click="pressKey('+')">+</button>

        <button type="button" class="key" @click="pressKey('1')">1</button>
        <button type="button" class="key" @click="pressKey('2')">2</button>
        <button type="button" class="key" @click="pressKey('3')">3</button>
        <button type="button" class="key key--op" @click="pressKey('-')">−</button>

        <button type="button" class="key key--op" @click="pressKey('clear')">C</button>
        <button type="button" class="key" @click="pressKey('0')">0</button>
        <button type="button" class="key" @click="pressKey('.')">.</button>
        <button
          type="button"
          class="key key--accent"
          @click="expressionResult.hasOperator ? evaluateInline() : saveRecord(false)"
        >
          {{ expressionResult.hasOperator ? '=' : '完成' }}
        </button>
      </div>

      <!-- 转账模式：双账户互转选择器 -->
      <div v-if="form.type === 'transfer'" class="transfer-box">
        <template v-if="hasMultipleAccounts">
          <div class="transfer-grid">
            <label class="transfer-field">
              <span class="transfer-field__label">转出账户</span>
              <select v-model="form.accountId" class="select" aria-label="转出账户">
                <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
                  {{ acc.name }} ({{ formatCents(acc.balanceCents, { symbol }) }})
                </option>
              </select>
            </label>

            <button
              type="button"
              class="swap-btn"
              aria-label="交换转出与转入账户"
              title="交换账户"
              @click="swapTransferAccounts"
            >
              ⇄
            </button>

            <label class="transfer-field">
              <span class="transfer-field__label">转入账户</span>
              <select v-model="form.toAccountId" class="select" aria-label="转入账户">
                <option
                  v-for="acc in accounts"
                  :key="acc.id"
                  :value="acc.id"
                  :disabled="acc.id === form.accountId"
                >
                  {{ acc.name }} ({{ formatCents(acc.balanceCents, { symbol }) }})
                </option>
              </select>
            </label>
          </div>
          <p class="transfer-hint">账户间转账仅调整余额，不计入本月收入、支出或预算。</p>
        </template>

        <div v-else class="transfer-empty">
          <p class="text-small muted">当前只有 1 个账户，添加银行卡或电子钱包即可记录转账。</p>
          <button type="button" class="btn btn--soft btn--sm" @click="addAccountOpen = true">
            + 添加第二个账户
          </button>
        </div>
      </div>

      <!-- 支出/收入模式：多账户切换条 + 舒展分类网格 -->
      <template v-else>
        <div v-if="accounts.length > 1" class="account-pills" role="group" aria-label="选择账户">
          <button
            v-for="acc in accounts"
            :key="acc.id"
            type="button"
            class="acc-pill"
            :class="{ active: form.accountId === acc.id }"
            @click="form.accountId = acc.id"
          >
            <span class="acc-pill__dot" :style="{ background: acc.color }" />
            {{ acc.name }}
          </button>
        </div>

        <div class="category-picker">
          <button
            v-for="category in sortedCategories"
            :key="category.id"
            type="button"
            class="category-option"
            :class="{ active: form.categoryId === category.id }"
            @click="selectCategory(category.id)"
          >
            <CategoryIcon :icon="category.icon" :color="category.color" :size="36" />
            <span>{{ category.name }}</span>
          </button>
        </div>
      </template>

      <!-- 备注 + 中文日期胶囊 -->
      <div class="meta-row">
        <input
          v-model="form.note"
          class="input note-input"
          type="text"
          maxlength="60"
          :placeholder="form.type === 'transfer' ? '转账备注（选填）' : '写备注（如午饭、地铁）'"
          aria-label="备注"
          @focus="noteFocused = true"
        />
        <label class="date-pill" :title="form.date">
          <span class="date-pill__text">{{ displayDateLabel }}</span>
          <input v-model="form.date" type="date" class="date-pill__native" aria-label="日期" />
        </label>
      </div>

      <!-- 仅聚焦备注时弹出常用备注提示 -->
      <div v-if="noteFocused && noteSuggestions.length" class="note-chips">
        <button
          v-for="tip in noteSuggestions"
          :key="tip"
          type="button"
          class="chip chip--clickable"
          @mousedown.prevent="pickNote(tip)"
        >
          {{ tip }}
        </button>
        <button type="button" class="chip chip--clickable" @mousedown.prevent="form.date = yesterday">昨天</button>
        <button type="button" class="chip chip--clickable" @mousedown.prevent="form.date = today">今天</button>
      </div>

      <!-- 更多选项默认收起 -->
      <div class="more-row">
        <button type="button" class="more-toggle" @click="showMore = !showMore">
          {{ showMore ? '收起选项' : '更多选项' }}
          <span v-if="!showMore && form.type === 'expense' && !form.budgetImpact" class="chip chip--warn">不计预算</span>
        </button>
      </div>

      <div v-if="showMore" class="more-panel">
        <label class="field">
          <span class="field__label">记录时间</span>
          <input v-model="form.time" type="time" class="input" aria-label="时间" />
        </label>

        <label v-if="form.type === 'expense'" class="toggle-row">
          <span>计入本月预算</span>
          <input v-model="form.budgetImpact" type="checkbox" class="switch" />
        </label>

        <div v-if="isEditing" class="row">
          <button type="button" class="btn btn--ghost btn--sm" @click="duplicateCurrent">再来一笔</button>
        </div>
      </div>

      <p v-if="formError" class="field__error">{{ formError }}</p>

      <!-- 底部主按钮（随支出/收入/转账切换语义主题色） -->
      <div class="form__actions">
        <button v-if="isEditing" type="button" class="btn btn--ghost btn--danger-text" @click="askDelete">
          删除
        </button>
        <button type="submit" class="btn btn--primary stage-submit" :disabled="submitting">
          {{ submitting ? '保存中…' : isEditing ? '保存修改' : form.type === 'transfer' ? '确认转账' : '保存' }}
        </button>
      </div>
    </form>
  </AppSheet>

  <AccountSheet
    :open="addAccountOpen"
    :account="null"
    @close="addAccountOpen = false"
    @saved="onAccountCreated"
  />

  <ConfirmDialog
    :open="confirmOpen"
    title="删除这笔记录？"
    message="删除后 5 秒内可在顶部撤销。"
    confirm-text="删除"
    danger
    @cancel="confirmOpen = false"
    @confirm="confirmDelete"
  />
</template>

<style scoped>
.qr {
  --stage-color: var(--color-danger);
  --stage-wash: var(--color-danger-wash);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  width: 100%;
  gap: 14px;
}

.qr.stage--income {
  --stage-color: var(--color-primary);
  --stage-wash: var(--color-primary-wash);
}

.qr.stage--transfer {
  --stage-color: var(--color-transfer);
  --stage-wash: var(--color-transfer-wash);
}

/* 一句话智能闪记 */
.flash-bar {
  display: grid;
  gap: 6px;
}

.flash-input-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px 5px 14px;
  border-radius: var(--radius-pill);
  background: var(--color-fill);
  border: none;
  transition: box-shadow var(--transition-fast);
}

.flash-input-wrap:focus-within {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-transfer) 32%, transparent);
}

.flash-icon {
  display: grid;
  place-items: center;
  color: var(--color-transfer);
  flex: none;
}

.flash-input {
  flex: 1;
  width: 0;
  min-width: 0;
  border: none;
  background: transparent;
  font-size: var(--font-sm);
  min-height: 32px;
}

.flash-input:focus {
  outline: none;
}

.flash-go {
  flex: none;
  padding: 4px 11px;
  border-radius: var(--radius-pill);
  background: var(--color-primary);
  color: #fff;
  font-size: var(--font-xs);
  font-weight: 600;
}

.flash-preview {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 5px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-primary-wash);
  font-size: var(--font-xs);
}

.flash-preview strong {
  margin-left: auto;
}

.habit-row {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
}

.habit-row::-webkit-scrollbar {
  display: none;
}

.habit-pill {
  flex: none;
  font-size: 11px;
  color: var(--color-text-muted);
  background: var(--color-bg);
  border: 1px solid var(--color-divider);
  padding: 3px 9px;
  border-radius: var(--radius-pill);
  white-space: nowrap;
}

.habit-pill:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

/* ----------------------------- Wallet 染色头部 ----------------------------- */

.wallet-stage {
  background: linear-gradient(
    145deg,
    color-mix(in srgb, var(--stage-color) 90%, #ffffff) 0%,
    var(--stage-color) 58%,
    color-mix(in srgb, var(--stage-color) 86%, #000) 100%
  );
  color: #fff;
  border-radius: 20px;
  padding: 14px 16px 16px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  min-width: 0;
  transition: background-color 200ms cubic-bezier(0.32, 0.72, 0, 1);
}

.stage-tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 3px;
  padding: 3px;
  border-radius: var(--radius-pill);
  background: rgba(0, 0, 0, 0.16);
}

.stage-tabs button {
  padding: 5px 10px;
  border-radius: var(--radius-pill);
  font-size: var(--font-xs);
  font-weight: 500;
  color: rgba(255, 255, 255, 0.85);
  transition: background var(--transition-fast), color var(--transition-fast);
}

.stage-tabs button.active {
  background: #fff;
  color: var(--stage-color);
  font-weight: 700;
}

.stage-amount {
  display: flex;
  align-items: center;
  gap: 6px;
}

.stage-amount__sym {
  font-size: 24px;
  font-weight: 700;
  opacity: 0.92;
  letter-spacing: 0.06em;
  white-space: nowrap;
}

.stage-amount__input {
  flex: 1;
  width: 0;
  min-width: 0;
  border: none;
  background: transparent;
  color: #fff;
  font-size: 32px;
  font-weight: 700;
  letter-spacing: -0.025em;
  min-height: 46px;
  text-align: right;
  padding-right: 4px;
}

.stage-amount__input::placeholder {
  color: rgba(255, 255, 255, 0.48);
}

.stage-amount__input:focus {
  outline: none;
}

.stage-calc-btn {
  width: 36px;
  height: 36px;
  border-radius: var(--radius-sm);
  display: grid;
  place-items: center;
  color: rgba(255, 255, 255, 0.9);
  background: rgba(255, 255, 255, 0.14);
  flex: none;
}

.stage-calc-btn:hover,
.stage-calc-btn.active {
  background: #fff;
  color: var(--stage-color);
}

.stage-expr-row {
  display: flex;
  justify-content: flex-end;
}

.stage-expr-pill {
  font-size: var(--font-xs);
  font-weight: 600;
  color: #fff;
  background: rgba(255, 255, 255, 0.22);
  padding: 3px 10px;
  border-radius: var(--radius-pill);
}

/* ----------------------------- 账户选择 & 转账 ----------------------------- */

.account-pills {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
  scrollbar-width: none;
}

.account-pills::-webkit-scrollbar {
  display: none;
}

.acc-pill {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: var(--radius-pill);
  border: none;
  background: var(--color-fill);
  font-size: var(--font-xs);
  color: var(--color-text-muted);
  transition: background var(--transition-fast), color var(--transition-fast), box-shadow var(--transition-fast);
}

.acc-pill.active {
  box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--stage-color) 65%, transparent);
  background: var(--stage-wash);
  color: var(--color-text);
  font-weight: 600;
}

.acc-pill__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.transfer-box {
  display: grid;
  gap: 10px;
  padding: 12px;
  border-radius: var(--radius-md);
  background: var(--color-bg);
}

.transfer-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: end;
  gap: 8px;
}

.transfer-field {
  display: grid;
  gap: 4px;
  min-width: 0;
}

.transfer-field__label {
  font-size: 11px;
  color: var(--color-text-muted);
}

.transfer-field .select {
  min-height: 38px;
  font-size: var(--font-xs);
  padding: 6px 8px;
  background: var(--color-card);
  border: none;
  border-radius: 12px;
}

.swap-btn {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--color-transfer-wash);
  color: var(--color-transfer);
  font-size: 16px;
  font-weight: 700;
  display: grid;
  place-items: center;
}

.transfer-hint {
  font-size: 11px;
  color: var(--color-text-muted);
}

.transfer-empty {
  display: grid;
  gap: 10px;
  justify-items: start;
}

/* ----------------------------- 计算器与分类 ----------------------------- */

.keypad {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  padding: 6px;
  background: var(--color-bg);
  border-radius: var(--radius-md);
}

.key {
  min-height: 42px;
  border-radius: 12px;
  background: var(--color-card);
  border: none;
  box-shadow: 0 1px 0 rgba(0, 0, 0, 0.06);
  font-size: var(--font-lg);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.key--op {
  background: var(--stage-wash);
  color: var(--stage-color);
  border-color: transparent;
}

.key--accent {
  background: var(--stage-color);
  color: #fff;
  border-color: transparent;
  font-size: var(--font-md);
}

.category-picker {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  max-height: 232px;
  overflow-y: auto;
  padding: 2px;
}

.category-option {
  display: grid;
  justify-items: center;
  gap: 5px;
  padding: 8px 4px;
  border-radius: var(--radius-md);
  border: 1.5px solid transparent;
  font-size: var(--font-xs);
  color: var(--color-text-muted);
  transition: border-color var(--transition-fast), background var(--transition-fast), color var(--transition-fast);
}

.category-option span {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.category-option.active {
  border-color: var(--stage-color);
  background: var(--stage-wash);
  color: var(--color-text);
  font-weight: 600;
  transform: scale(1.03);
}

.meta-row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px;
}

.note-input {
  min-height: 40px;
}

.date-pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 84px;
  min-height: 40px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  border: 1px solid var(--color-divider);
  font-size: var(--font-sm);
  font-weight: 500;
  color: var(--color-text);
  cursor: pointer;
  overflow: hidden;
  transition: border-color var(--transition-fast);
}

.date-pill:focus-within {
  border-color: var(--stage-color);
}

.date-pill__text {
  pointer-events: none;
  white-space: nowrap;
}

.date-pill__native {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}

.note-chips {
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

.more-row {
  display: flex;
  align-items: center;
}

.more-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--font-xs);
  color: var(--color-text-muted);
}

.more-toggle:hover {
  color: var(--color-primary);
}

.more-panel {
  display: grid;
  gap: 10px;
  padding: 12px;
  border-radius: var(--radius-md);
  background: var(--color-bg);
}

.toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--font-sm);
}

.switch {
  appearance: none;
  width: 40px;
  height: 22px;
  border-radius: var(--radius-pill);
  background: var(--color-divider);
  position: relative;
  cursor: pointer;
}

.switch::after {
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

.switch:checked {
  background: var(--color-primary);
}

.switch:checked::after {
  transform: translateX(18px);
}

.form__actions {
  display: flex;
  gap: var(--space-2);
}

.stage-submit {
  flex: 1;
  background: var(--stage-color);
  color: #fff !important;
  font-weight: 600;
}

.stage-submit:hover:not(:disabled) {
  background: color-mix(in srgb, var(--stage-color) 88%, #000);
}

.btn--danger-text {
  color: var(--color-danger);
}
</style>
