<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AppSheet from '@/components/AppSheet.vue'
import { useSettingsStore } from '@/stores/settingsStore'
import { useBudgetStore } from '@/stores/budgetStore'
import { useUiStore } from '@/stores/uiStore'
import {
  calibrateCashBalance,
  deleteBalanceAdjustment,
  getDefaultAccount,
  listBalanceAdjustments,
  updateInitialBalance,
} from '@/services/accountService'
import { getCashBalance } from '@/services/budgetService'
import { formatCents, toCents, toYuanString } from '@/utils/money'
import type { BalanceAdjustment } from '@/types/models'

interface Props {
  open: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{ close: []; updated: [] }>()

const settingsStore = useSettingsStore()
const budgetStore = useBudgetStore()
const uiStore = useUiStore()
const symbol = computed(() => settingsStore.currencySymbol)

const mode = ref<'calibrate' | 'initial'>('calibrate')
const currentCashCents = ref(0)
const initialBalanceCents = ref(0)
const draftAmount = ref('')
const draftReason = ref('对账校准')
const adjustments = ref<BalanceAdjustment[]>([])
const saving = ref(false)
const errorText = ref<string | null>(null)

const parsedCents = computed(() => toCents(draftAmount.value))
const previewDelta = computed(() => {
  if (mode.value !== 'calibrate' || parsedCents.value === null) return null
  return parsedCents.value - currentCashCents.value
})

async function loadState(): Promise<void> {
  errorText.value = null
  const [account, cash, list] = await Promise.all([
    getDefaultAccount(),
    getCashBalance(),
    listBalanceAdjustments(),
  ])
  currentCashCents.value = cash
  initialBalanceCents.value = account?.initialBalanceCents ?? 0
  adjustments.value = list
  draftAmount.value = toYuanString(mode.value === 'calibrate' ? cash : initialBalanceCents.value)
  draftReason.value = '对账校准'
}

watch(
  () => props.open,
  (open) => {
    if (open) void loadState()
  },
)

watch(mode, () => {
  draftAmount.value = toYuanString(mode.value === 'calibrate' ? currentCashCents.value : initialBalanceCents.value)
  errorText.value = null
})

async function submit(): Promise<void> {
  if (saving.value) return
  saving.value = true
  errorText.value = null
  try {
    const cents = toCents(draftAmount.value)
    if (cents === null) throw new Error('请输入有效金额')

    if (mode.value === 'initial') {
      await updateInitialBalance(cents)
      await budgetStore.refresh()
      uiStore.bumpDataVersion()
      uiStore.showToast(`初始资金已设为 ${formatCents(cents, { symbol: symbol.value })}`)
    } else {
      const created = await calibrateCashBalance(cents, draftReason.value)
      if (!created) {
        uiStore.showToast('当前余额已一致，无需校准')
      } else {
        await budgetStore.refresh()
        uiStore.bumpDataVersion()
        uiStore.showToast(`余额已校准为 ${formatCents(cents, { symbol: symbol.value })}`)
      }
    }
    await loadState()
    emit('updated')
    emit('close')
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    saving.value = false
  }
}

async function removeAdjustment(id: string): Promise<void> {
  await deleteBalanceAdjustment(id)
  await budgetStore.refresh()
  uiStore.bumpDataVersion()
  await loadState()
  emit('updated')
  uiStore.showToast('已撤回该条校准记录')
}
</script>

<template>
  <AppSheet :open="open" title="可用资金与余额校准" :width="480" @close="emit('close')">
    <form class="adj-form" @submit.prevent="submit">
      <div class="cash-banner">
        <div>
          <span class="muted text-small">当前账面可用资金</span>
          <p class="money cash-banner__val">{{ formatCents(currentCashCents, { symbol }) }}</p>
        </div>
        <div style="text-align: right">
          <span class="muted text-small">初始资金</span>
          <p class="money">{{ formatCents(initialBalanceCents, { symbol }) }}</p>
        </div>
      </div>

      <div class="segmented segmented--wide" role="group" aria-label="调整方式">
        <button type="button" :class="{ active: mode === 'calibrate' }" @click="mode = 'calibrate'">
          校准当前余额
        </button>
        <button type="button" :class="{ active: mode === 'initial' }" @click="mode = 'initial'">
          设置初始资金
        </button>
      </div>

      <label class="field">
        <span class="field__label">
          {{ mode === 'calibrate' ? '你手头实际有多少可用资金？' : '刚开始记账时的初始余额' }}
        </span>
        <div class="amount-input">
          <span class="amount-input__symbol">{{ symbol }}</span>
          <input
            v-model="draftAmount"
            class="input input--amount"
            inputmode="decimal"
            placeholder="0.00"
            aria-label="校准金额"
          />
        </div>
        <span v-if="mode === 'calibrate' && previewDelta !== null && previewDelta !== 0" class="field__hint">
          将自动生成一条
          <strong class="money">{{ formatCents(previewDelta, { symbol, signed: true }) }}</strong>
          的资金校准记录，不影响本月预算与消费统计。
        </span>
      </label>

      <label v-if="mode === 'calibrate'" class="field">
        <span class="field__label">校准原因</span>
        <input v-model="draftReason" class="input" maxlength="60" placeholder="例如：核对银行卡余额" />
      </label>

      <p v-if="errorText" class="field__error">{{ errorText }}</p>

      <div class="form__actions">
        <button type="button" class="btn btn--ghost" @click="emit('close')">取消</button>
        <button type="submit" class="btn btn--primary" :disabled="saving">
          {{ saving ? '保存中…' : mode === 'calibrate' ? '确认校准' : '保存初始资金' }}
        </button>
      </div>

      <div v-if="adjustments.length" class="adj-history">
        <h3 class="section-title">校准历史</h3>
        <ul class="adj-list">
          <li v-for="item in adjustments.slice(0, 6)" :key="item.id">
            <div class="adj-main">
              <span>{{ item.reason }}</span>
              <span class="muted text-small">{{ item.date }}</span>
            </div>
            <span class="money" :class="item.amountCents >= 0 ? 'amount-income' : 'text-danger'">
              {{ formatCents(item.amountCents, { symbol, signed: true }) }}
            </span>
            <button type="button" class="btn btn--ghost btn--sm" @click="removeAdjustment(item.id)">撤回</button>
          </li>
        </ul>
      </div>
    </form>
  </AppSheet>
</template>

<style scoped>
.adj-form {
  display: grid;
  gap: var(--space-3);
}

.cash-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3);
  border-radius: var(--radius-md);
  background: var(--color-primary-wash);
}

.cash-banner__val {
  font-size: var(--font-xl);
  font-weight: 700;
}

.segmented--wide {
  display: grid;
  grid-template-columns: 1fr 1fr;
}

.segmented--wide button {
  padding: 8px 0;
}

.amount-input {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  background: var(--color-bg);
  border: 1px solid var(--color-divider);
  border-radius: var(--radius-sm);
  padding-left: var(--space-3);
}

.amount-input:focus-within {
  border-color: var(--color-primary);
}

.amount-input__symbol {
  color: var(--color-text-muted);
  font-size: var(--font-lg);
}

.amount-input .input {
  border: none;
  background: transparent;
}

.form__actions {
  display: grid;
  grid-template-columns: 1fr 1.5fr;
  gap: var(--space-2);
}

.adj-history {
  margin-top: var(--space-2);
  padding-top: var(--space-3);
  border-top: 1px solid var(--color-divider);
}

.adj-list {
  display: grid;
  gap: var(--space-2);
}

.adj-list li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--font-sm);
}

.adj-main {
  flex: 1;
  min-width: 0;
  display: grid;
}
</style>
