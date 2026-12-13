<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import AppSheet from '@/components/AppSheet.vue'
import { useSavingsStore } from '@/stores/savingsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { formatCents, toCents, toYuanString } from '@/utils/money'
import { todayKey } from '@/utils/date'
import type { SavingsGoal } from '@/types/models'

interface Props {
  open: boolean
  goal: SavingsGoal | null
  mode: 'deposit' | 'withdraw'
}

const props = defineProps<Props>()
const emit = defineEmits<{ close: []; saved: [] }>()

const savingsStore = useSavingsStore()
const settingsStore = useSettingsStore()
const symbol = computed(() => settingsStore.currencySymbol)
const isDeposit = computed(() => props.mode === 'deposit')

const form = reactive({ amount: '', date: todayKey(), note: '' })
const errorText = ref<string | null>(null)
const saving = ref(false)

watch(
  () => [props.open, props.mode, props.goal?.id],
  () => {
    if (!props.open) return
    form.amount = ''
    form.date = todayKey()
    form.note = ''
    errorText.value = null
  },
  { immediate: true },
)

function setQuickAmount(yuan: number): void {
  form.amount = yuan.toFixed(2)
}

function fillAll(): void {
  if (!props.goal) return
  form.amount = isDeposit.value
    ? toYuanString(Math.max(props.goal.targetAmountCents - props.goal.currentAmountCents, 0))
    : toYuanString(props.goal.currentAmountCents)
}

async function submit(): Promise<void> {
  if (!props.goal || saving.value) return
  saving.value = true
  errorText.value = null
  try {
    const cents = toCents(form.amount)
    if (cents === null || cents <= 0) throw new Error('请输入正确的金额')
    if (isDeposit.value) {
      await savingsStore.deposit(props.goal.id, cents, { note: form.note, date: form.date })
    } else {
      await savingsStore.withdraw(props.goal.id, cents, form.note)
    }
    emit('saved')
    emit('close')
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <AppSheet
    :open="open"
    :title="isDeposit ? '存入储蓄' : '取出储蓄'"
    @close="emit('close')"
  >
    <form v-if="goal" class="form" @submit.prevent="submit">
      <div class="goal-summary">
        <span class="goal-summary__name">{{ goal.name }}</span>
        <span class="muted text-small">
          已存 {{ formatCents(goal.currentAmountCents, { symbol }) }} / 目标
          {{ formatCents(goal.targetAmountCents, { symbol }) }}
        </span>
      </div>

      <label class="field">
        <span class="field__label">{{ isDeposit ? '存入金额' : '取出金额' }}</span>
        <div class="amount-input">
          <span class="amount-input__symbol">{{ symbol }}</span>
          <input
            v-model="form.amount"
            class="input input--amount"
            inputmode="decimal"
            aria-label="存取金额"
          />
        </div>
        <div class="quick-row">
          <template v-if="isDeposit">
            <button
              v-for="yuan in [100, 300, 500, 1000]"
              :key="yuan"
              type="button"
              class="chip chip--clickable"
              @click="setQuickAmount(yuan)"
            >
              +{{ yuan }}
            </button>
          </template>
          <button type="button" class="link-btn" @click="fillAll">
            {{ isDeposit ? '填满剩余目标' : '全部取出' }}
          </button>
        </div>
      </label>

      <label v-if="isDeposit" class="field">
        <span class="field__label">存入日期</span>
        <input v-model="form.date" class="input" type="date" />
      </label>

      <label class="field">
        <span class="field__label">{{ isDeposit ? '备注（可选）' : '取出原因（必填）' }}</span>
        <input
          v-model="form.note"
          class="input"
          maxlength="60"
          :placeholder="isDeposit ? '例如：本月固定储蓄' : '例如：临时应急'"
        />
      </label>

      <p class="field__hint">
        <template v-if="isDeposit">存入会从可用资金转入储蓄目标，不计为消费。</template>
        <template v-else>取出会把钱转回可用资金，不计为收入，且不能超过目标余额。</template>
      </p>
      <p v-if="errorText" class="field__error">{{ errorText }}</p>

      <div class="form__actions">
        <button type="button" class="btn btn--ghost" @click="emit('close')">取消</button>
        <button type="submit" class="btn btn--primary" :disabled="saving">
          {{ saving ? '处理中…' : isDeposit ? '确认存入' : '确认取出' }}
        </button>
      </div>
    </form>
  </AppSheet>
</template>

<style scoped>
.form {
  display: grid;
  gap: var(--space-3);
}

.goal-summary {
  display: grid;
  gap: 2px;
}

.goal-summary__name {
  font-size: var(--font-lg);
  font-weight: 600;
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

.quick-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.chip--clickable {
  border: 1px solid var(--color-divider);
  background: transparent;
  cursor: pointer;
  padding: 3px 10px;
}

.chip--clickable:hover {
  border-color: var(--color-primary-soft);
  color: var(--color-primary);
}

.link-btn {
  margin-left: auto;
  font-size: var(--font-xs);
  color: var(--color-primary);
  font-weight: 600;
}

.form__actions {
  display: grid;
  grid-template-columns: 1fr 1.4fr;
  gap: var(--space-2);
  margin-top: var(--space-2);
}
</style>
